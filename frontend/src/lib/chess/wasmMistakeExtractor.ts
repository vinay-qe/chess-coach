import { Chess } from "chess.js";
import type { EvalScore } from "@/components/board/EvalBar";
import type { MistakePuzzleItem } from "@/lib/training/hub";
import { computePlayerCpLossFromScores } from "../training/repertoireGate.ts";

export type CognitiveFailureTag =
  | "Tunnel Vision"
  | "Hope Chess"
  | "Panic"
  | "Calculation Cutoff";

export const COGNITIVE_FAILURE_TAG_ORDER: CognitiveFailureTag[] = [
  "Tunnel Vision",
  "Hope Chess",
  "Panic",
  "Calculation Cutoff",
];

export const COGNITIVE_FAILURE_TAG_META: Record<
  CognitiveFailureTag,
  { label: CognitiveFailureTag; shortHint: string; badgeClass: string }
> = {
  "Tunnel Vision": {
    label: "Tunnel Vision",
    shortHint: "Missed an opponent threat more than 2 squares away from your move.",
    badgeClass: "border-sky-500/45 bg-sky-500/15 text-sky-200",
  },
  "Hope Chess": {
    label: "Hope Chess",
    shortHint: "Uncalculated forcing move hoping the opponent misses the refutation.",
    badgeClass: "border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FBBF24]",
  },
  Panic: {
    label: "Panic",
    shortHint: "Blunder played in under 5 seconds of clock time.",
    badgeClass: "border-rose-500/45 bg-rose-500/15 text-rose-200",
  },
  "Calculation Cutoff": {
    label: "Calculation Cutoff",
    shortHint: "Tactical blunder materializing 2–4 plies deep in the opponent's line.",
    badgeClass: "border-violet-500/45 bg-violet-500/15 text-violet-200",
  },
};

export interface ParsedBatchPly {
  ply: number;
  moveNumber: number;
  sideToMove: "white" | "black";
  fenBefore: string;
  fenAfter: string;
  san: string;
  uci: string;
  clockRemainingSec: number | null;
  moveTimeSec: number | null;
}

export interface ParsedBatchGame {
  index: number;
  label: string;
  white: string;
  black: string;
  eco: string;
  opening: string;
  timeControl: string | null;
  incrementSec: number;
  playedAt: number | null;
  plies: ParsedBatchPly[];
}

export interface PositionEvalSnapshot {
  score: EvalScore;
  bestMoveUci?: string;
  pvUci: string[];
  topLinesSan: string[];
  depth: number;
}

export interface BatchPositionEvaluator {
  evaluatePosition(fen: string, depth: number): Promise<PositionEvalSnapshot>;
}

export interface BatchExtractProgress {
  gameIndex: number;
  totalGames: number;
  gameLabel: string;
  plyIndex: number;
  totalPlies: number;
  extractedCount: number;
  tagCounts: Record<CognitiveFailureTag, number>;
}

export interface BatchExtractSummary {
  gamesScanned: number;
  pliesEvaluated: number;
  mistakes: MistakePuzzleItem[];
  tagCounts: Record<CognitiveFailureTag, number>;
  aborted: boolean;
}

export function createEmptyTagCounts(): Record<CognitiveFailureTag, number> {
  return {
    "Tunnel Vision": 0,
    "Hope Chess": 0,
    Panic: 0,
    "Calculation Cutoff": 0,
  };
}

export function squareDistanceChebyshev(sqA: string, sqB: string): number {
  if (sqA.length < 2 || sqB.length < 2) return 0;
  const fA = sqA.charCodeAt(0) - 97;
  const rA = Number.parseInt(sqA[1], 10);
  const fB = sqB.charCodeAt(0) - 97;
  const rB = Number.parseInt(sqB[1], 10);
  if (
    !Number.isFinite(fA) ||
    !Number.isFinite(fB) ||
    !Number.isFinite(rA) ||
    !Number.isFinite(rB)
  ) {
    return 0;
  }
  return Math.max(Math.abs(fA - fB), Math.abs(rA - rB));
}

