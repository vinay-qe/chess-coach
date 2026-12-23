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
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  loadOtbConfig,
  saveOtbConfig,
  type OtbRatingConfig,
} from "@/lib/training/hub";
import {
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

/** Persists OTB (CFC/FIDE) rating config to both Supabase user_metadata and public.profiles. */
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
  const fideId =
    cfg.byFederation?.FIDE?.playerId ??
    (cfg.federation === "FIDE" ? cfg.playerId : undefined) ??
    null;

  await Promise.allSettled([
    supabase.auth.updateUser({
      data: { otb_config: cfg },
    }),
    supabase.from("profiles").upsert(
      {
        user_id: user.id,
        cfc_id: cfcId,
        fide_id: fideId,
        target_rating: cfg.targetRating,
      },
      { onConflict: "user_id" },
    ),
  ]);
}

async function pushStudyToSupabase(userId: string, st: StoredStudy): Promise<void> {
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

  if (studyErr || !studyRow?.id) return;

  await supabase.from("study_chapters").delete().eq("study_id", studyRow.id);
  if (st.chapters.length > 0) {
    await supabase.from("study_chapters").insert(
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
  }
}

/** Persists a single updated study (e.g., after editing a chapter result) to Supabase when signed in. */
export async function persistStudyToCloud(st: StoredStudy): Promise<void> {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    await pushStudyToSupabase(user.id, st);
  } catch {
    // non-fatal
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
}

let inFlightSync: Promise<{
  otbHydrated: boolean;
  studiesHydrated: boolean;
  studiesCount: number;
}> | null = null;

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
  if (inFlightSync) return inFlightSync;
  inFlightSync = runSyncUserCloudState(user)
    .then((res) => {
      lastCloudSyncAt = Date.now();
      lastCloudSyncUserId = user.id;
      lastCloudSyncResult = res;
      return res;
    })
    .finally(() => {
      inFlightSync = null;
    });
  return inFlightSync;
}

async function runSyncUserCloudState(user: User): Promise<{
  otbHydrated: boolean;
  studiesHydrated: boolean;
  studiesCount: number;
}> {
  const supabase = createClient();
  let otbHydrated = false;
  let studiesHydrated = false;
  let studiesCount = loadStoredStudies().length;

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
        const { data: prof } = await supabase
          .from("profiles")
          .select("cfc_id, fide_id, target_rating")
          .eq("user_id", user.id)
          .maybeSingle();

        const fed: "CFC" | "FIDE" | null = prof?.cfc_id
          ? "CFC"
          : prof?.fide_id
            ? "FIDE"
            : null;
        const pid = prof?.cfc_id || prof?.fide_id;
        if (fed && pid) {
          try {
            const looked = await apiFetch<OtbLookupResponse>(
              `/ratings/lookup?federation=${fed}&player_id=${encodeURIComponent(pid)}`,
            );
            const best = looked.standard_rating ?? looked.quick_rating;
            const hydrated: OtbRatingConfig = {
              federation: fed,
              playerId: looked.player_id,
              playerName: looked.name,
              rating: best,
              targetRating: prof?.target_rating ?? null,
              byFederation: {
                [fed]: {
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
        }
      }
    } else if (!cloudMetaOtb) {
      void persistOtbConfigToCloud(localOtb);
    }
  } catch {
    // non-fatal
  }

  // 2. Studies & Chapters bidirectional sync
  try {
    const localStudies = loadStoredStudies();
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

      const merged = Array.from(mergedMap.values());
      studiesCount = merged.length;
      if (
        studiesHydrated ||
        cloudStudies.length > 0 ||
        merged.length !== localStudies.length
      ) {
        persistStoredStudies(merged);
        studiesHydrated = true;
      }

      for (const st of localOnlyToPush) {
        void pushStudyToSupabase(user.id, st);
      }
    }
  } catch {
    // non-fatal
  }

  // 3. Replay any offline-queued mutations in FIFO order once connected
  void replayPendingCloudMutations(user.id);

  if (otbHydrated || studiesHydrated) {
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
  }

  return { otbHydrated, studiesHydrated, studiesCount };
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
