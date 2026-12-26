import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

export const VISION_LAB_STORAGE_KEY = "vyuham_vision_lab_v1";
export const VISION_LAB_EVENT = "vyuham:vision-updated";

export interface CoordinateTarget {
  square: Square;
  color: "light" | "dark";
  isCenter: boolean;
  fileIndex: number;
  rankIndex: number;
  bitboardMask?: string;
}

export interface BatteryRay {
  orig: Square;
  dest: Square;
  brush: "green" | "yellow" | "red";
  label: string;
}

export interface LoosePieceSweepDrill {
  id: string;
  title: string;
  orientation: "white" | "black";
  fen: string;
  prompt: string;
  looseSquares: Square[];
  batteryRays: BatteryRay[];
  explanation: string;
}

export interface WhatChangedDrill {
  id: string;
  title: string;
  orientation: "white" | "black";
  prevFen: string;
  afterFen: string;
  lastMove: [Square, Square];
  lastMoveSan: string;
  prompt: string;
  options: Array<{ id: string; label: string; feedback: string }>;
  correctOptionId: string;
  explanation: string;
}

export interface CoverAndMoveDrill {
  id: string;
  title: string;
  orientation: "white" | "black";
  fen: string;
  revealMoveSan: string;
  studyPrompt: string;
  question: string;
  options: Array<{ id: string; label: string; feedback: string }>;
  correctOptionId: string;
}

export interface VisionLabStats {
  bestSprintScore: number;
  bestSprintAccuracyPct: number;
  sprintsCompleted: number;
  sweepsCompleted: number;
  sweepCorrectSquares: number;
  sweepTotalSquares: number;
  whatChangedPassed: number;
  whatChangedAttempts: number;
  visualizationPassed: number;
  visualizationAttempts: number;
  updatedAt: string | null;
}

function replayPosition(moves: string[]): {
  prevFen: string;
  afterFen: string;
  lastMove: [Square, Square];
  lastMoveSan: string;
} {
  const chess = new Chess();
  let prevFen = chess.fen();
  let lastMove: [Square, Square] = ["e2", "e4"];
  let lastMoveSan = "";
  for (const san of moves) {
    prevFen = chess.fen();
    const moved = chess.move(san);
    if (!moved) {
      throw new Error(`Invalid visionLab setup move: ${san}`);
    }
    lastMove = [moved.from as Square, moved.to as Square];
    lastMoveSan = moved.san;
  }
  return { prevFen, afterFen: chess.fen(), lastMove, lastMoveSan };
}

function buildCustomFen(
  pieces: Array<{ square: Square; type: PieceSymbol; color: Color }>,
  turn: Color,
): string {
  const chess = new Chess();
  chess.clear();
  for (const p of pieces) {
    chess.put({ type: p.type, color: p.color }, p.square);
  }
  const parts = chess.fen().split(" ");
  parts[1] = turn;
  parts[2] = "-";
  parts[3] = "-";
  parts[4] = "0";
  parts[5] = "1";
  return new Chess(parts.join(" ")).fen();
}

export function isLightSquare(square: Square): boolean {
  const fileIdx = square.charCodeAt(0) - 97; // a=0..h=7
  const rankIdx = Number(square[1]) - 1; // 1=0..8=7
  // a1 (0,0) is dark (even sum -> dark, odd sum -> light)
  return (fileIdx + rankIdx) % 2 === 1;
}

export function generateLocalCoordinateSprint(
  count = 30,
  seed?: number,
): CoordinateTarget[] {
  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const ranks = ["1", "2", "3", "4", "5", "6", "7", "8"];
  const allSquares: Square[] = [];
  for (const f of files) {
    for (const r of ranks) {
      allSquares.push(`${f}${r}` as Square);
    }
  }

  let state = typeof seed === "number" ? Math.abs(Math.floor(seed)) || 1 : null;
  const nextRand = () => {
    if (state === null) return Math.random();
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };

  const out: CoordinateTarget[] = [];
  let prev: Square | null = null;
  for (let i = 0; i < count; i += 1) {
    const pool: Square[] = prev ? allSquares.filter((s) => s !== prev) : allSquares;
    const sq: Square = pool[Math.floor(nextRand() * pool.length)] ?? allSquares[0];
    prev = sq;
    const fileIndex = sq.charCodeAt(0) - 97;
    const rankIndex = Number(sq[1]) - 1;
    out.push({
      square: sq,
      color: isLightSquare(sq) ? "light" : "dark",
      isCenter: (sq === "d4" || sq === "e4" || sq === "d5" || sq === "e5"),
      fileIndex,
      rankIndex,
    });
  }
  return out;
}

