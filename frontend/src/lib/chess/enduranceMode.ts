import { Chess, type PieceSymbol } from "chess.js";
import type { MistakePuzzleItem } from "../training/hub.ts";
import type { LichessPuzzleEntry } from "./adaptiveMotifRamp.ts";
import { resolveSolutionSequence } from "./mistakeMove.ts";

export const ENDURANCE_METRICS_KEY = "vyuham_endurance_metrics_v1";
export const ENDURANCE_CLOCK_SECONDS = 90;
export const LATE_GAME_MOVE_THRESHOLD = 22;
export const ENDURANCE_MIN_PLIES = 4;

export type EnduranceSourceKind = "user_game" | "user_study" | "transfer_bank";
export type EnduranceSourceLabel = "Your Game" | "Your Study" | "Transfer Bank";

export interface EndurancePuzzleStep {
  ply: number;
  fenBefore: string;
  fenAfter: string;
  san: string;
  uci: string;
  side: "white" | "black";
}

export interface CctRequirement {
  checks: string[];
  captures: string[];
  checkCandidates: string[];
  captureCandidates: string[];
  threatNote: string;
}

export interface EndurancePuzzle {
  id: string;
  title: string;
  motif: string;
  moveNumber: number;
  isPostMove22: boolean;
  orientation: "white" | "black";
  startFen: string;
  steps: EndurancePuzzleStep[];
  totalPlies: number;
  cct: CctRequirement;
  source: EnduranceSourceKind;
  sourceLabel: EnduranceSourceLabel;
  rating?: number;
}

export interface EnduranceRunRecord {
  id: string;
  puzzleId: string;
  moveNumber: number;
  isPostMove22: boolean;
  totalPlies: number;
  pliesReached: number;
  solved: boolean;
  timedOut: boolean;
  calculationCutoff: boolean;
  elapsedSec: number;
  cctUnlockedSec: number | null;
  recordedAt: string;
}

export interface EnduranceMetricsSummary {
  totalRuns: number;
  solvedRuns: number;
  timeoutRuns: number;
  accuracyPct: number;
  calculationCutoffCount: number;
  calculationCutoffRatePct: number;
  postMove22Attempts: number;
  postMove22Solved: number;
  postMove22AccuracyPct: number | null;
  preMove22AccuracyPct: number | null;
  fatigueDropPct: number | null;
  avgSolveSec: number | null;
}

export interface CctEvaluationResult {
  unlocked: boolean;
  missingChecks: number;
  wrongChecks: number;
  missingCaptures: number;
  wrongCaptures: number;
  statusMessage: string;
}

function uniqueSorted(items: string[]): string[] {
  return [...new Set(items)].sort((a, b) => a.localeCompare(b));
}

function normalizeFenKey(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return parts.length >= 4 ? parts.slice(0, 4).join(" ") : fen.trim();
}

function extractMoveNumberFromFen(fen: string): number {
  const parts = fen.trim().split(/\s+/);
  const parsed = Number(parts[5] ?? "1");
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

const DECOY_PIECE_PRIORITY: Record<PieceSymbol, number> = {
  q: 0,
  r: 1,
  b: 2,
  n: 3,
  p: 4,
  k: 5,
};

export function computeCctRequirement(
  fen: string,
  threatNote: string,
): CctRequirement {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });

  const checks = uniqueSorted(
    legal
      .filter((m) => m.san.includes("+") || m.san.includes("#"))
      .map((m) => m.san),
  );
  const captures = uniqueSorted(
    legal.filter((m) => Boolean(m.captured)).map((m) => m.san),
  );

  // Add deterministic quiet non-forcing legal moves as decoys so candidate
  // chips don't simply reveal the exact solution set.
  const quietMoves = [
    ...new Map(
      legal
        .filter(
          (m) =>
            !m.san.includes("+") && !m.san.includes("#") && !m.captured,
        )
        .map((m) => [m.san, m]),
    ).values(),
  ]
    .sort((a, b) => {
      const pa = DECOY_PIECE_PRIORITY[a.piece] ?? 9;
      const pb = DECOY_PIECE_PRIORITY[b.piece] ?? 9;
      return pa - pb || a.san.localeCompare(b.san);
    })
    .map((m) => m.san);

  const checkDecoys = checks.length > 0 ? quietMoves.slice(0, 2) : [];
  const captureDecoyPool =
    quietMoves.length >= 4 ? quietMoves.slice(2, 4) : quietMoves.slice(0, 2);
  const captureDecoys = captures.length > 0 ? captureDecoyPool : [];

  return {
    checks,
    captures,
    checkCandidates: uniqueSorted([...checks, ...checkDecoys]),
    captureCandidates: uniqueSorted([...captures, ...captureDecoys]),
    threatNote,
  };
}

