import {
  mergeSm2StateLww,
  normalizeSm2State,
  type Sm2State,
} from "./sm2.ts";

export type GateSm2Key = "g1" | "g2" | "g3";
export type GateSm2Map = Partial<Record<GateSm2Key, Sm2State>>;

export const GATE_SM2_KEYS: readonly GateSm2Key[] = ["g1", "g2", "g3"] as const;

export interface SupabaseOpeningNodeLikeRow {
  id?: string;
  user_id?: string;
  parent_id?: string | null;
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
  gate_level?: number | null;
  gate_sm2?: unknown;
}

export interface UpsertOpeningNodePayload {
  nodeId: string;
  color: "white" | "black";
  eco: string;
  openingName: string;
  pgnLine: string;
  terminalFen: string;
  ply: number;
  lastUci?: string | null;
  locked: boolean;
  gateLevel?: 1 | 2 | 3;
  sm2: Sm2State;
  gateSm2?: GateSm2Map;
}

function hasProgress(state?: Partial<Sm2State> | null): boolean {
  if (!state) return false;
  return (state.drilledCount ?? 0) > 0 || (state.bestPct ?? 0) > 0;
}

/** Converts a Supabase `opening_nodes` base row into a normalized client `Sm2State`. */
export function rowToBaseSm2State(row: SupabaseOpeningNodeLikeRow): Sm2State {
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

/** Parses `opening_nodes.gate_sm2` JSONB safely into normalized `g1` / `g2` / `g3` entries. */
export function normalizeGateSm2Payload(raw: unknown): GateSm2Map {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: GateSm2Map = {};
  for (const key of GATE_SM2_KEYS) {
    const val = obj[key];
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    out[key] = normalizeSm2State(val as Partial<Sm2State>);
  }
  return out;
}

/** Serializes present per-gate SM-2 entries into a JSONB-safe plain object. */
export function serializeGateSm2Payload(
  gateSm2?: GateSm2Map,
): Record<string, Sm2State> {
  const out: Record<string, Sm2State> = {};
  if (!gateSm2) return out;
  for (const key of GATE_SM2_KEYS) {
    const state = gateSm2[key];
    if (!state) continue;
    out[key] = normalizeSm2State(state);
  }
  return out;
}

/**
 * Merges a Supabase `opening_nodes` row into a client progress map using LWW per key.
 *
 * Backward compatibility:
 * - Always LWW-merges base SM-2 into `progressMap[nodeKey]`.
 * - LWW-merges each present gate inside `row.gate_sm2` into `${nodeKey}::g1|g2|g3`.
 * - When a legacy base-only row has `gate_sm2` missing/`{}` (or no `g1` entry) and the
 *   remote base SM-2 has progress, inherits the merged base SM-2 into `${nodeKey}::g1`
 *   only if local `${nodeKey}::g1` has no progress yet.
 */
export function mergeRemoteOpeningNodeRow(
  progressMap: Record<string, Sm2State>,
  row: SupabaseOpeningNodeLikeRow,
): { changed: boolean; nodeKey: string | null } {
  const nodeKey = row.move_san?.trim();
  if (!nodeKey) return { changed: false, nodeKey: null };

  let changed = false;
  const remoteBase = rowToBaseSm2State(row);
  const mergedBase = mergeSm2StateLww(progressMap[nodeKey], remoteBase);
  if (mergedBase) {
    progressMap[nodeKey] = mergedBase;
    changed = true;
  }

  const remoteGates = normalizeGateSm2Payload(row.gate_sm2);
  for (const g of GATE_SM2_KEYS) {
    const remoteGate = remoteGates[g];
    if (!remoteGate) continue;
    const gateKey = `${nodeKey}::${g}`;
    if (!progressMap[gateKey] && !hasProgress(remoteGate)) continue;
    const mergedGate = mergeSm2StateLww(progressMap[gateKey], remoteGate);
    if (mergedGate) {
      progressMap[gateKey] = mergedGate;
      changed = true;
    }
  }

  // Legacy base-only row compatibility: hydrate Gate 1 when `gate_sm2.g1` is absent.
  const g1Key = `${nodeKey}::g1`;
  if (!remoteGates.g1 && hasProgress(remoteBase) && !hasProgress(progressMap[g1Key])) {
    const inherited = mergedBase ?? remoteBase;
    progressMap[g1Key] = normalizeSm2State(inherited);
    changed = true;
  }

  return { changed, nodeKey };
}

/** Builds Supabase `opening_nodes` column payload with optional Phase 4 gate columns. */
export function buildSupabaseOpeningColumns(
  userId: string,
  payload: UpsertOpeningNodePayload,
  includeGateColumns: boolean,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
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

  if (!includeGateColumns) {
    return base;
  }

  const normalizedGate =
    payload.gateLevel === 2 || payload.gateLevel === 3 ? payload.gateLevel : 1;
  return {
    ...base,
    gate_level: normalizedGate,
    gate_sm2: serializeGateSm2Payload(payload.gateSm2),
  };
}
