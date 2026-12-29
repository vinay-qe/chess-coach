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
  solutionUci?: string[];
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

function tokenizePvLine(line: string): string[] {
  return line
    .trim()
    .split(/\s+/)
    .filter((tok) => tok && !/^\d+\.+$/.test(tok))
    .map(cleanMoveToken)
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
  const { fen, acceptedUci, solutionUci, bestSan, topLinesSan } = params;

  for (const cand of acceptedUci ?? []) {
    const resolved = tryMove(fen, cand);
    if (resolved) return resolved;
  }

  if (solutionUci && solutionUci.length > 0) {
    const resolved = tryMove(fen, solutionUci[0]);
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
 * Resolves a multi-ply forcing sequence from `solutionUci` or `topLinesSan[0]`.
 * By default trims trailing opponent reply so sequence length is odd (1, 3, 5),
 * letting the player execute the final move. Set `trimToPlayerEnd: false` when
 * keeping full even-ply sequences (e.g., 4-ply Endurance puzzles).
 */
export function resolveSolutionSequence(
  params: MistakeMoveCandidates,
  maxPlies = 5,
  options?: { trimToPlayerEnd?: boolean },
): ResolvedMistakeMove[] {
  const trimToPlayerEnd = options?.trimToPlayerEnd ?? true;
  const replayTokens = (tokens: string[]): ResolvedMistakeMove[] => {
    const out: ResolvedMistakeMove[] = [];
    let curFen = params.fen;
    for (const tok of tokens.slice(0, maxPlies)) {
      const mv = tryMove(curFen, tok);
      if (!mv) break;
      out.push(mv);
      curFen = mv.afterFen;
    }
    if (trimToPlayerEnd && out.length >= 2 && out.length % 2 === 0) {
      out.pop();
    }
    return out;
  };

  if (params.solutionUci && params.solutionUci.length >= 2) {
    const seq = replayTokens(params.solutionUci);
    if (seq.length >= 1) return seq;
  }

  if (params.topLinesSan && params.topLinesSan.length > 0) {
    const tokens = tokenizePvLine(params.topLinesSan[0]);
    if (tokens.length >= 2) {
      const seq = replayTokens(tokens);
      if (seq.length >= 2) return seq;
    }
  }

  const best = resolveBestMove(params);
  return best ? [best] : [];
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

/**
 * Validates step `stepIndex` of a multi-ply mistake sequence.
 * At `stepIndex === 0`, also accepts alternative single-ply accepted moves.
 */
export function isAcceptedMistakeStepMove(
  params: MistakeMoveCandidates,
  sequence: readonly ResolvedMistakeMove[],
  stepIndex: number,
  orig: Key,
  dest: Key,
): ResolvedMistakeMove | null {
  const expected = sequence[stepIndex];
  if (expected && expected.from === orig && expected.to === dest) {
    return expected;
  }
  if (stepIndex === 0) {
    return isAcceptedMistakeMove(params, orig, dest);
  }
  return null;
}