export function evaluateCctSelection(
  cct: CctRequirement,
  selectedChecks: string[],
  selectedCaptures: string[],
  threatScanned: boolean,
): CctEvaluationResult {
  const realChecks = new Set(cct.checks);
  const realCaptures = new Set(cct.captures);
  const selChecks = new Set(selectedChecks);
  const selCaptures = new Set(selectedCaptures);

  const missingChecks = cct.checks.filter((s) => !selChecks.has(s)).length;
  const wrongChecks = selectedChecks.filter((s) => !realChecks.has(s)).length;
  const missingCaptures = cct.captures.filter((s) => !selCaptures.has(s)).length;
  const wrongCaptures = selectedCaptures.filter((s) => !realCaptures.has(s)).length;

  const checksOk = missingChecks === 0 && wrongChecks === 0;
  const capturesOk = missingCaptures === 0 && wrongCaptures === 0;
  const unlocked = checksOk && capturesOk && threatScanned;

  let statusMessage = "CCT Unlocked — execute the forcing sequence on the board.";
  if (!unlocked) {
    const parts: string[] = [];
    if (checksOk) {
      parts.push("Checks complete");
    } else {
      if (missingChecks > 0) parts.push(`${missingChecks} check${missingChecks === 1 ? "" : "s"} left`);
      if (wrongChecks > 0) parts.push(`${wrongChecks} non-check selected`);
    }
    if (capturesOk) {
      parts.push("Captures complete");
    } else {
      if (missingCaptures > 0) parts.push(`${missingCaptures} capture${missingCaptures === 1 ? "" : "s"} left`);
      if (wrongCaptures > 0) parts.push(`${wrongCaptures} non-capture selected`);
    }
    if (!threatScanned) parts.push("confirm threat scan");
    statusMessage = `CCT Lock: ${parts.join(" · ")}.`;
  }

  return {
    unlocked,
    missingChecks,
    wrongChecks,
    missingCaptures,
    wrongCaptures,
    statusMessage,
  };
}

export function detectCalculationCutoff(input: {
  solved: boolean;
  pliesReached: number;
  timedOut: boolean;
}): boolean {
  if (input.solved) return false;
  return input.pliesReached >= 2 || input.timedOut;
}

