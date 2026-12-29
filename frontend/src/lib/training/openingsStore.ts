"use client";

import { Chess, DEFAULT_POSITION } from "chess.js";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import {
  appendDrillEvent,
  deleteOpeningRecords,
  getAllOpeningRecords,
  getOfflineCacheSummary,
  getPendingDrillEvents,
  markDrillEventsSynced,
  putOpeningRecords,
  type CachedOpeningRecord,
  type OfflineDrillEvent,
} from "@/lib/storage/offlineDb";
import {
  isLegacyUnverifiedOpeningRecord,
  type CanonicalRepertoireSource,
} from "@/lib/training/canonicalRepertoire";
import {
  getMissingExplorerMainlineEcos,
  loadOpeningMastery,
  readOpeningProgressMap,
  saveExplorerMainlineCacheEntry,
  saveWarmupLineLocal,
  writeOpeningProgressMap,
  type OpeningMasteryNode,
  type StoredOpeningProgress,
} from "@/lib/training/hub";
import { computeProgressiveGateState } from "@/lib/training/repertoireGate";
import {
  computeSm2Review,
  isNodeDue,
  mergeSm2StateLww,
  normalizeSm2State,
  type Sm2ReviewOutcome,
  type Sm2State,
} from "@/lib/training/sm2";

interface SupabaseOpeningNodeRow {
  id: string;
  user_id: string;
  parent_id: string | null;
  color: "white" | "black";
  ply: number;
  move_san: string | null;
  move_uci: string | null;
  fen: string;
  eco_code: string | null;
  opening_name: string | null;
  pgn_line: string | null;
  locked: boolean;
  mastery_pct: number;
  drill_count: number;
  correct_count: number;
  ease_factor: number;
  interval_days: number;
  due_at: string;
  updated_at: string;
}

export interface OpeningsHydrationResult {
  nodes: OpeningMasteryNode[];
  cachedCount: number;
  pendingSyncCount: number;
  cloudSynced: boolean;
}

export interface RecordDrillReviewResult {
  nodes: OpeningMasteryNode[];
  outcome: Sm2ReviewOutcome;
  syncedToCloud: boolean;
  pendingSyncCount: number;
  cachedCount: number;
}

function nodeToSm2State(node: OpeningMasteryNode): Sm2State {
  return {
    easeFactor: node.easeFactor,
    intervalDays: node.intervalDays,
    repetitions: node.repetitions,
    dueAt: node.dueAt,
    drilledCount: node.drilledCount,
    correctCount: node.correctCount,
    bestPct: node.masteryPct,
    lastAccuracyPct: node.lastAccuracyPct,
    lastResponseMs: node.lastResponseMs,
    lastDrilledAt: node.lastDrilledAt,
    updatedAt: node.updatedAt,
  };
}

function buildGateSm2Snapshot(
  nodeId: string,
  progressMap?: Record<string, StoredOpeningProgress>,
): Partial<Record<"g1" | "g2" | "g3", Sm2State>> | undefined {
  if (!progressMap) return undefined;
  const g1 = progressMap[`${nodeId}::g1`];
  const g2 = progressMap[`${nodeId}::g2`];
  const g3 = progressMap[`${nodeId}::g3`];
  if (!g1 && !g2 && !g3) return undefined;
  return {
    ...(g1 ? { g1: normalizeSm2State(g1) } : {}),
    ...(g2 ? { g2: normalizeSm2State(g2) } : {}),
    ...(g3 ? { g3: normalizeSm2State(g3) } : {}),
  };
}

