import { Chess } from "chess.js";
import type { Key } from "@lichess-org/chessground/types";

export type EvalSymbol = "+-" | "+" | "=" | "-" | "-+";

export const EVAL_SYMBOL_OPTIONS: readonly {
  symbol: EvalSymbol;
  label: string;
  description: string;
}[] = [
  { symbol: "+-", label: "+-", description: "White winning (≥ +2.5)" },
  { symbol: "+", label: "+", description: "White better (+0.6 to +2.4)" },
  { symbol: "=", label: "=", description: "Balanced (-0.5 to +0.5)" },
  { symbol: "-", label: "-", description: "Black better (-0.6 to -2.4)" },
  { symbol: "-+", label: "-+", description: "Black winning (≤ -2.5)" },
];

export interface QuietCandidateMove {
  uci: string;
  san: string;
  from: string;
  to: string;
}

export interface QuietCandidateAnalysis {
  quietMoves: QuietCandidateMove[];
  forcingCount: number;
  totalLegalCount: number;
  quietDests: Map<Key, Key[]>;
}

/**
 * Extracts strictly quiet legal moves (non-checking, non-capturing, non-promotion)
 * to train prophylaxis and positional candidate scanning for 1600+ / 1900+ players.
 */
export function extractQuietCandidateMoves(fen: string): QuietCandidateAnalysis {
  const quietDests = new Map<Key, Key[]>();
  const quietMoves: QuietCandidateMove[] = [];
  let forcingCount = 0;
  let totalLegalCount = 0;

  try {
    const chess = new Chess(fen);
    const moves = chess.moves({ verbose: true });
    totalLegalCount = moves.length;

    for (const m of moves) {
      const isCheck = m.san.includes("+") || m.san.includes("#");
      const isCapture = Boolean(m.captured);
      const isPromo = Boolean(m.promotion);
      if (isCheck || isCapture || isPromo) {
        forcingCount += 1;
        continue;
      }
      const from = m.from as Key;
      const to = m.to as Key;
      const list = quietDests.get(from) ?? [];
      list.push(to);
      quietDests.set(from, list);
      quietMoves.push({
        uci: `${m.from}${m.to}`,
        san: m.san,
        from: m.from,
        to: m.to,
      });
    }
  } catch {
    // invalid FEN returns empty analysis
  }

  return { quietMoves, forcingCount, totalLegalCount, quietDests };
}

export function cpToEvalSymbol(cp: number): EvalSymbol {
  if (cp >= 250) return "+-";
  if (cp >= 60) return "+";
  if (cp <= -250) return "-+";
  if (cp <= -60) return "-";
  return "=";
}

const MAT_CP: Record<string, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

const CENTER_SQ = new Set(["d4", "e4", "d5", "e5"]);

/**
 * Deterministic fallback positional evaluation in centipawns (White's perspective)
 * used before Stockfish WASM finishes or when offline.
 */
export function estimatePositionCp(fen: string): number {
  try {
    const chess = new Chess(fen);
    let score = 0;
    const board = chess.board();
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1) {
        const piece = board[r][c];
        if (!piece) continue;
        const val = MAT_CP[piece.type] ?? 0;
        const sq = `${"abcdefgh"[c]}${8 - r}`;
        const centerBonus = CENTER_SQ.has(sq) ? 20 : 0;
        score += piece.color === "w" ? val + centerBonus : -(val + centerBonus);
      }
    }
    return score;
  } catch {
    return 0;
  }
}

export function gradeEvalSymbolGuess(
  guess: EvalSymbol,
  actualCpWhite: number,
): {
  exact: boolean;
  close: boolean;
  expected: EvalSymbol;
  explanation: string;
} {
  const order: EvalSymbol[] = ["-+", "-", "=", "+", "+-"];
  const expected = cpToEvalSymbol(actualCpWhite);
  const diff = Math.abs(order.indexOf(guess) - order.indexOf(expected));
  const exact = diff === 0;
  const close = diff === 1;
  const formatted = `${actualCpWhite >= 0 ? "+" : ""}${(actualCpWhite / 100).toFixed(1)}`;
  return {
    exact,
    close,
    expected,
    explanation: exact
      ? `Exact positional judgment (${expected}, ${formatted}).`
      : close
        ? `Close read (${guess} vs. ${expected}, ${formatted}). Check piece activity and king safety.`
        : `Evaluation is ${expected} (${formatted}), not ${guess}. Recount material and forcing threats.`,
  };
}

export function isQuietEvalRecommendedForRating(rating: number | null): boolean {
  return rating !== null && Number.isFinite(rating) && rating >= 1600;
}
