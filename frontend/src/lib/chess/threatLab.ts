import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

const ALL_SQUARES: Square[] = [];
for (const file of FILES) {
  for (let rank = 1; rank <= 8; rank++) {
    ALL_SQUARES.push(`${file}${rank}` as Square);
  }
}

export interface SquareVision {
  square: Square;
  piece: PieceSymbol;
  color: Color;
  attackers: number;
  defenders: number;
  isLoose: boolean;
  isHanging: boolean;
  isPinned: boolean;
  isOverloaded: boolean;
}

export interface OpponentThreat {
  fromSquare: Square;
  targetSquare: Square;
  attackerPiece: PieceSymbol;
  targetPiece: PieceSymbol;
  label: string;
}

export interface SafetyCheckItem {
  id: string;
  label: string;
  count: number;
  status: "clear" | "alert";
  detail: string;
}

export interface CandidateMoveOption {
  uci: string;
  san: string;
  isForcing: boolean;
}

export interface BoardVisionReport {
  sideToMove: "white" | "black";
  squares: SquareVision[];
  looseSquares: Square[];
  hangingSquares: Square[];
  pinnedSquares: Square[];
  overloadedSquares: Square[];
  opponentThreats: OpponentThreat[];
  safetyChecklist: SafetyCheckItem[];
  candidateMoves: CandidateMoveOption[];
}

export interface CandidateBlunderCheck {
  uci: string;
  san: string;
  createsNewHanging: boolean;
  newHangingSquares: Square[];
  allowsCheck: boolean;
  opponentBestReply: string | null;
  isSafe: boolean;
  summary: string;
}

export type ProphylaxisGoal =
  | "defend_loose"
  | "stop_check_king"
  | "prevent_tactic"
  | "control_break";

export interface ThreatLabLogEntry {
  itemId: string;
  firstInstinctUci: string;
  firstInstinctSan: string;
  finalUci: string;
  finalSan: string;
  firstInstinctWasError: boolean;
  blunderPrevented: boolean;
  recordedAt: string;
}

export interface ThreatLabStats {
  totalSessions: number;
  blundersPrevented: number;
  changedMindCount: number;
  preventionRatePct: number;
  recentEntries: ThreatLabLogEntry[];
}

export const THREAT_LAB_STORAGE_KEY = "vyuham_threat_lab_log_v1";
export const THREAT_LAB_EVENT = "vyuham:threat-lab-updated";

function findKingSquare(board: Chess, color: Color): Square | null {
  for (const sq of ALL_SQUARES) {
    const p = board.get(sq);
    if (p && p.type === "k" && p.color === color) return sq;
  }
  return null;
}

function getMinPieceValue(board: Chess, squares: Square[]): number {
  let minVal = 99;
  for (const sq of squares) {
    const p = board.get(sq);
    if (p && p.type !== "k" && PIECE_VALUES[p.type] < minVal) {
      minVal = PIECE_VALUES[p.type];
    } else if (p && p.type === "k" && 10 < minVal) {
      minVal = 10;
    }
  }
  return minVal;
}

function isSlidingPiece(pieceType: PieceSymbol): boolean {
  return pieceType === "b" || pieceType === "r" || pieceType === "q";
}

function detectPinnedSquares(
  board: Chess,
  friendlyColor: Color,
): Set<Square> {
  const pinned = new Set<Square>();
  const kingSq = findKingSquare(board, friendlyColor);
  if (!kingSq) return pinned;
  const enemyColor: Color = friendlyColor === "w" ? "b" : "w";

  const baseKingAttackers = new Set<Square>(
    board.attackers(kingSq, enemyColor),
  );

  for (const sq of ALL_SQUARES) {
    const p = board.get(sq);
    if (!p || p.color !== friendlyColor || p.type === "k") continue;

    // Remove the piece temporarily to test if an enemy slider gains a direct line to the king.
    const probe = new Chess(board.fen());
    probe.remove(sq);
    const afterAttackers = probe.attackers(kingSq, enemyColor);
    for (const attSq of afterAttackers) {
      if (baseKingAttackers.has(attSq)) continue;
      const attPiece = probe.get(attSq);
      if (attPiece && isSlidingPiece(attPiece.type)) {
        pinned.add(sq);
        break;
      }
    }
  }
  return pinned;
}

