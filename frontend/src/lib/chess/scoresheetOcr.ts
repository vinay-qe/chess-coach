import { Chess } from "chess.js";
import type { ByokSettings } from "../aow/byokStorage";

export interface SanitizedOcrResult {
  validPgn: string;
  validSanMoves: string[];
  flaggedToken: string | null;
}

export type OcrGameResult = "1-0" | "0-1" | "1/2-1/2" | "*";

export type OcrPlyStatus = "green" | "amber" | "red" | "queued" | "suspect";

export interface OcrValidatedPly {
  plyIndex: number;
  moveNumber: number;
  color: "w" | "b";
  rawToken: string;
  san: string | null;
  status: OcrPlyStatus;
  repairReason?: string;
  candidates: string[];
}

export interface OcrReviewState {
  plies: OcrValidatedPly[];
  rawTokens: string[];
  validSanMoves: string[];
  validPgn: string;
  greenCount: number;
  amberCount: number;
  redCount: number;
  suspectCount: number;
  queuedCount: number;
  ambiguousCount: number;
  firstIssueIndex: number | null;
  remainingRawTokens: string[];
}

export interface ParsedOcrScoresheet extends SanitizedOcrResult {
  white: string | null;
  black: string | null;
  result: OcrGameResult | null;
  event: string | null;
  review: OcrReviewState;
}

function normalizeOcrName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/^["']|["']$/g, "").trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (
    lower === "?" ||
    lower === "white" ||
    lower === "black" ||
    lower === "unknown" ||
    lower === "tbd" ||
    lower === "n/a" ||
    lower === "none"
  ) {
    return null;
  }
  return cleaned;
}

function normalizeOcrResult(value: unknown): OcrGameResult | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/^["']|["']$/g, "").replace(/½/g, "1/2");
  if (cleaned === "1-0" || cleaned === "0-1" || cleaned === "1/2-1/2" || cleaned === "*") {
    return cleaned;
  }
  if (/^1\s*-\s*0$/.test(cleaned)) return "1-0";
  if (/^0\s*-\s*1$/.test(cleaned)) return "0-1";
  if (/^1\/2\s*-\s*1\/2$/.test(cleaned) || /^0\.5\s*-\s*0\.5$/.test(cleaned)) {
    return "1/2-1/2";
  }
  return null;
}

function buildPgnFromMoves(moves: string[]): string {
  const pairs: string[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const white = moves[i];
    const black = moves[i + 1];
    pairs.push(black ? `${moveNum}. ${white} ${black}` : `${moveNum}. ${white}`);
  }
  return pairs.join(" ");
}

/**
 * Extracts normalized raw SAN tokens from arbitrary OCR text, stripping markdown
 * fences, PGN headers, comments, move numbers, NAGs, and trailing results.
 */