export function parseClockFromComment(comment?: string | null): number | null {
  if (!comment) return null;
  const m = comment.match(/\[%clk\s+(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\]/i);
  if (!m) return null;
  const hrs = m[1] ? Number.parseInt(m[1], 10) : 0;
  const mins = Number.parseInt(m[2], 10);
  const secs = Number.parseFloat(m[3]);
  if (!Number.isFinite(hrs) || !Number.isFinite(mins) || !Number.isFinite(secs)) {
    return null;
  }
  return Math.max(0, hrs * 3600 + mins * 60 + secs);
}

export function parseIncrementFromTimeControl(tc?: string | null): number {
  if (!tc) return 0;
  const m = tc.trim().match(/\+(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  const inc = Number.parseFloat(m[1]);
  return Number.isFinite(inc) && inc >= 0 ? inc : 0;
}

function parseHeaders(block: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const re = /^\s*\[([A-Za-z0-9_]+)\s+"([^"]*)"\]\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(block)) !== null) {
    headers[match[1]] = match[2];
  }
  return headers;
}

function parseDateMs(dateStr?: string): number | null {
  if (!dateStr) return null;
  const m = dateStr.match(/^(\d{4})\.(\d{2})\.(\d{2})$/);
  if (!m) return null;
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const d = Number.parseInt(m[3], 10);
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

interface MainlineToken {
  san: string;
  comment: string;
}

/**
 * Tokenizes PGN movetext while stripping recursive (...) variations and
 * preserving {...} comments attached to the preceding mainline SAN move.
 */
function tokenizeMainlineWithComments(movetext: string): MainlineToken[] {
  const tokens: MainlineToken[] = [];
  let i = 0;
  let depth = 0;
  const n = movetext.length;

  while (i < n) {
    const ch = movetext[i];

    if (ch === "(") {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ")") {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    if (ch === "{") {
      const end = movetext.indexOf("}", i + 1);
      const comment = end === -1 ? movetext.slice(i + 1) : movetext.slice(i + 1, end);
      if (depth === 0 && tokens.length > 0) {
        tokens[tokens.length - 1].comment += ` ${comment}`;
      }
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === ";") {
      const nl = movetext.indexOf("\n", i + 1);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (depth > 0) {
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    let j = i;
    while (j < n && !/[\s(){};]/.test(movetext[j])) j += 1;
    const raw = movetext.slice(i, j);
    i = j;

    if (
      !raw ||
      /^\d+\.+$/.test(raw) ||
      /^\$\d+$/.test(raw) ||
      raw === "*" ||
      raw === "1-0" ||
      raw === "0-1" ||
      raw === "1/2-1/2"
    ) {
      continue;
    }
    const cleaned = raw.replace(/^\d+\.+/, "").replace(/[!?]+$/, "");
    if (!cleaned) continue;
    tokens.push({ san: cleaned, comment: "" });
  }

  return tokens;
}

function splitRawGameChunks(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  if (!/^\s*\[[A-Za-z]/m.test(normalized)) {
    return [normalized];
  }

  // Split whenever a new header block begins after non-header movetext
  const lines = normalized.split("\n");
  const chunks: string[] = [];
  let buf: string[] = [];
  let sawMovetext = false;

  for (const line of lines) {
    const isHeader = /^\s*\[[A-Za-z0-9_]+\s+"[^"]*"\]\s*$/.test(line);
    if (isHeader && sawMovetext) {
      const joined = buf.join("\n").trim();
      if (joined) chunks.push(joined);
      buf = [line];
      sawMovetext = false;
      continue;
    }
    if (!isHeader && line.trim().length > 0) {
      sawMovetext = true;
    }
    buf.push(line);
  }
  const last = buf.join("\n").trim();
  if (last) chunks.push(last);
  return chunks;
}

export function splitMultiGamePgn(rawText: string): ParsedBatchGame[] {
  const chunks = splitRawGameChunks(rawText);
  const games: ParsedBatchGame[] = [];

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    const headers = parseHeaders(chunk);
    const movetext = chunk.replace(/^\s*\[[A-Za-z0-9_]+\s+"[^"]*"\]\s*$/gm, " ");
    const tokens = tokenizeMainlineWithComments(movetext);
    if (tokens.length === 0) continue;

    const chess = new Chess();
    if (headers.FEN) {
      try {
        chess.load(headers.FEN);
      } catch {
        continue;
      }
    }

    const incrementSec = parseIncrementFromTimeControl(headers.TimeControl);
    let prevWhiteClk: number | null = null;
    let prevBlackClk: number | null = null;
    const plies: ParsedBatchPly[] = [];

    for (let p = 0; p < tokens.length; p++) {
      const tok = tokens[p];
      const fenBefore = chess.fen();
      const sideToMove: "white" | "black" = chess.turn() === "w" ? "white" : "black";
      let moved = null;
      try {
        moved = chess.move(tok.san, { strict: false });
      } catch {
        moved = null;
      }
      if (!moved) break;

      const clockRemainingSec = parseClockFromComment(tok.comment);
      let moveTimeSec: number | null = null;
      if (clockRemainingSec !== null) {
        if (sideToMove === "white") {
          if (prevWhiteClk !== null) {
            moveTimeSec = Math.max(
              0,
              Math.round((prevWhiteClk + incrementSec - clockRemainingSec) * 10) / 10,
            );
          }
          prevWhiteClk = clockRemainingSec;
        } else {
          if (prevBlackClk !== null) {
            moveTimeSec = Math.max(
              0,
              Math.round((prevBlackClk + incrementSec - clockRemainingSec) * 10) / 10,
            );
          }
          prevBlackClk = clockRemainingSec;
        }
      }

      const ply = p + 1;
      plies.push({
        ply,
        moveNumber: Math.ceil(ply / 2),
        sideToMove,
        fenBefore,
        fenAfter: chess.fen(),
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion ?? ""}`,
        clockRemainingSec,
        moveTimeSec,
      });
    }

    if (plies.length === 0) continue;

    const white = headers.White || "White";
    const black = headers.Black || "Black";
    games.push({
      index: games.length,
      label: headers.Event && headers.Event !== "?"
        ? `${white} vs ${black} (${headers.Event})`
        : `${white} vs ${black}`,
      white,
      black,
      eco: headers.ECO || "A00",
      opening: headers.Opening || "Scanned Game",
      timeControl: headers.TimeControl ?? null,
      incrementSec,
      playedAt: parseDateMs(headers.UTCDate ?? headers.Date),
      plies,
    });
  }

  return games;
}

export function isCognitiveFailureTag(value: string | undefined | null): value is CognitiveFailureTag {
  return (
    value === "Tunnel Vision" ||
    value === "Hope Chess" ||
    value === "Panic" ||
    value === "Calculation Cutoff"
  );
}

/**
 * Classifies a flagged blunder into one of the 4 Task 2.2 Cognitive Failure Tags:
 *  - Panic: played in under 5s clock time.
 *  - Tunnel Vision: missed opponent threat > 2 squares away (capture/check/mate).
 *  - Calculation Cutoff: tactical blunder surfacing 2–4 plies deep.
 *  - Hope Chess: uncalculated forcing/risky move hoping opponent misses refutation.
 */
export function classifyCognitiveFailureTag(params: {
  fenBefore: string;
  playedUci: string;
  playedSan: string;
  refutationPvUci: string[];
  cpLoss: number;
  tacticalRefutation: boolean;
  moveTimeSec: number | null;
  clockRemainingSec: number | null;
}): { tag: CognitiveFailureTag; reason: string } {
  // 1. Panic: under 5 seconds spent on the move
  if (params.moveTimeSec !== null && params.moveTimeSec < 5) {
    return {
      tag: "Panic",
      reason: `Played in ${params.moveTimeSec.toFixed(1)}s (<5s clock threshold).`,
    };
  }

  const playedFrom = params.playedUci.slice(0, 2);
  const playedTo = params.playedUci.slice(2, 4);
  const oppMoveUci = params.refutationPvUci[0] ?? "";

  let isOppCaptureOrCheck = false;
  let oppFrom = "";
  let oppTo = "";
  let distFromFocus = 0;
  let raySpan = 0;
  let isImmediateRecaptureOfPlayedPiece = false;

  if (oppMoveUci.length >= 4) {
    oppFrom = oppMoveUci.slice(0, 2);
    oppTo = oppMoveUci.slice(2, 4);
    distFromFocus = Math.min(
      squareDistanceChebyshev(oppFrom, playedTo),
      squareDistanceChebyshev(oppFrom, playedFrom),
    );
    raySpan = squareDistanceChebyshev(oppFrom, oppTo);
    isImmediateRecaptureOfPlayedPiece = oppTo === playedTo;

    try {
      const afterBoard = new Chess(params.fenBefore);
      const pm = afterBoard.move({
        from: playedFrom,
        to: playedTo,
        promotion: params.playedUci.length >= 5 ? params.playedUci[4] : undefined,
      });
      if (pm) {
        const opp = afterBoard.move({
          from: oppFrom,
          to: oppTo,
          promotion: oppMoveUci.length >= 5 ? oppMoveUci[4] : undefined,
        });
        if (opp) {
          isOppCaptureOrCheck =
            opp.flags.includes("c") ||
            opp.flags.includes("e") ||
            afterBoard.inCheck() ||
            afterBoard.isCheckmate();
        }
      }
    } catch {
      // ignore probe errors
    }
  }

  // 2. Tunnel Vision: missed opponent threat > 2 squares away
  if (
    oppMoveUci.length >= 4 &&
    (distFromFocus > 2 || raySpan > 2) &&
    (isOppCaptureOrCheck || params.tacticalRefutation)
  ) {
    const distance = Math.max(distFromFocus, raySpan);
    return {
      tag: "Tunnel Vision",
      reason: `Missed opponent threat (${oppFrom}→${oppTo}) spanning ${distance} squares (>2).`,
    };
  }

  // 3. Calculation Cutoff: blunder materializes 2–4 plies deep
  const pvLen = params.refutationPvUci.length;
  if (
    pvLen >= 2 &&
    !isImmediateRecaptureOfPlayedPiece &&
    (params.tacticalRefutation || params.cpLoss >= 140)
  ) {
    const horizon = Math.min(pvLen, 4);
    return {
      tag: "Calculation Cutoff",
      reason: `Tactical consequence surfaces within ${horizon} plies (depth 2–4 horizon).`,
    };
  }

  // 4. Hope Chess: uncalculated forcing/aggressive move or direct missed refutation
  const isForcingMove = /[x+#]/.test(params.playedSan);
  return {
    tag: "Hope Chess",
    reason: isForcingMove
      ? `Forcing move ${params.playedSan} relies on the opponent missing the refutation.`
      : `Allows an immediate refutation dropping ${params.cpLoss} cp.`,
  };
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function formatEvalLabel(score: EvalScore): string {
  if (typeof score.mate === "number") {
    return `${score.mate >= 0 ? "+" : "-"}M${Math.abs(score.mate)}`;
  }
  const pawns = (score.cp ?? 0) / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

export async function extractBatchMistakesFromPgns(
  rawPgn: string,
  evaluator: BatchPositionEvaluator,
  options?: {
    sideFilter?: "both" | "white" | "black";
    minCpLoss?: number;
    depth?: number;
    maxPliesPerGame?: number;
    signal?: AbortSignal;
    onProgress?: (progress: BatchExtractProgress) => void;
  },
): Promise<BatchExtractSummary> {
  const sideFilter = options?.sideFilter ?? "both";
  const minCpLoss = options?.minCpLoss ?? 100;
  const depth = options?.depth ?? 10;
  const maxPliesPerGame = options?.maxPliesPerGame ?? 80;

  const games = splitMultiGamePgn(rawPgn);
  const tagCounts = createEmptyTagCounts();
  const mistakes: MistakePuzzleItem[] = [];
  const seenKeys = new Set<string>();
  let pliesEvaluated = 0;
  let aborted = false;

  for (let gIdx = 0; gIdx < games.length; gIdx++) {
    if (options?.signal?.aborted) {
      aborted = true;
      break;
    }

    const game = games[gIdx];
    const plies = game.plies.slice(0, maxPliesPerGame);
    let prevEval: PositionEvalSnapshot | null = null;

    for (let pIdx = 0; pIdx < plies.length; pIdx++) {
      if (options?.signal?.aborted) {
        aborted = true;
        break;
      }

      const ply = plies[pIdx];
      if (sideFilter !== "both" && ply.sideToMove !== sideFilter) {
        prevEval = null;
        continue;
      }

      const beforeEval =
        prevEval ?? (await evaluator.evaluatePosition(ply.fenBefore, depth));
      if (options?.signal?.aborted) {
        aborted = true;
        break;
      }
      const afterEval = await evaluator.evaluatePosition(ply.fenAfter, depth);
      prevEval = afterEval;
      pliesEvaluated += 1;

      const { cpLoss, tacticalRefutation } = computePlayerCpLossFromScores(
        beforeEval.score,
        afterEval.score,
        ply.sideToMove,
      );

      const lossVal = cpLoss ?? (tacticalRefutation ? 900 : 0);
      const isFlagged = tacticalRefutation || lossVal >= minCpLoss;

      if (
        isFlagged &&
        beforeEval.bestMoveUci &&
        beforeEval.bestMoveUci !== ply.uci
      ) {
        const fen4 = ply.fenBefore.split(" ").slice(0, 4).join(" ");
        const dedupeKey = `${fen4}::${ply.uci}`;
        if (!seenKeys.has(dedupeKey)) {
          let bestSan = beforeEval.bestMoveUci;
          let validBest = false;
          try {
            const probe = new Chess(ply.fenBefore);
            const mv = probe.move({
              from: beforeEval.bestMoveUci.slice(0, 2),
              to: beforeEval.bestMoveUci.slice(2, 4),
              promotion:
                beforeEval.bestMoveUci.length >= 5
                  ? beforeEval.bestMoveUci[4]
                  : undefined,
            });
            if (mv) {
              bestSan = mv.san;
              validBest = true;
            }
          } catch {
            validBest = false;
          }

          if (validBest) {
            seenKeys.add(dedupeKey);
            const { tag, reason } = classifyCognitiveFailureTag({
              fenBefore: ply.fenBefore,
              playedUci: ply.uci,
              playedSan: ply.san,
              refutationPvUci: afterEval.pvUci,
              cpLoss: lossVal,
              tacticalRefutation,
              moveTimeSec: ply.moveTimeSec,
              clockRemainingSec: ply.clockRemainingSec,
            });
            tagCounts[tag] += 1;

            const severity: MistakePuzzleItem["severity"] =
              tacticalRefutation || lossVal >= 200
                ? "blunder"
                : lossVal >= 120
                  ? "mistake"
                  : "inaccuracy";

            const movePrefix =
              ply.sideToMove === "white"
                ? `${ply.moveNumber}.`
                : `${ply.moveNumber}...`;

            mistakes.push({
              id: `wasm-${stableHash(`${game.index}:${dedupeKey}`)}`,
              sourceGame: game.label,
              sourceType: "online",
              sourceDetail: "WASM Scan",
              opening: game.opening,
              eco: game.eco,
              severity,
              sideToMove: ply.sideToMove,
              fen: ply.fenBefore,
              playedSan: `${movePrefix} ${ply.san}`,
              playedUci: ply.uci,
              bestSan,
              acceptedUci: [beforeEval.bestMoveUci],
              coachExplanation: `${reason}\nTop Lines continuation: ${
                beforeEval.topLinesSan[0] ?? bestSan
              }`,
              evalBeforeAfter: `${formatEvalLabel(beforeEval.score)} → ${formatEvalLabel(afterEval.score)}`,
              solved: false,
              cognitiveCause: tag,
              cpLoss: lossVal,
              tacticalRefutation,
              engineVerified: true,
              topLinesSan: beforeEval.topLinesSan,
              playedAt: game.playedAt,
              hasClockData: ply.clockRemainingSec !== null,
              clockRemainingSec: ply.clockRemainingSec,
            });
          }
        }
      }

      options?.onProgress?.({
        gameIndex: gIdx + 1,
        totalGames: games.length,
        gameLabel: game.label,
        plyIndex: pIdx + 1,
        totalPlies: plies.length,
        extractedCount: mistakes.length,
        tagCounts: { ...tagCounts },
      });
    }

    if (aborted) break;
  }

  return {
    gamesScanned: games.length,
    pliesEvaluated,
    mistakes,
    tagCounts,
    aborted,
  };
}
