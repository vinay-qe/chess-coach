import { Chess, type PieceSymbol, type Square } from "chess.js";

export type ChessSide = "white" | "black";

export type MistakeFeatureKind =
  | "back_rank"
  | "hanging_piece"
  | "king_safety"
  | "center_tension"
  | "tactical_threat";

export interface PositionFeature {
  kind: MistakeFeatureKind;
  detail?: string;
  evalSwingPawns: number | null;
  allowsMate: boolean;
}

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const PIECE_NAME: Record<PieceSymbol, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

const FIGURINE_TO_SAN: Record<string, string> = {
  "♔": "K",
  "♕": "Q",
  "♖": "R",
  "♗": "B",
  "♘": "N",
  "♙": "",
  "♚": "K",
  "♛": "Q",
  "♜": "R",
  "♝": "B",
  "♞": "N",
  "♟": "",
};

const CENTER_SQUARES: Square[] = ["d4", "d5", "e4", "e5"];

function stripMoveAnnotations(raw: string): string {
  return raw
    .trim()
    .replace(/[!?]+$/g, "")
    .trim();
}

function toAsciiSan(raw: string): string {
  return stripMoveAnnotations(raw)
    .replace(/^\d+\.{1,3}\s*/, "")
    .replace(/[♔♕♖♗♘♙♚♛♜♝♞♟]/g, (ch) => FIGURINE_TO_SAN[ch] ?? ch)
    .trim();
}

export function getAdvantageRegime(
  evalTransition: string,
  sideToMove: ChessSide,
): string {
  const evaluations = Array.from(
    evalTransition.replace(/−/g, "-").matchAll(/[+-]?\d+(?:\.\d+)?/g),
    (match) => Number(match[0]),
  );
  if (evaluations.length < 2) {
    return "shifted the position in the opponent's favor";
  }

  const perspective = sideToMove === "white" ? 1 : -1;
  const before = evaluations[0] * perspective;
  const after = evaluations[1] * perspective;
  if (before > 0 && after > 0) return "reduced a decisive advantage";
  if (before >= 0 && after <= 0) return "surrendered the advantage";
  if (before < 0) return "deepened the disadvantage";
  return "shifted the position in the opponent's favor";
}

function parseSingleEval(token: string): { pawns: number | null; mate: number | null } {
  const cleaned = token.trim().replace(/−/g, "-");
  const mateMatch = cleaned.match(/^([+-]?)(?:M|#)(\d+)$/i);
  if (mateMatch) {
    const sign = mateMatch[1] === "-" ? -1 : 1;
    return { pawns: sign * 10, mate: sign * Number(mateMatch[2]) };
  }
  const numMatch = cleaned.match(/^[+-]?\d+(?:\.\d+)?$/);
  if (numMatch) {
    return { pawns: Number(numMatch[0]), mate: null };
  }
  return { pawns: null, mate: null };
}

export function parseEvalTransition(
  evalTransition?: string,
  sideToMove: ChessSide = "white",
): { evalSwingPawns: number | null; allowsMate: boolean } {
  if (!evalTransition?.trim()) {
    return { evalSwingPawns: null, allowsMate: false };
  }
  const parts = evalTransition
    .replace(/−/g, "-")
    .split(/→|->/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) {
    const single = parseSingleEval(parts[0] ?? "");
    const sign = sideToMove === "white" ? 1 : -1;
    return {
      evalSwingPawns: null,
      allowsMate: single.mate !== null && single.mate * sign < 0,
    };
  }

  const before = parseSingleEval(parts[0]);
  const after = parseSingleEval(parts[1]);
  const sign = sideToMove === "white" ? 1 : -1;
  const allowsMate =
    after.mate !== null &&
    after.mate * sign < 0 &&
    !(before.mate !== null && before.mate * sign < 0);

  if (before.pawns === null || after.pawns === null) {
    return { evalSwingPawns: null, allowsMate };
  }

  const orientedDrop = before.pawns * sign - after.pawns * sign;
  const swing =
    orientedDrop > 0
      ? orientedDrop
      : Math.abs(after.pawns - before.pawns);
  return {
    evalSwingPawns: Number(swing.toFixed(2)),
    allowsMate,
  };
}

function findKingSquare(board: Chess, color: "w" | "b"): Square | null {
  const grid = board.board();
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = grid[r][c];
      if (piece && piece.type === "k" && piece.color === color) {
        return `${String.fromCharCode(97 + c)}${8 - r}` as Square;
      }
    }
  }
  return null;
}

