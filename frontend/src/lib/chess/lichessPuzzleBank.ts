import { Chess } from "chess.js";
import type { LichessPuzzleEntry } from "./adaptiveMotifRamp.ts";

export const LICHESS_CC0_CSV_URL = "/data/lichess_cc0_puzzles.csv";

export const LICHESS_THEME_TO_MOTIF: Record<string, string> = {
  hangingpiece: "hanging_material",
  trappedpiece: "hanging_material",
  fork: "fork",
  doublecheck: "fork",
  pin: "pin",
  skewer: "skewer",
  backrankmate: "back_rank_weakness",
  discoveredattack: "discovered_attack",
  deflection: "missed_opponent_threat",
  overloading: "missed_opponent_threat",
  attraction: "one_move_tactical",
  clearance: "one_move_tactical",
  interference: "one_move_tactical",
  kingsideattack: "king_safety",
  exposedking: "king_safety",
  matein1: "king_safety",
  matein2: "calculation_collapse",
  matein3: "calculation_collapse",
  opening: "opening_time_loss",
  endgame: "endgame_technique",
  pawnendgame: "endgame_technique",
  rookendgame: "endgame_technique",
};

export const MOTIF_RELATED_KEYS: Record<string, readonly string[]> = {
  hanging_material: ["hanging_material", "loose_piece", "undefended_piece"],
  loose_piece: ["hanging_material", "loose_piece", "undefended_piece"],
  undefended_piece: ["hanging_material", "loose_piece", "undefended_piece"],
  one_move_tactical: ["one_move_tactical", "fork", "pin", "skewer", "discovered_attack"],
  fork: ["fork", "one_move_tactical"],
  pin: ["pin", "one_move_tactical"],
  skewer: ["skewer", "one_move_tactical"],
  discovered_attack: ["discovered_attack", "one_move_tactical"],
  back_rank_weakness: ["back_rank_weakness", "king_safety"],
  missed_opponent_threat: ["missed_opponent_threat", "hanging_material", "one_move_tactical"],
  king_safety: ["king_safety", "back_rank_weakness"],
  calculation_collapse: ["calculation_collapse", "one_move_tactical"],
  opening_time_loss: ["opening_time_loss", "opening_deviation"],
  opening_deviation: ["opening_time_loss", "opening_deviation"],
  endgame_technique: ["endgame_technique"],
};

let cachedCsvText: string | null = null;
let cachedCsvPromise: Promise<string | null> | null = null;

function normalizeMotif(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const token = raw
    .trim()
    .toLowerCase()
    .replaceAll("-", "_")
    .replaceAll(/\s+/g, "_");
  if (!token || token === "any" || token === "*") return null;
  return token;
}

function mapThemesToMotifs(themes: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const theme of themes) {
    const mapped = LICHESS_THEME_TO_MOTIF[theme.trim().toLowerCase()];
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out;
}

function matchesMotif(
  mappedMotifs: readonly string[],
  rawThemes: readonly string[],
  target: string | null,
): boolean {
  if (!target) return true;
  const accepted = new Set(MOTIF_RELATED_KEYS[target] ?? [target]);
  if (mappedMotifs.some((m) => accepted.has(m))) return true;
  const rawLower = new Set(rawThemes.map((t) => t.trim().toLowerCase()));
  return rawLower.has(target.replaceAll("_", ""));
}