function nodeToCachedRecord(
  node: OpeningMasteryNode,
  nowIso: string,
  progressMap?: Record<string, StoredOpeningProgress>,
): CachedOpeningRecord {
  const canonicalSource: CanonicalRepertoireSource =
    node.canonicalSource ??
    (node.isWarmupSaved ? "warmup" : node.studyId ? "study" : "master_mainline");
  const gateSm2 = buildGateSm2Snapshot(node.id, progressMap);
  return {
    id: node.id,
    eco: node.eco,
    name: node.name,
    color: node.color,
    gate: node.gate,
    sourceGames: node.sourceGames,
    keyLinePgn: node.keyLinePgn,
    studyId: node.studyId,
    isWarmupSaved: node.isWarmupSaved,
    canonicalSource,
    verifiedCleanGames: node.verifiedCleanGames ?? 0,
    verifiedOtbGames: node.verifiedOtbGames ?? 0,
    verifiedOnlineGames: node.verifiedOnlineGames ?? 0,
    stepComments: node.stepComments,
    stepNags: node.stepNags,
    deviationWarnings: node.deviationWarnings,
    sm2: nodeToSm2State(node),
    ...(gateSm2 ? { gateSm2 } : {}),
    cachedAt: nowIso,
  };
}

function extractLineMetadata(pgn: string): {
  terminalFen: string;
  ply: number;
  lastUci: string | null;
} {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    const hist = chess.history({ verbose: true });
    const last = hist[hist.length - 1];
    return {
      terminalFen: chess.fen(),
      ply: hist.length,
      lastUci: last ? `${last.from}${last.to}${last.promotion ?? ""}` : null,
    };
  } catch {
    return { terminalFen: DEFAULT_POSITION, ply: 0, lastUci: null };
  }
}

function rowToSm2State(row: SupabaseOpeningNodeRow): Sm2State {
  const intervalDays = Math.max(0, Math.round(Number(row.interval_days) || 0));
  const correctCount = Math.max(0, Math.round(Number(row.correct_count) || 0));
  const inferredReps =
    intervalDays >= 6 ? Math.max(2, correctCount) : intervalDays >= 1 ? 1 : 0;

  return normalizeSm2State({
    easeFactor: Number(row.ease_factor),
    intervalDays,
    repetitions: inferredReps,
    dueAt: row.due_at,
    drilledCount: Number(row.drill_count),
    correctCount,
    bestPct: Number(row.mastery_pct),
    lastAccuracyPct: Number(row.mastery_pct),
    lastResponseMs: null,
    lastDrilledAt: row.drill_count > 0 ? row.updated_at : null,
    updatedAt: row.updated_at,
  });
}

async function getAuthenticatedUserId(): Promise<string | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

async function upsertOpeningNodeToSupabase(
  userId: string,
  payload: {
    nodeId: string;
    color: "white" | "black";
    eco: string;
    openingName: string;
    pgnLine: string;
    terminalFen: string;
    ply: number;
    lastUci?: string | null;
    locked: boolean;
    sm2: Sm2State;
  },
): Promise<boolean> {
  try {
    const supabase = createClient();
    const { data: existing, error: selectErr } = await supabase
      .from("opening_nodes")
      .select("id")
      .eq("user_id", userId)
      .eq("color", payload.color)
      .is("parent_id", null)
      .eq("move_san", payload.nodeId)
      .maybeSingle();

    if (selectErr) return false;

    const columns = {
      user_id: userId,
      parent_id: null,
      color: payload.color,
      ply: payload.ply,
      move_san: payload.nodeId,
      move_uci: payload.lastUci ?? null,
      fen: payload.terminalFen,
      eco_code: payload.eco,
      opening_name: payload.openingName,
      pgn_line: payload.pgnLine,
      locked: payload.locked,
      mastery_pct: payload.sm2.bestPct,
      drill_count: payload.sm2.drilledCount,
      correct_count: payload.sm2.correctCount,
      ease_factor: payload.sm2.easeFactor,
      interval_days: payload.sm2.intervalDays,
      due_at: payload.sm2.dueAt,
    };

    if (existing?.id) {
      const { error: updateErr } = await supabase
        .from("opening_nodes")
        .update(columns)
        .eq("id", existing.id)
        .eq("user_id", userId);
      return !updateErr;
    }

    const { error: insertErr } = await supabase
      .from("opening_nodes")
      .insert(columns);
    return !insertErr;
  } catch {
    return false;
  }
}

