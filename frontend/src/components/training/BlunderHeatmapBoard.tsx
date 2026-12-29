"use client";

import { useMemo, useState } from "react";
import type { Square } from "chess.js";
import {
  buildBlunderSquareHeatmap,
  type HeatmapSquareCell,
} from "@/lib/chess/blunderHeatmap";
import type { MistakePuzzleItem } from "@/lib/training/hub";

interface BlunderHeatmapBoardProps {
  items: MistakePuzzleItem[];
  side?: "both" | "white" | "black";
  selectedSquare?: Square | null;
  onSelectSquare: (square: Square) => void;
}

const HEAT_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "",
  1: "bg-amber-500/25 text-amber-100 ring-1 ring-inset ring-amber-400/30",
  2: "bg-amber-500/45 text-white ring-1 ring-inset ring-amber-300/50",
  3: "bg-orange-500/65 text-white ring-1 ring-inset ring-orange-300/70",
  4: "bg-rose-500/80 text-white ring-1 ring-inset ring-rose-200/80",
};

export function BlunderHeatmapBoard({
  items,
  side = "both",
  selectedSquare = null,
  onSelectSquare,
}: BlunderHeatmapBoardProps) {
  const [hovered, setHovered] = useState<HeatmapSquareCell | null>(null);

  const report = useMemo(
    () => buildBlunderSquareHeatmap(items, side),
    [items, side],
  );

  const activeCell =
    hovered ??
    (selectedSquare ? report.bySquare[selectedSquare] ?? null : null) ??
    report.hotSquares[0] ??
    null;

  return (
    <div
      data-testid="blunder-heatmap-card"
      className="rounded-2xl border border-[#334155] bg-[#1E293B] p-3.5 sm:p-4"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-[#F8FAFC]">
            8×8 Blunder Heatmap
          </h2>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">
            Click any highlighted square to drill personal mistakes that leaked material or tempo there.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] text-[#CBD5E1]">
          <span className="rounded bg-[#0F172A] px-1.5 py-0.5 font-mono tabular-nums">
            {report.totalMapped} mapped
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500/30" />
            <span className="h-2.5 w-2.5 rounded-sm bg-orange-500/65" />
            <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/80" />
          </span>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,352px)_1fr] md:items-start">
        {/* Clickable 8x8 grid */}
        <div className="mx-auto w-full min-w-0 max-w-[352px]">
          <div
            data-testid="blunder-heatmap-grid"
            className="grid grid-cols-8 overflow-hidden rounded-xl border border-[#334155] shadow-md"
            role="grid"
            aria-label="8x8 Blunder concentration heatmap"
          >
            {report.cells.map((cell) => {
              const fileIdx = cell.file.charCodeAt(0) - 97;
              const rankIdx = Number(cell.rank) - 1;
              const isLight = (fileIdx + rankIdx) % 2 === 1;
              const isSelected = selectedSquare === cell.square;
              const baseBg = isLight ? "bg-[#2C394E]" : "bg-[#172031]";
              return (
                <button
                  key={cell.square}
                  type="button"
                  data-testid={`heatmap-sq-${cell.square}`}
                  aria-label={`Square ${cell.square}: ${cell.count} blunder${cell.count === 1 ? "" : "s"}`}
                  onMouseEnter={() => setHovered(cell)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => onSelectSquare(cell.square)}
                  className={`relative flex aspect-square items-center justify-center text-[10px] font-bold touch-manipulation transition-transform hover:z-10 lg:hover:scale-105 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    cell.count > 0 ? HEAT_CLASSES[cell.intensity] : `${baseBg} text-[#64748B]`
                  } ${isSelected ? "z-10 ring-2 ring-[#F59E0B]" : ""}`}
                >
                  {cell.count > 0 ? (
                    <span className="font-mono tabular-nums">{cell.count}</span>
                  ) : null}
                  {cell.file === "a" && (
                    <span className="pointer-events-none absolute left-0.5 top-0 text-[8px] font-medium opacity-60">
                      {cell.rank}
                    </span>
                  )}
                  {cell.rank === "1" && (
                    <span className="pointer-events-none absolute bottom-0 right-0.5 text-[8px] font-medium opacity-60">
                      {cell.file}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Hot Squares & Active Square Summary */}
        <div className="min-w-0 space-y-3">
          {activeCell && activeCell.count > 0 ? (
            <div className="rounded-xl border border-[#334155] bg-[#0F172A] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#F59E0B]/15 font-mono text-sm font-bold text-[#FBBF24]">
                    {activeCell.square}
                  </span>
                  <div>
                    <p className="text-xs font-bold text-[#F8FAFC]">
                      {activeCell.count} mistake{activeCell.count === 1 ? "" : "s"} on {activeCell.square}
                    </p>
                    <p className="text-[11px] text-[#94A3B8]">
                      {activeCell.unsolvedCount} unsolved · ~{activeCell.totalCpLoss} cp total swing
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid={`heatmap-drill-${activeCell.square}`}
                  onClick={() => onSelectSquare(activeCell.square)}
                  className="rounded-lg bg-[#F59E0B] px-3 py-1.5 text-[11px] font-bold text-[#0F172A] hover:bg-[#D97706]"
                >
                  Drill {activeCell.square} →
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[#334155] bg-[#0F172A] p-3 text-xs text-[#94A3B8]">
              No blunder squares mapped in this filter yet. Sync or scan games to populate your heatmap.
            </div>
          )}

          {report.hotSquares.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Hotspots (Click to Filter Queue)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {report.hotSquares.map((sq) => (
                  <button
                    key={sq.square}
                    type="button"
                    onClick={() => onSelectSquare(sq.square)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      selectedSquare === sq.square
                        ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                        : "border-[#334155] bg-[#0F172A] text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    }`}
                  >
                    <span className="font-mono font-bold">{sq.square}</span>
                    <span className="font-mono text-[10px] opacity-80">
                      ({sq.count})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
