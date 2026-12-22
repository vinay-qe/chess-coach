import { Chess } from "chess.js";
import type { Key } from "@lichess-org/chessground/types";

export interface ResolvedMistakeMove {
  from: Key;
  to: Key;
  promotion?: "q" | "r" | "b" | "n";
  uci: string;
  san: string;
  afterFen: string;
}

export interface MistakeMoveCandidates {
  fen: string;
  acceptedUci?: string[];
  bestSan?: string;
  topLinesSan?: string[];
}

const UCI_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i;
const MOVE_NUM_PREFIX_RE = /^\d+\.\.\.\s*|^\d+\.\s*/;
const TRAILING_NAG_RE = /[!?]+$/;

function cleanMoveToken(raw: string): string {
  return raw
    .trim()
    .replace(MOVE_NUM_PREFIX_RE, "")
    .replace(TRAILING_NAG_RE, "")
    .trim();
}

function tryMove(fen: string, rawToken: string): ResolvedMistakeMove | null {
  const token = cleanMoveToken(rawToken);
  if (!token) return null;

  try {
    const chess = new Chess(fen);
    const uciMatch = token.match(UCI_RE);
    const mv = uciMatch
      ? chess.move({
          from: uciMatch[1].toLowerCase(),
          to: uciMatch[2].toLowerCase(),
          promotion: uciMatch[3]?.toLowerCase() as
            | "q"
            | "r"
            | "b"
            | "n"
            | undefined,
        })
      : chess.move(token);

    if (!mv) return null;

    const promo = mv.promotion as "q" | "r" | "b" | "n" | undefined;
    return {
      from: mv.from as Key,
      to: mv.to as Key,
      ...(promo ? { promotion: promo } : {}),
      uci: `${mv.from}${mv.to}${promo ?? ""}`,
      san: mv.san,
      afterFen: chess.fen(),
    };
  } catch {
    return null;
  }
}

function extractBestSanAlternatives(bestSan?: string): string[] {
  if (!bestSan) return [];
  return bestSan
    .split("/")
    .map((part) => cleanMoveToken(part).split(/\s+/)[0] ?? "")
    .filter(Boolean);
}

function extractTopLineFirstTokens(topLinesSan?: string[]): string[] {
  if (!topLinesSan) return [];
  return topLinesSan
    .map((line) => cleanMoveToken(line).split(/\s+/)[0] ?? "")
    .filter(Boolean);
}

/**
 * Resolves the best move for a mistake puzzle reliably from UCI, SAN (including
 * move-number prefixes and `/`-separated alternatives), or the first token of
 * cached Top Lines. Never calls WASM or network APIs.
 */
export function resolveBestMove(
  params: MistakeMoveCandidates,
): ResolvedMistakeMove | null {
  const { fen, acceptedUci, bestSan, topLinesSan } = params;

  for (const cand of acceptedUci ?? []) {
    const resolved = tryMove(fen, cand);
    if (resolved) return resolved;
  }

  for (const alt of extractBestSanAlternatives(bestSan)) {
    const resolved = tryMove(fen, alt);
    if (resolved) return resolved;
  }

  for (const tok of extractTopLineFirstTokens(topLinesSan)) {
    const resolved = tryMove(fen, tok);
    if (resolved) return resolved;
  }

  return null;
}

/**
 * Checks whether a user move `(orig, dest)` matches any accepted UCI entry or
 * the SAN-derived best move. Returns the resolved move (with `afterFen`) when
 * accepted, or `null` otherwise.
 */
export function isAcceptedMistakeMove(
  params: MistakeMoveCandidates,
  orig: Key,
  dest: Key,
): ResolvedMistakeMove | null {
  const { fen, acceptedUci } = params;

  for (const cand of acceptedUci ?? []) {
    const resolved = tryMove(fen, cand);
    if (resolved && resolved.from === orig && resolved.to === dest) {
      return resolved;
    }
  }

  const best = resolveBestMove(params);
  if (best && best.from === orig && best.to === dest) {
    return best;
  }

  return null;
}