function applyPlayedMove(
  board: Chess,
  playedUci?: string,
  playedMove?: string,
): { from: Square; to: Square; piece: PieceSymbol } | null {
  if (playedUci && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(playedUci.trim())) {
    const uci = playedUci.trim().toLowerCase();
    try {
      const res = board.move({
        from: uci.slice(0, 2) as Square,
        to: uci.slice(2, 4) as Square,
        promotion: uci.length === 5 ? (uci[4] as PieceSymbol) : undefined,
      });
      if (res) {
        return { from: res.from as Square, to: res.to as Square, piece: res.piece };
      }
    } catch {
      // fall through to SAN
    }
  }
  if (playedMove) {
    const san = toAsciiSan(playedMove);
    if (san) {
      try {
        const res = board.move(san);
        if (res) {
          return { from: res.from as Square, to: res.to as Square, piece: res.piece };
        }
      } catch {
        // ignore unparseable SAN
      }
    }
  }
  return null;
}

function detectExplicitFeatureHint(
  motif?: string,
  cognitiveCause?: string,
): MistakeFeatureKind | null {
  const combined = `${motif ?? ""} ${cognitiveCause ?? ""}`.toLowerCase();
  if (/back[\s_-]*rank/.test(combined)) return "back_rank";
  if (/hanging|undefended|loose[\s_-]*piece/.test(combined)) return "hanging_piece";
  if (/king[\s_-]*safety|mating|mate[\s_-]*threat/.test(combined)) return "king_safety";
  if (/opening[\s_-]*deviation|passive|center|centre|tempo/.test(combined)) {
    return "center_tension";
  }
  return null;
}

export function detectPositionFeature(params: {
  fen?: string;
  playedUci?: string;
  playedMove?: string;
  sideToMove: ChessSide;
  evalTransition?: string;
  motif?: string;
  cognitiveCause?: string;
}): PositionFeature {
  const { evalSwingPawns, allowsMate } = parseEvalTransition(
    params.evalTransition,
    params.sideToMove,
  );
  const explicitHint = detectExplicitFeatureHint(params.motif, params.cognitiveCause);
  const moverColor = params.sideToMove === "white" ? "w" : "b";
  const backRank = moverColor === "w" ? "1" : "8";
  const shelterRank = moverColor === "w" ? "2" : "7";

  if (params.fen) {
    try {
      const board = new Chess(params.fen);
      const played = applyPlayedMove(board, params.playedUci, params.playedMove);
      if (played) {
        const oppMoves = board.moves({ verbose: true });
        const moverKingSq = findKingSquare(board, moverColor);

        // 1. Back rank vulnerability
        const hasBackRankMate = oppMoves.some(
          (m) => m.san.includes("#") && m.to[1] === backRank,
        );
        const oppBackRankCheck = oppMoves.some(
          (m) =>
            m.san.includes("+") &&
            m.to[1] === backRank &&
            (m.piece === "r" || m.piece === "q"),
        );
        let shelterPawns = 0;
        if (moverKingSq && moverKingSq[1] === backRank) {
          const kingFileIdx = moverKingSq.charCodeAt(0) - 97;
          for (let df = -1; df <= 1; df += 1) {
            const fIdx = kingFileIdx + df;
            if (fIdx < 0 || fIdx > 7) continue;
            const sq = `${String.fromCharCode(97 + fIdx)}${shelterRank}` as Square;
            const p = board.get(sq);
            if (p && p.type === "p" && p.color === moverColor) {
              shelterPawns += 1;
            }
          }
        }
        if (
          hasBackRankMate ||
          (moverKingSq?.[1] === backRank && shelterPawns >= 2 && oppBackRankCheck)
        ) {
          return { kind: "back_rank", evalSwingPawns, allowsMate };
        }

        // 2. King safety / forced check or mate threat
        const hasImmediateMate = oppMoves.some((m) => m.san.includes("#"));
        const hasImmediateCheck = oppMoves.some((m) => m.san.includes("+"));
        const kingFileIdx = moverKingSq ? moverKingSq.charCodeAt(0) - 97 : -1;
        const pushedNearKing =
          played.piece === "p" &&
          kingFileIdx >= 0 &&
          Math.abs(played.from.charCodeAt(0) - 97 - kingFileIdx) <= 1;
        if (
          allowsMate ||
          hasImmediateMate ||
          ((pushedNearKing || played.piece === "k") && hasImmediateCheck) ||
          (evalSwingPawns !== null && evalSwingPawns >= 1.5 && hasImmediateCheck)
        ) {
          return { kind: "king_safety", evalSwingPawns, allowsMate };
        }

        // 3. Hanging piece / winning capture available for opponent
        let bestHanging: { value: number; detail: string } | null = null;
        for (const m of oppMoves) {
          if (!m.captured || m.captured === "p" || m.captured === "k") continue;
          const capVal = PIECE_VALUE[m.captured];
          const atkVal = PIECE_VALUE[m.piece];
          let isUndefended = false;
          try {
            const replyBoard = new Chess(board.fen());
            replyBoard.move({
              from: m.from as Square,
              to: m.to as Square,
              promotion: m.promotion as PieceSymbol | undefined,
            });
            isUndefended = !replyBoard
              .moves({ verbose: true })
              .some((r) => r.to === m.to);
          } catch {
            // ignore clone errors
          }
          if (capVal > atkVal || isUndefended) {
            if (!bestHanging || capVal > bestHanging.value) {
              bestHanging = {
                value: capVal,
                detail: `${PIECE_NAME[m.captured]} on ${m.to}`,
              };
            }
          }
        }
        if (bestHanging) {
          return {
            kind: "hanging_piece",
            detail: bestHanging.detail,
            evalSwingPawns,
            allowsMate,
          };
        }

        // 4. Explicit motif hint after direct tactical board checks
        if (explicitHint) {
          return { kind: explicitHint, evalSwingPawns, allowsMate };
        }

        // 5. Center tension / flank or slow developing move
        const isFlankPawn =
          played.piece === "p" &&
          (played.from[0] === "a" || played.from[0] === "h");
        const hasCenterPawns = CENTER_SQUARES.some(
          (sq) => board.get(sq)?.type === "p",
        );
        const homeRank = moverColor === "w" ? 7 : 0;
        const grid = board.board();
        const minorOnHomeRank = grid[homeRank].some(
          (p) => p && p.color === moverColor && (p.type === "n" || p.type === "b"),
        );
        if (isFlankPawn && (hasCenterPawns || minorOnHomeRank)) {
          return { kind: "center_tension", evalSwingPawns, allowsMate };
        }

        return { kind: "tactical_threat", evalSwingPawns, allowsMate };
      }
    } catch {
      // fall through to hint/default
    }
  }

  if (explicitHint) {
    return { kind: explicitHint, evalSwingPawns, allowsMate };
  }
  if (allowsMate) {
    return { kind: "king_safety", evalSwingPawns, allowsMate };
  }
  return { kind: "tactical_threat", evalSwingPawns, allowsMate };
}