/**
 * Replays any pending offline SM-2 drill events from IndexedDB to Supabase `opening_nodes`.
 */
export async function flushPendingOpeningSync(): Promise<{
  flushed: number;
  pendingSyncCount: number;
  cloudSynced: boolean;
}> {
  const pending = await getPendingDrillEvents();
  if (pending.length === 0) {
    return { flushed: 0, pendingSyncCount: 0, cloudSynced: true };
  }

  const userId = await getAuthenticatedUserId();
  if (!userId) {
    return {
      flushed: 0,
      pendingSyncCount: pending.length,
      cloudSynced: false,
    };
  }

  // Group by nodeId using latest event per node (LWW) while marking all covered events synced.
  const latestByNode = new Map<
    string,
    { event: OfflineDrillEvent; eventIds: string[] }
  >();
  for (const ev of pending) {
    const entry = latestByNode.get(ev.nodeId);
    if (!entry) {
      latestByNode.set(ev.nodeId, { event: ev, eventIds: [ev.eventId] });
    } else {
      entry.eventIds.push(ev.eventId);
      if (ev.completedAt >= entry.event.completedAt) {
        entry.event = ev;
      }
    }
  }

  const syncedIds: string[] = [];
  for (const { event, eventIds } of latestByNode.values()) {
    const meta = extractLineMetadata(event.pgnLine);
    const ok = await upsertOpeningNodeToSupabase(userId, {
      nodeId: event.nodeId,
      color: event.color,
      eco: event.eco,
      openingName: event.openingName,
      pgnLine: event.pgnLine,
      terminalFen: event.terminalFen || meta.terminalFen,
      ply: event.ply || meta.ply,
      lastUci: meta.lastUci,
      locked: false,
      sm2: event.sm2,
    });
    if (ok) {
      syncedIds.push(...eventIds);
    }
  }

  if (syncedIds.length > 0) {
    await markDrillEventsSynced(syncedIds);
  }

  const remaining = await getPendingDrillEvents();
  return {
    flushed: syncedIds.length,
    pendingSyncCount: remaining.length,
    cloudSynced: remaining.length === 0,
  };
}

/**
 * Hydrates opening gates from:
 *  1) localStorage (studies, synced games, OTB scoresheets, saved warm-ups)
 *  2) IndexedDB offline cache (survives offline tournament halls + partial storage eviction)
 *  3) Supabase `public.opening_nodes` (LWW merge + pending offline event flush when online)
 */
