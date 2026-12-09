"use client";

import type { Color } from "@lichess-org/chessground/types";

export interface EvalScore {
  /** Centipawns from White's perspective (+ = White better, - = Black better). */
  cp?: number;
  /** Forced mate in N moves from White's perspective (+ = White mates, - = Black mates). */
  mate?: number;
  source: "pgn" | "cloud" | "estimate";
}

function scoreToWhitePct(score: EvalScore): number {
  if (typeof score.mate === "number") {
    return score.mate > 0 ? 100 : 0;
  }
  const cp = score.cp ?? 0;
  // Smooth Lichess-style logistic curve clamped to [4%, 96%]
  const winChance = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  return Math.max(4, Math.min(96, winChance));
}

function formatEvalLabel(score: EvalScore): string {
  if (typeof score.mate === "number") {
    return `M${Math.abs(score.mate)}`;
  }
  const pawns = (score.cp ?? 0) / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  const abs = Math.abs(pawns);
  const num = abs >= 10 ? abs.toFixed(0) : abs.toFixed(1);
  return pawns > 0 ? `+${num}` : `-${num}`;
}

export function EvalBar({
  score,
  orientation,
}: {
  score: EvalScore;
  orientation: Color;
}) {
  const whitePct = scoreToWhitePct(score);
  const label = formatEvalLabel(score);
  const whiteWinning =
    typeof score.mate === "number" ? score.mate > 0 : (score.cp ?? 0) >= 0;

  // When oriented as White, White is at the bottom; when Black, White is at the top.
  const whiteAtBottom = orientation === "white";
  const labelAtBottom = whiteAtBottom ? whiteWinning : !whiteWinning;

  const sourceTitle =
    score.source === "cloud"
      ? "Lichess Cloud Stockfish eval"
      : score.source === "pgn"
        ? "Annotated PGN eval"
        : "Material & positional estimate";

  return (
    <div
      role="meter"
      aria-label="Position evaluation"
      aria-valuemin={-1000}
      aria-valuemax={1000}
      aria-valuenow={score.cp ?? (score.mate && score.mate > 0 ? 1000 : -1000)}
      title={`${label} (${sourceTitle})`}
      className="relative flex w-6 shrink-0 flex-col overflow-hidden rounded-xl border border-slate-300/80 bg-[#1B2133] select-none sm:w-7"
    >
      {/* White fill */}
      <div
        className={`absolute inset-x-0 bg-[#F4F3EF] transition-[height] duration-300 ease-out ${
          whiteAtBottom ? "bottom-0" : "top-0"
        }`}
        style={{ height: `${whitePct}%` }}
      />

      {/* Midpoint tick */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 z-10 h-px bg-amber-500/50"
      />

      {/* Score label */}
      <span
        className={`pointer-events-none absolute inset-x-0 z-10 text-center font-mono text-[10px] font-bold leading-none ${
          labelAtBottom ? "bottom-1.5" : "top-1.5"
        } ${whiteWinning ? "text-[#0B0F1A]" : "text-white"}`}
      >
        {label}
      </span>
    </div>
  );
}
