"use client";

import type { User } from "@supabase/supabase-js";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import {
  extractPgnResult,
  filterNonBlankStudies,
  loadStoredStudies,
  persistStoredStudies,
  type StoredStudy,
  type StudyChapterData,
  type StudyNode,
} from "@/lib/chess/studies";
import {
  applyResultOverridesToStudies,
  loadStudyResultOverrides,
  mergeStudyResultMaps,
  persistStudyResultOverrides,
  type StudyChapterResultMap,
} from "@/lib/chess/studyResults";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  getMistakeQueue,
  loadCachedLichessSync,
  loadOtbConfig,
  restoreUserLocalState,
  saveOtbConfig,
  snapshotUserLocalState,
  switchActiveSessionUser,
  type MistakePuzzleItem,
  type OtbRatingConfig,
} from "@/lib/training/hub";
import { loadSavedWorkbenchGames } from "@/lib/chess/workbench";
import {
  enqueueOfflineMutation,
  flushOfflineMutationQueue,
  type QueuedMutation,
} from "@/lib/storage/offlineSync";

interface OtbLookupResponse {
  federation: "CFC" | "FIDE";
  player_id: string;
  name: string;
  standard_rating: number | null;
  quick_rating: number | null;
}

function countChapterStats(nodes: Record<string, StudyNode>): {
  mainline: number;
  variations: number;
  comments: number;
} {
  let mainline = 0;
  let cur: StudyNode | undefined = nodes.root;
  const visited = new Set<string>();
  while (cur && cur.children?.length > 0 && !visited.has(cur.id)) {
    visited.add(cur.id);
    const nextId: string = cur.children[0];
    cur = nodes[nextId];
    if (cur) mainline += 1;
  }

  let variations = 0;
  let comments = 0;
  for (const node of Object.values(nodes)) {
    if (node.children && node.children.length > 1) {
      variations += node.children.length - 1;
    }
    if (node.comment && node.comment.trim()) {
      comments += 1;
    }
  }
  return { mainline, variations, comments };
}

/** Persists OTB (CFC/USCF/ECF/FIDE) rating config to both Supabase user_metadata and public.profiles. */
export async function persistOtbConfigToCloud(cfg: OtbRatingConfig): Promise<void> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const cfcId =
    cfg.byFederation?.CFC?.playerId ??
    (cfg.federation === "CFC" ? cfg.playerId : undefined) ??
    null;
  const uscfId =
    cfg.byFederation?.USCF?.playerId ??
    (cfg.federation === "USCF" ? cfg.playerId : undefined) ??
    null;
  const ecfId =
    cfg.byFederation?.ECF?.playerId ??
    (cfg.federation === "ECF" ? cfg.playerId : undefined) ??
    null;
  const fideId =
    cfg.byFederation?.FIDE?.playerId ??
    (cfg.federation === "FIDE" ? cfg.playerId : undefined) ??
    null;
  const isoCountry =
    cfg.countryCode && /^[A-Z]{2}$/i.test(cfg.countryCode.trim())
      ? cfg.countryCode.trim().toUpperCase()
      : null;

  await Promise.allSettled([
    supabase.auth.updateUser({
      data: {
        otb_config: cfg,
        ...(isoCountry ? { country_code: isoCountry } : {}),
        primary_federation: cfg.federation,
      },
    }),
    (async () => {
      const { error } = await supabase.from("profiles").upsert(
        {
          user_id: user.id,
          country_code: isoCountry,
          primary_federation: cfg.federation,
          cfc_id: cfcId,
          uscf_id: uscfId,
          ecf_id: ecfId,
          fide_id: fideId,
          federation_membership_active: Boolean(cfg.membershipActive),
          target_rating: cfg.targetRating,
        },
        { onConflict: "user_id" },
      );
      if (error) {
        // Fallback when extended columns haven't been migrated in live Supabase yet.
        await supabase.from("profiles").upsert(
          {
            user_id: user.id,
            cfc_id: cfcId,
            fide_id: fideId,
            target_rating: cfg.targetRating,
          },
          { onConflict: "user_id" },
        );
      }
    })(),
  ]);
}