function extractFullmoveNumber(fen: string): number {
  const parts = fen.trim().split(/\s+/);
  const n = Number(parts[5] ?? "1");
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

export interface ParseLichessCsvOptions {
  motif?: string | null;
  targetRating?: number;
  ratingWindow?: number;
  minPlies?: number;
  limit?: number;
}

/**
 * Parses Lichess CC0 puzzle CSV rows, validates every setup + solution move
 * with chess.js, and ranks results by Elo proximity to `targetRating`.
 */
export function parseLichessPuzzleCsv(
  csvText: string,
  options?: ParseLichessCsvOptions,
): LichessPuzzleEntry[] {
  const normMotif = normalizeMotif(options?.motif);
  const targetRating = options?.targetRating ?? 1500;
  const ratingWindow = options?.ratingWindow ?? 700;
  const minPlies = Math.max(1, options?.minPlies ?? 1);
  const limit = Math.max(1, Math.min(options?.limit ?? 50, 100));

  const lines = csvText.trim().split(/\r?\n/);
  const parsed: Array<{ entry: LichessPuzzleEntry; diff: number }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split(",");
    if (cols.length < 4) continue;
    const puzzleId = cols[0].trim();
    if (puzzleId.toLowerCase() === "puzzleid") continue;

    const fenBeforeSetup = cols[1].trim();
    const movesUci = cols[2].trim().split(/\s+/).filter(Boolean);
    const rating = Math.round(Number(cols[3].trim()));
    if (!Number.isFinite(rating) || movesUci.length < 2) continue;

    const themes = (cols[7] ?? "").trim().split(/\s+/).filter(Boolean);
    const openingRaw = (cols[9] ?? "").trim();

    if (movesUci.length - 1 < minPlies) continue;
    const diff = Math.abs(rating - targetRating);
    if (diff > ratingWindow) continue;

    const mappedMotifs = mapThemesToMotifs(themes);
    if (!matchesMotif(mappedMotifs, themes, normMotif)) continue;

    try {
      const board = new Chess(fenBeforeSetup);
      const sUci = movesUci[0];
      const setupMv = board.move({
        from: sUci.slice(0, 2),
        to: sUci.slice(2, 4),
        promotion: sUci.slice(4, 5) || undefined,
      });
      if (!setupMv) continue;

      const solverFen = board.fen();
      const sideToMove: "white" | "black" = board.turn() === "w" ? "white" : "black";
      const solutionUci: string[] = [];
      const solutionSan: string[] = [];

      let valid = true;
      for (const uci of movesUci.slice(1)) {
        const mv = board.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci.slice(4, 5) || undefined,
        });
        if (!mv) {
          valid = false;
          break;
        }
        solutionUci.push(`${mv.from}${mv.to}${mv.promotion ?? ""}`);
        solutionSan.push(mv.san);
      }
      if (!valid || solutionUci.length === 0) continue;

      const primaryMotif = mappedMotifs[0] ?? "one_move_tactical";
      const moveNumber = extractFullmoveNumber(solverFen);
      const opening = openingRaw.replaceAll("_", " ").trim() || "Lichess Transfer";

      parsed.push({
        diff,
        entry: {
          id: `lichess-${puzzleId}`,
          sourceGame: "Transfer Bank (Lichess CC0)",
          sourceType: "online",
          sourceDetail: "Lichess CC0",
          opening,
          eco: "CC0",
          severity: "mistake",
          sideToMove,
          fen: solverFen,
          playedSan: setupMv.san,
          playedUci: `${setupMv.from}${setupMv.to}${setupMv.promotion ?? ""}`,
          bestSan: solutionSan[0],
          acceptedUci: [solutionUci[0]],
          solutionUci,
          solutionSan,
          plyCount: solutionUci.length,
          moveNumber,
          themes,
          rating,
          coachExplanation: `Engine-verified Transfer Bank puzzle (${rating} Elo) — find ${solutionSan[0]}.`,
          evalBeforeAfter: `${rating} Elo`,
          solved: false,
          tacticalMotif: primaryMotif,
        },
      });
    } catch {
      // Skip malformed rows cleanly
    }
  }

  parsed.sort((a, b) => a.diff - b.diff || a.entry.id.localeCompare(b.entry.id));
  return parsed.slice(0, limit).map((x) => x.entry);
}

/**
 * Converts a backend `/api/v1/puzzles/motif` row into a `LichessPuzzleEntry`,
 * preserving full multi-ply `solution_uci` / `solution_san` sequences.
 */