function detectOverloadedSquares(
  board: Chess,
  friendlyColor: Color,
): Set<Square> {
  const overloaded = new Set<Square>();
  const enemyColor: Color = friendlyColor === "w" ? "b" : "w";

  // Count how many attacked friendly non-king pieces depend solely on each defender.
  const soleDefenderLoad = new Map<Square, number>();

  for (const sq of ALL_SQUARES) {
    const p = board.get(sq);
    if (!p || p.color !== friendlyColor || p.type === "k") continue;
    const enemyAttackers = board.attackers(sq, enemyColor);
    if (enemyAttackers.length === 0) continue;

    const defenders = board.attackers(sq, friendlyColor);
    if (defenders.length === 1) {
      const defSq = defenders[0];
      const defPiece = board.get(defSq);
      if (defPiece && defPiece.type !== "k") {
        soleDefenderLoad.set(defSq, (soleDefenderLoad.get(defSq) ?? 0) + 1);
      }
    }
  }

  for (const [defSq, load] of soleDefenderLoad.entries()) {
    if (load >= 2) overloaded.add(defSq);
  }
  return overloaded;
}

function countOpponentForcingReplies(
  board: Chess,
  enemyColor: Color,
): { checks: number; capturesOnValuable: number } {
  const tokens = board.fen().split(" ");
  if (tokens.length < 4) return { checks: 0, capturesOnValuable: 0 };
  tokens[1] = enemyColor;
  tokens[3] = "-";

  let probe: Chess;
  try {
    probe = new Chess(tokens.join(" "));
  } catch {
    return { checks: 0, capturesOnValuable: 0 };
  }

  let checks = 0;
  let capturesOnValuable = 0;
  const moves = probe.moves({ verbose: true });
  for (const mv of moves) {
    if (mv.san.includes("+") || mv.san.includes("#")) {
      checks += 1;
    }
    if (mv.captured && PIECE_VALUES[mv.captured] >= 3) {
      capturesOnValuable += 1;
    }
  }
  return { checks, capturesOnValuable };
}

function kingRingPressure(board: Chess, friendlyColor: Color): number {
  const kingSq = findKingSquare(board, friendlyColor);
  if (!kingSq) return 0;
  const enemyColor: Color = friendlyColor === "w" ? "b" : "w";
  const kFile = FILES.indexOf(kingSq[0] as (typeof FILES)[number]);
  const kRank = Number.parseInt(kingSq[1], 10);
  const attackerSet = new Set<Square>();
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      const nf = kFile + df;
      const nr = kRank + dr;
      if (nf < 0 || nf > 7 || nr < 1 || nr > 8) continue;
      const sq = `${FILES[nf]}${nr}` as Square;
      for (const att of board.attackers(sq, enemyColor)) {
        attackerSet.add(att);
      }
    }
  }
  return attackerSet.size;
}

/**
 * Computes Attackers vs. Defenders maps, loose/hanging/pinned/overloaded pieces,
 * direct opponent threats, 5-point 10-second safety checklist, and legal candidates.
 * Uses pure chess.js bitboard/attack logic with zero hardcoded positions.
 */
