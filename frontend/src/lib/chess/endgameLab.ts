import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

export const ENDGAME_LAB_STORAGE_KEY = "vyuham_endgame_lab_v1";
export const ENDGAME_LAB_EVENT = "vyuham:endgame-updated";

export type EndgameModuleId =
  | "lucena"
  | "philidor"
  | "kp-opposition"
  | "saavedra"
  | "reti"
  | "troitsky"
  | "extra-pawn-playout";

export interface GuidedEndgameStep {
  playerSan: string;
  acceptedSans?: string[];
  playerHint: string;
  opponentReplySan?: string;
  opponentReplyBySan?: Record<string, string>;
  wrongMoveFeedback?: Record<string, string>;
  commentary: string;
}

export interface EndgameModule {
  id: EndgameModuleId;
  title: string;
  shortTitle: string;
  category: "Rook Ending" | "Pawn Ending" | "Classic Study" | "Play-Out Gate";
  tierBand?: ">1200" | ">1600" | ">1900" | ">2200";
  mode: "guided" | "playout";
  orientation: "white" | "black";
  theoreticalOutcome: "win" | "draw";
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

export interface GuidedEndgameMoveResult {
  legal: boolean;
  accepted: boolean;
  playedSan: string | null;
  opponentReplySan?: string;
  feedback?: string;
  nextFen: string;
  lastMove?: [Square, Square];
}

/**
 * Validates a guided endgame move accepting valid transpositions defined on `step.acceptedSans`
 * and applies the corresponding opponent reply (`opponentReplyBySan[san] ?? opponentReplySan`).
 */
export function evaluateGuidedEndgameMove(
  step: GuidedEndgameStep,
  fen: string,
  orig: string,
  dest: string,
  promotion: "q" | "r" | "b" | "n" = "q",
): GuidedEndgameMoveResult {
  const chess = new Chess(fen);
  let moved = null;
  try {
    moved = chess.move({ from: orig, to: dest, promotion });
  } catch {
    return { legal: false, accepted: false, playedSan: null, nextFen: fen };
  }
  if (!moved) {
    return { legal: false, accepted: false, playedSan: null, nextFen: fen };
  }

  const acceptedList =
    step.acceptedSans && step.acceptedSans.length > 0
      ? step.acceptedSans
      : [step.playerSan];
  if (!acceptedList.includes(moved.san)) {
    return {
      legal: true,
      accepted: false,
      playedSan: moved.san,
      feedback: step.wrongMoveFeedback?.[moved.san],
      nextFen: fen,
    };
  }

  let lastMove: [Square, Square] = [moved.from, moved.to];
  let opponentReplySan: string | undefined;
  const replySan = step.opponentReplyBySan?.[moved.san] ?? step.opponentReplySan;
  if (replySan) {
    const oppMove = chess.move(replySan);
    if (oppMove) {
      opponentReplySan = oppMove.san;
      lastMove = [oppMove.from, oppMove.to];
    }
  }

  return {
    legal: true,
    accepted: true,
    playedSan: moved.san,
    opponentReplySan,
    nextFen: chess.fen(),
    lastMove,
  };
}

let cachedModules: EndgameModule[] | null = null;

export function buildEndgameModules(): EndgameModule[] {
  if (cachedModules) return cachedModules;

  // 1. Lucena Position (Bridge Building) — White to move & win
  // Black's king on b7 is cut off by two files from the e-pawn.
  // White lifts Rc4, marches to the 5th rank via Kd7/Kf7 -> Ke6 -> Kd6/Kf6 -> Ke5, and shields with Re4!
  const lucenaFen = buildCustomEndgameFen(
    [
      { square: "e8", type: "k", color: "w" },
      { square: "e7", type: "p", color: "w" },
      { square: "c1", type: "r", color: "w" },
      { square: "b7", type: "k", color: "b" },
      { square: "d2", type: "r", color: "b" },
    ],
    "w",
  );

  // 2. Philidor Defense (3rd-Rank Blockade) — Black to move & hold the draw
  // White's rook sits on h2 so Black's swing to the 1st rank (Rb1/Rc1/Rg1) safely delivers endless rear checks.
  const philidorFen = buildCustomEndgameFen(
    [
      { square: "d5", type: "k", color: "w" },
      { square: "e4", type: "p", color: "w" },
      { square: "h2", type: "r", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "a7", type: "r", color: "b" },
    ],
    "b",
  );

  // 3. King & Pawn Key Squares / Spare Pawn Tempo — White to move & force the win
  // With White Ke5, Pe3 vs Black Ke7, 1. e4! spends the spare tempo to hand the move to Black in direct opposition.
  const oppositionFen = buildCustomEndgameFen(
    [
      { square: "e5", type: "k", color: "w" },
      { square: "e3", type: "p", color: "w" },
      { square: "e7", type: "k", color: "b" },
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

  // 5. Saavedra Position (1895) — White to move & win via Rook underpromotion (6. c8=R!)
  const saavedraFen = buildCustomEndgameFen(
    [
      { square: "b6", type: "k", color: "w" },
      { square: "c6", type: "p", color: "w" },
      { square: "a1", type: "k", color: "b" },
      { square: "d5", type: "r", color: "b" },
    ],
    "w",
  );

  // 6. Reti's Endgame Study (1921) — White to move & draw via diagonal king march
  const retiFen = buildCustomEndgameFen(
    [
      { square: "h8", type: "k", color: "w" },
      { square: "c6", type: "p", color: "w" },
      { square: "a6", type: "k", color: "b" },
      { square: "h5", type: "p", color: "b" },
    ],
    "w",
  );

  // 7. Troitsky Line (Two Knights vs Pawn) — White to move & force checkmate (Nf7#)
  const troitskyFen = buildCustomEndgameFen(
    [
      { square: "f6", type: "k", color: "w" },
      { square: "d5", type: "n", color: "w" },
      { square: "e5", type: "n", color: "w" },
      { square: "h8", type: "k", color: "b" },
      { square: "a5", type: "p", color: "b" },
    ],
    "w",
  );

  cachedModules = [
    {
      id: "lucena",
      title: "Lucena Position (Bridge Building)",
      shortTitle: "Lucena Bridge",
      category: "Rook Ending",
      tierBand: ">1200",
      mode: "guided",
      orientation: "white",
      theoreticalOutcome: "win",
      goalSummary: "Lift your rook to the 4th rank, march your king to e5, and complete the bridge with Re4.",
      keyRule: "Lift Rc4 FIRST, then march Kd7/Kf7 → Ke6 → Kd6/Kf6 → Ke5 and block the final vertical check with Re4!",
      fen: lucenaFen,
      steps: [
        {
          playerSan: "Rc4",
          playerHint: "Lift your rook to the 4th rank (c1 → c4) to prepare the bridge while cutting off Black's king.",
          opponentReplySan: "Re2",
          commentary: "Bridge set on the 4th rank! Black drops to e2 behind the pawn—now step off e8.",
        },
        {
          playerSan: "Kd7",
          acceptedSans: ["Kd7", "Kf7"],
          playerHint: "Step off e8 (Kd7 or Kf7) to threaten e8=Q.",
          opponentReplySan: "Rd2+",
          opponentReplyBySan: {
            Kd7: "Rd2+",
            Kf7: "Rf2+",
          },
          commentary: "Good—Black starts checking vertically. Zig-zag toward the 4th rank keeping e7 guarded.",
        },
        {
          playerSan: "Ke6",
          playerHint: "Step to e6, keeping the e7 pawn protected.",
          opponentReplySan: "Re2+",
          commentary: "Keep climbing toward your bridge! Step off the e-file on the 6th rank (Kd6 or Kf6).",
        },
        {
          playerSan: "Kd6",
          acceptedSans: ["Kd6", "Kf6"],
          playerHint: "Step sideways off the e-file (Kd6 or Kf6) to draw the rook check and reach e5.",
          opponentReplySan: "Rd2+",
          opponentReplyBySan: {
            Kd6: "Rd2+",
            Kf6: "Rf2+",
          },
          commentary: "Almost there! Step to e5 now so your rook can shield the next check.",
        },
        {
          playerSan: "Ke5",
          playerHint: "Advance to e5 right above your 4th-rank bridge.",
          opponentReplySan: "Re2+",
          commentary: "Finish the bridge! Interpose your rook on e4 to stop checks forever.",
        },
        {
          playerSan: "Re4",
          playerHint: "Swing the rook across the 4th rank (c4 → e4) to block the check.",
          commentary: "Lucena bridge complete! If Black plays ...Rxe4+ Kxe4, the e-pawn promotes unopposed.",
        },
      ],
    },
    {
      id: "philidor",
      title: "Philidor Defense (3rd-Rank Defense)",
      shortTitle: "Philidor Draw",
      category: "Rook Ending",
      tierBand: ">1200",
      mode: "guided",
      orientation: "black",
      theoreticalOutcome: "draw",
      goalSummary: "Hold the 6th rank (your 3rd rank) to freeze White's king, then switch to back-rank checks.",
      keyRule: "Keep the rook on the 6th rank until the pawn pushes to e6—then swing immediately behind the pawn (Rb1/Rc1/Rg1).",
      fen: philidorFen,
      steps: [
        {
          playerSan: "Ra6",
          playerHint: "Place your rook on the 6th rank (a7 → a6) to block White's king.",
          opponentReplySan: "e5",
          commentary: "White's king cannot cross the 6th rank! White pushes e5—wait calmly on any safe 6th-rank square.",
        },
        {
          playerSan: "Rb6",
          acceptedSans: ["Rb6", "Rc6", "Rg6"],
          playerHint: "Keep waiting along the 6th rank (Rb6, Rc6, or Rg6).",
          opponentReplySan: "e6",
          commentary: "Trigger moment! The pawn just stepped onto e6—abandon the 6th rank and swing behind.",
        },
        {
          playerSan: "Rb1",
          acceptedSans: ["Rb1", "Rc1", "Rg1"],
          playerHint: "Swing to the 1st rank (Rb1, Rc1, or Rg1) to deliver endless checks from behind.",
          commentary: "Textbook Philidor Defense! With the rook behind the pawn, White cannot escape perpetual checks.",
        },
      ],
    },
    {
      id: "kp-opposition",
      title: "K+P Key Squares & Opposition",
      shortTitle: "K+P Opposition",
      category: "Pawn Ending",
      tierBand: ">1200",
      mode: "guided",
      orientation: "white",
      theoreticalOutcome: "win",
      goalSummary: "Use your spare pawn tempo to seize direct opposition, then outflank to the 6th-rank key squares.",
      keyRule: "When kings face off on e5 vs e7, push 1. e4! (spare tempo) to hand the move to Black—then outflank onto f6/d6.",
      fen: oppositionFen,
      steps: [
        {
          playerSan: "e4",
          playerHint: "Spend your spare pawn tempo (e3 → e4) to keep direct opposition and put Black in zugzwang.",
          opponentReplySan: "Kd7",
          commentary: "Direct opposition seized! Black must give way—now outflank onto the 6th-rank key square f6.",
        },
        {
          playerSan: "Kf6",
          playerHint: "Outflank to f6, stepping onto the winning key square.",
          opponentReplySan: "Ke8",
          commentary: "Black retreats to e8. Step straight to e6 (or push e5) to lock down promotion.",
        },
        {
          playerSan: "Ke6",
          acceptedSans: ["Ke6", "e5"],
          playerHint: "Take the central key square e6 (or advance e5) to force promotion.",
          commentary: "Forced win secured! White controls the key squares and converts the e-pawn against best defense.",
        },
      ],
    },
    {
      id: "saavedra",
      title: "Saavedra Position (1895)",
      shortTitle: "Saavedra (1895)",
      category: "Classic Study",
      tierBand: ">1600",
      mode: "guided",
      orientation: "white",
      theoreticalOutcome: "win",
      goalSummary: "Walk your king down the ladder away from stalemate traps, then win with the famous Rook underpromotion.",
      keyRule: "After 5. Kc2 Rd4, avoid 6. c8=Q?? Rc4+! stalemate—promote to a Rook (6. c8=R!) threatening Ra8#.",
      fen: saavedraFen,
      steps: [
        {
          playerSan: "c7",
          playerHint: "Push the passed pawn to c7 to force Black's rook into checks.",
          opponentReplySan: "Rd6+",
          commentary: "Black starts checking from behind—step down the b-file carefully.",
        },
        {
          playerSan: "Kb5",
          playerHint: "Step closer to the rook (Kb5) to keep attacking it.",
          opponentReplySan: "Rd5+",
          commentary: "Keep zigzagging down toward c2.",
        },
        {
          playerSan: "Kb4",
          playerHint: "Continue descending to b4.",
          opponentReplySan: "Rd4+",
          commentary: "One more rank down—stay away from the rook.",
        },
        {
          playerSan: "Kb3",
          playerHint: "Step to b3 to evade the d4 check.",
          opponentReplySan: "Rd3+",
          commentary: "Now step onto c2 attacking the rook while threatening promotion.",
        },
        {
          playerSan: "Kc2",
          playerHint: "Attack the rook with Kc2—setting up the famous climax.",
          opponentReplySan: "Rd4",
          commentary: "The climax! Promoting to a Queen allows 6...Rc4+! stalemate. Choose your promotion piece carefully!",
        },
        {
          playerSan: "c8=R",
          playerHint: "Underpromote c7 → c8=R! to dodge the stalemate trap and threaten Ra8#.",
          wrongMoveFeedback: {
            "c8=Q": "Stalemate trap! After 6. c8=Q?? Rc4+! 7. Qxc4 is stalemate. Underpromote to a Rook (c8=R!) instead.",
          },
          commentary: "Brilliant! 6. c8=R! threatens 7. Ra8# and avoids the ...Rc4+ stalemate completely.",
        },
      ],
    },
    {
      id: "reti",
      title: "Réti's Endgame Study (1921)",
      shortTitle: "Réti (1921)",
      category: "Classic Study",
      tierBand: ">1900",
      mode: "guided",
      orientation: "white",
      theoreticalOutcome: "draw",
      goalSummary: "Chase Black's h-pawn and support your own c-pawn simultaneously along the diagonal.",
      keyRule: "In chess geometry, diagonal king moves take the same time as straight moves—pursue BOTH goals at once!",
      fen: retiFen,
      steps: [
        {
          playerSan: "Kg7",
          playerHint: "Step diagonally toward the h-pawn and center (Kg7).",
          opponentReplySan: "h4",
          commentary: "Black races forward—keep cutting across the diagonal with Kf6.",
        },
        {
          playerSan: "Kf6",
          playerHint: "Move diagonally to Kf6, eyeing both h4 and your own c6 pawn.",
          opponentReplySan: "Kb6",
          commentary: "Black tries to stop c7! Continue diagonally with Ke5.",
        },
        {
          playerSan: "Ke5",
          playerHint: "Keep both threats alive with Ke5.",
          opponentReplySan: "h3",
          commentary: "Now step to d6 to protect your passed c6 pawn and force the draw.",
        },
        {
          playerSan: "Kd6",
          playerHint: "Step to Kd6, supporting c6-c7 and holding the theoretical draw.",
          commentary: "Miracle geometry! White holds the draw by defending c6 while threatening to promote.",
        },
      ],
    },
    {
      id: "troitsky",
      title: "Troitsky Line (Two Knights vs Pawn)",
      shortTitle: "Troitsky Mate",
      category: "Classic Study",
      tierBand: ">2200",
      mode: "guided",
      orientation: "white",
      theoreticalOutcome: "win",
      goalSummary: "With Black's spare pawn behind the Troitsky line, execute the precise two-knight checkmating net.",
      keyRule: "Corner Black's king on h8 without stalemating, letting the spare pawn burn Black's final tempo before Nf7#.",
      fen: troitskyFen,
      steps: [
        {
          playerSan: "Kg6",
          playerHint: "Clamp down on the g8/h7 squares with Kg6.",
          opponentReplySan: "Kg8",
          commentary: "Keep Black's king locked on the back rank—reposition the knight with Nd7.",
        },
        {
          playerSan: "Nd7",
          playerHint: "Play Nd7 to drive the king back to h8.",
          opponentReplySan: "Kh8",
          commentary: "Now bring the other knight to f6 (N5f6) preparing the mating net.",
        },
        {
          playerSan: "N5f6",
          playerHint: "Jump the d5 knight to f6 (N5f6) to seal the corner.",
          opponentReplySan: "a4",
          commentary: "Black's spare pawn gives them a legal move—avoiding stalemate! Drop the knight to e5.",
        },
        {
          playerSan: "Ne5",
          playerHint: "Swing Nd7 → e5 to aim directly at f7.",
          opponentReplySan: "a3",
          commentary: "Deliver checkmate!",
        },
        {
          playerSan: "Nf7#",
          playerHint: "Play Nf7# to complete the classic Troitsky checkmate.",
          commentary: "Textbook Troitsky checkmate! The spare pawn prevented stalemate so both knights could weave the final net.",
        },
      ],
    },
    {
      id: "extra-pawn-playout",
      title: "Extra-Pawn Play-Out Gate (SF19)",
      shortTitle: "Play-Out Gate",
      category: "Play-Out Gate",
      tierBand: ">1200",
      mode: "playout",
      orientation: "white",
      theoreticalOutcome: "win",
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
