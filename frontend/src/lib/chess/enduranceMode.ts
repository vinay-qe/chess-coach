import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

export const ENDURANCE_METRICS_KEY = "vyuham_endurance_metrics_v1";
export const ENDURANCE_CLOCK_SECONDS = 90;
export const LATE_GAME_MOVE_THRESHOLD = 22;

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

interface PiecePlacement {
  sq: Square;
  type: PieceSymbol;
  color: Color;
}

interface EndurancePuzzleSpec {
  id: string;
  title: string;
  motif: string;
  moveNumber: number;
  orientation: "white" | "black";
  pieces: PiecePlacement[];
  lineSans: string[];
  threatNote: string;
}

const p = (sq: Square, type: PieceSymbol, color: Color): PiecePlacement => ({
  sq,
  type,
  color,
});

const ENDURANCE_PUZZLE_SPECS: EndurancePuzzleSpec[] = [
  {
    id: "backrank-m25",
    title: "Back-Rank Deflection Mate",
    motif: "Deflection & Back Rank",
    moveNumber: 25,
    orientation: "white",
    pieces: [
      p("g1", "k", "w"), p("f2", "p", "w"), p("g2", "p", "w"), p("h2", "p", "w"),
      p("d1", "r", "w"), p("d4", "q", "w"), p("a3", "b", "w"),
      p("g8", "k", "b"), p("f7", "p", "b"), p("g7", "p", "b"), p("h7", "p", "b"),
      p("d8", "r", "b"), p("a8", "r", "b"), p("e7", "q", "b"),
    ],
    lineSans: ["Qxd8+", "Rxd8", "Rxd8+", "Qf8", "Rxf8#"],
    threatNote: "Black's back rank is guarded by doubled rooks while the a3 bishop controls f8.",
  },
  {
    id: "anastasia-m24",
    title: "Anastasia's Mate Sacrifice",
    motif: "King Hunt & Rook Lift",
    moveNumber: 24,
    orientation: "white",
    pieces: [
      p("g1", "k", "w"), p("f2", "p", "w"), p("g2", "p", "w"), p("h2", "p", "w"),
      p("e3", "r", "w"), p("h5", "q", "w"), p("c6", "n", "w"),
      p("g8", "k", "b"), p("f7", "p", "b"), p("g7", "p", "b"), p("h7", "p", "b"),
      p("a8", "r", "b"), p("d7", "q", "b"), p("e6", "p", "b"),
    ],
    lineSans: ["Ne7+", "Kh8", "Qxh7+", "Kxh7", "Rh3#"],
    threatNote: "The e3 rook can swing to the h-file once the h7 shield is removed.",
  },
  {
    id: "black-anastasia-m27",
    title: "Counter-Attacking h-File Mate",
    motif: "Queen Sacrifice & Rook Swing",
    moveNumber: 27,
    orientation: "black",
    pieces: [
      p("g1", "k", "w"), p("f2", "p", "w"), p("g2", "p", "w"), p("h2", "p", "w"),
      p("a1", "r", "w"), p("d2", "q", "w"), p("e3", "p", "w"),
      p("g8", "k", "b"), p("f7", "p", "b"), p("g7", "p", "b"), p("h7", "p", "b"),
      p("e6", "r", "b"), p("h4", "q", "b"), p("c3", "n", "b"),
    ],
    lineSans: ["Ne2+", "Kh1", "Qxh2+", "Kxh2", "Rh6#"],
    threatNote: "Check the White king's flight squares if a knight jumps to e2 first.",
  },
  {
    id: "smothered-m28",
    title: "Philidor Smothered Mate",
    motif: "Smothered Mate",
    moveNumber: 28,
    orientation: "white",
    pieces: [
      p("g1", "k", "w"), p("f2", "p", "w"), p("g2", "p", "w"), p("h2", "p", "w"),
      p("b3", "q", "w"), p("f7", "n", "w"),
      p("g8", "k", "b"), p("f8", "r", "b"), p("g7", "p", "b"), p("h7", "p", "b"),
      p("c5", "q", "b"), p("a7", "p", "b"),
    ],
    lineSans: ["Nh6+", "Kh8", "Qg8+", "Rxg8", "Nf7#"],
    threatNote: "The Black king is boxed in along the 8th rank; look for discovered checks and deflection.",
  },
  {
    id: "rook-lift-m16",
    title: "Diagonal Support Rook Mate",
    motif: "Deflection & Mate Net",
    moveNumber: 16,
    orientation: "white",
    pieces: [
      p("g1", "k", "w"), p("f2", "p", "w"), p("g2", "p", "w"), p("h2", "p", "w"),
      p("d3", "r", "w"), p("h5", "q", "w"), p("b2", "b", "w"),
      p("g8", "k", "b"), p("f7", "p", "b"), p("h7", "p", "b"),
      p("f8", "b", "b"), p("a8", "r", "b"), p("c7", "q", "b"),
    ],
    lineSans: ["Qxh7+", "Kxh7", "Rh3+", "Kg8", "Rh8#"],
    threatNote: "The b2 bishop rakes g7 and h8 — Black's own f8 bishop blocks the king's escape.",
  },
];

function uniqueSorted(items: string[]): string[] {
  return [...new Set(items)].sort((a, b) => a.localeCompare(b));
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
  const quietMoves = [...new Map(
    legal
      .filter(
        (m) =>
          !m.san.includes("+") && !m.san.includes("#") && !m.captured,
      )
      .map((m) => [m.san, m]),
  ).values()]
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

export function buildEndurancePuzzles(): EndurancePuzzle[] {
  const puzzles: EndurancePuzzle[] = [];

  for (const spec of ENDURANCE_PUZZLE_SPECS) {
    const builder = new Chess();
    builder.clear();
    for (const piece of spec.pieces) {
      builder.put({ type: piece.type, color: piece.color }, piece.sq);
    }
    const placement = builder.fen().split(" ")[0];
    const turnToken = spec.orientation === "white" ? "w" : "b";
    const startFen = [placement, turnToken, "-", "-", "0", String(spec.moveNumber)].join(" ");

    const replay = new Chess(startFen);
    const steps: EndurancePuzzleStep[] = [];
    spec.lineSans.forEach((san, idx) => {
      const fenBefore = replay.fen();
      const side: "white" | "black" = replay.turn() === "w" ? "white" : "black";
      const mv = replay.move(san);
      if (!mv) {
        throw new Error(`Invalid endurance move ${san} in puzzle ${spec.id}`);
      }
      steps.push({
        ply: idx + 1,
        fenBefore,
        fenAfter: replay.fen(),
        san: mv.san,
        uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
        side,
      });
    });

    puzzles.push({
      id: spec.id,
      title: spec.title,
      motif: spec.motif,
      moveNumber: spec.moveNumber,
      isPostMove22: spec.moveNumber >= LATE_GAME_MOVE_THRESHOLD,
      orientation: spec.orientation,
      startFen,
      steps,
      totalPlies: steps.length,
      cct: computeCctRequirement(startFen, spec.threatNote),
    });
  }

  return puzzles;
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