export function mapBackendPuzzleToEntry(
  raw: Record<string, unknown>,
  fallbackMotif?: string | null,
  fallbackRating = 1500,
): LichessPuzzleEntry | null {
  const fen = String(raw.fen ?? "").trim();
  const bestSan = String(raw.best_san ?? "").trim();
  if (!fen || !bestSan) return null;

  const solutionUci = Array.isArray(raw.solution_uci)
    ? raw.solution_uci.map(String).filter(Boolean)
    : [];
  const solutionSan = Array.isArray(raw.solution_san)
    ? raw.solution_san.map(String).filter(Boolean)
    : [];
  const acceptedUci = Array.isArray(raw.accepted_uci)
    ? raw.accepted_uci.map(String).filter(Boolean)
    : solutionUci.length > 0
      ? [solutionUci[0]]
      : [];
  const rating = typeof raw.rating === "number" ? Math.round(raw.rating) : fallbackRating;
  const plyCount =
    typeof raw.ply_count === "number"
      ? raw.ply_count
      : solutionUci.length > 0
        ? solutionUci.length
        : 1;

  return {
    id: String(raw.id ?? `lichess-${Math.random().toString(36).slice(2, 8)}`),
    sourceGame: "Transfer Bank (Lichess CC0)",
    sourceType: "online",
    sourceDetail: "Lichess CC0",
    opening: String(raw.opening ?? "Lichess Transfer"),
    eco: "CC0",
    severity: "mistake",
    sideToMove: raw.side_to_move === "black" ? "black" : "white",
    fen,
    playedSan: String(raw.setup_san ?? "…"),
    playedUci: String(raw.setup_uci ?? ""),
    bestSan,
    acceptedUci,
    solutionUci: solutionUci.length > 0 ? solutionUci : undefined,
    solutionSan: solutionSan.length > 0 ? solutionSan : undefined,
    plyCount,
    moveNumber: extractFullmoveNumber(fen),
    themes: Array.isArray(raw.themes) ? raw.themes.map(String) : undefined,
    rating,
    coachExplanation: `Engine-verified Transfer Bank puzzle (${rating} Elo) — find ${bestSan}.`,
    evalBeforeAfter: `${rating} Elo`,
    solved: false,
    tacticalMotif: String(raw.primary_motif ?? fallbackMotif ?? "one_move_tactical"),
  };
}

async function fetchLocalCc0CsvText(): Promise<string | null> {
  if (cachedCsvText) return cachedCsvText;
  if (typeof fetch !== "function") return null;
  if (!cachedCsvPromise) {
    cachedCsvPromise = fetch(LICHESS_CC0_CSV_URL)
      .then((res) => (res.ok ? res.text() : null))
      .then((txt) => {
        if (txt && txt.includes("PuzzleId")) {
          cachedCsvText = txt;
          return txt;
        }
        return null;
      })
      .catch(() => null);
  }
  return cachedCsvPromise;
}

/**
 * Loads rating-matched, engine-verified Lichess CC0 Transfer Bank puzzles.
 * Order: backend `/api/v1/puzzles/motif` (when configured & online) -> local static CC0 CSV.
 * Used strictly as Transfer Bank backfill when the player has fewer matching personal positions.
 */
export async function loadTransferBankPuzzles(options?: {
  motif?: string | null;
  targetRating?: number;
  minPlies?: number;
  limit?: number;
  isOnline?: boolean;
}): Promise<LichessPuzzleEntry[]> {
  const motif = normalizeMotif(options?.motif);
  const targetRating = Math.round(options?.targetRating ?? 1500);
  const minPlies = Math.max(1, options?.minPlies ?? 1);
  const limit = Math.max(1, options?.limit ?? 6);
  const isOnline = options?.isOnline ?? true;

  const apiBase =
    typeof process !== "undefined" ? process.env?.NEXT_PUBLIC_API_URL ?? "" : "";
  if (isOnline && apiBase && typeof fetch === "function") {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const q = new URLSearchParams({
        motif: motif ?? "any",
        rating: String(targetRating),
        min_plies: String(minPlies),
        limit: String(limit),
      });
      const resp = await fetch(
        `${apiBase.replace(/\/$/, "")}/api/v1/puzzles/motif?${q.toString()}`,
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (resp.ok) {
        const json = (await resp.json()) as { puzzles?: unknown[] };
        if (Array.isArray(json.puzzles) && json.puzzles.length > 0) {
          const mapped = json.puzzles
            .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
            .map((p) => mapBackendPuzzleToEntry(p, motif, targetRating))
            .filter((p): p is LichessPuzzleEntry => p !== null);
          if (mapped.length > 0) return mapped;
        }
      }
    } catch {
      // Fall back to bundled CC0 CSV
    }
  }

  const csvText = await fetchLocalCc0CsvText();
  if (!csvText) return [];
  return parseLichessPuzzleCsv(csvText, {
    motif,
    targetRating,
    ratingWindow: 700,
    minPlies,
    limit,
  });
}
