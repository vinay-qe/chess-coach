import { Chess, type PieceSymbol, type Square } from "chess.js";

export type ChessSide = "white" | "black";

export type MistakeFeatureKind =
  | "back_rank"
  | "hanging_piece"
  | "fork_double_attack"
  | "dropped_defender"
  | "rim_or_stranded"
  | "king_safety"
  | "center_tension"
  | "tactical_threat";

export interface PositionFeature {
  kind: MistakeFeatureKind;
  detail?: string;
  evalSwingPawns: number | null;
  allowsMate: boolean;
  targetSquare?: string;
  refutationMove?: string;
  abandonedSquare?: string;
  exposedTarget?: string;
  pieceDelta?: number;
  motifLabel?: string;
}

export interface MoverEvalTransition {
  display: string;
  compact: string;
  moverBefore: string | null;
  moverAfter: string | null;
  povLabel: string | null;
  deltaLabel: string | null;
  swingPawns: number | null;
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

function formatSignedPawns(value: number): string {
  const rounded = Math.abs(value) < 0.005 ? 0 : value;
  return `${rounded >= 0 ? "+" : ""}${rounded.toFixed(2)}`;
}

function formatMoverEvalToken(parsed: { pawns: number | null; mate: number | null }, sign: number): string | null {
  if (parsed.mate !== null) {
    const orientedMate = parsed.mate * sign;
    return `${orientedMate >= 0 ? "+" : "-"}M${Math.abs(orientedMate)}`;
  }
  if (parsed.pawns !== null) {
    return formatSignedPawns(parsed.pawns * sign);
  }
  return null;
}

/**
 * Normalizes a White-POV engine eval transition (e.g. "-2.14 → -0.19") into the mover's perspective.
 * Passes through non-transition labels (e.g. "-180 cp", "Pending Engine Check", "1500 Elo") unchanged.
 */
export function formatMoverEvalTransition(
  evalBeforeAfter?: string,
  sideToMove: ChessSide = "white",
): MoverEvalTransition {
  const raw = evalBeforeAfter?.trim() ?? "";
  if (!raw) {
    return {
      display: "",
      compact: "",
      moverBefore: null,
      moverAfter: null,
      povLabel: null,
      deltaLabel: null,
      swingPawns: null,
      allowsMate: false,
    };
  }

  const parts = raw
    .replace(/−/g, "-")
    .split(/→|->/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length < 2) {
    return {
      display: raw,
      compact: raw,
      moverBefore: null,
      moverAfter: null,
      povLabel: null,
      deltaLabel: null,
      swingPawns: null,
      allowsMate: false,
    };
  }

  const before = parseSingleEval(parts[0]);
  const after = parseSingleEval(parts[1]);
  if (before.pawns === null && before.mate === null) {
    return {
      display: raw,
      compact: raw,
      moverBefore: null,
      moverAfter: null,
      povLabel: null,
      deltaLabel: null,
      swingPawns: null,
      allowsMate: false,
    };
  }
  if (after.pawns === null && after.mate === null) {
    return {
      display: raw,
      compact: raw,
      moverBefore: null,
      moverAfter: null,
      povLabel: null,
      deltaLabel: null,
      swingPawns: null,
      allowsMate: false,
    };
  }

  const sign = sideToMove === "white" ? 1 : -1;
  const povLabel = sideToMove === "white" ? "White POV" : "Black POV";
  const moverBefore = formatMoverEvalToken(before, sign);
  const moverAfter = formatMoverEvalToken(after, sign);
  const allowsMate =
    after.mate !== null &&
    after.mate * sign < 0 &&
    !(before.mate !== null && before.mate * sign < 0);

  let deltaLabel: string | null = null;
  let swingPawns: number | null = null;
  if (allowsMate && after.mate !== null) {
    deltaLabel = `mate in ${Math.abs(after.mate)}`;
    swingPawns = before.pawns !== null && after.pawns !== null
      ? Number(Math.max(0, before.pawns * sign - after.pawns * sign).toFixed(2))
      : null;
  } else if (before.pawns !== null && after.pawns !== null) {
    const delta = after.pawns * sign - before.pawns * sign;
    deltaLabel = formatSignedPawns(delta);
    swingPawns = Number(Math.max(0, -delta).toFixed(2));
  }

  if (!moverBefore || !moverAfter) {
    return {
      display: raw,
      compact: raw,
      moverBefore,
      moverAfter,
      povLabel: null,
      deltaLabel,
      swingPawns,
      allowsMate,
    };
  }

  const display = deltaLabel
    ? `${moverBefore} → ${moverAfter} · ${povLabel} (${deltaLabel})`
    : `${moverBefore} → ${moverAfter} · ${povLabel}`;
  const compact = deltaLabel
    ? `${moverBefore} → ${moverAfter} (${deltaLabel} ${povLabel})`
    : `${moverBefore} → ${moverAfter} (${povLabel})`;

  return {
    display,
    compact,
    moverBefore,
    moverAfter,
    povLabel,
    deltaLabel,
    swingPawns,
    allowsMate,
  };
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

function extractSquareFromSan(san?: string): string | undefined {
  if (!san) return undefined;
  const match = san.replace(/[+#!?]+$/g, "").match(/([a-h][1-8])(?:=[QRBN])?$/);
  return match?.[1];
}

function getAttackedSquaresByColor(board: Chess, color: "w" | "b"): Set<Square> {
  const attacked = new Set<Square>();
  const files = "abcdefgh";
  const grid = board.board();

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = grid[r][c];
      if (!piece || piece.color !== color) continue;

      const addIfValid = (nr: number, nc: number) => {
        if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          attacked.add(`${files[nc]}${8 - nr}` as Square);
        }
      };

      if (piece.type === "p") {
        const dir = color === "w" ? -1 : 1;
        addIfValid(r + dir, c - 1);
        addIfValid(r + dir, c + 1);
      } else if (piece.type === "n") {
        const jumps = [
          [-2, -1], [-2, 1], [-1, -2], [-1, 2],
          [1, -2], [1, 2], [2, -1], [2, 1],
        ];
        for (const [dr, dc] of jumps) addIfValid(r + dr, c + dc);
      } else if (piece.type === "k") {
        for (let dr = -1; dr <= 1; dr += 1) {
          for (let dc = -1; dc <= 1; dc += 1) {
            if (dr !== 0 || dc !== 0) addIfValid(r + dr, c + dc);
          }
        }
      } else {
        const dirs: Array<[number, number]> = [];
        if (piece.type === "b" || piece.type === "q") {
          dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        }
        if (piece.type === "r" || piece.type === "q") {
          dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        }
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            attacked.add(`${files[nc]}${8 - nr}` as Square);
            if (grid[nr][nc]) break;
            nr += dr;
            nc += dc;
          }
        }
      }
    }
  }
  return attacked;
}

