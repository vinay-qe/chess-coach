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

export interface SampleGame {
  id: string;
  title: string;
  subtitle: string;
  pgn: string;
}

export const SAMPLE_GAMES: SampleGame[] = [
  {
    id: "opera-game",
    title: "Morphy vs. Duke Karl & Count Isouard",
    subtitle: "Paris Opera House, 1858 · 17 moves",
    pgn: `[Event "Paris Opera"]
[Site "Paris FRA"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]
[ECO "C41"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`,
  },
  {
    id: "immortal-sac",
    title: "Kasparov vs. Topalov",
    subtitle: "Wijk aan Zee, 1999 · Opening & king hunt",
    pgn: `[Event "Hoogovens"]
[Site "Wijk aan Zee NED"]
[Date "1999.01.20"]
[White "Garry Kasparov"]
[Black "Veselin Topalov"]
[Result "1-0"]
[ECO "B07"]

1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7 8. Bh6
Bxh6 9. Qxh6 Bb7 10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O 14. Nb3 exd4
15. Rxd4 c5 16. Rd1 Nb6 17. g3 Kb8 18. Na5 Ba8 19. Bh3 d5 20. Qf4+ Ka7 21. Rhe1
d4 22. Nd5 Nbxd5 23. exd5 Qd6 24. Rxd4 cxd4 25. Re7+ Kb6 26. Qxd4+ Kxa5 27. b4+
Ka4 28. Qc3 Qxd5 29. Ra7 Bb7 30. Rxb7 Qc4 31. Qxf6 Kxa3 32. Qxa6+ Kxb4 33. c3+
Kxc3 34. Qa1+ Kd2 35. Qb2+ Kd1 36. Bf1 Rd2 37. Rd7 Rxd7 38. Bxc4 bxc4 39. Qxh8
Rd3 40. Qa8 c3 41. Qa4+ Ke1 42. f4 f5 43. Kc1 Rd2 44. Qa7 1-0`,
  },
];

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