function mapFamilyToFeatureKind(family?: string): MistakeFeatureKind | null {
  if (!family) return null;
  const normalized = family.trim().toLowerCase();
  if (normalized === "hanging_material") return "hanging_piece";
  if (normalized === "king_safety") return "king_safety";
  if (normalized === "back_rank") return "back_rank";
  if (
    normalized === "opening_time_loss" ||
    normalized === "opening_deviation" ||
    normalized === "opening_prep" ||
    normalized === "positional_drift"
  ) {
    return "center_tension";
  }
  if (
    normalized === "calculation_collapse" ||
    normalized === "one_move_tactical" ||
    normalized === "missed_opponent_threat" ||
    normalized === "tactical_oversight" ||
    normalized === "hope_chess"
  ) {
    return "tactical_threat";
  }
  return null;
}

export function formatMistakeDiagnosis({
  sideToMove,
  playedMove,
  playedUci,
  fen,
  evalTransition,
  motif,
  cognitiveCause,
  family,
}: {
  sideToMove: ChessSide;
  playedMove: string;
  playedUci?: string;
  fen?: string;
  sourceGame?: string;
  evalTransition?: string;
  topContinuation?: string;
  motif?: string;
  cognitiveCause?: string;
  severity?: string;
  family?: string;
}): string {
  const move = stripMoveAnnotations(playedMove) || "That move";
  const feature = detectPositionFeature({
    fen,
    playedUci,
    playedMove,
    sideToMove,
    evalTransition,
    motif,
    cognitiveCause,
  });
  const effectiveKind = mapFamilyToFeatureKind(family) ?? feature.kind;

  const swing = feature.allowsMate
    ? " (mate threat)"
    : feature.evalSwingPawns !== null && feature.evalSwingPawns >= 0.5
      ? ` (~${feature.evalSwingPawns.toFixed(1)} pawn swing)`
      : "";

  switch (effectiveKind) {
    case "back_rank":
      return `${move} leaves your back rank exposed to a forcing check or mate threat${swing}. Look for a defensive move or escape square before playing elsewhere.`;
    case "hanging_piece":
      return `${move} leaves your ${feature.detail ?? "piece"} vulnerable to a direct capture${swing}. Scan your undefended pieces and find the move that protects material or seizes the initiative.`;
    case "king_safety":
      return `${move} weakens your king's shelter and invites a forcing attack${swing}. Check the opponent's immediate checks and find a safer continuation.`;
    case "center_tension":
      return `${move} releases central tension or concedes a key tempo${swing}. Look for an active central or developing move that keeps pressure on the position.`;
    case "tactical_threat":
    default:
      return `${move} walks into a sharp tactical threat${swing}. Run a checks, captures, and threats scan on the opponent's reply to find a stronger move.`;
  }
}

