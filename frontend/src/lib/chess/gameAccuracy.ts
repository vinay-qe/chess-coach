import type { EvalScore } from "@/components/board/EvalBar";

export function evalToWhiteWinPct(score: EvalScore): number {
  if (typeof score.mate === "number") {
    return score.mate > 0 ? 100 : 0;
  }
  const cp = score.cp ?? 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/**
 * Computes Lichess-style per-move accuracy (0–100) from win-probability drop.
 * Returns null when either evaluation is a rough material estimate so heuristic
 * fallback scores never contaminate game accuracy readouts.
 */
export function computeMoveAccuracy(
  before: EvalScore | undefined,
  after: EvalScore | undefined,
  moverIsWhite: boolean,
): number | null {
  if (!before || !after) return null;
  if (before.source === "estimate" || after.source === "estimate") return null;
  const beforeWin = evalToWhiteWinPct(before);
  const afterWin = evalToWhiteWinPct(after);
  const loss = Math.max(0, moverIsWhite ? beforeWin - afterWin : afterWin - beforeWin);
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

export interface SideAccuracySummary {
  acc: number | null;
  evaluatedMoves: number;
  totalMoves: number;
}

export function computeSideAccuracySummary(
  evals: Array<EvalScore | undefined>,
  startTurnIsBlack = false,
): { white: SideAccuracySummary; black: SideAccuracySummary } {
  let wSum = 0;
  let wEval = 0;
  let wTotal = 0;
  let bSum = 0;
  let bEval = 0;
  let bTotal = 0;

  for (let ply = 1; ply < evals.length; ply += 1) {
    const isWhite = startTurnIsBlack ? ply % 2 === 0 : ply % 2 === 1;
    if (isWhite) {
      wTotal += 1;
    } else {
      bTotal += 1;
    }
    const moveAcc = computeMoveAccuracy(evals[ply - 1], evals[ply], isWhite);
    if (moveAcc !== null) {
      if (isWhite) {
        wSum += moveAcc;
        wEval += 1;
      } else {
        bSum += moveAcc;
        bEval += 1;
      }
    }
  }

  return {
    white: {
      acc: wEval > 0 ? Math.round(wSum / wEval) : null,
      evaluatedMoves: wEval,
      totalMoves: wTotal,
    },
    black: {
      acc: bEval > 0 ? Math.round(bSum / bEval) : null,
      evaluatedMoves: bEval,
      totalMoves: bTotal,
    },
  };
}

export type StudioAnalysisStatus = "unanalyzed" | "analyzing" | "analyzed";

export interface PersistedGameAnalysis {
  gameKey: string;
  analyzedAt: string;
  plyCount: number;
  evalsByFen: Record<string, EvalScore>;
  bestMoveByFen?: Record<string, string>;
}

export interface StudioSideErrorStats {
  acc: number | null;
  accCount: number;
  totalMoves: number;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
  brilliants: number;
}

export interface StudioAnalysisView {
  status: StudioAnalysisStatus;
  isCached: boolean;
  whiteAccLabel: string;
  blackAccLabel: string;
  showBreakdownCounts: boolean;
  showJumpToNextError: boolean;
  showAnalyzePrimaryCta: boolean;
  progressLabel: string | null;
  progressPct: number;
  white: StudioSideErrorStats;
  black: StudioSideErrorStats;
  errorPlies: number[];
}

export const STUDIO_ANALYSIS_CACHE_KEY = "vyuham_studio_game_analysis_v1";
const MAX_PERSISTED_ANALYSES = 40;

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildCanonicalGameKey(params: {
  gameId?: string | null;
  studyId?: string | null;
  chapterIndex?: string | null;
  startFen: string;
  movesSan: string[];
}): string {
  const hash = fnv1aHex(`${params.startFen}|${params.movesSan.join(" ")}`);
  const gameId = params.gameId?.trim();
  const studyId = params.studyId?.trim();
  const prefix = gameId
    ? `game:${gameId}`
    : studyId
      ? `study:${studyId}:${params.chapterIndex?.trim() || "0"}`
      : "pos";
  return `${prefix}::${hash}`;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function getDefaultStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readAnalysisStore(storage?: StorageLike): Record<string, PersistedGameAnalysis> {
  const store = getDefaultStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(STUDIO_ANALYSIS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, PersistedGameAnalysis>;
  } catch {
    return {};
  }
}

export function loadPersistedGameAnalysis(
  gameKey: string,
  storage?: StorageLike,
): PersistedGameAnalysis | null {
  if (!gameKey) return null;
  const store = readAnalysisStore(storage);
  const record = store[gameKey];
  if (!record || typeof record !== "object" || !record.evalsByFen) return null;
  return record;
}

export function savePersistedGameAnalysis(
  record: PersistedGameAnalysis,
  storage?: StorageLike,
): void {
  const store = getDefaultStorage(storage);
  if (!store || !record.gameKey) return;
  try {
    const map = readAnalysisStore(store);
    map[record.gameKey] = record;
    const entries = Object.entries(map).sort((a, b) =>
      String(b[1]?.analyzedAt ?? "").localeCompare(String(a[1]?.analyzedAt ?? "")),
    );
    const trimmed = Object.fromEntries(entries.slice(0, MAX_PERSISTED_ANALYSES));
    store.setItem(STUDIO_ANALYSIS_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota / private-mode storage errors
  }
}

export function resolveStudioAnalysisView(params: {
  status: StudioAnalysisStatus;
  isCached: boolean;
  progress?: { done: number; total: number } | null;
  summary: {
    whiteAcc: number | null;
    blackAcc: number | null;
    white: StudioSideErrorStats;
    black: StudioSideErrorStats;
    errorPlies: number[];
  };
}): StudioAnalysisView {
  if (params.status !== "analyzed") {
    const progress = params.progress ?? null;
    const progressPct =
      params.status === "analyzing" && progress && progress.total > 0
        ? Math.min(100, Math.max(0, Math.round((progress.done / progress.total) * 100)))
        : 0;
    return {
      status: params.status,
      isCached: false,
      whiteAccLabel: "—",
      blackAccLabel: "—",
      showBreakdownCounts: false,
      showJumpToNextError: false,
      showAnalyzePrimaryCta: params.status === "unanalyzed",
      progressLabel:
        params.status === "analyzing" && progress
          ? `Analyzing ply ${progress.done}/${progress.total}…`
          : null,
      progressPct,
      white: params.summary.white,
      black: params.summary.black,
      errorPlies: [],
    };
  }

  return {
    status: "analyzed",
    isCached: params.isCached,
    whiteAccLabel:
      params.summary.whiteAcc !== null ? `${params.summary.whiteAcc}%` : "—",
    blackAccLabel:
      params.summary.blackAcc !== null ? `${params.summary.blackAcc}%` : "—",
    showBreakdownCounts: true,
    showJumpToNextError: params.summary.errorPlies.length > 0,
    showAnalyzePrimaryCta: false,
    progressLabel: null,
    progressPct: 100,
    white: params.summary.white,
    black: params.summary.black,
    errorPlies: params.summary.errorPlies,
  };
}

