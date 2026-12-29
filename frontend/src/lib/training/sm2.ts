export const SM2_DEFAULT_EASE_FACTOR = 2.5;
export const SM2_MIN_EASE_FACTOR = 1.3;
export const SM2_GOLD_ACCURACY_PCT = 85;
export const MS_PER_DAY = 86_400_000;

export type Sm2Quality = 0 | 1 | 2 | 3 | 4 | 5;

export interface Sm2State {
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  dueAt: string;
  drilledCount: number;
  correctCount: number;
  bestPct: number;
  lastAccuracyPct: number;
  lastResponseMs: number | null;
  lastDrilledAt: string | null;
  updatedAt: string;
}

export interface Sm2ReviewOptions {
  avgResponseMs?: number | null;
  qualityOverride?: Sm2Quality;
  nowMs?: number;
}

export interface Sm2ReviewOutcome {
  next: Sm2State;
  quality: Sm2Quality;
  passed: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function createDefaultSm2State(nowIso?: string): Sm2State {
  const iso = nowIso ?? new Date().toISOString();
  return {
    easeFactor: SM2_DEFAULT_EASE_FACTOR,
    intervalDays: 0,
    repetitions: 0,
    dueAt: iso,
    drilledCount: 0,
    correctCount: 0,
    bestPct: 0,
    lastAccuracyPct: 0,
    lastResponseMs: null,
    lastDrilledAt: null,
    updatedAt: iso,
  };
}

/**
 * Normalizes legacy or partial SM-2 records (e.g., pre-Task 4.1A localStorage
 * `{ bestPct, drilledCount }` entries) into a valid Sm2State.
 */
export function normalizeSm2State(
  raw?: Partial<Sm2State> | null,
  fallbackIso?: string,
): Sm2State {
  const iso = fallbackIso ?? new Date().toISOString();
  if (!raw) return createDefaultSm2State(iso);
  const ef =
    typeof raw.easeFactor === "number" && Number.isFinite(raw.easeFactor)
      ? round2(Math.max(SM2_MIN_EASE_FACTOR, raw.easeFactor))
      : SM2_DEFAULT_EASE_FACTOR;
  const intervalDays =
    typeof raw.intervalDays === "number" && Number.isFinite(raw.intervalDays)
      ? Math.max(0, Math.round(raw.intervalDays))
      : 0;
  const repetitions =
    typeof raw.repetitions === "number" && Number.isFinite(raw.repetitions)
      ? Math.max(0, Math.round(raw.repetitions))
      : 0;
  const drilledCount =
    typeof raw.drilledCount === "number" && Number.isFinite(raw.drilledCount)
      ? Math.max(0, Math.round(raw.drilledCount))
      : 0;
  const correctCount =
    typeof raw.correctCount === "number" && Number.isFinite(raw.correctCount)
      ? Math.max(0, Math.round(raw.correctCount))
      : 0;
  const bestPct = clampPct(raw.bestPct ?? 0);
  const lastAccuracyPct = clampPct(raw.lastAccuracyPct ?? bestPct);
  const dueAt =
    typeof raw.dueAt === "string" && !Number.isNaN(Date.parse(raw.dueAt))
      ? raw.dueAt
      : iso;
  const lastDrilledAt =
    typeof raw.lastDrilledAt === "string" &&
    !Number.isNaN(Date.parse(raw.lastDrilledAt))
      ? raw.lastDrilledAt
      : null;
  const updatedAt =
    typeof raw.updatedAt === "string" &&
    !Number.isNaN(Date.parse(raw.updatedAt))
      ? raw.updatedAt
      : lastDrilledAt ?? iso;
  const lastResponseMs =
    typeof raw.lastResponseMs === "number" &&
    Number.isFinite(raw.lastResponseMs) &&
    raw.lastResponseMs >= 0
      ? Math.round(raw.lastResponseMs)
      : null;

  return {
    easeFactor: ef,
    intervalDays,
    repetitions,
    dueAt,
    drilledCount,
    correctCount,
    bestPct,
    lastAccuracyPct,
    lastResponseMs,
    lastDrilledAt,
    updatedAt,
  };
}

/**
 * Maps drill first-try accuracy (0–100%) and average per-ply recall latency (ms)
 * to a SuperMemo-2 quality score (0–5).
 * Slow recall (> 9s average per move) caps a 95%+ score at q=4 ("correct with hesitation").
 */
export function accuracyToSm2Quality(
  accuracyPct: number,
  avgResponseMs?: number | null,
): Sm2Quality {
  const pct = clampPct(accuracyPct);
  if (pct >= 95) {
    if (
      typeof avgResponseMs === "number" &&
      Number.isFinite(avgResponseMs) &&
      avgResponseMs > 9000
    ) {
      return 4;
    }
    return 5;
  }
  if (pct >= SM2_GOLD_ACCURACY_PCT) return 4;
  if (pct >= 70) return 3;
  if (pct >= 50) return 2;
  if (pct >= 25) return 1;
  return 0;
}

/**
 * Pure SuperMemo-2 scheduler.
 * Invariants:
 *  - easeFactor never drops below 1.30
 *  - q < 3 resets repetitions to 0 and schedules interval = 1 day
 *  - q >= 3 schedules 1d -> 6d -> round(prevInterval * EF')
 */
export function computeSm2Review(
  prev: Partial<Sm2State> | null | undefined,
  accuracyPct: number,
  options?: Sm2ReviewOptions,
): Sm2ReviewOutcome {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const base = normalizeSm2State(prev, nowIso);
  const roundedAccuracy = clampPct(accuracyPct);
  const avgResponseMs =
    typeof options?.avgResponseMs === "number" &&
    Number.isFinite(options.avgResponseMs) &&
    options.avgResponseMs >= 0
      ? Math.round(options.avgResponseMs)
      : null;

  const quality: Sm2Quality =
    options?.qualityOverride ??
    accuracyToSm2Quality(roundedAccuracy, avgResponseMs);
  const passed = quality >= 3;

  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  const easeFactor = round2(
    Math.max(SM2_MIN_EASE_FACTOR, base.easeFactor + delta),
  );

  let repetitions: number;
  let intervalDays: number;

  if (!passed) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    repetitions = base.repetitions + 1;
    if (base.repetitions === 0) {
      intervalDays = 1;
    } else if (base.repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(
        1,
        Math.round(Math.max(1, base.intervalDays) * easeFactor),
      );
    }
  }