export function tokenizeOcrMoves(rawText: string): string[] {
  const cleaned = rawText
    .replace(/```[a-z]*\s*/gi, " ")
    .replace(/```/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .trim();

  if (!cleaned) return [];

  const tokens: string[] = [];
  for (let tok of cleaned.split(/\s+/).filter(Boolean)) {
    if (/^\d+\.+$/.test(tok)) continue;
    tok = tok.replace(/^\d+\.+/, "");
    if (/^(1-0|0-1|1\/2-1\/2|½-½|\*)$/.test(tok)) break;
    tok = tok.replace(/[!?]+$/g, "").replace(/[,;:]+$/g, "");
    if (!tok) continue;
    tokens.push(tok);
  }
  return tokens;
}

function stripSanSuffix(san: string): string {
  return san.replace(/[+#!?]+$/g, "");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = Array.from({ length: n + 1 }, (_, i) => i);
  const curr = new Array<number>(n + 1);
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

function parsePieceHint(tok: string): string | null {
  const cleaned = stripSanSuffix(tok);
  if (/^[KQRBN]/.test(cleaned)) return cleaned[0].toLowerCase();
  if (/^[a-h]([1-8]|x|[a-h])/.test(cleaned)) return "p";
  return null;
}

function parseTargetSquare(tok: string): string | null {
  const cleaned = stripSanSuffix(tok)
    .replace(/=[KQRBN]$/i, "")
    .replace(/[lI]/g, "1");
  const match = cleaned.match(/([a-h][1-8])$/i);
  return match ? match[1].toLowerCase() : null;
}

const OCR_LOOKALIKE_ORDER: Record<string, string[]> = {
  r: ["n", "b", "k"],
  n: ["r", "b"],
  b: ["r", "n"],
  k: ["q", "r"],
  q: ["k", "r"],
};

function rankClosestLegalMoves(
  rawToken: string,
  legalMoves: Array<{
    san: string;
    piece: string;
    from: string;
    to: string;
    captured?: string;
  }>,
  fenBefore: string,
  nextRawToken?: string,
  limit = 6,
): string[] {
  const rawStripped = stripSanSuffix(rawToken).toLowerCase();
  const targetSq = parseTargetSquare(rawToken);
  const pieceHint = parsePieceHint(rawToken);
  const rawHasX = /x/i.test(rawToken);
  const lookalikes = pieceHint ? (OCR_LOOKALIKE_ORDER[pieceHint] ?? []) : [];

  return legalMoves
    .map((m) => {
      let score = 0;
      if (targetSq) {
        if (m.to === targetSq) score += 50;
        else {
          if (m.to[0] === targetSq[0]) score += 10;
          if (m.to[1] === targetSq[1]) score += 10;
        }
      }
      if (pieceHint && m.piece === pieceHint) score += 15;
      else if (lookalikes.length > 0) {
        const idx = lookalikes.indexOf(m.piece);
        if (idx !== -1) score += Math.max(1, 3 - idx);
      }
      if (rawHasX && m.captured) score += 8;
      const dist = levenshtein(rawStripped, stripSanSuffix(m.san).toLowerCase());
      score += Math.max(0, 20 - dist * 5);

      if (nextRawToken && m.to === targetSq) {
        try {
          const probe = new Chess(fenBefore);
          probe.move(m.san);
          if (probe.move(nextRawToken)) score += 5;
        } catch {
          // ignore
        }
      }
      return { san: m.san, score };
    })
    .sort((a, b) => b.score - a.score || a.san.localeCompare(b.san))
    .slice(0, limit)
    .map((entry) => entry.san);
}

const CLEAN_SAN_SYNTAX_RE =
  /^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?)[+#]?$/;

function isCleanSanSyntax(tok: string): boolean {
  return CLEAN_SAN_SYNTAX_RE.test(tok.trim());
}

/**
 * Walks an OCR token list from the starting position on chess.js and classifies
 * every extracted ply across the full sheet:
 * - Green: direct legal match
 * - Amber: auto-repaired shorthand or disambiguated OCR quirk with 1-click chips
 * - Red: first illegal move (stops strictly legal PGN prefix)
 * - Suspect: downstream token that looks ambiguous/garbled even under speculative lookahead
 * - Queued: downstream token with plausible SAN awaiting upstream Red fix
 */
export function validateAndRepairOcrTokens(rawTokens: string[]): OcrReviewState {
  const chess = new Chess();
  const plies: OcrValidatedPly[] = [];
  const validSanMoves: string[] = [];
  let greenCount = 0;
  let amberCount = 0;
  let redCount = 0;
  let suspectCount = 0;
  let queuedCount = 0;
  let firstIssueIndex: number | null = null;
  let remainingRawTokens: string[] = [];

  for (let i = 0; i < rawTokens.length; i += 1) {
    const rawToken = rawTokens[i];
    const moveNumber = Math.floor(i / 2) + 1;
    const color: "w" | "b" = i % 2 === 0 ? "w" : "b";
    const stripped = stripSanSuffix(rawToken);

    // 0. Flag digit-zero / lowercase castling ("0-0", "0-0-0", "o-o") as Amber before
    // chess.js accepts them silently as legal.
    const rawCastleMatch = stripped.match(/^([0Oo]-[0Oo](?:-[0Oo])?)$/);
    if (rawCastleMatch && !/^O-O(?:-O)?$/.test(rawCastleMatch[1])) {
      const legalMoves = chess.moves({ verbose: true });
      const targetCastle = rawCastleMatch[1].length === 5 ? "O-O-O" : "O-O";
      const found = legalMoves.find((m) => stripSanSuffix(m.san) === targetCastle);
      if (found) {
        chess.move(found.san);
        plies.push({
          plyIndex: i,
          moveNumber,
          color,
          rawToken,
          san: found.san,
          status: "amber",
          repairReason: `Normalized castling "${rawToken}" → ${found.san}`,
          candidates: [found.san],
        });
        validSanMoves.push(found.san);
        amberCount += 1;
        if (firstIssueIndex === null) firstIssueIndex = i;
        continue;
      }
    }

    // 1. Green: direct legal SAN match
    try {
      const moved = chess.move(rawToken);
      if (moved) {
        plies.push({
          plyIndex: i,
          moveNumber,
          color,
          rawToken,
          san: moved.san,
          status: "green",
          candidates: [],
        });
        validSanMoves.push(moved.san);
        greenCount += 1;
        continue;
      }
    } catch {
      // Fall through to Amber auto-repair
    }

    const legalMoves = chess.moves({ verbose: true });

    // 2b. Amber: pawn capture shorthand like "dc", "ed", "dc5", "dxc", "exd"
    const pawnCapMatch = stripped.match(/^([a-h])x?([a-h])([1-8])?$/i);
    if (pawnCapMatch && pawnCapMatch[1].toLowerCase() !== pawnCapMatch[2].toLowerCase()) {
      const fromFile = pawnCapMatch[1].toLowerCase();
      const toFile = pawnCapMatch[2].toLowerCase();
      const toRank = pawnCapMatch[3] ?? null;
      const matches = legalMoves.filter(
        (m) =>
          m.piece === "p" &&
          Boolean(m.captured) &&
          m.from[0] === fromFile &&
          m.to[0] === toFile &&
          (!toRank || m.to[1] === toRank),
      );
      if (matches.length >= 1) {
        const chosen = matches[0];
        chess.move(chosen.san);
        plies.push({
          plyIndex: i,
          moveNumber,
          color,
          rawToken,
          san: chosen.san,
          status: "amber",
          repairReason:
            matches.length === 1
              ? `Expanded shorthand "${rawToken}" → ${chosen.san}`
              : `Ambiguous capture "${rawToken}" — confirm choice`,
          candidates: matches.map((m) => m.san),
        });
        validSanMoves.push(chosen.san);
        amberCount += 1;
        if (firstIssueIndex === null) firstIssueIndex = i;
        continue;
      }
    }

    // 2c. Amber: case / missing "x" / OCR "l"->"1" / missing "+" cleanup
    const normalizedOcr = stripped
      .replace(/([a-h])[lI]$/i, "$11")
      .replace(/([a-h])([1-8])$/i, (_all, f: string, r: string) => `${f.toLowerCase()}${r}`);
    const exactIgnoreCase = legalMoves.filter(
      (m) => stripSanSuffix(m.san).toLowerCase() === normalizedOcr.toLowerCase(),
    );
    const missingXMatch =
      exactIgnoreCase.length === 0
        ? legalMoves.filter(
            (m) =>
              stripSanSuffix(m.san).replace(/x/g, "").toLowerCase() ===
              normalizedOcr.replace(/x/g, "").toLowerCase(),
          )
        : [];
    const repairedMatches = exactIgnoreCase.length > 0 ? exactIgnoreCase : missingXMatch;
    if (repairedMatches.length >= 1) {
      const chosen = repairedMatches[0];
      chess.move(chosen.san);
      plies.push({
        plyIndex: i,
        moveNumber,
        color,
        rawToken,
        san: chosen.san,
        status: "amber",
        repairReason:
          exactIgnoreCase.length > 0
            ? `Cleaned OCR formatting "${rawToken}" → ${chosen.san}`
            : `Restored capture marker "${rawToken}" → ${chosen.san}`,
        candidates: repairedMatches.map((m) => m.san),
      });
      validSanMoves.push(chosen.san);
      amberCount += 1;
      if (firstIssueIndex === null) firstIssueIndex = i;
      continue;
    }

    // 2d. Amber: missing disambiguation (e.g., "Nd7" when Nbd7 / Nfd7 are legal)
    const disambigMatch = normalizedOcr.match(/^([KQRBN])(x?)([a-h][1-8])$/i);
    if (disambigMatch) {
      const pieceType = disambigMatch[1].toLowerCase();
      const targetSq = disambigMatch[3].toLowerCase();
      const matches = legalMoves.filter(
        (m) => m.piece === pieceType && m.to === targetSq,
      );
      if (matches.length >= 1) {
        // Pick a candidate that keeps the immediately following token legal if possible
        let chosen = matches[0];
        const nextTok = rawTokens[i + 1];
        if (matches.length > 1 && nextTok) {
          for (const candidate of matches) {
            const lookahead = new Chess(chess.fen());
            try {
              lookahead.move(candidate.san);
              const nextOk = lookahead.move(nextTok);
              if (nextOk) {
                chosen = candidate;
                break;
              }
            } catch {
              // Try next candidate
            }
          }
        }
        chess.move(chosen.san);
        plies.push({
          plyIndex: i,
          moveNumber,
          color,
          rawToken,
          san: chosen.san,
          status: "amber",
          repairReason:
            matches.length === 1
              ? `Disambiguated "${rawToken}" → ${chosen.san}`
              : `Multiple pieces can reach ${targetSq} — tap to confirm`,
          candidates: matches.map((m) => m.san),
        });
        validSanMoves.push(chosen.san);
        amberCount += 1;
        if (firstIssueIndex === null) firstIssueIndex = i;
        continue;
      }
    }

    // 3. Red: illegal move — stop strictly legal prefix, but keep scanning ALL remaining
    // tokens on the sheet via a speculative shadow board so every ambiguous move is visible.
    const candidates = rankClosestLegalMoves(
      rawToken,
      legalMoves,
      chess.fen(),
      rawTokens[i + 1],
      6,
    );
    plies.push({
      plyIndex: i,
      moveNumber,
      color,
      rawToken,
      san: null,
      status: "red",
      repairReason: `"${rawToken}" is not legal here — tap the closest move or edit SAN`,
      candidates,
    });
    redCount += 1;
    if (firstIssueIndex === null) firstIssueIndex = i;
    remainingRawTokens = rawTokens.slice(i + 1);

    const shadowChess = new Chess(chess.fen());
    let shadowAlive = false;
    if (candidates.length > 0) {
      try {
        const applied = shadowChess.move(candidates[0]);
        shadowAlive = Boolean(applied);
      } catch {
        shadowAlive = false;
      }
    }

    for (let j = i + 1; j < rawTokens.length; j += 1) {
      const tok = rawTokens[j];
      const dMoveNumber = Math.floor(j / 2) + 1;
      const dColor: "w" | "b" = j % 2 === 0 ? "w" : "b";
      const dStripped = stripSanSuffix(tok);
      const isNonStandardCastle =
        /^([0Oo]-[0Oo](?:-[0Oo])?)$/.test(dStripped) &&
        !/^O-O(?:-O)?$/.test(dStripped);

      if (shadowAlive) {
        let matchedSan: string | null = null;
        try {
          if (isNonStandardCastle) {
            const targetCastle = dStripped.length === 5 ? "O-O-O" : "O-O";
            const found = shadowChess
              .moves({ verbose: true })
              .find((m) => stripSanSuffix(m.san) === targetCastle);
            if (found) {
              shadowChess.move(found.san);
              matchedSan = found.san;
            }
          } else {
            const moved = shadowChess.move(tok);
            if (moved) matchedSan = moved.san;
          }
        } catch {
          matchedSan = null;
        }

        if (matchedSan) {
          plies.push({
            plyIndex: j,
            moveNumber: dMoveNumber,
            color: dColor,
            rawToken: tok,
            san: matchedSan,
            status: "queued",
            repairReason: isNonStandardCastle
              ? `Castling shorthand "${tok}" → ${matchedSan} (will verify after earlier fix)`
              : "Extracted from sheet — will auto-verify once earlier move is fixed",
            candidates: [],
          });
          queuedCount += 1;
          continue;
        }

        const shadowLegal = shadowChess.moves({ verbose: true });
        const specCandidates = rankClosestLegalMoves(
          tok,
          shadowLegal,
          shadowChess.fen(),
          rawTokens[j + 1],
          6,
        );
        const looksLikeNearMiss =
          specCandidates.length > 0 &&
          /^[A-Za-z0-9x=+#-]{2,7}$/.test(tok) &&
          /[a-h]/.test(tok);
        if (looksLikeNearMiss) {
          try {
            shadowChess.move(specCandidates[0]);
          } catch {
            shadowAlive = false;
          }
        } else {
          shadowAlive = false;
        }
        plies.push({
          plyIndex: j,
          moveNumber: dMoveNumber,
          color: dColor,
          rawToken: tok,
          san: null,
          status: "suspect",
          repairReason: `"${tok}" looks ambiguous or misread — click to edit or fix`,
          candidates: specCandidates,
        });
        suspectCount += 1;
        continue;
      }

      if (isCleanSanSyntax(tok)) {
        plies.push({
          plyIndex: j,
          moveNumber: dMoveNumber,
          color: dColor,
          rawToken: tok,
          san: null,
          status: "queued",
          repairReason: "Extracted from sheet — awaiting earlier fix to verify",
          candidates: [],
        });
        queuedCount += 1;
      } else {
        plies.push({
          plyIndex: j,
          moveNumber: dMoveNumber,
          color: dColor,
          rawToken: tok,
          san: null,
          status: "suspect",
          repairReason: `"${tok}" looks ambiguous or garbled — click to edit or drop`,
          candidates: [],
        });
        suspectCount += 1;
      }
    }
    break;
  }

  return {
    plies,
    rawTokens,
    validSanMoves,
    validPgn: buildPgnFromMoves(validSanMoves),
    greenCount,
    amberCount,
    redCount,
    suspectCount,
    queuedCount,
    ambiguousCount: amberCount + redCount + suspectCount,
    firstIssueIndex,
    remainingRawTokens,
  };
}

/**
 * Replaces a flagged Amber/Red ply token with the user's chosen legal SAN move
 * and immediately re-validates all subsequent tokens (one-tap cascade re-check).
 */
export function applyOcrCandidateFix(
  state: OcrReviewState,
  plyIndex: number,
  chosenSan: string,
): OcrReviewState {
  const nextTokens = [...state.rawTokens];
  if (plyIndex < 0 || plyIndex >= nextTokens.length) return state;
  nextTokens[plyIndex] = chosenSan;
  return validateAndRepairOcrTokens(nextTokens);
}

/**
 * Removes a stray OCR token (e.g. a smudge or printed row number) at `plyIndex`
 * and immediately re-validates all subsequent tokens (one-tap cascade re-check).
 */
export function dropOcrTokenAt(
  state: OcrReviewState,
  plyIndex: number,
): OcrReviewState {
  if (plyIndex < 0 || plyIndex >= state.rawTokens.length) return state;
  const nextTokens = [...state.rawTokens];
  nextTokens.splice(plyIndex, 1);
  return validateAndRepairOcrTokens(nextTokens);
}

/**
 * Strips markdown fences, move numbers, comments, and OCR noise, normalizes
 * castling zeros (`0-0` -> `O-O`, `0-0-0` -> `O-O-O`), and replays through
 * chess.js to return the longest valid legal move sequence.
 */
export function sanitizeOcrMoveSequence(rawText: string): SanitizedOcrResult {
  const rawTokens = tokenizeOcrMoves(rawText);
  if (rawTokens.length === 0) {
    return { validPgn: "", validSanMoves: [], flaggedToken: null };
  }

  const chess = new Chess();
  const validSanMoves: string[] = [];
  let flaggedToken: string | null = null;

  for (let tok of rawTokens) {
    if (/^0-0-0([+#])?$/.test(tok)) {
      tok = tok.replace(/^0-0-0/, "O-O-O");
    } else if (/^0-0([+#])?$/.test(tok)) {
      tok = tok.replace(/^0-0/, "O-O");
    }

    try {
      const moved = chess.move(tok);
      if (moved) {
        validSanMoves.push(moved.san);
      } else {
        flaggedToken = tok;
        break;
      }
    } catch {
      flaggedToken = tok;
      break;
    }
  }

  return {
    validPgn: buildPgnFromMoves(validSanMoves),
    validSanMoves,
    flaggedToken,
  };
}

/**
 * Parses a Vision OCR response into structured header metadata (`white`, `black`,
 * `result`, `event`), sanitized legal SAN moves, and a Green/Amber/Red ply review state.
 */
export function parseOcrScoresheetResponse(rawText: string): ParsedOcrScoresheet {
  const unfenced = rawText
    .replace(/```(?:json|pgn|text)?\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  if (!unfenced) {
    return {
      white: null,
      black: null,
      result: null,
      event: null,
      validPgn: "",
      validSanMoves: [],
      flaggedToken: null,
      review: validateAndRepairOcrTokens([]),
    };
  }

  // 1. Prefer JSON object payload when present
  const jsonStart = unfenced.indexOf("{");
  const jsonEnd = unfenced.lastIndexOf("}");
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(unfenced.slice(jsonStart, jsonEnd + 1)) as Record<
        string,
        unknown
      >;
      if (parsed && typeof parsed === "object") {
        const movesField =
          typeof parsed.moves === "string"
            ? parsed.moves
            : typeof parsed.pgn === "string"
              ? parsed.pgn
              : "";
        const review = validateAndRepairOcrTokens(tokenizeOcrMoves(movesField));
        const firstRed = review.plies.find((p) => p.status === "red");
        return {
          white: normalizeOcrName(parsed.white),
          black: normalizeOcrName(parsed.black),
          result: normalizeOcrResult(parsed.result),
          event: normalizeOcrName(parsed.event),
          validPgn: review.validPgn,
          validSanMoves: review.validSanMoves,
          flaggedToken: firstRed ? firstRed.rawToken : null,
          review,
        };
      }
    } catch {
      // Fall through to PGN / labeled-line parser
    }
  }

  // 2. Fallback: extract PGN tag headers `[Key "Value"]` and labeled header lines
  let white: string | null = null;
  let black: string | null = null;
  let result: OcrGameResult | null = null;
  let event: string | null = null;
  const moveLines: string[] = [];

  for (const line of unfenced.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const pgnTag = trimmed.match(/^\[(White|Black|Result|Event)\s+"([^"]*)"\]$/i);
    if (pgnTag) {
      const key = pgnTag[1].toLowerCase();
      const val = pgnTag[2];
      if (key === "white") white = normalizeOcrName(val);
      else if (key === "black") black = normalizeOcrName(val);
      else if (key === "result") result = normalizeOcrResult(val);
      else if (key === "event") event = normalizeOcrName(val);
      continue;
    }

    const labelLine = trimmed.match(/^(White|Black|Result|Event)\s*:\s*(.+)$/i);
    if (labelLine) {
      const key = labelLine[1].toLowerCase();
      const val = labelLine[2];
      if (key === "white") white = normalizeOcrName(val);
      else if (key === "black") black = normalizeOcrName(val);
      else if (key === "result") result = normalizeOcrResult(val);
      else if (key === "event") event = normalizeOcrName(val);
      continue;
    }

    moveLines.push(trimmed);
  }

  const moveSource = moveLines.join(" ");
  if (!result) {
    const trailingRes = moveSource.match(/\b(1-0|0-1|1\/2-1\/2|½-½)\s*$/);
    if (trailingRes) {
      result = normalizeOcrResult(trailingRes[1]);
    }
  }

  const review = validateAndRepairOcrTokens(tokenizeOcrMoves(moveSource));
  const firstRed = review.plies.find((p) => p.status === "red");
  return {
    white,
    black,
    result,
    event,
    validPgn: review.validPgn,
    validSanMoves: review.validSanMoves,
    flaggedToken: firstRed ? firstRed.rawToken : null,
    review,
  };
}

/** Compresses an uploaded image file or Blob client-side to a high-res JPEG data URL for Vision OCR. */
export async function fileToCompressedDataUrl(
  file: Blob,
  maxDim = 2200,
): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image file."));
      el.src = objectUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.92);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Calls an OpenAI-compatible Vision endpoint using the user's configured BYOK key
 * to transcribe header metadata and handwritten/printed SAN moves from a scoresheet photo.
 */
export async function extractScoresheetMovesWithByok(
  imageDataUrl: string,
  byok: ByokSettings,
): Promise<ParsedOcrScoresheet & { rawText: string }> {
  const apiKey = byok.apiKey.trim();
  if (!apiKey) {
    throw new Error("No BYOK API key configured.");
  }
  const baseUrl = byok.baseUrl.replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: byok.model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            'You are a chess scoresheet OCR engine. Scan ALL columns (left and right) of the entire scoresheet from move 1 to the final move. NEVER stop early if a move is messy or uncertain — output your best-guess SAN (or "?" if completely illegible) for that move and keep transcribing every remaining move through the end of the game. Stop only at empty rows or signatures. Return ONLY a JSON object with keys {"white":"","black":"","result":"*","event":"","moves":""}. Set "white" and "black" to player names if readable on the header (otherwise ""). Set "result" to "1-0", "0-1", "1/2-1/2", or "*". Set "event" to the tournament/round label if readable (otherwise ""). Set "moves" to numbered SAN moves only (e.g. "1. e4 e5 2. Nf3 Nc6"). No commentary or markdown fences.',
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Read the entire scoresheet across all columns (move 1 to the final move). Never truncate on unclear moves — write your best guess (or '?') and continue. Extract header (white, black, result, event) and all moves in SAN as JSON.",
            },
            {
              type: "image_url",
              image_url: { url: imageDataUrl },
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Vision OCR request failed (${response.status})${detail ? `: ${detail.slice(0, 120)}` : ""}`,
    );
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  const rawText =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part) => part.text ?? "").join(" ")
        : "";

  const parsed = parseOcrScoresheetResponse(rawText);
  return { ...parsed, rawText };
}

const LOCAL_OCR_NOISE_WORDS = new Set([
  "white",
  "black",
  "date",
  "round",
  "board",
  "event",
  "section",
  "result",
  "signature",
  "signatures",
  "arbiter",
  "score",
  "sheet",
  "scoresheet",
  "move",
  "moves",
  "no",
  "vs",
  "time",
  "clock",
  "pgn",
  "club",
  "tournament",
  "pairing",
  "player",
  "name",
  "rating",
  "elo",
  "page",
  "draw",
  "win",
  "loss",
  "signed",
]);

function normalizeLocalOcrMoveToken(raw: string): string {
  let tok = raw
    .trim()
    .replace(/×/g, "x")
    .replace(/[!?.,;:]+$/g, "")
    .replace(/^[^A-Za-z0-9]+/g, "");
  if (!tok) return "";

  // Keep castling variants (0-0, 0-0-0, O-0, 0-O, o-o) for Amber review normalization
  if (/^[0Oo]-[0Oo](?:-[0Oo])?[+#]?$/.test(tok)) {
    return tok;
  }

  // OCR glyph fix: "eS" -> "e5", "dS" -> "d5" (file letter + S as digit 5)
  if (/^[a-h]S[+#]?$/.test(tok)) {
    tok = `${tok[0]}5${tok.slice(2)}`;
  }

  // OCR glyph fix: trailing "l" or "I" on target square rank -> "1"
  tok = tok.replace(/([a-h])[lI]([+#]?)$/, "$11$2");

  // OCR glyph fix: "BxaS" / "NfS" / "eS" style trailing S after a file letter
  tok = tok.replace(/([a-h])S([+#]?)$/, "$15$2");

  return tok;
}

function isPlausibleLocalChessToken(tok: string): boolean {
  if (!tok) return false;
  if (/^[0Oo]-[0Oo](?:-[0Oo])?[+#]?$/i.test(tok)) return true;
  if (/^[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?$/i.test(tok)) return true;
  if (/^[a-h](?:x?[a-h])?[1-8](?:=[QRBN])?[+#]?$/i.test(tok)) return true;
  // Short pawn capture shorthand like "dc" or "ed"
  if (/^[a-h]x?[a-h]$/i.test(tok) && tok[0].toLowerCase() !== tok[tok.length - 1].toLowerCase()) {
    return true;
  }
  return false;
}

/**
 * Parses noisy raw text produced by client-side Tesseract WASM OCR into header
 * clues and a Green/Amber/Red chess.js review state.
 */
export function parseRawLocalOcrText(rawText: string): ParsedOcrScoresheet {
  let white: string | null = null;
  let black: string | null = null;
  let result: OcrGameResult | null = null;
  let event: string | null = null;

  const lines = rawText.split(/\r?\n/);
  const moveLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const labelMatch = trimmed.match(/^(White|Black|Result|Event)\s*[:\-]\s*(.+)$/i);
    if (labelMatch) {
      const key = labelMatch[1].toLowerCase();
      const val = labelMatch[2].trim();
      if (key === "white") white = normalizeOcrName(val);
      else if (key === "black") black = normalizeOcrName(val);
      else if (key === "result") result = normalizeOcrResult(val);
      else if (key === "event") event = normalizeOcrName(val);
      continue;
    }
    moveLines.push(trimmed);
  }

  let body = moveLines.join(" ");

  if (!result) {
    const resMatch = body.match(/\b(1-0|0-1|1\/2-1\/2|½-½)\b/);
    if (resMatch) {
      result = normalizeOcrResult(resMatch[1]);
    }
  }

  // Strip table borders and decorative characters while preserving promotions like "=Q"
  body = body
    .replace(/[|¦\[\]{}_—–•·~]+/g, " ")
    .replace(/=(?![QRBNqrbn]\b)/g, " ")
    // Split glued move numbers: "1.e4", "12)Nf3", "3:Bb5" -> " e4", " Nf3", " Bb5"
    // Avoid matching digit-zero castling ("0-0", "0-0-0").
    .replace(/(?:^|\s)[1-9]\d{0,2}\s*[.):]\s*(?=[A-Za-z0Oo])/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const rawParts = body.split(/\s+/).filter(Boolean);
  const cleanedTokens: string[] = [];
  let seenFirstMove = false;

  for (const part of rawParts) {
    // Stop cleanly at explicit game result once moves have begun
    if (seenFirstMove && /^(1-0|0-1|1\/2-1\/2|½-½|\*)$/.test(part)) {
      break;
    }

    // Strip any remaining leading move number prefix (e.g. "4.Ba4"), preserving "0-0"
    const strippedNum = part.replace(/^[1-9]\d{0,2}[.):]+/, "");
    if (!strippedNum) continue;

    // Skip standalone printed row numbers (1..150)
    if (/^\d{1,3}[.):\-]*$/.test(strippedNum)) {
      continue;
    }

    const lowerWord = strippedNum.replace(/[^A-Za-z]/g, "").toLowerCase();
    if (LOCAL_OCR_NOISE_WORDS.has(lowerWord)) {
      if (seenFirstMove && (lowerWord === "signature" || lowerWord === "signatures" || lowerWord === "arbiter")) {
        break;
      }
      continue;
    }

    const normalized = normalizeLocalOcrMoveToken(strippedNum);
    if (!normalized) continue;

    if (!seenFirstMove) {
      if (!isPlausibleLocalChessToken(normalized)) {
        continue;
      }
      seenFirstMove = true;
    } else if (!/[a-h0OoKQRBN]/.test(normalized)) {
      continue;
    }

    cleanedTokens.push(normalized);
  }

  const review = validateAndRepairOcrTokens(cleanedTokens);
  const firstRed = review.plies.find((p) => p.status === "red");

  return {
    white,
    black,
    result,
    event,
    validPgn: review.validPgn,
    validSanMoves: review.validSanMoves,
    flaggedToken: firstRed ? firstRed.rawToken : null,
    review,
  };
}

export type OcrEngineSource = "byok" | "server" | "local";

export interface OcrExtractionResult extends ParsedOcrScoresheet {
  rawText: string;
  engine: OcrEngineSource;
  engineLabel: string;
  fallbackReason?: string;
}

export interface HybridOcrOptions {
  imageDataUrl: string;
  byok?: ByokSettings | null;
  onProgress?: (label: string) => void;
  fetchImpl?: typeof fetch;
  localOcrRunner?: (
    imageDataUrl: string,
    onProgress?: (label: string) => void,
  ) => Promise<string>;
}

/**
 * 3-Tier Hybrid OTB Scoresheet OCR waterfall:
 * 1) User BYOK Vision key (direct from browser)
 * 2) Hosted Server-Side Vision API (`POST /api/ocr/scoresheet`)
 * 3) Client-Side Offline Browser OCR (`tesseract.js` WASM, lazy-loaded)
 */
export async function extractScoresheetMovesWithFallback(
  options: HybridOcrOptions,
): Promise<OcrExtractionResult> {
  const {
    imageDataUrl,
    byok,
    onProgress,
    fetchImpl = fetch,
    localOcrRunner,
  } = options;

  let fallbackReason: string | undefined;

  // Tier 1: BYOK Vision key
  if (byok?.apiKey?.trim()) {
    onProgress?.("Reading with BYOK Vision…");
    try {
      const res = await extractScoresheetMovesWithByok(imageDataUrl, byok);
      return {
        ...res,
        engine: "byok",
        engineLabel: "BYOK Vision",
      };
    } catch (err) {
      fallbackReason =
        err instanceof Error ? err.message : "BYOK Vision request failed.";
    }
  }

  // Tier 2: Hosted Server-Side Vision API
  const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
  if (isOnline) {
    onProgress?.("Reading with Hosted Vision…");
    try {
      const response = await fetchImpl("/api/ocr/scoresheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageDataUrl }),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          provider?: string;
          rawText?: string;
          parsed?: ParsedOcrScoresheet;
        };
        const rawText = typeof data.rawText === "string" ? data.rawText : "";
        const parsed = data.parsed ?? parseOcrScoresheetResponse(rawText);
        const providerName = data.provider ? ` (${data.provider})` : "";
        return {
          ...parsed,
          rawText,
          engine: "server",
          engineLabel: `Hosted Vision${providerName}`,
          fallbackReason,
        };
      }
      const errBody = (await response.json().catch(() => null)) as {
        code?: string;
        error?: string;
      } | null;
      fallbackReason =
        errBody?.error ||
        fallbackReason ||
        `Hosted Vision unavailable (${response.status}).`;
    } catch (err) {
      fallbackReason =
        err instanceof Error
          ? err.message
          : fallbackReason || "Hosted Vision network error.";
    }
  } else {
    fallbackReason = fallbackReason || "Device is offline.";
  }

  // Tier 3: Client-side Offline Browser OCR (lazy-loaded tesseract.js WASM)
  onProgress?.("Running Offline Browser OCR…");
  const runLocal =
    localOcrRunner ??
    (async (imgUrl: string, progressCb?: (label: string) => void) => {
      const mod = await import("./localBrowserOcr");
      return mod.runLocalBrowserOcr(imgUrl, progressCb);
    });
  const rawText = await runLocal(imageDataUrl, onProgress);
  const parsed = parseRawLocalOcrText(rawText);
  return {
    ...parsed,
    rawText,
    engine: "local",
    engineLabel: "Offline Browser OCR",
    fallbackReason,
  };
}
