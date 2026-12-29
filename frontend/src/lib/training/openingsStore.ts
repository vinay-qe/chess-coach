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
  switchActiveSessionUser,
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
import {
  buildSupabaseOpeningColumns,
  mergeRemoteOpeningNodeRow,
  type GateSm2Map,
  type SupabaseOpeningNodeLikeRow,
  type UpsertOpeningNodePayload,
} from "@/lib/training/openingGatePersistence";

interface SupabaseOpeningNodeRow extends SupabaseOpeningNodeLikeRow {
  id: string;
  user_id: string;
  parent_id: string | null;
  gate_level?: number | null;
  gate_sm2?: Record<string, unknown> | null;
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

function isMissingGateColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42703") return true;
  const msg = (error.message ?? "").toLowerCase();
  return msg.includes("gate_sm2") || msg.includes("gate_level") || msg.includes("does not exist");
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
  payload: UpsertOpeningNodePayload,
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

    const write = async (includeGateColumns: boolean) => {
      const columns = buildSupabaseOpeningColumns(userId, payload, includeGateColumns);
      if (existing?.id) {
        return supabase
          .from("opening_nodes")
          .update(columns)
          .eq("id", existing.id)
          .eq("user_id", userId);
      }
      return supabase.from("opening_nodes").insert(columns);
    };

    const primary = await write(true);
    if (!primary.error) return true;
    if (isMissingGateColumnError(primary.error)) {
      const fallback = await write(false);
      return !fallback.error;
    }
    return false;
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
  const userId = await getAuthenticatedUserId();
  if (!userId) {
    const pending = await getPendingDrillEvents();
    return {
      flushed: 0,
      pendingSyncCount: pending.length,
      cloudSynced: false,
    };
  }

  const { switched } = await switchActiveSessionUser(userId);
  if (switched) {
    return { flushed: 0, pendingSyncCount: 0, cloudSynced: true };
  }

  const pending = await getPendingDrillEvents();
  if (pending.length === 0) {
    return { flushed: 0, pendingSyncCount: 0, cloudSynced: true };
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

  const progressMap = readOpeningProgressMap();
  const syncedIds: string[] = [];
  for (const { event, eventIds } of latestByNode.values()) {
    const meta = extractLineMetadata(event.pgnLine);
    const gateSm2: GateSm2Map | undefined =
      event.gateSm2 ?? buildGateSm2Snapshot(event.nodeId, progressMap);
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
      gateLevel: event.gate ?? 1,
      sm2: event.sm2,
      gateSm2,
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
  const userId = await getAuthenticatedUserId();
  if (userId) {
    await switchActiveSessionUser(userId);
  }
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
      const baseCols =
        "id,user_id,parent_id,color,ply,move_san,move_uci,fen,eco_code,opening_name,pgn_line,locked,mastery_pct,drill_count,correct_count,ease_factor,interval_days,due_at,updated_at";
      let { data: remoteRows, error } = await supabase
        .from("opening_nodes")
        .select(`${baseCols},gate_level,gate_sm2`)
        .eq("user_id", userId)
        .is("parent_id", null);

      if (error && isMissingGateColumnError(error)) {
        const legacyRes = await supabase
          .from("opening_nodes")
          .select(baseCols)
          .eq("user_id", userId)
          .is("parent_id", null);
        remoteRows = legacyRes.data as typeof remoteRows;
        error = legacyRes.error;
      }

      if (!error && Array.isArray(remoteRows)) {
        cloudSynced = true;
        for (const row of remoteRows as SupabaseOpeningNodeRow[]) {
          const { changed, nodeKey } = mergeRemoteOpeningNodeRow(progressMap, row);
          if (changed) {
            progressChanged = true;
          }
          // Restore cloud-saved custom warm-up branches on new devices
          if (nodeKey && nodeKey.startsWith("warmup-") && row.pgn_line) {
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

  const gateLevel: 1 | 2 | 3 = refreshedNode?.gate ?? node.gate ?? 1;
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
    gate: gateLevel,
    ...(gateSm2 ? { gateSm2 } : {}),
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
      gateLevel,
      sm2: outcome.next,
      gateSm2,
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