export async function fetchCoordinateSprintTargets(
  count = 30,
): Promise<{ targets: CoordinateTarget[]; source: "backend" | "local" }> {
  const apiBase =
    typeof process !== "undefined" ? process.env?.NEXT_PUBLIC_API_URL ?? "" : "";
  if (apiBase && typeof fetch === "function") {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const resp = await fetch(
        `${apiBase.replace(/\/$/, "")}/api/v1/vision/coordinate-sprint?count=${count}`,
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (resp.ok) {
        const json = (await resp.json()) as {
          targets?: Array<{
            square: string;
            color: "light" | "dark";
            is_center: boolean;
            file_index: number;
            rank_index: number;
            bitboard_mask?: string;
          }>;
        };
        if (Array.isArray(json.targets) && json.targets.length > 0) {
          return {
            source: "backend",
            targets: json.targets.map((t) => ({
              square: t.square as Square,
              color: t.color,
              isCenter: t.is_center,
              fileIndex: t.file_index,
              rankIndex: t.rank_index,
              bitboardMask: t.bitboard_mask,
            })),
          };
        }
      }
    } catch {
      // Fallback transparently to local generator
    }
  }
  return { targets: generateLocalCoordinateSprint(count), source: "local" };
}

/** Detect non-pawn undefended (0 defenders) or overloaded (attackers > defenders) pieces. */
export function computeLooseSquares(fen: string): Square[] {
  const chess = new Chess(fen);
  const board = chess.board();
  const loose: Square[] = [];
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece || piece.type === "k" || piece.type === "p") continue;
      const sq = `${"abcdefgh"[c]}${8 - r}` as Square;
      const enemy: Color = piece.color === "w" ? "b" : "w";
      const attackers = chess.attackers(sq, enemy).length;
      const defenders = chess.attackers(sq, piece.color).length;
      if (defenders === 0 || attackers > defenders) {
        loose.push(sq);
      }
    }
  }
  return loose;
}

let cachedSweeps: LoosePieceSweepDrill[] | null = null;

export function buildLoosePieceSweepDrills(): LoosePieceSweepDrill[] {
  if (cachedSweeps) return cachedSweeps;

  const s1Fen = buildCustomFen(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "d1", type: "q", color: "w" },
      { square: "e1", type: "r", color: "w" },
      { square: "c4", type: "b", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "d8", type: "r", color: "b" },
      { square: "b4", type: "b", color: "b" },
      { square: "e4", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "w",
  );

  const s2Fen = buildCustomFen(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "a1", type: "r", color: "w" },
      { square: "a4", type: "r", color: "w" },
      { square: "c3", type: "n", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "f8", type: "r", color: "b" },
      { square: "a7", type: "b", color: "b" },
      { square: "d6", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "w",
  );

  const s3Fen = buildCustomFen(
    [
      { square: "e1", type: "k", color: "w" },
      { square: "h5", type: "q", color: "w" },
      { square: "c4", type: "b", color: "w" },
      { square: "g1", type: "n", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "c6", type: "n", color: "b" },
      { square: "b7", type: "b", color: "b" },
      { square: "f6", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "e5", type: "p", color: "b" },
    ],
    "w",
  );

  cachedSweeps = [
    {
      id: "sweep-center-loose",
      title: "Center Tension & Undefended Pieces",
      orientation: "white",
      fen: s1Fen,
      prompt: "Click every undefended or overloaded piece (non-pawn) on the board.",
      looseSquares: computeLooseSquares(s1Fen),
      batteryRays: [
        { orig: "e1", dest: "e4", brush: "green", label: "e-file ray hitting e4 knight" },
        { orig: "d1", dest: "d8", brush: "yellow", label: "d-file pressure" },
        { orig: "c4", dest: "f7", brush: "red", label: "a2-g8 diagonal targeting f7" },
      ],
      explanation: "Scanning every piece with 0 defenders immediately reveals tactical targets on open files.",
    },
    {
      id: "sweep-a-file-battery",
      title: "Doubled Rook Battery Sweep",
      orientation: "white",
      fen: s2Fen,
      prompt: "Find every undefended piece before checking the a-file battery ray.",
      looseSquares: computeLooseSquares(s2Fen),
      batteryRays: [
        { orig: "a1", dest: "a7", brush: "green", label: "Doubled rook battery targeting a7" },
      ],
      explanation: "Doubled rooks on an open file amplify threats against any undefended bishop or pawn at the top of the ray.",
    },
    {
      id: "sweep-diagonal-targets",
      title: "Opening Diagonal Threats",
      orientation: "white",
      fen: s3Fen,
      prompt: "Identify all undefended pieces across both sides right now.",
      looseSquares: computeLooseSquares(s3Fen),
      batteryRays: [
        { orig: "h5", dest: "f7", brush: "red", label: "Queen eyes f7 & e5" },
        { orig: "c4", dest: "f7", brush: "yellow", label: "Bishop battery on f7" },
      ],
      explanation: "Counting attackers vs. defenders exposes undefended pieces before you commit to a tactic.",
    },
  ];

  return cachedSweeps;
}

