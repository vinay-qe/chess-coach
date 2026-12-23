"use client";

import type { Color } from "@lichess-org/chessground/types";

export interface EvalScore {
  /** Centipawns from White's perspective (+ = White better, - = Black better). */
  cp?: number;
  /** Forced mate in N moves from White's perspective (+ = White mates, - = Black mates). */
  mate?: number;
  source: "stockfish" | "pgn" | "cloud" | "estimate";
  depth?: number;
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

export function formatEvalLabel(score: EvalScore): string {
  if (typeof score.mate === "number") {
    return score.mate > 0 ? `+M${Math.abs(score.mate)}` : `-M${Math.abs(score.mate)}`;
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
  analyzing = false,
}: {
  score: EvalScore;
  orientation: Color;
  analyzing?: boolean;
}) {
  const whitePct = scoreToWhitePct(score);
  const compactLabel =
    typeof score.mate === "number"
      ? `M${Math.abs(score.mate)}`
      : formatEvalLabel(score);
  const whiteWinning =
    typeof score.mate === "number" ? score.mate > 0 : (score.cp ?? 0) >= 0;

  // When oriented as White, White is at the bottom; when Black, White is at the top.
  const whiteAtBottom = orientation === "white";
  const labelAtBottom = whiteAtBottom ? whiteWinning : !whiteWinning;

  const sourceTitle =
    score.source === "stockfish"
      ? `Stockfish 19${score.depth ? ` (depth ${score.depth})` : ""}`
      : score.source === "cloud"
        ? "Lichess Cloud Stockfish eval"
        : score.source === "pgn"
          ? "Annotated PGN eval"
          : "Material & positional estimate";

  const advantageText =
    typeof score.mate === "number"
      ? score.mate > 0
        ? `White mates in ${Math.abs(score.mate)}`
        : `Black mates in ${Math.abs(score.mate)}`
      : Math.abs(score.cp ?? 0) < 15
        ? `Equal (${compactLabel})`
        : (score.cp ?? 0) > 0
          ? `White better (${compactLabel})`
          : `Black better (${compactLabel})`;

  return (
    <div
      role="meter"
      data-testid="eval-bar"
      aria-label={`Position evaluation: ${advantageText} (White at ${whiteAtBottom ? "bottom" : "top"})`}
      aria-valuemin={-1000}
      aria-valuemax={1000}
      aria-valuenow={score.cp ?? (score.mate && score.mate > 0 ? 1000 : -1000)}
      data-eval-source={score.source}
      data-eval-depth={score.depth ?? ""}
      data-eval-orientation={orientation}
      data-white-at-bottom={whiteAtBottom ? "true" : "false"}
      data-white-pct={whitePct.toFixed(1)}
      title={`${advantageText} · White ${whiteAtBottom ? "bottom" : "top"} · ${sourceTitle}`}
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

      {/* Subtle live engine pulse */}
      {analyzing && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-1/2 z-10 h-1.5 w-1.5 -translate-x-1/2 animate-pulse rounded-full bg-[#F59E0B] ${
            labelAtBottom ? "top-1.5" : "bottom-1.5"
          }`}
        />
      )}

      {/* Score label */}
      <span
        className={`pointer-events-none absolute inset-x-0 z-10 text-center font-mono text-[10px] font-bold leading-none ${
          labelAtBottom ? "bottom-1.5" : "top-1.5"
        } ${whiteWinning ? "text-[#0B0F1A]" : "text-white"}`}
      >
        {compactLabel}
      </span>
    </div>
  );
}
