import { Chess } from "chess.js";

export type TerminalEvalScore =
  | { mate: number; source: "stockfish"; depth: 0 }
  | { cp: 0; source: "stockfish"; depth: 0 };

export interface TerminalFenResult {
  fen: string;
  depth: 0;
  score: TerminalEvalScore;
  lines: [];
  isComplete: true;
}

/**
 * Detects checkmate, stalemate, insufficient material, or draw positions so the
 * browser Stockfish worker returns immediately instead of hanging on `bestmove (none)`.
 */
export function evaluateTerminalFen(fen: string): TerminalFenResult | null {
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) {
      // Score is always from White's perspective: if White is checkmated, Black won (-1); else White won (+1).
      const mate = chess.turn() === "w" ? -1 : 1;
      return {
        fen,
        depth: 0,
        score: { mate, source: "stockfish", depth: 0 },
        lines: [],
        isComplete: true,
      };
    }
    if (chess.isStalemate() || chess.isInsufficientMaterial() || chess.isDraw()) {
      return {
        fen,
        depth: 0,
        score: { cp: 0, source: "stockfish", depth: 0 },
        lines: [],
        isComplete: true,
      };
    }
    return null;
  } catch {
    return null;
  }
}