export function analyzeBoardVision(fen: string): BoardVisionReport {
  let board: Chess;
  try {
    board = new Chess(fen);
  } catch {
    return {
      sideToMove: "white",
      squares: [],
      looseSquares: [],
      hangingSquares: [],
      pinnedSquares: [],
      overloadedSquares: [],
      opponentThreats: [],
      safetyChecklist: [],
      candidateMoves: [],
    };
  }

  const friendlyColor = board.turn();
  const enemyColor: Color = friendlyColor === "w" ? "b" : "w";
  const sideToMove = friendlyColor === "w" ? "white" : "black";

  const pinnedSet = detectPinnedSquares(board, friendlyColor);
  const overloadedSet = detectOverloadedSquares(board, friendlyColor);

  const squares: SquareVision[] = [];
  const looseSquares: Square[] = [];
  const hangingSquares: Square[] = [];
  const pinnedSquares: Square[] = Array.from(pinnedSet);
  const overloadedSquares: Square[] = Array.from(overloadedSet);
  const opponentThreats: OpponentThreat[] = [];

  for (const sq of ALL_SQUARES) {
    const piece = board.get(sq);
    if (!piece || piece.type === "k") continue;

    const oppColor: Color = piece.color === "w" ? "b" : "w";
    const attackersList = board.attackers(sq, oppColor);
    const defendersList = board.attackers(sq, piece.color);
    const attackers = attackersList.length;
    const defenders = defendersList.length;

    const isFriendly = piece.color === friendlyColor;
    const isLoose = isFriendly && defenders === 0;
    const minAttacker = attackers > 0 ? getMinPieceValue(board, attackersList) : 99;
    const isHanging =
      isFriendly &&
      attackers > 0 &&
      (defenders === 0 || minAttacker < PIECE_VALUES[piece.type]);
    const isPinned = isFriendly && pinnedSet.has(sq);
    const isOverloaded = isFriendly && overloadedSet.has(sq);

    squares.push({
      square: sq,
      piece: piece.type,
      color: piece.color,
      attackers,
      defenders,
      isLoose,
      isHanging,
      isPinned,
      isOverloaded,
    });

    if (isLoose) looseSquares.push(sq);
    if (isHanging) hangingSquares.push(sq);

    if (isFriendly && attackers > 0 && (isHanging || PIECE_VALUES[piece.type] >= 3)) {
      const attSq = attackersList[0];
      const attPiece = board.get(attSq);
      if (attPiece) {
        const attackerName = PIECE_NAMES[attPiece.type];
        const attackerLabel = attackerName.charAt(0).toUpperCase() + attackerName.slice(1);
        opponentThreats.push({
          fromSquare: attSq,
          targetSquare: sq,
          attackerPiece: attPiece.type,
          targetPiece: piece.type,
          label: `${attackerLabel} on ${attSq} targets ${PIECE_NAMES[piece.type]} on ${sq}`,
        });
      }
    }
  }

  opponentThreats.sort((a, b) => {
    const aHang = hangingSquares.includes(a.targetSquare) ? 1 : 0;
    const bHang = hangingSquares.includes(b.targetSquare) ? 1 : 0;
    if (aHang !== bHang) return bHang - aHang;
    return PIECE_VALUES[b.targetPiece] - PIECE_VALUES[a.targetPiece];
  });

  const forcing = countOpponentForcingReplies(board, enemyColor);
  const kingPress = kingRingPressure(board, friendlyColor);
  const pinOvlCount = new Set([...pinnedSquares, ...overloadedSquares]).size;

  const safetyChecklist: SafetyCheckItem[] = [
    {
      id: "loose_pieces",
      label: "Loose / 0-Defender Pieces",
      count: looseSquares.length,
      status: hangingSquares.length > 0 || looseSquares.length >= 2 ? "alert" : "clear",
      detail:
        hangingSquares.length > 0
          ? `${hangingSquares.length} attacked & vulnerable (${hangingSquares.join(", ")})`
          : looseSquares.length > 0
            ? `${looseSquares.length} undefended (${looseSquares.slice(0, 4).join(", ")})`
            : "All pieces defended",
    },
    {
      id: "opp_checks",
      label: "Opponent Checks",
      count: forcing.checks,
      status: board.inCheck() || forcing.checks > 0 ? "alert" : "clear",
      detail: board.inCheck()
        ? "You are currently in check!"
        : forcing.checks > 0
          ? `${forcing.checks} checking reply option${forcing.checks === 1 ? "" : "s"}`
          : "No immediate checks",
    },
    {
      id: "opp_captures",
      label: "Valuable Targets",
      count: forcing.capturesOnValuable,
      status: forcing.capturesOnValuable > 0 ? "alert" : "clear",
      detail:
        forcing.capturesOnValuable > 0
          ? `${forcing.capturesOnValuable} attack${forcing.capturesOnValuable === 1 ? "" : "s"} on minor/major pieces`
          : "No major pieces en prise",
    },
    {
      id: "pins_overload",
      label: "Pinned / Overloaded",
      count: pinOvlCount,
      status: pinOvlCount > 0 ? "alert" : "clear",
      detail:
        pinOvlCount > 0
          ? `${pinnedSquares.length} pinned · ${overloadedSquares.length} overloaded`
          : "No pins or overloaded defenders",
    },
    {
      id: "king_safety",
      label: "King Ring Pressure",
      count: kingPress,
      status: kingPress >= 2 ? "alert" : "clear",
      detail:
        kingPress >= 2
          ? `${kingPress} opponent pieces near king`
          : "King ring calm",
    },
  ];

  // Provide up to 8 natural legal candidates without hinting at the solution.
  const rawMoves = board.moves({ verbose: true });
  const candidateMoves: CandidateMoveOption[] = rawMoves
    .map((mv) => ({
      uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
      san: mv.san,
      isForcing: Boolean(mv.captured) || mv.san.includes("+") || mv.san.includes("#"),
    }))
    .sort((a, b) => {
      if (a.isForcing !== b.isForcing) return a.isForcing ? -1 : 1;
      return a.san.localeCompare(b.san);
    })
    .slice(0, 8);

  return {
    sideToMove,
    squares,
    looseSquares,
    hangingSquares,
    pinnedSquares,
    overloadedSquares,
    opponentThreats: opponentThreats.slice(0, 4),
    safetyChecklist,
    candidateMoves,
  };
}