function getMoverAttackTargetsFromSquare(
  board: Chess,
  fromSq: Square,
  attackerColor: "w" | "b",
  victimColor: "w" | "b",
): Array<{ square: Square; piece: PieceSymbol; value: number }> {
  const files = "abcdefgh";
  const c = fromSq.charCodeAt(0) - 97;
  const r = 8 - Number(fromSq[1]);
  const grid = board.board();
  const piece = grid[r]?.[c];
  if (!piece || piece.color !== attackerColor) return [];

  const targets: Array<{ square: Square; piece: PieceSymbol; value: number }> = [];
  const checkSq = (nr: number, nc: number) => {
    if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) return false;
    const occ = grid[nr][nc];
    if (occ) {
      if (occ.color === victimColor && occ.type !== "p") {
        targets.push({
          square: `${files[nc]}${8 - nr}` as Square,
          piece: occ.type,
          value: PIECE_VALUE[occ.type],
        });
      }
      return true;
    }
    return false;
  };

  if (piece.type === "p") {
    const dir = attackerColor === "w" ? -1 : 1;
    checkSq(r + dir, c - 1);
    checkSq(r + dir, c + 1);
  } else if (piece.type === "n") {
    const jumps = [
      [-2, -1], [-2, 1], [-1, -2], [-1, 2],
      [1, -2], [1, 2], [2, -1], [2, 1],
    ];
    for (const [dr, dc] of jumps) checkSq(r + dr, c + dc);
  } else if (piece.type === "k") {
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        if (dr !== 0 || dc !== 0) checkSq(r + dr, c + dc);
      }
    }
  } else {
    const dirs: Array<[number, number]> = [];
    if (piece.type === "b" || piece.type === "q") {
      dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
    }
    if (piece.type === "r" || piece.type === "q") {
      dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
    }
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        if (checkSq(nr, nc)) break;
        nr += dr;
        nc += dc;
      }
    }
  }

  return targets;
}

