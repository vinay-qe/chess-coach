import { Chess, type Square } from "chess.js";
import type { MistakePuzzleItem } from "../training/hub.ts";

export const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
export const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"] as const;

const SQUARE_RE = /^[a-h][1-8]$/;

export interface HeatmapSquareCell {
  square: Square;
  file: (typeof FILES)[number];
  rank: (typeof RANKS)[number];
  count: number;
  unsolvedCount: number;
  totalCpLoss: number;
  intensity: 0 | 1 | 2 | 3 | 4;
  itemIds: string[];
}

export interface BlunderSquareHeatmapReport {
  cells: HeatmapSquareCell[];
  bySquare: Record<string, HeatmapSquareCell>;
  maxCount: number;
  totalMapped: number;
  hotSquares: HeatmapSquareCell[];
}

/**
 * Extracts the destination square where a blunder/mistake leaked material or tempo.
 * Checks `playedUci` first, then falls back to resolving `playedSan` on `fen` via chess.js.
 */
export function extractBlunderSquare(item: MistakePuzzleItem): Square | null {
  const uci = item.playedUci?.trim().toLowerCase() ?? "";
  if (uci.length >= 4) {
    const dest = uci.slice(2, 4);
    if (SQUARE_RE.test(dest)) return dest as Square;
  }
  if (item.fen && item.playedSan) {
    try {
      const chess = new Chess(item.fen);
      const moved = chess.move(item.playedSan);
      if (moved?.to && SQUARE_RE.test(moved.to)) return moved.to as Square;
    } catch {
      return null;
    }
  }
  return null;
}

export function buildBlunderSquareHeatmap(
  items: readonly MistakePuzzleItem[],
  side: "both" | "white" | "black" = "both",
): BlunderSquareHeatmapReport {
  const map = new Map<
    Square,
    { count: number; unsolvedCount: number; totalCpLoss: number; itemIds: string[] }
  >();

  let totalMapped = 0;
  for (const item of items) {
    if (side !== "both" && item.sideToMove !== side) continue;
    const sq = extractBlunderSquare(item);
    if (!sq) continue;
    totalMapped += 1;
    const prev = map.get(sq);
    const cpLoss = typeof item.cpLoss === "number" && item.cpLoss > 0 ? item.cpLoss : 150;
    if (prev) {
      prev.count += 1;
      if (!item.solved) prev.unsolvedCount += 1;
      prev.totalCpLoss += cpLoss;
      prev.itemIds.push(item.id);
    } else {
      map.set(sq, {
        count: 1,
        unsolvedCount: item.solved ? 0 : 1,
        totalCpLoss: cpLoss,
        itemIds: [item.id],
      });
    }
  }

  let maxCount = 0;
  for (const entry of map.values()) {
    if (entry.count > maxCount) maxCount = entry.count;
  }

  const cells: HeatmapSquareCell[] = [];
  const bySquare: Record<string, HeatmapSquareCell> = {};

  for (const rank of RANKS) {
    for (const file of FILES) {
      const square = `${file}${rank}` as Square;
      const entry = map.get(square);
      const count = entry?.count ?? 0;
      let intensity: 0 | 1 | 2 | 3 | 4 = 0;
      if (count > 0 && maxCount > 0) {
        const ratio = count / maxCount;
        if (ratio >= 0.85) intensity = 4;
        else if (ratio >= 0.6) intensity = 3;
        else if (ratio >= 0.35) intensity = 2;
        else intensity = 1;
      }
      const cell: HeatmapSquareCell = {
        square,
        file,
        rank,
        count,
        unsolvedCount: entry?.unsolvedCount ?? 0,
        totalCpLoss: entry?.totalCpLoss ?? 0,
        intensity,
        itemIds: entry?.itemIds ?? [],
      };
      cells.push(cell);
      bySquare[square] = cell;
    }
  }

  const hotSquares = cells
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count || b.totalCpLoss - a.totalCpLoss)
    .slice(0, 6);

  return { cells, bySquare, maxCount, totalMapped, hotSquares };
}