/**
 * Evaluates a candidate move for newly created hanging pieces and the opponent's
 * sharpest immediate forcing reply.
 */
export function evaluateCandidateBlunderCheck(
  fen: string,
  moveUci: string,
): CandidateBlunderCheck {
  const cleanUci = moveUci.trim();
  const board = new Chess(fen);
  const movedColor = board.turn();
  const enemyColor: Color = movedColor === "w" ? "b" : "w";

  const beforeHanging = new Set<Square>();
  for (const sq of ALL_SQUARES) {
    const p = board.get(sq);
    if (!p || p.color !== movedColor || p.type === "k") continue;
    const att = board.attackers(sq, enemyColor);
    const def = board.attackers(sq, movedColor);
    if (att.length > 0 && (def.length === 0 || getMinPieceValue(board, att) < PIECE_VALUES[p.type])) {
      beforeHanging.add(sq);
    }
  }

  let movedSan = cleanUci;
  try {
    const mv = board.move({
      from: cleanUci.slice(0, 2) as Square,
      to: cleanUci.slice(2, 4) as Square,
      promotion: cleanUci.length >= 5 ? (cleanUci[4] as PieceSymbol) : undefined,
    });
    if (mv) movedSan = mv.san;
  } catch {
    return {
      uci: cleanUci,
      san: cleanUci,
      createsNewHanging: false,
      newHangingSquares: [],
      allowsCheck: false,
      opponentBestReply: null,
      isSafe: true,
      summary: "Could not simulate candidate move.",
    };
  }

  const newHangingSquares: Square[] = [];
  for (const sq of ALL_SQUARES) {
    const p = board.get(sq);
    if (!p || p.color !== movedColor || p.type === "k") continue;
    const att = board.attackers(sq, enemyColor);
    const def = board.attackers(sq, movedColor);
    const isNowHanging =
      att.length > 0 && (def.length === 0 || getMinPieceValue(board, att) < PIECE_VALUES[p.type]);
    if (isNowHanging && !beforeHanging.has(sq)) {
      newHangingSquares.push(sq);
    }
  }

  const oppMoves = board.moves({ verbose: true });
  let allowsCheck = false;
  let bestReply: { san: string; score: number } | null = null;
  for (const mv of oppMoves) {
    const isMate = mv.san.includes("#");
    const isCheck = mv.san.includes("+");
    if (isCheck || isMate) allowsCheck = true;
    const capScore = mv.captured ? PIECE_VALUES[mv.captured] * 10 - PIECE_VALUES[mv.piece] : 0;
    const score = (isMate ? 1000 : 0) + (isCheck ? 25 : 0) + capScore;
    if (!bestReply || score > bestReply.score) {
      bestReply = { san: mv.san, score };
    }
  }

  const createsNewHanging = newHangingSquares.length > 0;
  const isSafe = !createsNewHanging;
  const summary = createsNewHanging
    ? `Leaves ${newHangingSquares.join(", ")} vulnerable after ${movedSan}${bestReply ? ` — check ${bestReply.san}` : ""}.`
    : allowsCheck && bestReply
      ? `0 new hanging pieces, though watch opponent check ${bestReply.san}.`
      : `0 new hanging pieces after ${movedSan}${bestReply ? ` · sharpest reply: ${bestReply.san}` : ""}.`;

  return {
    uci: cleanUci,
    san: movedSan,
    createsNewHanging,
    newHangingSquares,
    allowsCheck,
    opponentBestReply: bestReply?.san ?? null,
    isSafe,
    summary,
  };
}

