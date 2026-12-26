import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

export const ENDGAME_LAB_STORAGE_KEY = "vyuham_endgame_lab_v1";
export const ENDGAME_LAB_EVENT = "vyuham:endgame-updated";

export type EndgameModuleId =
  | "lucena"
  | "philidor"
  | "kp-opposition"
  | "extra-pawn-playout";

export interface GuidedEndgameStep {
  playerSan: string;
  playerHint: string;
  opponentReplySan?: string;
  commentary: string;
}

export interface EndgameModule {
  id: EndgameModuleId;
  title: string;
  shortTitle: string;
  category: "Rook Ending" | "Pawn Ending" | "Play-Out Gate";
  mode: "guided" | "playout";
  orientation: "white" | "black";
  goalSummary: string;
  keyRule: string;
  fen: string;
  steps: GuidedEndgameStep[];
  targetEvalCp?: number;
}

export interface EndgameLabRecord {
  completedAt: string;
  bestMoves: number;
}

export interface EndgameLabProgress {
  modules: Partial<Record<EndgameModuleId, EndgameLabRecord>>;
  updatedAt: string | null;
}

interface PieceSpec {
  square: Square;
  type: PieceSymbol;
  color: Color;
}

export function buildCustomEndgameFen(
  pieces: PieceSpec[],
  turn: Color,
): string {
  const chess = new Chess();
  chess.clear();
  for (const p of pieces) {
    const ok = chess.put({ type: p.type, color: p.color }, p.square);
    if (!ok) {
      throw new Error(`Invalid piece placement ${p.color}${p.type} on ${p.square}`);
    }
  }
  const parts = chess.fen().split(" ");
  parts[1] = turn;
  parts[2] = "-";
  parts[3] = "-";
  parts[4] = "0";
  parts[5] = "1";
  const built = parts.join(" ");
  const verify = new Chess(built);
  return verify.fen();
}

let cachedModules: EndgameModule[] | null = null;

