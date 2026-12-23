"use client";

import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import type { BoardVisionReport, SquareVision } from "@/lib/chess/threatLab";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

export function buildVisionAutoShapes(vision: BoardVisionReport): DrawShape[] {
  const shapes: DrawShape[] = [];
  for (const sq of vision.looseSquares) {
    if (!vision.hangingSquares.includes(sq)) {
      shapes.push({ orig: sq as Key, brush: "yellow" });
    }
  }
  for (const sq of vision.hangingSquares) {
    shapes.push({ orig: sq as Key, brush: "red" });
  }
  return shapes;
}

export interface AttackersDefendersOverlayProps {
  vision: BoardVisionReport;
  orientation: Color;
}

function toGridIndex(square: string, orientation: Color): { row: number; col: number } {
  const fileIdx = FILES.indexOf(square[0] as (typeof FILES)[number]);
  const rankNum = Number.parseInt(square[1], 10);
  if (orientation === "white") {
    return { row: 8 - rankNum, col: fileIdx };
  }
  return { row: rankNum - 1, col: 7 - fileIdx };
}

/**
 * Dynamic Attackers vs. Defenders board-vision overlay (Task 1.6).
 * Highlights loose/0-defender pieces in Royal Amber Gold (#F59E0B),
 * pinned/overloaded defenders with WCAG 2.1 AA high-contrast badges,
 * and attacker:defender ratios on contested squares.
 */
export function AttackersDefendersOverlay({
  vision,
  orientation,
}: AttackersDefendersOverlayProps) {
  const friendlyColor = vision.sideToMove === "white" ? "w" : "b";
  const byCell = new Map<string, SquareVision>();

  for (const sv of vision.squares) {
    const noteworthy =
      sv.isLoose ||
      sv.isHanging ||
      sv.isPinned ||
      sv.isOverloaded ||
      (sv.color === friendlyColor && sv.attackers > 0);
    if (!noteworthy) continue;
    const { row, col } = toGridIndex(sv.square, orientation);
    byCell.set(`${row}-${col}`, sv);
  }

  return (
    <div
      data-testid="avd-board-overlay"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 grid grid-cols-8 grid-rows-8"
    >
      {Array.from({ length: 64 }, (_, idx) => {
        const row = Math.floor(idx / 8);
        const col = idx % 8;
        const sv = byCell.get(`${row}-${col}`);
        if (!sv) return <div key={idx} />;

        return (
          <div key={idx} className="relative p-0.5">
            {sv.isPinned && (
              <span className="absolute top-0.5 left-0.5 rounded bg-rose-600 px-1 py-px text-[8px] font-extrabold leading-none text-white shadow-sm">
                PIN
              </span>
            )}
            {!sv.isPinned && sv.isOverloaded && (
              <span className="absolute top-0.5 left-0.5 rounded bg-indigo-600 px-1 py-px text-[8px] font-extrabold leading-none text-white shadow-sm">
                OVL
              </span>
            )}
            {!sv.isPinned && !sv.isOverloaded && sv.isLoose && (
              <span className="absolute top-0.5 left-0.5 rounded bg-[#F59E0B] px-1 py-px text-[8px] font-extrabold leading-none text-[#0F172A] shadow-sm">
                0D
              </span>
            )}
            {sv.attackers > 0 && (
              <span
                className={`absolute right-0.5 bottom-0.5 rounded px-1 py-px font-mono text-[8px] font-bold leading-none tabular-nums shadow-sm ${
                  sv.isHanging || sv.attackers > sv.defenders
                    ? "bg-rose-600 text-white"
                    : "bg-[#0F172A]/90 text-[#F8FAFC] ring-1 ring-[#475569]"
                }`}
              >
                {sv.attackers}:{sv.defenders}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