export function computeBlunderPrevented(args: {
  firstInstinctUci: string;
  finalUci: string;
  playedBlunderUci: string;
  acceptedUci: string[];
}): { firstInstinctWasError: boolean; blunderPrevented: boolean } {
  const first = args.firstInstinctUci.trim().toLowerCase();
  const finalMove = args.finalUci.trim().toLowerCase();
  const blunder = args.playedBlunderUci.trim().toLowerCase();
  const accepted = new Set(args.acceptedUci.map((u) => u.trim().toLowerCase()));

  const firstInstinctWasError =
    Boolean(first) && (first === blunder || (accepted.size > 0 && !accepted.has(first)));
  const finalIsGood = accepted.size === 0 ? finalMove !== blunder : accepted.has(finalMove);

  return {
    firstInstinctWasError,
    blunderPrevented: firstInstinctWasError && finalIsGood && first !== finalMove,
  };
}

function emptyStats(): ThreatLabStats {
  return {
    totalSessions: 0,
    blundersPrevented: 0,
    changedMindCount: 0,
    preventionRatePct: 0,
    recentEntries: [],
  };
}

export function loadThreatLabStats(): ThreatLabStats {
  if (typeof window === "undefined") return emptyStats();
  try {
    const raw = window.localStorage.getItem(THREAT_LAB_STORAGE_KEY);
    if (!raw) return emptyStats();
    const parsed = JSON.parse(raw) as ThreatLabLogEntry[];
    if (!Array.isArray(parsed)) return emptyStats();
    const totalSessions = parsed.length;
    const blundersPrevented = parsed.filter((e) => e.blunderPrevented).length;
    const changedMindCount = parsed.filter(
      (e) => e.firstInstinctUci !== e.finalUci,
    ).length;
    return {
      totalSessions,
      blundersPrevented,
      changedMindCount,
      preventionRatePct:
        totalSessions > 0 ? Math.round((blundersPrevented / totalSessions) * 100) : 0,
      recentEntries: parsed.slice(0, 10),
    };
  } catch {
    return emptyStats();
  }
}

export function recordThreatLabSession(entry: ThreatLabLogEntry): ThreatLabStats {
  if (typeof window === "undefined") return emptyStats();
  try {
    const existingRaw = window.localStorage.getItem(THREAT_LAB_STORAGE_KEY);
    const existing: ThreatLabLogEntry[] = existingRaw
      ? (JSON.parse(existingRaw) as ThreatLabLogEntry[])
      : [];
    const next = [entry, ...(Array.isArray(existing) ? existing : [])].slice(0, 100);
    window.localStorage.setItem(THREAT_LAB_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(THREAT_LAB_EVENT));
  } catch {
    // ignore storage quota
  }
  return loadThreatLabStats();
}