function getMaterialBalanceForColor(board: Chess, color: "w" | "b"): number {
  const grid = board.board();
  let diff = 0;
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = grid[r][c];
      if (!p || p.type === "k") continue;
      diff += p.color === color ? PIECE_VALUE[p.type] : -PIECE_VALUE[p.type];
    }
  }
  return diff;
}

export function detectPositionFeature(params: {
  fen?: string;
  playedUci?: string;
  playedMove?: string;
  sideToMove: ChessSide;
  evalTransition?: string;
  motif?: string;
  cognitiveCause?: string;
  refutationLineSan?: string[];
}): PositionFeature {
  const { evalSwingPawns, allowsMate } = parseEvalTransition(
    params.evalTransition,
    params.sideToMove,
  );
  const explicitHint = detectExplicitFeatureHint(params.motif, params.cognitiveCause);
  const moverColor = params.sideToMove === "white" ? "w" : "b";
  const oppColor = moverColor === "w" ? "b" : "w";
  const backRank = moverColor === "w" ? "1" : "8";
  const shelterRank = moverColor === "w" ? "2" : "7";
  const pvReply = params.refutationLineSan?.[0]?.trim() || undefined;
  const pvTargetSq = extractSquareFromSan(pvReply);

  if (params.fen) {
    try {
      const beforeBoard = new Chess(params.fen);
      const beforeDefended = getAttackedSquaresByColor(beforeBoard, moverColor);
      const beforeMaterial = getMaterialBalanceForColor(beforeBoard, moverColor);
      const board = new Chess(params.fen);
      const played = applyPlayedMove(board, params.playedUci, params.playedMove);
      if (played) {
        const oppMoves = board.moves({ verbose: true });
        const moverKingSq = findKingSquare(board, moverColor);
        const afterMaterial = getMaterialBalanceForColor(board, moverColor);
        const pieceDelta = afterMaterial - beforeMaterial;

        // 1. Back rank vulnerability
        const backRankMateMove = oppMoves.find(
          (m) => m.san.includes("#") && m.to[1] === backRank,
        );
        const oppBackRankCheckMove = oppMoves.find(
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
          backRankMateMove ||
          (moverKingSq?.[1] === backRank && shelterPawns >= 2 && oppBackRankCheckMove)
        ) {
          const refMove = backRankMateMove?.san ?? oppBackRankCheckMove?.san ?? pvReply;
          return {
            kind: "back_rank",
            evalSwingPawns,
            allowsMate,
            targetSquare: backRankMateMove?.to ?? oppBackRankCheckMove?.to ?? pvTargetSq,
            refutationMove: refMove,
            pieceDelta,
            motifLabel: "Back-Rank Weakness",
          };
        }

        // 2. King safety / forced check or mate threat
        const immediateMateMove = oppMoves.find((m) => m.san.includes("#"));
        const immediateCheckMove = oppMoves.find((m) => m.san.includes("+"));
        const kingFileIdx = moverKingSq ? moverKingSq.charCodeAt(0) - 97 : -1;
        const pushedNearKing =
          played.piece === "p" &&
          kingFileIdx >= 0 &&
          Math.abs(played.from.charCodeAt(0) - 97 - kingFileIdx) <= 1;
        if (allowsMate || immediateMateMove) {
          const refMove = immediateMateMove?.san ?? immediateCheckMove?.san ?? pvReply;
          return {
            kind: "king_safety",
            evalSwingPawns,
            allowsMate,
            targetSquare: immediateMateMove?.to ?? immediateCheckMove?.to ?? pvTargetSq,
            refutationMove: refMove,
            pieceDelta,
            motifLabel: "King Safety",
          };
        }

        // 3. Hanging piece / winning capture available for opponent
        let bestHanging: {
          value: number;
          detail: string;
          targetSquare: string;
          refutationMove: string;
        } | null = null;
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
                targetSquare: m.to,
                refutationMove: m.san,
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
            targetSquare: bestHanging.targetSquare,
            refutationMove: bestHanging.refutationMove,
            pieceDelta,
            motifLabel: "Hanging Piece",
          };
        }

        // 4. Fork / double attack by opponent reply (prioritize PV reply if given)
        const candidateReplies = pvReply
          ? [
              ...oppMoves.filter((m) => m.san === pvReply),
              ...oppMoves.filter((m) => m.san !== pvReply),
            ]
          : oppMoves;
        let bestFork: {
          refutationMove: string;
          targetSquare: string;
          detail: string;
          score: number;
        } | null = null;
        for (const m of candidateReplies) {
          try {
            const replyBoard = new Chess(board.fen());
            replyBoard.move({
              from: m.from as Square,
              to: m.to as Square,
              promotion: m.promotion as PieceSymbol | undefined,
            });
            const targets = getMoverAttackTargetsFromSquare(
              replyBoard,
              m.to as Square,
              oppColor,
              moverColor,
            );
            const hasCheck = targets.some((t) => t.piece === "k");
            const highValueTargets = targets.filter((t) => t.piece === "k" || t.value >= 3);
            if (highValueTargets.length >= 2) {
              const targetSummary = highValueTargets
                .slice(0, 2)
                .map((t) => `${PIECE_NAME[t.piece]} on ${t.square}`)
                .join(" and ");
              const score = (hasCheck ? 20 : 0) + (pvReply === m.san ? 15 : 0) + highValueTargets.reduce((s, t) => s + t.value, 0);
              if (!bestFork || score > bestFork.score) {
                bestFork = {
                  refutationMove: m.san,
                  targetSquare: m.to,
                  detail: `double attack with ${m.san} targeting your ${targetSummary}`,
                  score,
                };
              }
            }
          } catch {
            // ignore clone errors
          }
        }
        if (bestFork) {
          return {
            kind: "fork_double_attack",
            detail: bestFork.detail,
            evalSwingPawns,
            allowsMate,
            targetSquare: bestFork.targetSquare,
            refutationMove: bestFork.refutationMove,
            pieceDelta,
            motifLabel: "Fork / Double Attack",
          };
        }

        // 4b. Other forcing checks near king or with large eval swing
        if (
          ((pushedNearKing || played.piece === "k") && immediateCheckMove) ||
          (evalSwingPawns !== null && evalSwingPawns >= 1.5 && immediateCheckMove)
        ) {
          return {
            kind: "king_safety",
            evalSwingPawns,
            allowsMate,
            targetSquare: immediateCheckMove!.to,
            refutationMove: immediateCheckMove!.san,
            pieceDelta,
            motifLabel: "King Safety",
          };
        }

        // 5. Explicit motif hint after direct tactical board checks
        if (explicitHint) {
          return {
            kind: explicitHint,
            evalSwingPawns,
            allowsMate,
            targetSquare: pvTargetSq,
            refutationMove: pvReply,
            pieceDelta,
          };
        }

        // 6. Dropped defender: moving away left a previously defended piece or central pawn undefended & attacked
        const afterDefended = getAttackedSquaresByColor(board, moverColor);
        const oppAttacked = getAttackedSquaresByColor(board, oppColor);
        const files = "abcdefgh";
        const grid = board.board();
        let bestDropped: {
          square: Square;
          piece: PieceSymbol;
          value: number;
          detail: string;
        } | null = null;
        for (let r = 0; r < 8; r += 1) {
          for (let c = 0; c < 8; c += 1) {
            const p = grid[r][c];
            if (!p || p.color !== moverColor || p.type === "k") continue;
            const sq = `${files[c]}${8 - r}` as Square;
            if (sq === played.to) continue;
            const wasDefended = beforeDefended.has(sq);
            const stillDefended = afterDefended.has(sq);
            const isAttackedNow = oppAttacked.has(sq);
            const isCentralPawn = p.type === "p" && CENTER_SQUARES.includes(sq);
            if (wasDefended && !stillDefended && (isAttackedNow && (p.type !== "p" || isCentralPawn))) {
              const val = PIECE_VALUE[p.type];
              if (!bestDropped || val > bestDropped.value) {
                bestDropped = {
                  square: sq,
                  piece: p.type,
                  value: val,
                  detail: `${PIECE_NAME[p.type]} on ${sq}`,
                };
              }
            }
          }
        }
        if (bestDropped) {
          return {
            kind: "dropped_defender",
            detail: bestDropped.detail,
            evalSwingPawns,
            allowsMate,
            abandonedSquare: played.from,
            exposedTarget: bestDropped.detail,
            targetSquare: bestDropped.square,
            refutationMove:
              oppMoves.find((m) => m.to === bestDropped!.square && m.captured)?.san ??
              pvReply,
            pieceDelta,
            motifLabel: "Dropped Defender",
          };
        }

        // 7. Rim / stranded minor piece (e.g. Na5 / Nh4) with cramped escape or immediate attack
        if (
          (played.piece === "n" || played.piece === "b") &&
          (played.to[0] === "a" || played.to[0] === "h")
        ) {
          const attackMove = oppMoves.find(
            (m) =>
              (m.piece === "p" || m.piece === "n" || m.piece === "b") &&
              (() => {
                try {
                  const testB = new Chess(board.fen());
                  testB.move({
                    from: m.from as Square,
                    to: m.to as Square,
                    promotion: m.promotion as PieceSymbol | undefined,
                  });
                  return getAttackedSquaresByColor(testB, oppColor).has(played.to);
                } catch {
                  return false;
                }
              })(),
          );
          // Count rough safe squares for the moved piece by flipping turn on a cloned board
          let safeMoves = 0;
          try {
            const parts = board.fen().split(" ");
            parts[1] = moverColor;
            parts[3] = "-";
            const moverProbe = new Chess(parts.join(" "));
            const pieceMoves = moverProbe.moves({ square: played.to, verbose: true });
            safeMoves = pieceMoves.filter((pm) => {
              if (pm.to === played.from) return true;
              return !oppAttacked.has(pm.to as Square);
            }).length;
          } catch {
            safeMoves = 3;
          }
          if (attackMove || safeMoves <= 2 || oppAttacked.has(played.to)) {
            return {
              kind: "rim_or_stranded",
              detail: `${PIECE_NAME[played.piece]} on ${played.to}`,
              evalSwingPawns,
              allowsMate,
              targetSquare: played.to,
              refutationMove: pvReply ?? attackMove?.san,
              pieceDelta,
              motifLabel: "Misplaced Piece",
            };
          }
        }

        // 8. Center tension / flank or slow developing move
        const isFlankPawn =
          played.piece === "p" &&
          (played.from[0] === "a" || played.from[0] === "h");
        const hasCenterPawns = CENTER_SQUARES.some(
          (sq) => board.get(sq)?.type === "p",
        );
        const homeRank = moverColor === "w" ? 7 : 0;
        const minorOnHomeRank = grid[homeRank].some(
          (p) => p && p.color === moverColor && (p.type === "n" || p.type === "b"),
        );
        if (isFlankPawn && (hasCenterPawns || minorOnHomeRank)) {
          return {
            kind: "center_tension",
            evalSwingPawns,
            allowsMate,
            targetSquare: pvTargetSq ?? played.to,
            refutationMove: pvReply,
            pieceDelta,
            motifLabel: "Center & Tempo",
          };
        }

        return {
          kind: "tactical_threat",
          evalSwingPawns,
          allowsMate,
          targetSquare: pvTargetSq ?? played.to,
          refutationMove: pvReply,
          pieceDelta,
          motifLabel: pvReply ? "Opponent Refutation" : "Tactical Threat",
        };
      }
    } catch {
      // fall through to hint/default
    }
  }

  if (explicitHint) {
    return {
      kind: explicitHint,
      evalSwingPawns,
      allowsMate,
      targetSquare: pvTargetSq,
      refutationMove: pvReply,
    };
  }
  if (allowsMate) {
    return {
      kind: "king_safety",
      evalSwingPawns,
      allowsMate,
      targetSquare: pvTargetSq,
      refutationMove: pvReply,
    };
  }
  return {
    kind: "tactical_threat",
    evalSwingPawns,
    allowsMate,
    targetSquare: pvTargetSq,
    refutationMove: pvReply,
  };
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
  refutationLineSan,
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
  refutationLineSan?: string[];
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
    refutationLineSan,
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
    case "fork_double_attack":
      return `${move} allows a ${feature.detail ?? "double attack"}${swing}. Prevent the opponent's forcing reply before continuing your plan.`;
    case "dropped_defender":
      return `${move} pulls a defender away from your ${feature.exposedTarget ?? "target square"}${swing}. Check which piece loses protection when you move off ${feature.abandonedSquare ?? "that square"}.`;
    case "rim_or_stranded":
      return `${move} sidelines your ${feature.detail ?? "piece"} on the edge of the board${swing}. Look for an active square where your piece stays coordinated and hard to attack.`;
    case "king_safety":
      return `${move} weakens your king's shelter and invites a forcing attack${swing}. Check the opponent's immediate checks and find a safer continuation.`;
    case "center_tension":
      return `${move} releases central tension or concedes a key tempo${swing}. Look for an active central or developing move that keeps pressure on the position.`;
    case "tactical_threat":
    default:
      return `${move} walks into a sharp tactical threat${swing}. Run a checks, captures, and threats scan on the opponent's reply to find a stronger move.`;
  }
}