const studyPushChains = new Map<string, Promise<boolean>>();

async function executePushStudyToSupabase(
  userId: string,
  st: StoredStudy,
): Promise<boolean> {
  try {
    const supabase = createClient();
    const studyKey = st.lichess_study_id || st.local_id;
    const { data: studyRow, error: studyErr } = await supabase
      .from("studies")
      .upsert(
        {
          owner_id: userId,
          source: st.source,
          lichess_study_id: studyKey,
          name: st.name,
          author_username: st.author_username ?? null,
          relation: st.relation,
          source_url: st.source_url ?? null,
          last_synced_at: st.imported_at || new Date().toISOString(),
        },
        { onConflict: "owner_id,lichess_study_id" },
      )
      .select("id")
      .maybeSingle();

    if (studyErr || !studyRow?.id) return false;

    await supabase.from("study_chapters").delete().eq("study_id", studyRow.id);
    if (st.chapters.length > 0) {
      const { error: chErr } = await supabase.from("study_chapters").insert(
        st.chapters.map((ch) => ({
          study_id: studyRow.id,
          owner_id: userId,
          lichess_chapter_id: ch.lichess_chapter_id ?? null,
          position: ch.index,
          name: ch.name,
          orientation: ch.orientation,
          initial_fen: ch.initial_fen,
          eco: ch.eco ?? null,
          opening: ch.opening ?? null,
          pgn: ch.pgn,
          tree_json: ch.nodes,
        })),
      );
      if (chErr) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function pushStudyToSupabase(userId: string, st: StoredStudy): Promise<boolean> {
  const studyKey = `${userId}::${st.lichess_study_id || st.local_id}`;
  const prev = studyPushChains.get(studyKey) ?? Promise.resolve(true);
  const next = prev
    .catch(() => true)
    .then(() => executePushStudyToSupabase(userId, st));
  studyPushChains.set(studyKey, next);
  return next.finally(() => {
    if (studyPushChains.get(studyKey) === next) {
      studyPushChains.delete(studyKey);
    }
  });
}

function readCloudResultOverrides(user: User): StudyChapterResultMap {
  const raw = user.user_metadata?.study_chapter_results;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as StudyChapterResultMap;
}

/**
 * LWW-merges and persists chapter result overrides into Supabase Auth user metadata
 * so manual result edits survive reloads, Lichess re-syncs, and new builds.
 */
export async function persistStudyResultOverridesToCloud(
  overrides: StudyChapterResultMap,
): Promise<void> {
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (!online) return;
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const cloudMap = readCloudResultOverrides(user);
    const merged = mergeStudyResultMaps(cloudMap, overrides);
    persistStudyResultOverrides(merged);
    snapshotUserLocalState(user.id);
    await supabase.auth.updateUser({
      data: { study_chapter_results: merged },
    });
  } catch {
    // non-fatal — localStorage & vault already hold the authoritative override
  }
}

/** Persists a single updated study (e.g., after import or editing a chapter result) to Supabase and queues offline retry if needed. */
export async function persistStudyToCloud(st: StoredStudy): Promise<void> {
  snapshotUserLocalState();
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (!online) {
    enqueueOfflineMutation({ kind: "study_upsert", payload: st, isOnline: false });
    return;
  }
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    snapshotUserLocalState(user.id);
    const ok = await pushStudyToSupabase(user.id, st);
    if (!ok) {
      enqueueOfflineMutation({ kind: "study_upsert", payload: st, isOnline: online });
    }
  } catch {
    enqueueOfflineMutation({ kind: "study_upsert", payload: st, isOnline: online });
  }
}

const CLOUD_SYNC_TTL_MS = 60_000;
let lastCloudSyncAt = 0;
let lastCloudSyncUserId: string | null = null;
let lastCloudSyncResult: {
  otbHydrated: boolean;
  studiesHydrated: boolean;
  studiesCount: number;
} | null = null;

export function resetCloudSyncCooldown(): void {
  lastCloudSyncAt = 0;
  lastCloudSyncUserId = null;
  lastCloudSyncResult = null;
  inFlightSyncUserId = null;
}

let inFlightSync: Promise<{
  otbHydrated: boolean;
  studiesHydrated: boolean;
  studiesCount: number;
}> | null = null;
let inFlightSyncUserId: string | null = null;

/**
 * Bidirectional multi-device cloud hydration for OTB (CFC/FIDE) ratings and Studies.
 * Deduplicates concurrent calls across AppShell, Studies, and Mistakes so cold mobile
 * sessions await a single deterministic hydration pass without race conditions.
 */
export async function syncUserCloudState(
  user: User,
  options?: { force?: boolean },
): Promise<{
  otbHydrated: boolean;
  studiesHydrated: boolean;
  studiesCount: number;
}> {
  if (
    !options?.force &&
    lastCloudSyncUserId === user.id &&
    lastCloudSyncResult &&
    loadStoredStudies().length > 0 &&
    Date.now() - lastCloudSyncAt < CLOUD_SYNC_TTL_MS
  ) {
    return lastCloudSyncResult;
  }
  if (inFlightSync && inFlightSyncUserId === user.id) return inFlightSync;
  const syncPromise = runSyncUserCloudState(user)
    .then((res) => {
      lastCloudSyncAt = Date.now();
      lastCloudSyncUserId = user.id;
      lastCloudSyncResult = res;
      return res;
    })
    .finally(() => {
      if (inFlightSync === syncPromise) {
        inFlightSync = null;
        inFlightSyncUserId = null;
      }
    });
  inFlightSync = syncPromise;
  inFlightSyncUserId = user.id;
  return syncPromise;
}

async function runSyncUserCloudState(user: User): Promise<{
  otbHydrated: boolean;
  studiesHydrated: boolean;
  studiesCount: number;
}> {
  const supabase = createClient();
  let otbHydrated = false;
  let studiesHydrated = false;
  const { switched } = await switchActiveSessionUser(user.id);
  const restoredFromVault = restoreUserLocalState(user.id);
  if (restoredFromVault.studiesRestored > 0) {
    studiesHydrated = true;
  }
  let studiesCount = loadStoredStudies().length;
  let isCoachUser = user.user_metadata?.account_role === "coach";
  try {
    const { data: roleRow } = await supabase
      .from("profiles")
      .select("account_role")
      .eq("user_id", user.id)
      .maybeSingle();
    if (roleRow?.account_role === "coach") isCoachUser = true;
    else if (roleRow?.account_role === "player") isCoachUser = false;
  } catch {
    // keep metadata check if profiles query fails
  }

  // 1. OTB / CFC / FIDE rating hydration
  try {
    const localOtb = loadOtbConfig();
    const hasLocalOtb =
      localOtb.rating !== null || Boolean(localOtb.playerId);
    const md = user.user_metadata ?? {};
    const cloudMetaOtb =
      md.otb_config && typeof md.otb_config === "object"
        ? (md.otb_config as OtbRatingConfig)
        : null;

    if (!hasLocalOtb) {
      if (
        cloudMetaOtb &&
        (cloudMetaOtb.rating !== null || Boolean(cloudMetaOtb.playerId))
      ) {
        saveOtbConfig(cloudMetaOtb);
        otbHydrated = true;
      } else {
        type ExtendedProfileRow = {
          cfc_id?: string | null;
          fide_id?: string | null;
          uscf_id?: string | null;
          ecf_id?: string | null;
          country_code?: string | null;
          primary_federation?: string | null;
          federation_membership_active?: boolean | null;
          target_rating?: number | null;
        };

        let prof: ExtendedProfileRow | null = null;
        const extRes = await supabase
          .from("profiles")
          .select(
            "cfc_id, fide_id, uscf_id, ecf_id, country_code, primary_federation, federation_membership_active, target_rating",
          )
          .eq("user_id", user.id)
          .maybeSingle();

        if (!extRes.error && extRes.data) {
          prof = extRes.data as ExtendedProfileRow;
        } else {
          const legacyRes = await supabase
            .from("profiles")
            .select("cfc_id, fide_id, target_rating")
            .eq("user_id", user.id)
            .maybeSingle();
          prof = (legacyRes.data as ExtendedProfileRow | null) ?? null;
        }

        const primaryFed: OtbRatingConfig["federation"] | null =
          prof?.primary_federation === "CFC" ||
          prof?.primary_federation === "USCF" ||
          prof?.primary_federation === "ECF" ||
          prof?.primary_federation === "FIDE"
            ? prof.primary_federation
            : prof?.cfc_id
              ? "CFC"
              : prof?.uscf_id
                ? "USCF"
                : prof?.ecf_id
                  ? "ECF"
                  : prof?.fide_id
                    ? "FIDE"
                    : null;

        const pid =
          primaryFed === "CFC"
            ? prof?.cfc_id
            : primaryFed === "USCF"
              ? prof?.uscf_id
              : primaryFed === "ECF"
                ? prof?.ecf_id
                : prof?.fide_id;

        if (primaryFed && (primaryFed === "CFC" || primaryFed === "FIDE") && pid) {
          try {
            const looked = await apiFetch<OtbLookupResponse>(
              `/ratings/lookup?federation=${primaryFed}&player_id=${encodeURIComponent(pid)}`,
            );
            const best = looked.standard_rating ?? looked.quick_rating;
            const hydrated: OtbRatingConfig = {
              federation: primaryFed,
              countryCode: prof?.country_code ?? undefined,
              membershipActive: Boolean(prof?.federation_membership_active),
              playerId: looked.player_id,
              playerName: looked.name,
              rating: best,
              targetRating: prof?.target_rating ?? null,
              byFederation: {
                [primaryFed]: {
                  playerId: looked.player_id,
                  playerName: looked.name,
                  rating: best,
                  targetRating: prof?.target_rating ?? null,
                },
              },
            };
            saveOtbConfig(hydrated);
            otbHydrated = true;
          } catch {
            // Keep silent if upstream rating server is unreachable
          }
        } else if (primaryFed && (pid || prof?.country_code)) {
          const hydrated: OtbRatingConfig = {
            federation: primaryFed,
            countryCode: prof?.country_code ?? undefined,
            membershipActive: Boolean(prof?.federation_membership_active),
            playerId: pid ?? undefined,
            rating: null,
            targetRating: prof?.target_rating ?? null,
            byFederation: pid
              ? {
                  [primaryFed]: {
                    playerId: pid,
                    rating: null,
                    targetRating: prof?.target_rating ?? null,
                  },
                }
              : undefined,
          };
          saveOtbConfig(hydrated);
          otbHydrated = true;
        }
      }
    } else if (!cloudMetaOtb && !switched && !isCoachUser) {
      void persistOtbConfigToCloud(localOtb);
    }
  } catch {
    // non-fatal
  }

  // 2. Replay any offline-queued mutations in FIFO order BEFORE pulling from cloud
  if (!switched) {
    await replayPendingCloudMutations(user.id);
  }

  // 2b. Hydrate & LWW-merge chapter result overrides from Supabase user_metadata
  let mergedOverrides: StudyChapterResultMap = loadStudyResultOverrides();
  try {
    const cloudOverrides = readCloudResultOverrides(user);
    mergedOverrides = switched
      ? cloudOverrides
      : mergeStudyResultMaps(cloudOverrides, mergedOverrides);
    persistStudyResultOverrides(mergedOverrides);
    if (
      !switched &&
      Object.keys(mergedOverrides).length > 0 &&
      JSON.stringify(mergedOverrides) !== JSON.stringify(cloudOverrides)
    ) {
      void supabase.auth.updateUser({
        data: { study_chapter_results: mergedOverrides },
      });
    }
  } catch {
    // non-fatal
  }

  // 3. Studies & Chapters bidirectional sync
  try {
    const { data: cloudStudyRows, error: studyErr } = await supabase
      .from("studies")
      .select(
        "id, source, lichess_study_id, name, author_username, relation, source_url, last_synced_at, created_at",
      )
      .eq("owner_id", user.id)
      .order("last_synced_at", { ascending: false });

    if (!studyErr && Array.isArray(cloudStudyRows)) {
      const studyIds = cloudStudyRows.map((s) => s.id as string);
      const chaptersByStudy = new Map<string, StudyChapterData[]>();

      if (studyIds.length > 0) {
        const { data: chapterRows } = await supabase
          .from("study_chapters")
          .select(
            "study_id, lichess_chapter_id, position, name, orientation, initial_fen, eco, opening, pgn, tree_json",
          )
          .in("study_id", studyIds)
          .order("position", { ascending: true });

        if (Array.isArray(chapterRows)) {
          for (const row of chapterRows) {
            const nodes =
              row.tree_json && typeof row.tree_json === "object"
                ? (row.tree_json as Record<string, StudyNode>)
                : {};
            const stats = countChapterStats(nodes);
            const ch: StudyChapterData = {
              index: typeof row.position === "number" ? row.position : 0,
              lichess_chapter_id: row.lichess_chapter_id ?? null,
              name: row.name || "Chapter",
              orientation: row.orientation === "black" ? "black" : "white",
              initial_fen: row.initial_fen,
              eco: row.eco ?? null,
              opening: row.opening ?? null,
              pgn: row.pgn,
              root_id: "root",
              nodes,
              mainline_ply_count: stats.mainline,
              variation_count: stats.variations,
              comment_count: stats.comments,
            };
            const sid = row.study_id as string;
            const list = chaptersByStudy.get(sid) ?? [];
            list.push(ch);
            chaptersByStudy.set(sid, list);
          }
        }
      }

      // Re-read local studies AFTER the async network query so in-flight edits are never clobbered
      const localStudies = loadStoredStudies();
      mergedOverrides = mergeStudyResultMaps(mergedOverrides, loadStudyResultOverrides());

      const cloudStudies: StoredStudy[] = filterNonBlankStudies(
        cloudStudyRows.map((row) => ({
          local_id: row.lichess_study_id
            ? `lichess:${row.lichess_study_id}`
            : `cloud:${row.id}`,
          source: (row.source === "pgn" ? "pgn" : "lichess") as "lichess" | "pgn",
          lichess_study_id: row.lichess_study_id ?? null,
          name: row.name,
          author_username: row.author_username ?? null,
          relation: (row.relation === "coach" || row.relation === "other"
            ? row.relation
            : "own") as "own" | "coach" | "other",
          source_url: row.source_url ?? null,
          chapters: chaptersByStudy.get(row.id as string) ?? [],
          warnings: [],
          imported_at: row.last_synced_at || row.created_at || new Date().toISOString(),
        })),
      );

      // Merge cloud + local without losing either or dropping local result edits
      const mergedMap = new Map<string, StoredStudy>();
      for (const st of cloudStudies) {
        mergedMap.set(st.lichess_study_id || st.local_id, st);
      }
      const localOnlyToPush: StoredStudy[] = [];
      for (const st of localStudies) {
        const key = st.lichess_study_id || st.local_id;
        const cloudMatch = mergedMap.get(key);
        if (!cloudMatch) {
          mergedMap.set(key, st);
          localOnlyToPush.push(st);
          continue;
        }

        const localTs = Date.parse(st.imported_at || "") || 0;
        const cloudTs = Date.parse(cloudMatch.imported_at || "") || 0;
        const localIsNewer = localTs > cloudTs;
        let chapterChanged = false;

        const mergedChapters = cloudMatch.chapters.map((cloudCh) => {
          const localCh = st.chapters.find(
            (c) =>
              (cloudCh.lichess_chapter_id &&
                c.lichess_chapter_id === cloudCh.lichess_chapter_id) ||
              c.index === cloudCh.index,
          );
          if (!localCh) return cloudCh;

          const localRes = extractPgnResult(localCh.pgn);
          const cloudRes = extractPgnResult(cloudCh.pgn);
          const keepLocalPgn =
            localCh.pgn !== cloudCh.pgn &&
            (localIsNewer || (localRes !== "*" && cloudRes === "*"));

          if (keepLocalPgn) {
            chapterChanged = true;
            return { ...cloudCh, pgn: localCh.pgn };
          }
          return cloudCh;
        });

        const mergedStudy: StoredStudy = {
          ...cloudMatch,
          // Preserve local_id so active selection on /studies never breaks mid-session
          local_id: st.local_id || cloudMatch.local_id,
          is_repertoire:
            typeof st.is_repertoire === "boolean"
              ? st.is_repertoire
              : cloudMatch.is_repertoire,
          imported_at: localIsNewer ? st.imported_at : cloudMatch.imported_at,
          chapters: mergedChapters,
        };

        mergedMap.set(key, mergedStudy);
        if (chapterChanged) {
          studiesHydrated = true;
          localOnlyToPush.push(mergedStudy);
        }
      }

      const rawMerged = Array.from(mergedMap.values());
      const finalMerged = applyResultOverridesToStudies(rawMerged, mergedOverrides);
      studiesCount = finalMerged.length;
      if (
        studiesHydrated ||
        cloudStudies.length > 0 ||
        finalMerged.length !== localStudies.length
      ) {
        persistStoredStudies(finalMerged);
        studiesHydrated = true;
      }

      // Push any studies whose effective PGNs (after overrides) differ from cloud
      const pushedKeys = new Set(localOnlyToPush.map((s) => s.lichess_study_id || s.local_id));
      for (const st of finalMerged) {
        const key = st.lichess_study_id || st.local_id;
        if (pushedKeys.has(key)) continue;
        const cloudMatch = cloudStudies.find((c) => (c.lichess_study_id || c.local_id) === key);
        if (!cloudMatch) continue;
        const differs = st.chapters.some((ch) => {
          const cCh = cloudMatch.chapters.find(
            (x) =>
              (ch.lichess_chapter_id && x.lichess_chapter_id === ch.lichess_chapter_id) ||
              x.index === ch.index,
          );
          return cCh && cCh.pgn !== ch.pgn;
        });
        if (differs) {
          localOnlyToPush.push(st);
          pushedKeys.add(key);
        }
      }

      if (!(isCoachUser && switched)) {
        for (const st of localOnlyToPush) {
          const finalSt =
            finalMerged.find(
              (f) => (f.lichess_study_id || f.local_id) === (st.lichess_study_id || st.local_id),
            ) ?? st;
          void pushStudyToSupabase(user.id, finalSt);
        }
      }
    }
  } catch {
    // non-fatal
  }

  // 4. Snapshot merged state back into this user's durable local vault
  snapshotUserLocalState(user.id);

  // 5. Persist player games & mistakes to Supabase so consented Coaches see real DB telemetry
  if (!switched && !isCoachUser) {
    void persistPlayerTrainingTelemetryToCloud(user, { isCoach: isCoachUser });
  }

  if (otbHydrated || studiesHydrated) {
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
  }

  return { otbHydrated, studiesHydrated, studiesCount };
}

function derivePlyFromFen(fen: string, fallbackIdx: number): number {
  const parts = (fen || "").trim().split(/\s+/);
  const turn = parts[1] === "b" ? "b" : "w";
  const fullmove = Number.parseInt(parts[5] ?? "", 10);
  if (Number.isFinite(fullmove) && fullmove >= 1) {
    return Math.max(1, (fullmove - 1) * 2 + (turn === "b" ? 2 : 1));
  }
  return Math.max(1, fallbackIdx + 1);
}

function deriveMistakePhase(
  item: MistakePuzzleItem,
  ply: number,
): "opening" | "middlegame" | "endgame" {
  if (item.tacticalMotif === "opening_deviation" || ply <= 16) return "opening";
  if (ply >= 50) return "endgame";
  return "middlegame";
}

function normalizeGameResult(raw: string | null | undefined): "1-0" | "0-1" | "1/2-1/2" | "*" {
  if (raw === "1-0" || raw === "0-1" || raw === "1/2-1/2" || raw === "*") {
    return raw;
  }
  return "*";
}

/**
 * Best-effort persistence of the signed-in player's synced Lichess games, saved OTB/workbench games,
 * and Mistake Queue entries into Supabase `public.games` and `public.mistakes` so consented Coaches
 * can read real telemetry under RLS. Never throws or blocks the UI.
 */
export async function persistPlayerTrainingTelemetryToCloud(
  user: User,
  options?: { isCoach?: boolean },
): Promise<{ gamesUpserted: number; mistakesUpserted: number }> {
  if (options?.isCoach) return { gamesUpserted: 0, mistakesUpserted: 0 };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { gamesUpserted: 0, mistakesUpserted: 0 };
  }

  let gamesUpserted = 0;
  let mistakesUpserted = 0;

  try {
    const supabase = createClient();
    const sync = loadCachedLichessSync();
    const workbenchGames = loadSavedWorkbenchGames();

    const lichessRows = (sync?.recent_games ?? []).slice(0, 40).map((g) => {
      const result: "1-0" | "0-1" | "1/2-1/2" =
        g.result_for_user === "draw"
          ? "1/2-1/2"
          : (g.result_for_user === "win" && g.user_color === "white") ||
              (g.result_for_user === "loss" && g.user_color === "black")
            ? "1-0"
            : "0-1";
      return {
        user_id: user.id,
        source: "lichess" as const,
        external_id: g.id,
        canonical_hash: `lichess:${g.id}`,
        white_player: g.user_color === "white" ? sync?.username ?? "Player" : g.opponent_name,
        black_player: g.user_color === "black" ? sync?.username ?? "Player" : g.opponent_name,
        player_color: g.user_color,
        result,
        time_control: g.speed || null,
        eco_code: g.eco || null,
        opening_name: g.opening_name || null,
        pgn_text: g.pgn?.trim() || "*",
        played_at: g.created_at ? new Date(g.created_at).toISOString() : null,
      };
    });

    const otbRows = workbenchGames.slice(0, 40).map((g) => ({
      user_id: user.id,
      source: "otb_ocr" as const,
      external_id: g.id,
      canonical_hash: `otb:${g.id}`,
      white_player: g.white || null,
      black_player: g.black || null,
      player_color: "white" as const,
      result: normalizeGameResult(g.result),
      time_control: null,
      eco_code: null,
      opening_name: null,
      pgn_text: g.pgn?.trim() || "*",
      played_at: g.savedAt || null,
    }));

    const gameRows = [...lichessRows, ...otbRows];
    const gameIdByKey = new Map<string, string>();

    if (gameRows.length > 0) {
      const { data: savedGames, error: gamesErr } = await supabase
        .from("games")
        .upsert(gameRows, { onConflict: "user_id,canonical_hash" })
        .select("id, canonical_hash, external_id");
      if (!gamesErr && Array.isArray(savedGames)) {
        gamesUpserted = savedGames.length;
        for (const row of savedGames) {
          const gid = String(row.id);
          if (row.canonical_hash) gameIdByKey.set(String(row.canonical_hash), gid);
          if (row.external_id) gameIdByKey.set(String(row.external_id), gid);
        }
      }
    }

    const mistakes = getMistakeQueue({ onlyMine: true, impactGatedOnly: false }).slice(0, 100);
    if (mistakes.length === 0) {
      return { gamesUpserted, mistakesUpserted };
    }

    const resolveGameId = (item: MistakePuzzleItem): string | null => {
      if (item.sourceGame) {
        const direct =
          gameIdByKey.get(item.sourceGame) ??
          gameIdByKey.get(`lichess:${item.sourceGame}`) ??
          gameIdByKey.get(`otb:${item.sourceGame}`);
        if (direct) return direct;
      }
      for (const [extKey, gid] of gameIdByKey.entries()) {
        if (extKey && !extKey.includes(":") && item.id.includes(extKey)) {
          return gid;
        }
      }
      return null;
    };

    const needsFallbackContainer = mistakes.some((m) => !resolveGameId(m));
    let fallbackGameId: string | null = gameIdByKey.get("training:mistake_queue") ?? null;

    if (needsFallbackContainer && !fallbackGameId) {
      const { data: containerRow, error: containerErr } = await supabase
        .from("games")
        .upsert(
          {
            user_id: user.id,
            source: "pgn_import",
            external_id: "mistake_queue",
            canonical_hash: "training:mistake_queue",
            white_player: sync?.username || user.email?.split("@")[0] || "Player",
            black_player: "Training Queue",
            player_color: "white",
            result: "*",
            pgn_text: "*",
          },
          { onConflict: "user_id,canonical_hash" },
        )
        .select("id")
        .maybeSingle();
      if (!containerErr && containerRow?.id) {
        fallbackGameId = String(containerRow.id);
      }
    }

    const dedupedMistakes = new Map<
      string,
      {
        user_id: string;
        game_id: string;
        ply: number;
        fen_before: string;
        played_san: string;
        played_uci: string | null;
        best_san: string | null;
        best_uci: string | null;
        cp_loss: number | null;
        severity: "inaccuracy" | "mistake" | "blunder";
        phase: "opening" | "middlegame" | "endgame";
        tactical_motif: string | null;
        cognitive_mode: string | null;
        solved: boolean;
      }
    >();
    const usedPliesByGame = new Map<string, Set<number>>();

    for (let idx = 0; idx < mistakes.length; idx += 1) {
      const item = mistakes[idx];
      const gameId = resolveGameId(item) ?? fallbackGameId;
      if (!gameId) continue;

      let ply = derivePlyFromFen(item.fen, idx);
      const usedSet = usedPliesByGame.get(gameId) ?? new Set<number>();
      while (usedSet.has(ply)) {
        ply += 1;
      }
      usedSet.add(ply);
      usedPliesByGame.set(gameId, usedSet);

      const severity: "inaccuracy" | "mistake" | "blunder" =
        item.severity === "blunder" || item.severity === "mistake" || item.severity === "inaccuracy"
          ? item.severity
          : "mistake";

      dedupedMistakes.set(`${gameId}::${ply}`, {
        user_id: user.id,
        game_id: gameId,
        ply,
        fen_before: item.fen,
        played_san: item.playedSan || "?",
        played_uci: item.playedUci || null,
        best_san: item.bestSan || null,
        best_uci: item.acceptedUci?.[0] || null,
        cp_loss: typeof item.cpLoss === "number" ? Math.round(item.cpLoss) : null,
        severity,
        phase: deriveMistakePhase(item, ply),
        tactical_motif: item.tacticalMotif || null,
        cognitive_mode: item.cognitiveCause || null,
        solved: Boolean(item.solved),
      });
    }

    const mistakeRows = Array.from(dedupedMistakes.values());
    if (mistakeRows.length > 0) {
      const { error: mistakesErr } = await supabase
        .from("mistakes")
        .upsert(mistakeRows, { onConflict: "game_id,ply" });
      if (!mistakesErr) {
        mistakesUpserted = mistakeRows.length;
      }
    }
  } catch {
    // Graceful no-op — never block UI if offline or schema unmigrated
  }

  return { gamesUpserted, mistakesUpserted };
}

/** Replays offline-queued OTB scoresheets & studies sequentially in FIFO order on reconnect. */
export async function replayPendingCloudMutations(
  userId?: string,
): Promise<{ committed: number; remaining: number }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { committed: 0, remaining: 0 };
  }
  return flushOfflineMutationQueue(async (item: QueuedMutation) => {
    if (item.kind === "otb_game") {
      const p = item.payload as { pgn?: string };
      if (p?.pgn) {
        await apiFetch("/games/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: p.pgn }),
        });
      }
      return;
    }
    if (item.kind === "study_upsert" && userId) {
      await pushStudyToSupabase(userId, item.payload as StoredStudy);
    }
  });
}