function formatMotifLabel(raw?: string): string {
  if (!raw) return "Multi-Ply Calculation";
  return raw
    .replaceAll(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function buildEnduranceFromCandidate(params: {
  id: string;
  title: string;
  motif: string;
  startFen: string;
  orientation: "white" | "black";
  sequenceUci: readonly string[];
  threatNote: string;
  source: EnduranceSourceKind;
  sourceLabel: EnduranceSourceLabel;
  rating?: number;
  moveNumberOverride?: number;
}): EndurancePuzzle | null {
  if (params.sequenceUci.length < ENDURANCE_MIN_PLIES) return null;

  let replay: Chess;
  try {
    replay = new Chess(params.startFen);
  } catch {
    return null;
  }

  const steps: EndurancePuzzleStep[] = [];
  for (let i = 0; i < params.sequenceUci.length; i += 1) {
    const rawUci = params.sequenceUci[i];
    if (rawUci.length < 4) return null;
    const fenBefore = replay.fen();
    const side: "white" | "black" = replay.turn() === "w" ? "white" : "black";
    try {
      const mv = replay.move({
        from: rawUci.slice(0, 2),
        to: rawUci.slice(2, 4),
        promotion: rawUci.slice(4, 5) || undefined,
      });
      if (!mv) return null;
      steps.push({
        ply: i + 1,
        fenBefore,
        fenAfter: replay.fen(),
        san: mv.san,
        uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
        side,
      });
    } catch {
      return null;
    }
  }

  if (steps.length < ENDURANCE_MIN_PLIES) return null;
  const moveNumber =
    typeof params.moveNumberOverride === "number" && params.moveNumberOverride >= 1
      ? Math.floor(params.moveNumberOverride)
      : extractMoveNumberFromFen(params.startFen);

  return {
    id: params.id,
    title: params.title,
    motif: params.motif,
    moveNumber,
    isPostMove22: moveNumber >= LATE_GAME_MOVE_THRESHOLD,
    orientation: params.orientation,
    startFen: params.startFen,
    steps,
    totalPlies: steps.length,
    cct: computeCctRequirement(params.startFen, params.threatNote),
    source: params.source,
    sourceLabel: params.sourceLabel,
    ...(typeof params.rating === "number" ? { rating: params.rating } : {}),
  };
}

/**
 * Builds the 5-puzzle timed Endurance 90s set strictly with:
 *  1. Multi-ply (>=4 plies) positions from the player's own Studies and synced games.
 *  2. Rating-matched, engine-verified Lichess CC0 Transfer Bank backfill ONLY when personal < count.
 * Zero synthetic hardcoded puzzle specs.
 */
export function buildEndurancePuzzleSet(options?: {
  personalMistakes?: readonly MistakePuzzleItem[];
  transferBank?: readonly LichessPuzzleEntry[];
  targetRating?: number;
  count?: number;
}): EndurancePuzzle[] {
  const count = Math.max(1, options?.count ?? 5);
  const targetRating = options?.targetRating ?? 1500;
  const out: EndurancePuzzle[] = [];
  const seenFens = new Set<string>();

  // Priority 1: Multi-ply (>=4 plies) personal positions (unsolved first, then highest cpLoss)
  const personalSorted = [...(options?.personalMistakes ?? [])].sort((a, b) => {
    const solvedDiff = Number(a.solved) - Number(b.solved);
    if (solvedDiff !== 0) return solvedDiff;
    return (b.cpLoss ?? 0) - (a.cpLoss ?? 0);
  });

  for (const item of personalSorted) {
    if (out.length >= count) break;
    const key = normalizeFenKey(item.fen);
    if (seenFens.has(key)) continue;

    const seq = resolveSolutionSequence(item, 6, { trimToPlayerEnd: false });
    if (seq.length < ENDURANCE_MIN_PLIES) continue;

    const isStudy = item.sourceType === "study";
    const built = buildEnduranceFromCandidate({
      id: `end-personal-${item.id}`,
      title: item.opening || item.sourceGame,
      motif: formatMotifLabel(item.tacticalMotif),
      startFen: item.fen,
      orientation: item.sideToMove,
      sequenceUci: seq.map((m) => m.uci),
      threatNote:
        item.coachExplanation ||
        `Check all legal checks and captures before calculating the ${seq.length}-ply forcing line.`,
      source: isStudy ? "user_study" : "user_game",
      sourceLabel: isStudy ? "Your Study" : "Your Game",
    });
    if (!built) continue;
    seenFens.add(key);
    out.push(built);
  }

  // Priority 2: Rating-matched, engine-verified Lichess CC0 Transfer Bank backfill
  if (out.length < count && options?.transferBank?.length) {
    const sortedBank = [...options.transferBank]
      .filter((entry) => (entry.solutionUci?.length ?? 0) >= ENDURANCE_MIN_PLIES)
      .sort((a, b) => {
        const diffA = Math.abs((a.rating ?? targetRating) - targetRating);
        const diffB = Math.abs((b.rating ?? targetRating) - targetRating);
        if (diffA !== diffB) return diffA - diffB;
        return a.id.localeCompare(b.id);
      });

    for (const entry of sortedBank) {
      if (out.length >= count) break;
      const key = normalizeFenKey(entry.fen);
      if (seenFens.has(key)) continue;

      const built = buildEnduranceFromCandidate({
        id: entry.id,
        title: entry.opening || "Transfer Calculation Line",
        motif: formatMotifLabel(entry.tacticalMotif),
        startFen: entry.fen,
        orientation: entry.sideToMove,
        sequenceUci: entry.solutionUci ?? [],
        threatNote:
          `Scan every legal check and capture first (${entry.rating ?? targetRating} Elo Transfer Bank line).`,
        source: "transfer_bank",
        sourceLabel: "Transfer Bank",
        rating: entry.rating,
        moveNumberOverride: entry.moveNumber,
      });
      if (!built) continue;
      seenFens.add(key);
      out.push(built);
    }
  }

  return out;
}

export function summarizeEnduranceMetrics(
  runs: EnduranceRunRecord[],
): EnduranceMetricsSummary {
  const totalRuns = runs.length;
  if (totalRuns === 0) {
    return {
      totalRuns: 0,
      solvedRuns: 0,
      timeoutRuns: 0,
      accuracyPct: 0,
      calculationCutoffCount: 0,
      calculationCutoffRatePct: 0,
      postMove22Attempts: 0,
      postMove22Solved: 0,
      postMove22AccuracyPct: null,
      preMove22AccuracyPct: null,
      fatigueDropPct: null,
      avgSolveSec: null,
    };
  }

  const solvedRuns = runs.filter((r) => r.solved).length;
  const timeoutRuns = runs.filter((r) => r.timedOut).length;
  const calculationCutoffCount = runs.filter((r) => r.calculationCutoff).length;

  const postRuns = runs.filter((r) => r.isPostMove22);
  const preRuns = runs.filter((r) => !r.isPostMove22);
  const postMove22Solved = postRuns.filter((r) => r.solved).length;
  const preSolved = preRuns.filter((r) => r.solved).length;

  const postMove22AccuracyPct =
    postRuns.length > 0
      ? Math.round((postMove22Solved / postRuns.length) * 100)
      : null;
  const preMove22AccuracyPct =
    preRuns.length > 0 ? Math.round((preSolved / preRuns.length) * 100) : null;
  const fatigueDropPct =
    preMove22AccuracyPct !== null && postMove22AccuracyPct !== null
      ? preMove22AccuracyPct - postMove22AccuracyPct
      : null;

  const solvedElapsed = runs.filter((r) => r.solved).map((r) => r.elapsedSec);
  const avgSolveSec =
    solvedElapsed.length > 0
      ? Math.round(
          solvedElapsed.reduce((sum, sec) => sum + sec, 0) / solvedElapsed.length,
        )
      : null;

  return {
    totalRuns,
    solvedRuns,
    timeoutRuns,
    accuracyPct: Math.round((solvedRuns / totalRuns) * 100),
    calculationCutoffCount,
    calculationCutoffRatePct: Math.round(
      (calculationCutoffCount / totalRuns) * 100,
    ),
    postMove22Attempts: postRuns.length,
    postMove22Solved,
    postMove22AccuracyPct,
    preMove22AccuracyPct,
    fatigueDropPct,
    avgSolveSec,
  };
}

export function loadEnduranceRuns(): EnduranceRunRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ENDURANCE_METRICS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as EnduranceRunRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordEnduranceRun(
  run: EnduranceRunRecord,
): EnduranceRunRecord[] {
  const existing = loadEnduranceRuns();
  const next = [run, ...existing].slice(0, 120);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(ENDURANCE_METRICS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export function formatCountdownClock(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