let cachedWhatChanged: WhatChangedDrill[] | null = null;

export function buildWhatChangedDrills(): WhatChangedDrill[] {
  if (cachedWhatChanged) return cachedWhatChanged;

  const w1 = replayPosition(["e4", "e5", "Nf3", "Nc6", "Bc4", "f6"]);
  const w2 = replayPosition(["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5", "Be3", "Nxd4", "Bxd4", "b6"]);
  const w3 = replayPosition(["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Nbd7", "cxd5", "exd5", "Nxd5"]);

  cachedWhatChanged = [
    {
      id: "wc-f6-diagonal",
      title: "Weakened King Diagonal",
      orientation: "white",
      prevFen: w1.prevFen,
      afterFen: w1.afterFen,
      lastMove: w1.lastMove,
      lastMoveSan: w1.lastMoveSan,
      prompt: "Black just played 3...f6. What critical line opened up?",
      options: [
        {
          id: "a",
          label: "The h5-e8 diagonal to Black's king opened up, weakening g6 and e5.",
          feedback: "Exact! f6 exposes the king diagonal—making Nxe5 tactical shots extremely dangerous.",
        },
        {
          id: "b",
          label: "The a-file opened up for Black's rook.",
          feedback: "Nothing changed on the a-file.",
        },
        {
          id: "c",
          label: "Black's bishop on c8 gained a pin on White's king.",
          feedback: "White's king is still safely blocked on e1.",
        },
      ],
      correctOptionId: "a",
      explanation: "Moving the f-pawn early strips diagonal cover from the uncastled king.",
    },
    {
      id: "wc-b6-hanging",
      title: "Loose Bishop on c5",
      orientation: "white",
      prevFen: w2.prevFen,
      afterFen: w2.afterFen,
      lastMove: w2.lastMove,
      lastMoveSan: w2.lastMoveSan,
      prompt: "Black just played 6...b6. What tactical question should your CCT check flag?",
      options: [
        {
          id: "a",
          label: "Is Black's g7 pawn hanging right now if I trade or capture on c5?",
          feedback: "Yes! Notice Bxg7? Or Bxc5 bxc5 hits the weak structure—checking the undefended c5 bishop is top priority.",
        },
        {
          id: "b",
          label: "Does 6...b6 threaten back-rank checkmate?",
          feedback: "Not yet—both kings still have full piece shields.",
        },
        {
          id: "c",
          label: "Did 6...b6 trap White's queen on d1?",
          feedback: "White's queen is completely safe on d1.",
        },
      ],
      correctOptionId: "a",
      explanation: "After ...b6, inspect the newly opened a8-h1 diagonal AND whether c5 is overloaded against g7/h8.",
    },
    {
      id: "wc-nxd5-pin",
      title: "Classic Elephant Trap Pin",
      orientation: "black",
      prevFen: w3.prevFen,
      afterFen: w3.afterFen,
      lastMove: w3.lastMove,
      lastMoveSan: w3.lastMoveSan,
      prompt: "White just grabbed a pawn with 6. Nxd5. What tactical motif just became available?",
      options: [
        {
          id: "a",
          label: "The d8 queen is blocked, so I should resign immediately.",
          feedback: "Never resign early—look at the pinned knight on f6 and ...Bb4+!",
        },
        {
          id: "b",
          label: "Although f6 looks pinned to the d8 queen, ...Nxd5 Bxd8 allows the intermezzo ...Bb4+ winning the queen back!",
          feedback: "Classic QGD trap! Always check forcing checks (...Bb4+) even when a pin appears absolute.",
        },
        {
          id: "c",
          label: "White now threatens Qxe8#.",
          feedback: "Queens cannot jump through pawns.",
        },
      ],
      correctOptionId: "b",
      explanation: "Forcing intermezzo checks like ...Bb4+ break apparent pins and win material.",
    },
  ];

  return cachedWhatChanged;
}

let cachedCover: CoverAndMoveDrill[] | null = null;