  const dueAt = new Date(nowMs + intervalDays * MS_PER_DAY).toISOString();

  return {
    quality,
    passed,
    next: {
      easeFactor,
      intervalDays,
      repetitions,
      dueAt,
      drilledCount: base.drilledCount + 1,
      correctCount: base.correctCount + (passed ? 1 : 0),
      bestPct: Math.max(base.bestPct, roundedAccuracy),
      lastAccuracyPct: roundedAccuracy,
      lastResponseMs: avgResponseMs,
      lastDrilledAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

export function isNodeDue(
  state: Pick<Sm2State, "dueAt" | "drilledCount">,
  nowMs: number = Date.now(),
): boolean {
  if (state.drilledCount <= 0) return true;
  const dueMs = Date.parse(state.dueAt);
  if (Number.isNaN(dueMs)) return true;
  return dueMs <= nowMs;
}

export function formatDueLabel(
  state: Pick<Sm2State, "dueAt" | "drilledCount" | "intervalDays">,
  nowMs: number = Date.now(),
): { label: string; isDue: boolean } {
  if (state.drilledCount <= 0) {
    return { label: "Unstarted", isDue: true };
  }
  const dueMs = Date.parse(state.dueAt);
  if (Number.isNaN(dueMs) || dueMs <= nowMs) {
    return { label: "Due now", isDue: true };
  }
  const diffMs = dueMs - nowMs;
  const hours = Math.ceil(diffMs / 3_600_000);
  if (hours < 24) {
    return { label: `Due in ${hours}h`, isDue: false };
  }
  const days = Math.max(1, Math.round(diffMs / MS_PER_DAY));
  return { label: `Due in ${days}d`, isDue: false };
}

/**
 * Last-Write-Wins (LWW) conflict resolver for merging local IndexedDB SM-2 state
 * with cloud Supabase `opening_nodes` rows. Always preserves peak `bestPct`.
 */
export function mergeSm2StateLww(
  local: Sm2State | null | undefined,
  remote: Sm2State | null | undefined,
): Sm2State | null {
  if (!local && !remote) return null;
  if (!local) return remote ? normalizeSm2State(remote) : null;
  if (!remote) return normalizeSm2State(local);

  const l = normalizeSm2State(local);
  const r = normalizeSm2State(remote);
  const lProgressed = l.drilledCount > 0 || l.bestPct > 0;
  const rProgressed = r.drilledCount > 0 || r.bestPct > 0;
  const lTs = Date.parse(l.updatedAt) || 0;
  const rTs = Date.parse(r.updatedAt) || 0;

  let winner: Sm2State;
  if (lProgressed && !rProgressed) {
    winner = l;
  } else if (rProgressed && !lProgressed) {
    winner = r;
  } else if (lTs > rTs) {
    winner = l;
  } else if (rTs > lTs) {
    winner = r;
  } else {
    winner = l.drilledCount >= r.drilledCount ? l : r;
  }

  return {
    ...winner,
    bestPct: Math.max(l.bestPct, r.bestPct),
    drilledCount: Math.max(l.drilledCount, r.drilledCount),
    correctCount: Math.max(l.correctCount, r.correctCount),
  };
}
