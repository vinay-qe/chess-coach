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