export function buildCoverAndMoveDrills(): CoverAndMoveDrill[] {
  if (cachedCover) return cachedCover;

  const c1 = replayPosition(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"]);
  const c2 = replayPosition(["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6"]);
  const c3 = replayPosition(["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3"]);

  cachedCover = [
    {
      id: "cov-ruy-lopez",
      title: "Ruy Lopez Visualization",
      orientation: "white",
      fen: c1.afterFen,
      revealMoveSan: "Be7",
      studyPrompt: "Memorize the active pieces on a4, b5, c6, e4, e5, and f6.",
      question: "If Black now plays 5...Be7, which central pawn becomes a primary tactical target after Re1?",
      options: [
        {
          id: "a",
          label: "Black's e5 pawn (once c6-knight is under pressure).",
          feedback: "Sharp visualization! Ruy Lopez revolves around pressure on e5 and the a4-e8 diagonal.",
        },
        {
          id: "b",
          label: "Black's h7 pawn.",
          feedback: "No pieces target h7 yet—the battle is on e5.",
        },
        {
          id: "c",
          label: "White's a2 pawn.",
          feedback: "a2 is completely safe.",
        },
      ],
      correctOptionId: "a",
    },
    {
      id: "cov-scholars-mate",
      title: "Mate Square Visualization",
      orientation: "white",
      fen: c2.afterFen,
      revealMoveSan: "Qxf7#",
      studyPrompt: "Memorize the Queen on h5, Bishop on c4, and Black's f7 pawn.",
      question: "With the board covered, what square delivers immediate checkmate for White?",
      options: [
        {
          id: "a",
          label: "f7 (Qxf7#)",
          feedback: "Crisp! Both Qh5 and Bc4 converge on f7 with zero defenders.",
        },
        {
          id: "b",
          label: "e5 (Qxe5+)",
          feedback: "That takes a pawn with check, missing checkmate on f7.",
        },
        {
          id: "c",
          label: "h7 (Qxh7)",
          feedback: "The Black king captures Qxh7 easily.",
        },
      ],
      correctOptionId: "a",
    },
    {
      id: "cov-sicilian-center",
      title: "Open Sicilian Square Control",
      orientation: "white",
      fen: c3.afterFen,
      revealMoveSan: "a6",
      studyPrompt: "Picture the central outpost squares after White played 5. Nc3.",
      question: "Which square does White's knight on d4 directly control inside Black's camp?",
      options: [
        {
          id: "a",
          label: "b5 and f5 (plus c6 and e6).",
          feedback: "Exact! Central knights jump forward onto b5/f5/c6/e6 outposts.",
        },
        {
          id: "b",
          label: "a8 and h8.",
          feedback: "Knights have short-range jumps from d4.",
        },
        {
          id: "c",
          label: "g8 and h7.",
          feedback: "Those squares are outside a d4 knight's reach.",
        },
      ],
      correctOptionId: "a",
    },
  ];

  return cachedCover;
}

export function createEmptyVisionLabStats(): VisionLabStats {
  return {
    bestSprintScore: 0,
    bestSprintAccuracyPct: 0,
    sprintsCompleted: 0,
    sweepsCompleted: 0,
    sweepCorrectSquares: 0,
    sweepTotalSquares: 0,
    whatChangedPassed: 0,
    whatChangedAttempts: 0,
    visualizationPassed: 0,
    visualizationAttempts: 0,
    updatedAt: null,
  };
}

export function loadVisionLabStats(): VisionLabStats {
  if (typeof window === "undefined") return createEmptyVisionLabStats();
  try {
    const raw = window.localStorage.getItem(VISION_LAB_STORAGE_KEY);
    if (!raw) return createEmptyVisionLabStats();
    const parsed = JSON.parse(raw) as Partial<VisionLabStats>;
    return {
      ...createEmptyVisionLabStats(),
      ...parsed,
    };
  } catch {
    return createEmptyVisionLabStats();
  }
}

export function saveVisionLabStats(stats: VisionLabStats): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VISION_LAB_STORAGE_KEY, JSON.stringify(stats));
    window.dispatchEvent(new CustomEvent(VISION_LAB_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function recordCoordinateSprintResult(
  score: number,
  attempts: number,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const accuracy = attempts > 0 ? Math.round((score / attempts) * 100) : 0;
  const next: VisionLabStats = {
    ...base,
    bestSprintScore: Math.max(base.bestSprintScore, score),
    bestSprintAccuracyPct:
      score >= base.bestSprintScore ? accuracy : base.bestSprintAccuracyPct,
    sprintsCompleted: base.sprintsCompleted + 1,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}

export function recordSweepResult(
  correct: number,
  total: number,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const next: VisionLabStats = {
    ...base,
    sweepsCompleted: base.sweepsCompleted + 1,
    sweepCorrectSquares: base.sweepCorrectSquares + correct,
    sweepTotalSquares: base.sweepTotalSquares + total,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}

export function recordWhatChangedResult(
  passed: boolean,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const next: VisionLabStats = {
    ...base,
    whatChangedPassed: base.whatChangedPassed + (passed ? 1 : 0),
    whatChangedAttempts: base.whatChangedAttempts + 1,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}

export function recordVisualizationResult(
  passed: boolean,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const next: VisionLabStats = {
    ...base,
    visualizationPassed: base.visualizationPassed + (passed ? 1 : 0),
    visualizationAttempts: base.visualizationAttempts + 1,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}