export async function hydrateOpeningsFromOfflineAndCloud(): Promise<OpeningsHydrationResult> {
  const nowIso = new Date().toISOString();
  const progressMap = readOpeningProgressMap();
  let progressChanged = false;

  // Step 1: Read IndexedDB offline cache, purge legacy raw-game-only records, and merge SM-2 state
  const rawCachedRecords = await getAllOpeningRecords();
  const legacyIds: string[] = [];
  const cachedRecords: CachedOpeningRecord[] = [];
  for (const rec of rawCachedRecords) {
    if (isLegacyUnverifiedOpeningRecord(rec)) {
      legacyIds.push(rec.id);
      continue;
    }
    cachedRecords.push(rec);
    const recHasProgress = rec.sm2.drilledCount > 0 || rec.sm2.bestPct > 0;
    if (progressMap[rec.id] || recHasProgress) {
      const merged = mergeSm2StateLww(progressMap[rec.id], rec.sm2);
      if (merged) {
        progressMap[rec.id] = merged;
        progressChanged = true;
      }
    }
    // Restore per-gate mastery so unlocked gates are never recomputed as Gate 1 from missing keys
    for (const g of ["g1", "g2", "g3"] as const) {
      const gateRec = rec.gateSm2?.[g];
      if (!gateRec) continue;
      const gateHasProgress = gateRec.drilledCount > 0 || gateRec.bestPct > 0;
      const key = `${rec.id}::${g}`;
      if (!progressMap[key] && !gateHasProgress) continue;
      const mergedGate = mergeSm2StateLww(progressMap[key], gateRec);
      if (mergedGate) {
        progressMap[key] = mergedGate;
        progressChanged = true;
      }
    }
  }
  if (legacyIds.length > 0) {
    await deleteOpeningRecords(legacyIds);
  }

  // Step 2: Best-effort Supabase cloud pull, Explorer Masters mainline seeding & pending offline flush
  let cloudSynced = false;
  const userId = await getAuthenticatedUserId();
  if (userId) {
    await flushPendingOpeningSync();

    // Enrich missing >=2-game ECOs (without a Study) via explorer.lichess.org/masters
    const missingEcos = getMissingExplorerMainlineEcos().slice(0, 4);
    for (const reqEco of missingEcos) {
      try {
        const res = await apiFetch<{
          node: {
            eco: string;
            name: string;
            color: "white" | "black";
            pgn_line: string;
            moves_san: string[];
            moves_uci: string[];
          };
          explorer_source: "masters" | "lichess_filtered";
        }>("/repertoire/mainline", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eco: reqEco.eco,
            color: reqEco.color,
            opening_name: reqEco.openingName,
            seed_moves_uci: reqEco.seedMovesUci,
            max_plies: 10,
          }),
        });
        if (res.node?.moves_san?.length >= 4) {
          saveExplorerMainlineCacheEntry({
            eco: res.node.eco,
            color: res.node.color,
            name: res.node.name,
            pgnLine: res.node.pgn_line,
            movesSan: res.node.moves_san,
            movesUci: res.node.moves_uci,
            explorerSource: res.explorer_source,
            fetchedAt: nowIso,
          });
        }
      } catch {
        // Offline or Explorer unavailable — never fall back to hardcoded or raw game moves
      }
    }

    try {
      const supabase = createClient();
      const { data: remoteRows, error } = await supabase
        .from("opening_nodes")
        .select(
          "id,user_id,parent_id,color,ply,move_san,move_uci,fen,eco_code,opening_name,pgn_line,locked,mastery_pct,drill_count,correct_count,ease_factor,interval_days,due_at,updated_at",
        )
        .eq("user_id", userId)
        .is("parent_id", null);

      if (!error && Array.isArray(remoteRows)) {
        cloudSynced = true;
        for (const row of remoteRows as SupabaseOpeningNodeRow[]) {
          const nodeKey = row.move_san?.trim();
          if (!nodeKey) continue;
          const remoteSm2 = rowToSm2State(row);
          const merged = mergeSm2StateLww(progressMap[nodeKey], remoteSm2);
          if (merged) {
            progressMap[nodeKey] = merged;
            progressChanged = true;
          }
          // Restore cloud-saved custom warm-up branches on new devices
          if (nodeKey.startsWith("warmup-") && row.pgn_line) {
            saveWarmupLineLocal({
              id: nodeKey,
              eco: row.eco_code || "WARM",
              name: row.opening_name || "Saved Warm-Up",
              color: row.color,
              keyLinePgn: row.pgn_line,
            });
          }
        }
      }
    } catch {
      // Offline or migration not applied yet — fall back silently to local + IndexedDB
    }
  }

  if (progressChanged) {
    writeOpeningProgressMap(progressMap, { silent: true });
  }

  // Step 3: Build active canonical repertoire nodes from Studies + verified Master Mainlines
  const activeNodes = loadOpeningMastery();
  const activeById = new Map(activeNodes.map((n) => [n.id, n]));

  // Restore any verified canonical IndexedDB-cached lines missing from localStorage (offline fallback)
  const nowMs = Date.now();
  for (const rec of cachedRecords) {
    if (activeById.has(rec.id) || !rec.keyLinePgn) continue;
    const sm2 = normalizeSm2State(progressMap[rec.id] ?? rec.sm2);
    const rawG1 = progressMap[`${rec.id}::g1`]
      ? normalizeSm2State(progressMap[`${rec.id}::g1`])
      : rec.gateSm2?.g1
        ? normalizeSm2State(rec.gateSm2.g1)
        : null;
    const baseHasProgress = sm2.drilledCount > 0 || sm2.bestPct > 0;
    const g1HasProgress =
      rawG1 !== null && (rawG1.drilledCount > 0 || rawG1.bestPct > 0);
    const g1Sm2 =
      rawG1 && (g1HasProgress || !baseHasProgress) ? rawG1 : sm2;
    const g2Sm2 = normalizeSm2State(
      progressMap[`${rec.id}::g2`] ?? rec.gateSm2?.g2,
    );
    const g3Sm2 = normalizeSm2State(
      progressMap[`${rec.id}::g3`] ?? rec.gateSm2?.g3,
    );
    const totalPlies = extractLineMetadata(rec.keyLinePgn).ply;
    const gateProgress = computeProgressiveGateState(totalPlies, {
      gate1Pct: g1Sm2.bestPct,
      gate2Pct: g2Sm2.bestPct,
      gate3Pct: g3Sm2.bestPct,
    });
    const verifiedCount = rec.verifiedCleanGames ?? 0;
    const canonicalSource: CanonicalRepertoireSource =
      rec.canonicalSource ??
      (rec.isWarmupSaved ? "warmup" : rec.studyId ? "study" : "master_mainline");
    const restored: OpeningMasteryNode = {
      id: rec.id,
      eco: rec.eco,
      name: rec.name,
      color: rec.color,
      gate: gateProgress.activeGate,
      gateTitle: rec.isWarmupSaved
        ? "Saved Warm-Up · Cached Offline"
        : `Verified in ${verifiedCount} OTB/Online ${verifiedCount === 1 ? "game" : "games"}`,
      masteryPct: sm2.bestPct,
      drilledCount: sm2.drilledCount,
      correctCount: sm2.correctCount,
      easeFactor: sm2.easeFactor,
      intervalDays: sm2.intervalDays,
      repetitions: sm2.repetitions,
      dueAt: sm2.dueAt,
      lastDrilledAt: sm2.lastDrilledAt,
      lastAccuracyPct: sm2.lastAccuracyPct,
      lastResponseMs: sm2.lastResponseMs,
      updatedAt: sm2.updatedAt,
      isDue: isNodeDue(sm2, nowMs),
      sourceGames: rec.sourceGames,
      locked: false,
      unlockRequirement: gateProgress.nextUnlockRequirement,
      keyLinePgn: rec.keyLinePgn,
      totalPlies,
      gateProgress,
      studyId: rec.studyId,
      isWarmupSaved: rec.isWarmupSaved,
      sourceKind: canonicalSource,
      sourceKinds: [canonicalSource],
      canonicalSource,
      verifiedCleanGames: verifiedCount,
      verifiedOtbGames: rec.verifiedOtbGames ?? 0,
      verifiedOnlineGames: rec.verifiedOnlineGames ?? 0,
      stepComments: rec.stepComments,
      stepNags: rec.stepNags,
      deviationWarnings: rec.deviationWarnings,
    };
    activeNodes.push(restored);
    activeById.set(restored.id, restored);
  }

  // Step 4: Persist full canonical repertoire snapshot into IndexedDB for offline hall use
  await putOpeningRecords(
    activeNodes.map((n) => nodeToCachedRecord(n, nowIso, progressMap)),
  );

  const summary = await getOfflineCacheSummary();
  return {
    nodes: activeNodes,
    cachedCount: Math.max(summary.openingCount, activeNodes.length),
    pendingSyncCount: summary.pendingSyncCount,
    cloudSynced,
  };
}