export function isRedundantEngineComment(
  note?: string | null,
  bestMove?: string | null,
): boolean {
  const trimmed = note?.trim() ?? "";
  if (!trimmed) return true;
  if (
    /^(?:inaccuracy|mistake|blunder)\b[^a-z0-9]*[A-Za-z0-9+#=x-]+\s+was\s+best\.?$/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (/^[A-Za-z0-9+#=x-]+\s+was\s+best\.?$/i.test(trimmed)) {
    return true;
  }
  if (bestMove && /\bwas\s+best\b/i.test(trimmed)) {
    const cleanBest = bestMove.replace(/[+#!?]+$/g, "").trim();
    if (cleanBest) {
      const escaped = cleanBest.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(trimmed)) {
        return true;
      }
    }
  }
  return false;
}

export interface StudioCoachExplanation {
  sideToMove: ChessSide;
  playedMove: string;
  bestMove?: string;
  evalSwingPawns: number | null;
  pv: string[];
  eco?: string;
  openingName?: string;
  quality?: string;
  coachNote?: string;
}

export interface StudioCoachCardContent {
  badgeLabel: string;
  explanation: string;
  bestLine: string | null;
}

const QUALITY_LABELS: Record<string, string> = {
  brilliant: "Brilliant",
  best: "Best",
  great: "Great",
  good: "Good",
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
};

function normalizeMoveToken(move?: string): string {
  return (move ?? "").replace(/[+#!?]+$/g, "").trim();
}

export function buildStudioCoachCard(
  payload: StudioCoachExplanation,
): StudioCoachCardContent {
  const rawQuality = (payload.quality ?? "good").toLowerCase();
  const label = QUALITY_LABELS[rawQuality] ?? (
    rawQuality.charAt(0).toUpperCase() + rawQuality.slice(1)
  );
  const isErrorQuality =
    rawQuality === "inaccuracy" ||
    rawQuality === "mistake" ||
    rawQuality === "blunder";
  const badgeLabel =
    isErrorQuality &&
    payload.evalSwingPawns !== null &&
    payload.evalSwingPawns >= 0.5
      ? `${label} · -${payload.evalSwingPawns.toFixed(1)}`
      : label;

  const bestLine = payload.pv.slice(0, 3).filter(Boolean).join(" ") || null;
  const side = payload.sideToMove === "white" ? "White" : "Black";
  const played = payload.playedMove?.trim() || "this move";
  const best = payload.bestMove?.trim() || undefined;
  const playedClean = normalizeMoveToken(played);
  const bestClean = normalizeMoveToken(best);
  const matchesBest = Boolean(bestClean && playedClean && bestClean === playedClean);
  const cleanNote = isRedundantEngineComment(payload.coachNote, best)
    ? ""
    : (payload.coachNote ?? "").trim();

  let explanation: string;
  if (matchesBest || rawQuality === "best" || rawQuality === "great" || rawQuality === "brilliant") {
    if (cleanNote) {
      explanation = /[.!?]$/.test(cleanNote) ? cleanNote : `${cleanNote}.`;
    } else if (rawQuality === "brilliant") {
      explanation = `${played} is a sharp tactical resource.`;
    } else {
      explanation = `${played} matches the engine's top choice and keeps your position on track.`;
    }
  } else if (cleanNote) {
    const base = cleanNote.replace(/[.!?]+$/, "");
    let mentionsBest = false;
    if (bestClean) {
      const escaped = bestClean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      mentionsBest = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(base);
    }
    if (best && !mentionsBest && isErrorQuality) {
      explanation = `${base} — ${best} was stronger.`;
    } else {
      explanation = `${base}.`;
    }
  } else if (best) {
    explanation = `${side} played ${played}, conceding accuracy — ${best} was stronger.`;
  } else {
    explanation = `${side} played ${played}. Toggle Stockfish On or run Analyze Game to inspect the best continuation.`;
  }

  return { badgeLabel, explanation, bestLine };
}

export function formatStudioCoachExplanation(
  payload: StudioCoachExplanation,
): string {
  const card = buildStudioCoachCard(payload);
  return card.bestLine
    ? `${card.explanation}\nBest Line: ${card.bestLine}`
    : card.explanation;
}