export interface SocraticDiagnosisResult {
  cue: string;
  revealSummary: string;
  refutationLine: string | null;
  moverEvalText: string | null;
  feature: PositionFeature;
  source: "engine_pv" | "tactical_scan" | "fallback";
}

/**
 * Generates a genuinely Socratic coaching prompt:
 * - `cue`: 1 short question naming the concrete square, piece, or motif (zero best-move spoilers).
 * - `revealSummary`: Concrete explanation revealed on demand (opponent reply/threat + mover-POV eval swing).
 */
export function buildSocraticDiagnosis(params: {
  sideToMove: ChessSide;
  playedMove: string;
  playedUci?: string;
  fen?: string;
  evalTransition?: string;
  motif?: string;
  cognitiveCause?: string;
  severity?: string;
  family?: string;
  microFix?: string;
  refutationLineSan?: string[];
}): SocraticDiagnosisResult {
  const move = stripMoveAnnotations(params.playedMove) || "that move";
  const oppSide = params.sideToMove === "white" ? "Black" : "White";
  const moverEval = formatMoverEvalTransition(
    params.evalTransition,
    params.sideToMove,
  );
  const feature = detectPositionFeature({
    fen: params.fen,
    playedUci: params.playedUci,
    playedMove: params.playedMove,
    sideToMove: params.sideToMove,
    evalTransition: params.evalTransition,
    motif: params.motif,
    cognitiveCause: params.cognitiveCause,
    refutationLineSan: params.refutationLineSan,
  });
  const familyKind = mapFamilyToFeatureKind(params.family);
  const effectiveKind =
    familyKind && feature.kind === "tactical_threat" ? familyKind : feature.kind;

  const hasPv = Boolean(params.refutationLineSan && params.refutationLineSan.length > 0);
  const refutationLine = hasPv
    ? params.refutationLineSan!.slice(0, 4).join(" ")
    : feature.refutationMove ?? null;
  const source: SocraticDiagnosisResult["source"] = hasPv
    ? "engine_pv"
    : params.fen && (feature.targetSquare || feature.detail || feature.refutationMove || effectiveKind !== "tactical_threat")
      ? "tactical_scan"
      : "fallback";

  const swingPhrase = moverEval.allowsMate
    ? ` (allows a forced ${moverEval.deltaLabel ?? "mate"})`
    : moverEval.deltaLabel && moverEval.povLabel
      ? ` (${moverEval.deltaLabel} · ${moverEval.povLabel})`
      : feature.evalSwingPawns !== null && feature.evalSwingPawns >= 0.5
        ? ` (-${feature.evalSwingPawns.toFixed(1)} pawns)`
        : "";

  let cue: string;
  let revealSummary: string;

  switch (effectiveKind) {
    case "back_rank":
      cue = feature.targetSquare
        ? `After ${move}, how can ${oppSide} exploit your back rank via ${feature.targetSquare}?`
        : `After ${move}, what forcing back-rank threat does ${oppSide} now have against your king?`;
      revealSummary = `${move} leaves your back rank exposed${feature.refutationMove ? ` to ${feature.refutationMove}` : ""}${swingPhrase}. Create luft or guard the back rank before moving away.`;
      break;
    case "hanging_piece":
      cue = `After ${move}, which ${feature.detail ? `piece (${feature.detail})` : "undefended piece"} can ${oppSide} attack or capture right away?`;
      revealSummary = `${move} leaves your ${feature.detail ?? "piece"} vulnerable${feature.refutationMove ? ` to ${feature.refutationMove}` : ""}${swingPhrase}.`;
      break;
    case "fork_double_attack":
      cue = feature.targetSquare
        ? `After ${move}, which square like ${feature.targetSquare} lets ${oppSide} attack two of your pieces at once?`
        : `After ${move}, where can ${oppSide} land a double attack against your position?`;
      revealSummary = `${move} walks into a ${feature.detail ?? "double attack"}${swingPhrase}.`;
      break;
    case "dropped_defender":
      cue = `Moving off ${feature.abandonedSquare ?? "that square"} with ${move} — which ${feature.exposedTarget ?? "key target"} lost its defender against ${oppSide}?`;
      revealSummary = `${move} leaves your ${feature.exposedTarget ?? "target square"} undefended${feature.refutationMove ? `, letting ${oppSide} strike with ${feature.refutationMove}` : ""}${swingPhrase}.`;
      break;
    case "rim_or_stranded":
      cue = `After ${move}, your ${feature.detail ?? "piece"} sits on the edge of the board — how does ${oppSide} trap, harass, or outflank it?`;
      revealSummary = `${move} sidelines your ${feature.detail ?? "piece"}${feature.refutationMove ? `, inviting ${oppSide} to answer with ${feature.refutationMove}` : ""}${swingPhrase}.`;
      break;
    case "king_safety":
      cue = feature.targetSquare
        ? `After ${move}, what forcing check or attack around ${feature.targetSquare} opens up against your king?`
        : `After ${move}, what immediate check or mating idea did you give ${oppSide}?`;
      revealSummary = `${move} weakens your king shelter${feature.refutationMove ? `, allowing ${feature.refutationMove}` : ""}${swingPhrase}.`;
      break;
    case "center_tension":
      cue = feature.targetSquare
        ? `After ${move}, how does ${oppSide} take over central control around ${feature.targetSquare}?`
        : `After ${move}, how can ${oppSide} punish the lost tempo and seize the center?`;
      revealSummary = `${move} gives up central tension or tempo${feature.refutationMove ? `, letting ${oppSide} play ${feature.refutationMove}` : ""}${swingPhrase}.`;
      break;
    case "tactical_threat":
    default:
      cue = feature.refutationMove
        ? `After ${move}, what happens if ${oppSide} answers with ${feature.refutationMove}${feature.targetSquare ? ` targeting ${feature.targetSquare}` : ""}?`
        : feature.targetSquare
          ? `After ${move}, what is ${oppSide}'s strongest forcing reply around ${feature.targetSquare}?`
          : `After ${move}, what immediate check, capture, or threat does ${oppSide} have in reply?`;
      revealSummary = feature.refutationMove
        ? `${move} allows ${oppSide} to seize the initiative with ${feature.refutationMove}${swingPhrase}.`
        : `${move} drops critical evaluation${swingPhrase}. Check ${oppSide}'s most forcing reply before committing.`;
      break;
  }

  return {
    cue,
    revealSummary,
    refutationLine,
    moverEvalText: moverEval.povLabel ? moverEval.display : moverEval.display || null,
    feature,
    source,
  };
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