/**
 * Persists a completed SM-2 opening drill (normal gate OR `?eco=&moves=` warm-up):
 *  - Updates localStorage SM-2 progress + dispatches OPENINGS_EVENT
 *  - Updates IndexedDB opening cache + appends to offline `drill_events` log
 *  - Best-effort syncs to Supabase `public.opening_nodes` (queues if offline)
 */
export async function recordOpeningDrillReview(params: {
  node: {
    id: string;
    eco: string;
    name: string;
    color: "white" | "black";
    gate?: 1 | 2 | 3;
    sourceGames?: number;
    keyLinePgn: string;
    studyId?: string;
    isWarmupSaved?: boolean;
    canonicalSource?: CanonicalRepertoireSource;
    verifiedCleanGames?: number;
    stepComments?: Record<number, string>;
    stepNags?: Record<number, string>;
    deviationWarnings?: Record<number, Record<string, string>>;
    locked?: boolean;
  };
  accuracyPct: number;
  avgResponseMs?: number | null;
}): Promise<RecordDrillReviewResult> {
  const { node, accuracyPct, avgResponseMs } = params;
  const map = readOpeningProgressMap();
  const outcome = computeSm2Review(map[node.id], accuracyPct, {
    avgResponseMs,
  });

  map[node.id] = outcome.next;
  writeOpeningProgressMap(map);

  const nodes = loadOpeningMastery();
  const refreshedNode = nodes.find((n) => n.id === node.id);
  const nowIso = outcome.next.updatedAt;
  const meta = extractLineMetadata(node.keyLinePgn);
  const canonicalSource: CanonicalRepertoireSource =
    node.canonicalSource ??
    (node.isWarmupSaved ? "warmup" : node.studyId ? "study" : "master_mainline");
  const gateSm2 = buildGateSm2Snapshot(node.id, map);

  // Cache updated node in IndexedDB
  await putOpeningRecords([
    {
      id: node.id,
      eco: node.eco,
      name: node.name,
      color: node.color,
      gate: refreshedNode?.gate ?? node.gate ?? 1,
      sourceGames: node.sourceGames ?? 1,
      keyLinePgn: refreshedNode?.fullLinePgn ?? node.keyLinePgn,
      studyId: node.studyId,
      isWarmupSaved: node.isWarmupSaved,
      canonicalSource,
      verifiedCleanGames:
        refreshedNode?.verifiedCleanGames ?? node.verifiedCleanGames ?? 0,
      stepComments: node.stepComments,
      stepNags: node.stepNags,
      deviationWarnings: node.deviationWarnings,
      sm2: outcome.next,
      ...(gateSm2 ? { gateSm2 } : {}),
      cachedAt: nowIso,
    },
  ]);

  const eventId = `drill-${node.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const drillEvent: OfflineDrillEvent = {
    eventId,
    nodeId: node.id,
    eco: node.eco,
    openingName: node.name,
    color: node.color,
    pgnLine: node.keyLinePgn,
    terminalFen: meta.terminalFen,
    ply: meta.ply,
    accuracyPct: outcome.next.lastAccuracyPct,
    quality: outcome.quality,
    sm2: outcome.next,
    completedAt: nowIso,
    synced: 0,
  };
  await appendDrillEvent(drillEvent);

  let syncedToCloud = false;
  const userId = await getAuthenticatedUserId();
  if (userId) {
    syncedToCloud = await upsertOpeningNodeToSupabase(userId, {
      nodeId: node.id,
      color: node.color,
      eco: node.eco,
      openingName: node.name,
      pgnLine: node.keyLinePgn,
      terminalFen: meta.terminalFen,
      ply: meta.ply,
      lastUci: meta.lastUci,
      locked: Boolean(node.locked),
      sm2: outcome.next,
    });
    if (syncedToCloud) {
      await markDrillEventsSynced([eventId]);
    }
  }

  const summary = await getOfflineCacheSummary();

  return {
    nodes,
    outcome,
    syncedToCloud,
    pendingSyncCount: summary.pendingSyncCount,
    cachedCount: Math.max(summary.openingCount, nodes.length),
  };
}