export function buildEndgameModules(): EndgameModule[] {
  if (cachedModules) return cachedModules;

  // 1. Lucena Position (Bridge Building) — White to move & promote e7 pawn
  // Black's king on b7 is cut off far from e7/e8; White builds the 4th-rank bridge!
  const lucenaFen = buildCustomEndgameFen(
    [
      { square: "e8", type: "k", color: "w" },
      { square: "e7", type: "p", color: "w" },
      { square: "f1", type: "r", color: "w" },
      { square: "b7", type: "k", color: "b" },
      { square: "a2", type: "r", color: "b" },
    ],
    "w",
  );

  // 2. Philidor Defense (3rd-Rank Blockade) — Black to move & hold the draw
  // Black rook holds the 6th rank (3rd from Black's side) until pawn advances, then checks from behind.
  const philidorFen = buildCustomEndgameFen(
    [
      { square: "d5", type: "k", color: "w" },
      { square: "e4", type: "p", color: "w" },
      { square: "h1", type: "r", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "a7", type: "r", color: "b" },
    ],
    "b",
  );

  // 3. King & Pawn Key Squares / Direct Opposition — White to move & win
  const oppositionFen = buildCustomEndgameFen(
    [
      { square: "e4", type: "k", color: "w" },
      { square: "e3", type: "p", color: "w" },
      { square: "e6", type: "k", color: "b" },
    ],
    "w",
  );

  // 4. Extra-Pawn Play-Out Gate vs. Stockfish 19 WASM — Winning Rook & Pawn endgame (~+2.5)
  const playoutFen = buildCustomEndgameFen(
    [
      { square: "e4", type: "k", color: "w" },
      { square: "a1", type: "r", color: "w" },
      { square: "d5", type: "p", color: "w" },
      { square: "e5", type: "p", color: "w" },
      { square: "f3", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "e7", type: "k", color: "b" },
      { square: "c8", type: "r", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "w",
  );

  cachedModules = [
    {
      id: "lucena",
      title: "Lucena Position (Bridge Building)",
      shortTitle: "Lucena Bridge",
      category: "Rook Ending",
      mode: "guided",
      orientation: "white",
      goalSummary: "Lift your rook to the 4th rank, free the e8 square, and shield checks with the bridge.",
      keyRule: "Lift to the 4th rank FIRST (Rf4), then march Kd7 → Ke6 → Re4 to block back checks.",
      fen: lucenaFen,
      steps: [
        {
          playerSan: "Rf4",
          playerHint: "Lift your rook to the 4th rank (f1 → f4) to prepare the bridge.",
          opponentReplySan: "Ra8+",
          commentary: "Bridge set on the 4th rank! Now Black checks from behind on a8.",
        },
        {
          playerSan: "Kd7",
          playerHint: "Step out of the pawn's path (e8 → d7) to threaten e8=Q.",
          opponentReplySan: "Ra7+",
          commentary: "Good—now keep moving up toward the 4th rank so you can interpose your rook.",
        },
        {
          playerSan: "Kd6",
          playerHint: "Advance toward your bridge (d7 → d6), keeping the e7 pawn guarded.",
          opponentReplySan: "Ra6+",
          commentary: "One more step closer! After Kd5 and Ke4, your rook swings to e4 to stop all checks.",
        },
        {
          playerSan: "Ke5",
          playerHint: "Step to e5 to dominate the board and prepare Re4 shielding.",
          commentary: "Lucena technique mastered! White threatens e8=Q and blocks any vertical check with Re4.",
        },
      ],
    },
    {
      id: "philidor",
      title: "Philidor Defense (3rd-Rank Defense)",
      shortTitle: "Philidor Draw",
      category: "Rook Ending",
      mode: "guided",
      orientation: "black",
      goalSummary: "Hold the 6th rank (your 3rd rank) to freeze White's king, then switch to back-rank checks.",
      keyRule: "Keep the rook on the 6th rank until the pawn pushes to e6—then swing immediately to the back rank (Ra1!).",
      fen: philidorFen,
      steps: [
        {
          playerSan: "Ra6",
          playerHint: "Place your rook on the 6th rank (a7 → a6) to block the White king.",
          opponentReplySan: "e5",
          commentary: "White's king cannot cross the 6th rank! White pushes e5—keep holding calmly along the 6th.",
        },
        {
          playerSan: "Rb6",
          playerHint: "Wait along the 6th rank (a6 → b6) to maintain the barrier.",
          opponentReplySan: "e6",
          commentary: "Trigger moment! The pawn just stepped onto e6—now abandon the 6th rank and swing behind.",
        },
        {
          playerSan: "Rb1",
          playerHint: "Swing to the back rank (b6 → b1) to deliver endless checks from behind.",
          commentary: "Textbook Philidor Defense! With the rook behind the pawn and the king stuck in front, White cannot escape perpetual checks.",
        },
      ],
    },
    {
      id: "kp-opposition",
      title: "K+P Key Squares & Opposition",
      shortTitle: "K+P Opposition",
      category: "Pawn Ending",
      mode: "guided",
      orientation: "white",
      goalSummary: "Keep your king in front of your pawn and seize the critical opposition squares.",
      keyRule: "Never push the pawn blindly ahead of your king—use opposition to outflank and reach key squares.",
      fen: oppositionFen,
      steps: [
        {
          playerSan: "Kf4",
          playerHint: "Step forward to f4 to seize diagonal pressure without losing control.",
          opponentReplySan: "Kd5",
          commentary: "Wait—Black stepped sideways to d5! Re-claim space and push toward the key squares.",
        },
        {
          playerSan: "Kf5",
          playerHint: "Advance your king to f5, threatening to outflank toward e6/g6.",
          opponentReplySan: "Kd6",
          commentary: "You've gained ground! Now centralize your king directly opposite Black's king.",
        },
        {
          playerSan: "Kf6",
          playerHint: "Seize direct opposition on the 6th rank (f5 → f6) ahead of the pawn.",
          commentary: "Textbook king centralization! White controls the key squares and promotes the e-pawn smoothly.",
        },
      ],
    },
    {
      id: "extra-pawn-playout",
      title: "Extra-Pawn Play-Out Gate (SF19)",
      shortTitle: "Play-Out Gate",
      category: "Play-Out Gate",
      mode: "playout",
      orientation: "white",
      goalSummary: "Convert your extra connected passed pawns against Stockfish 19 WASM until mate, promotion, or +5.0.",
      keyRule: "Activate your king, push the connected passed pawns (d5 + e5) together, and avoid giving counter-checks.",
      fen: playoutFen,
      steps: [],
      targetEvalCp: 500,
    },
  ];

  return cachedModules;
}

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

export function computeMaterialBalanceCp(fen: string): number {
  const chess = new Chess(fen);
  const board = chess.board();
  let score = 0;
  for (const row of board) {
    for (const cell of row) {
      if (!cell) continue;
      const val = PIECE_VALUES[cell.type];
      score += cell.color === "w" ? val : -val;
    }
  }
  return score;
}

/**
 * Deterministic legal endgame fallback when Stockfish 19 WASM is still warming up
 * or unavailable in headless/low-memory browsers.
 */
export function pickDeterministicEndgameReply(fen: string): {
  uci: string;
  san: string;
} | null {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;

  const side = chess.turn();
  const sign = side === "w" ? 1 : -1;

  let bestMove = moves[0];
  let bestScore = -Infinity;

  for (const m of moves) {
    chess.move(m);
    let score = 0;
    if (chess.isCheckmate()) {
      score = 100_000;
    } else if (chess.isDraw()) {
      score = side === "b" ? 500 : -500;
    } else {
      const mat = computeMaterialBalanceCp(chess.fen()) * sign;
      score += mat;
      // Reward capturing / promoting / centralization in endgames
      if (m.captured) score += PIECE_VALUES[m.captured] * 0.25;
      if (m.promotion) score += 700;
      if (chess.isCheck()) score += 45;
      // Slight preference for advancing king toward center
      const fileIdx = m.to.charCodeAt(0) - 97;
      const rankIdx = Number(m.to[1]) - 1;
      const centerDist = Math.abs(fileIdx - 3.5) + Math.abs(rankIdx - 3.5);
      if (m.piece === "k") score += (6 - centerDist) * 8;
      if (m.piece === "p") {
        const pushBonus = side === "w" ? rankIdx * 10 : (7 - rankIdx) * 10;
        score += pushBonus;
      }
      // Block White passed pawns along d/e files
      if (side === "b" && m.piece === "r" && (m.to[0] === "d" || m.to[0] === "e")) {
        score += 35;
      }
    }
    chess.undo();

    if (score > bestScore) {
      bestScore = score;
      bestMove = m;
    }
  }

  return {
    uci: `${bestMove.from}${bestMove.to}${bestMove.promotion ?? ""}`,
    san: bestMove.san,
  };
}

export type EndgameConversionStatus =
  | "in_progress"
  | "converted"
  | "draw_or_failed";

export function evaluateEndgameConversionStatus(
  fen: string,
  playerColor: "w" | "b",
  playerMovesMade: number,
  stockfishEvalCpWhite?: number | null,
): EndgameConversionStatus {
  const chess = new Chess(fen);
  const sign = playerColor === "w" ? 1 : -1;

  if (chess.isCheckmate()) {
    // Side whose turn it is got checkmated
    return chess.turn() !== playerColor ? "converted" : "draw_or_failed";
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial() || chess.isDraw()) {
    return "draw_or_failed";
  }

  const matPlayer = computeMaterialBalanceCp(fen) * sign;
  if (matPlayer >= 500) {
    return "converted";
  }

  if (
    playerMovesMade >= 3 &&
    typeof stockfishEvalCpWhite === "number" &&
    stockfishEvalCpWhite * sign >= 500
  ) {
    return "converted";
  }

  if (
    playerMovesMade >= 2 &&
    typeof stockfishEvalCpWhite === "number" &&
    stockfishEvalCpWhite * sign <= -100
  ) {
    return "draw_or_failed";
  }

  return "in_progress";
}

export function createEmptyEndgameLabProgress(): EndgameLabProgress {
  return { modules: {}, updatedAt: null };
}

export function loadEndgameLabProgress(): EndgameLabProgress {
  if (typeof window === "undefined") return createEmptyEndgameLabProgress();
  try {
    const raw = window.localStorage.getItem(ENDGAME_LAB_STORAGE_KEY);
    if (!raw) return createEmptyEndgameLabProgress();
    const parsed = JSON.parse(raw) as Partial<EndgameLabProgress>;
    return {
      modules: parsed.modules && typeof parsed.modules === "object" ? parsed.modules : {},
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return createEmptyEndgameLabProgress();
  }
}

export function saveEndgameLabProgress(progress: EndgameLabProgress): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ENDGAME_LAB_STORAGE_KEY, JSON.stringify(progress));
    window.dispatchEvent(new CustomEvent(ENDGAME_LAB_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function recordEndgameModuleComplete(
  moduleId: EndgameModuleId,
  movesCount: number,
  current?: EndgameLabProgress,
): EndgameLabProgress {
  const base = current ?? loadEndgameLabProgress();
  const prev = base.modules[moduleId];
  const bestMoves = prev ? Math.min(prev.bestMoves, movesCount) : movesCount;
  const next: EndgameLabProgress = {
    modules: {
      ...base.modules,
      [moduleId]: {
        completedAt: new Date().toISOString(),
        bestMoves,
      },
    },
    updatedAt: new Date().toISOString(),
  };
  saveEndgameLabProgress(next);
  return next;
}
