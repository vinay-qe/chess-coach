import { Chess, type Square } from "chess.js";
import type { Key } from "@lichess-org/chessground/types";

export interface SavedWorkbenchGame {
  id: string;
  title: string;
  white: string;
  black: string;
  result: string;
  date: string;
  pgn: string;
  plyCount: number;
  savedAt: string;
}

/** Build Chessground legal move destinations map from a chess.js instance. */
export function toDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const move of chess.moves({ verbose: true })) {
    const from = move.from as Key;
    const list = dests.get(from) ?? [];
    if (!list.includes(move.to as Key)) {
      list.push(move.to as Key);
    }
    dests.set(from, list);
  }
  return dests;
}

/** Check whether moving from `orig` to `dest` requires choosing a promotion piece. */
export function isPromotionMove(chess: Chess, orig: string, dest: string): boolean {
  const piece = chess.get(orig as Square);
  if (!piece || piece.type !== "p") return false;
  const targetRank = dest[1];
  if ((piece.color === "w" && targetRank !== "8") || (piece.color === "b" && targetRank !== "1")) {
    return false;
  }
  return chess
    .moves({ square: orig as Square, verbose: true })
    .some((m) => m.to === dest && Boolean(m.promotion));
}

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Compute material advantage (+ means White ahead, - means Black ahead). */
export function getMaterialDiff(fen: string): number {
  const placement = fen.split(" ")[0] ?? "";
  let score = 0;
  for (const ch of placement) {
    const lower = ch.toLowerCase();
    if (!(lower in PIECE_VALUES)) continue;
    const val = PIECE_VALUES[lower];
    score += ch === lower ? -val : val;
  }
  return score;
}

const STORAGE_KEY = "chess_coach_workbench_games_v1";

export function loadSavedWorkbenchGames(): SavedWorkbenchGame[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedWorkbenchGame[]) : [];
  } catch {
    return [];
  }
}

export function persistSavedWorkbenchGames(games: SavedWorkbenchGame[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(games));
  } catch {
    // Ignore storage quota errors
  }
}

const FIGURINE_MAP: Record<string, string> = {
  K: "♔",
  Q: "♕",
  R: "♖",
  B: "♗",
  N: "♘",
};

/** Render SAN using crisp non-emoji chess figurines (e.g. Nf3 -> ♘f3, b8=Q -> b8=♕). */
export function formatFigurineSan(san: string): string {
  if (!san) return san;
  let out = san;
  if (out[0] in FIGURINE_MAP) {
    out = FIGURINE_MAP[out[0]] + out.slice(1);
  }
  out = out.replace(/=([QRBN])/, (_, p: string) => `=${FIGURINE_MAP[p] ?? p}`);
  return out;
}

