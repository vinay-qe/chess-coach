import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";
import type { MistakePuzzleItem, SyncedLichessGame } from "@/lib/training/hub";

export type MistakeFamily =
  | "hanging_material"
  | "one_move_tactical"
  | "calculation_collapse"
  | "missed_opponent_threat"
  | "king_safety"
  | "opening_time_loss"
  | "endgame_technique"
  | "time_trouble"
  | "psychological";

export type HopeChessSubtype =
  | "hope_chess_trap_based"
  | "hope_chess_overpressing";

export type SeverityTier =
  | "small_slip"
  | "strategic_mistake"
  | "clear_blunder"
  | "decisive_collapse";

export type DecisionCalibration =
  | "over_trusted_intuition"
  | "over_calculating"
  | "calibrated";

export type GamePhase = "opening" | "middlegame" | "endgame";

export type BlunderDnaWindow = "last5" | "last10" | "last30d" | "otb" | "all";
export type BlunderDnaSide = "both" | "white" | "black";
export type BlunderDnaControl = "all" | "otb_classical_rapid" | "online_blitz";
export type BlunderDnaConfidence = "empty" | "low" | "calibrated";

export type CalibrationBadgeKind =
  | "Forcing Discipline"
  | "Quiet Pace"
  | "Calibrated"
  | "No Clock Data"
  | "Low Sample";

export interface BlunderDnaFilters {
  window?: BlunderDnaWindow;
  side?: BlunderDnaSide;
  timeControl?: BlunderDnaControl;
  nowMs?: number;
}

export interface MicroFixAction {
  label: string;
  href: string;
  secondaryLabel?: string;
  secondaryHref?: string;
}

export const MISTAKE_FAMILY_LABELS: Record<MistakeFamily, string> = {
  hanging_material: "Hanging Material",
  one_move_tactical: "1-Move Tactical Blind Spot",
  calculation_collapse: "Calculation Collapse",
  missed_opponent_threat: "Missed Opponent Threat",
  king_safety: "King Safety Breakdown",
  opening_time_loss: "Opening Time Loss",
  endgame_technique: "Endgame Technique",
  time_trouble: "Time Trouble Error",
  psychological: "Psychological / Tilt",
};

export const ROOT_CAUSE_TAGS: Record<MistakeFamily, string> = {
  hanging_material: "Hanging Piece",
  one_move_tactical: "Tactical Vision",
  calculation_collapse: "Calculation Depth",
  missed_opponent_threat: "Threat Awareness",
  king_safety: "King Safety",
  opening_time_loss: "Opening Tempo",
  endgame_technique: "Endgame Technique",
  time_trouble: "Time Pressure",
  psychological: "Tilt / Reset",
};

export const GAME_PHASE_LABELS: Record<GamePhase, string> = {
  opening: "Opening",
  middlegame: "Middlegame",
  endgame: "Endgame",
};

export const HOPE_CHESS_LABELS: Record<HopeChessSubtype, string> = {
  hope_chess_trap_based: "Trap-Based Hope Chess",
  hope_chess_overpressing: "Overpressing Hope Chess",
};

export const BLUNDER_DNA_TOOLTIPS = {
  trapBased:
    "Trap-Based Hope Chess: forcing trick or sacrifice in an equal or worse position (< +1.0) that drops ≥160 cp in a volatile spot once refuted.",
  overpressing:
    "Overpressing Hope Chess: forcing unsound complications while already better (≥ +1.0) that loses ≥150 cp instead of consolidating cleanly.",
  decisionCalibration:
    "Decision Calibration compares move clock time against position volatility and Top Lines spread: fast slips (≤6s) in sharp spots flag Forcing Discipline; long thinks (≥45s) in quiet spots flag Quiet Pace.",
} as const;

export const SEVERITY_TIER_ORDER: SeverityTier[] = [
  "small_slip",
  "strategic_mistake",
  "clear_blunder",
  "decisive_collapse",
];

export const SEVERITY_TIER_META: Record<
  SeverityTier,
  {
    label: string;
    shortLabel: string;
    rangeLabel: string;
    badgeClass: string;
    barClass: string;
  }
> = {
  small_slip: {
    label: "Small Slip",
    shortLabel: "Slip",
    rangeLabel: "< 100 cp",
    badgeClass: "border-slate-500/40 bg-slate-500/15 text-slate-200",
    barClass: "bg-slate-400",
  },
  strategic_mistake: {
    label: "Strategic Mistake",
    shortLabel: "Mistake",
    rangeLabel: "100–199 cp",
    badgeClass: "border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FBBF24]",
    barClass: "bg-[#F59E0B]",
  },
  clear_blunder: {
    label: "Clear Blunder",
    shortLabel: "Blunder",
    rangeLabel: "200–349 cp",
    badgeClass: "border-orange-500/45 bg-orange-500/15 text-orange-300",
    barClass: "bg-orange-500",
  },
  decisive_collapse: {
    label: "Decisive Collapse",
    shortLabel: "Collapse",
    rangeLabel: "350+ cp / Mate",
    badgeClass: "border-rose-500/45 bg-rose-500/15 text-rose-300",
    barClass: "bg-rose-500",
  },
};

export const MICRO_FIX_PRESCRIPTIONS: Record<
  MistakeFamily | HopeChessSubtype,
  string
> = {
  hanging_material:
    "Run a 3-second loose-piece scan before moving: check every undefended piece and pawn after your candidate move.",
  one_move_tactical:
    "Verify all opponent checks, captures, and direct forks on the next ply before releasing your piece.",
  calculation_collapse:
    "Stop after 2 candidate moves and verify the opponent's strongest defensive reply rather than optimistic lines.",
  missed_opponent_threat:
    "Ask 'What changed?' after your opponent's last move and address their sharpest threat before pushing your plan.",
  king_safety:
    "Count attackers vs. defenders around your king before opening the center or advancing wing pawns.",
  opening_time_loss:
    "Prioritize rapid development, center control, and castling over premature flank attacks or moving one piece twice.",
  endgame_technique:
    "Activate your king immediately, secure passed pawns, and compare simplification trades carefully.",
  time_trouble:
    "Use a faster candidate filter on quiet moves (under 15s) to preserve calculation budget for sharp moments.",
  psychological:
    "Pause 10 seconds after a mistake to reset focus and play objective candidate moves instead of chasing compensation.",
  hope_chess_trap_based:
    "Assume your opponent plays their calmest defensive reply — discard any trick that loses tempo when refuted.",
  hope_chess_overpressing:
    "Respect simplification when equal or ahead; convert solid edges cleanly instead of forcing unsound complications.",
};

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

export interface BlunderClassificationResult {
  mistakeFamily: MistakeFamily;
  familyLabel: string;
  rootCauseTag: string;
  gamePhase: GamePhase;
  hopeChessSubtype: HopeChessSubtype | null;
  severityTier: SeverityTier;
  decisionCalibration: DecisionCalibration;
  positionVolatility: number;
  cpLoss: number;
  hasClockData: boolean;
  microFix: string;
}

export interface BlunderFamilyCount {
  family: MistakeFamily;
  label: string;
  rootCauseTag: string;
  count: number;
  sharePct: number;
  dominantSeverity: SeverityTier;
  phases: Array<{ phase: GamePhase; label: string; count: number }>;
  microFix: string;
}

export interface BlunderDnaReport {
  sampleSize: number;
  lossesSampled: number;
  scopeLabel: string;
  confidence: BlunderDnaConfidence;
  isLowSample: boolean;
  hasClockData: boolean;
  windowApplied: BlunderDnaWindow;
  sideApplied: BlunderDnaSide;
  timeControlApplied: BlunderDnaControl;
  topFamilies: BlunderFamilyCount[];
  severityLadder: Record<SeverityTier, number>;
  hopeChessCounts: Record<HopeChessSubtype, number>;
  calibrationCounts: Record<DecisionCalibration, number>;
  calibrationBadge: CalibrationBadgeKind;
  calibrationNote: string;
  primaryMicroFix: string;
  primaryAction: MicroFixAction;
}

export function classifySeverityTier(
  cpLoss: number,
  mateSwing = false,
): SeverityTier {
  if (mateSwing || cpLoss >= 350) return "decisive_collapse";
  if (cpLoss >= 200) return "clear_blunder";
  if (cpLoss >= 100) return "strategic_mistake";
  return "small_slip";
}

function severityRank(tier: SeverityTier): number {
  return SEVERITY_TIER_ORDER.indexOf(tier);
}

function parseSingleEvalToCp(raw: string): {
  cp: number | null;
  isMate: boolean;
} {
  const token = raw.trim().replace(/[()]/g, "");
  if (!token) return { cp: null, isMate: false };
  const mateMatch =
    token.match(/^([+-]?)#?M(-?\d+)$/i) ?? token.match(/^([+-]?)#(\d+)$/);
  if (mateMatch) {
    const sign = mateMatch[1] === "-" ? -1 : 1;
    return { cp: sign * 900, isMate: true };
  }
  const num = Number.parseFloat(token);
  if (!Number.isFinite(num)) return { cp: null, isMate: false };
  // Heuristic: values with abs <= 25 are pawn units (e.g. "+1.4" -> 140 cp)
  const cp = Math.abs(num) <= 25 ? Math.round(num * 100) : Math.round(num);
  return { cp, isMate: false };
}

export function parseEvalSwingFromLabel(evalBeforeAfter?: string): {
  evalBeforeCp: number | null;
  cpLoss: number | null;
  mateSwing: boolean;
} {
  if (!evalBeforeAfter || !evalBeforeAfter.trim()) {
    return { evalBeforeCp: null, cpLoss: null, mateSwing: false };
  }
  const parts = evalBeforeAfter.split(/→|->|to/i).map((s) => s.trim());
  if (parts.length < 2) {
    const single = parseSingleEvalToCp(parts[0]);
    return { evalBeforeCp: single.cp, cpLoss: null, mateSwing: single.isMate };
  }
  const before = parseSingleEvalToCp(parts[0]);
  const after = parseSingleEvalToCp(parts[1]);
  const mateSwing = after.isMate && !before.isMate;
  if (before.cp !== null && after.cp !== null) {
    return {
      evalBeforeCp: before.cp,
      cpLoss: Math.max(0, Math.abs(before.cp - after.cp)),
      mateSwing,
    };
  }
  return { evalBeforeCp: before.cp, cpLoss: null, mateSwing };
}

function getAllSquares(): Square[] {
  const out: Square[] = [];
  for (const file of FILES) {
    for (let rank = 1; rank <= 8; rank++) {
      out.push(`${file}${rank}` as Square);
    }
  }
  return out;
}

const ALL_SQUARES = getAllSquares();

function nonKingMaterial(board: Chess): number {
  let total = 0;
  for (const sq of ALL_SQUARES) {
    const piece = board.get(sq);
    if (piece && piece.type !== "k") {
      total += PIECE_VALUES[piece.type];
    }
  }
  return total;
}

function findKingSquare(board: Chess, color: Color): Square | null {
  for (const sq of ALL_SQUARES) {
    const piece = board.get(sq);
    if (piece && piece.type === "k" && piece.color === color) {
      return sq;
    }
  }
  return null;
}

function kingRingAttackers(board: Chess, color: Color): number {
  const kingSq = findKingSquare(board, color);
  if (!kingSq) return 0;
  const opponent: Color = color === "w" ? "b" : "w";
  const kFile = FILES.indexOf(kingSq[0] as (typeof FILES)[number]);
  const kRank = Number.parseInt(kingSq[1], 10);
  let count = 0;
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      const nf = kFile + df;
      const nr = kRank + dr;
      if (nf < 0 || nf > 7 || nr < 1 || nr > 8) continue;
      const sq = `${FILES[nf]}${nr}` as Square;
      count += board.attackers(sq, opponent).length;
    }
  }
  return count;
}

function hasHangingPieceAfter(boardAfter: Chess, movedColor: Color): boolean {
  const opponent: Color = movedColor === "w" ? "b" : "w";
  for (const sq of ALL_SQUARES) {
    const piece = boardAfter.get(sq);
    if (!piece || piece.color !== movedColor || piece.type === "k") continue;
    const oppAttackers = boardAfter.attackers(sq, opponent);
    if (oppAttackers.length === 0) continue;
    const ownDefenders = boardAfter.attackers(sq, movedColor);
    if (ownDefenders.length === 0 && PIECE_VALUES[piece.type] >= 1) {
      return true;
    }
    if (ownDefenders.length > 0) {
      let minAttackerVal = 10;
      for (const attSq of oppAttackers) {
        const attPiece = boardAfter.get(attSq);
        if (attPiece && PIECE_VALUES[attPiece.type] < minAttackerVal) {
          minAttackerVal = PIECE_VALUES[attPiece.type];
        }
      }
      if (minAttackerVal < PIECE_VALUES[piece.type]) {
        return true;
      }
    }
  }
  return false;
}

function hasUnaddressedOpponentThreat(
  boardBefore: Chess,
  boardAfter: Chess,
  movedColor: Color,
): boolean {
  const opponent: Color = movedColor === "w" ? "b" : "w";
  for (const sq of ALL_SQUARES) {
    const bp = boardBefore.get(sq);
    const ap = boardAfter.get(sq);
    if (
      !bp ||
      !ap ||
      bp.color !== movedColor ||
      ap.color !== movedColor ||
      bp.type !== ap.type ||
      bp.type === "k" ||
      PIECE_VALUES[bp.type] < 3
    ) {
      continue;
    }
    const attackedBefore = boardBefore.attackers(sq, opponent).length > 0;
    const attackedAfter = boardAfter.attackers(sq, opponent).length > 0;
    const defendedAfter = boardAfter.attackers(sq, movedColor).length > 0;
    if (attackedBefore && attackedAfter && !defendedAfter) {
      return true;
    }
  }
  return false;
}

function computeVolatility(board: Chess): number {
  const moves = board.moves({ verbose: true });
  if (moves.length === 0) return 0;
  let forcing = 0;
  for (const mv of moves) {
    if (mv.captured || mv.san.includes("+") || mv.san.includes("#")) {
      forcing += 1;
    }
  }
  const ratio = forcing / moves.length;
  let score = Math.min(65, ratio * 180);
  if (board.inCheck()) score = Math.min(85, score + 20);
  return Math.round(Math.min(100, score));
}

function defaultCpLossForSeverity(
  severity: MistakePuzzleItem["severity"],
): number {
  if (severity === "blunder") return 260;
  if (severity === "mistake") return 145;
  return 65;
}

function parseUciMove(
  board: Chess,
  playedUci: string,
  playedSan: string,
): {
  from: Square;
  to: Square;
  isForcing: boolean;
  movedPiece: PieceSymbol | null;
  san: string;
} | null {
  try {
    const clone = new Chess(board.fen());
    if (playedUci && playedUci.length >= 4) {
      const from = playedUci.slice(0, 2) as Square;
      const to = playedUci.slice(2, 4) as Square;
      const promo =
        playedUci.length >= 5 ? (playedUci[4] as PieceSymbol) : undefined;
      const moved = clone.move({ from, to, promotion: promo });
      if (moved) {
        return {
          from: moved.from,
          to: moved.to,
          isForcing:
            Boolean(moved.captured) ||
            moved.san.includes("+") ||
            moved.san.includes("#"),
          movedPiece: moved.piece,
          san: moved.san,
        };
      }
    }
    if (playedSan) {
      const moved = clone.move(playedSan);
      if (moved) {
        return {
          from: moved.from,
          to: moved.to,
          isForcing:
            Boolean(moved.captured) ||
            moved.san.includes("+") ||
            moved.san.includes("#"),
          movedPiece: moved.piece,
          san: moved.san,
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

function detectHopeChessSubtype(args: {
  cognitiveCause: string;
  motif: string;
  evalBeforeCp: number | null;
  cpLoss: number;
  volatility: number;
  isForcingPlayed: boolean;
}): HopeChessSubtype | null {
  const {
    cognitiveCause,
    motif,
    evalBeforeCp,
    cpLoss,
    volatility,
    isForcingPlayed,
  } = args;
  if (motif === "hope_chess_overpressing") return "hope_chess_overpressing";
  if (
    motif === "hope_chess_trap_based" ||
    motif === "hope_chess" ||
    motif === "trapped_piece"
  ) {
    return "hope_chess_trap_based";
  }
  if (cognitiveCause.includes("overpress")) {
    return "hope_chess_overpressing";
  }
  if (cognitiveCause.includes("hope")) {
    if (evalBeforeCp !== null && evalBeforeCp >= 100) {
      return "hope_chess_overpressing";
    }
    return "hope_chess_trap_based";
  }
  if (
    evalBeforeCp !== null &&
    evalBeforeCp >= 100 &&
    cpLoss >= 150 &&
    isForcingPlayed
  ) {
    return "hope_chess_overpressing";
  }
  if (
    cpLoss >= 160 &&
    isForcingPlayed &&
    volatility >= 45 &&
    evalBeforeCp !== null &&
    evalBeforeCp < 100
  ) {
    return "hope_chess_trap_based";
  }
  return null;
}

/**
 * Classifies a MistakePuzzleItem into the 9-family root-cause taxonomy,
 * Game Phase (Opening / Middlegame / Endgame), optional Hope Chess sub-type,
 * consistent 4-tier severity ladder, and decision calibration.
 * Never exposes item.bestSan in any returned text.
 */
export function classifyMistakeItem(
  item: MistakePuzzleItem,
): BlunderClassificationResult {
  const parsedEval = parseEvalSwingFromLabel(item.evalBeforeAfter);
  const cpLoss =
    typeof item.cpLoss === "number" && Number.isFinite(item.cpLoss)
      ? Math.max(0, Math.round(item.cpLoss))
      : parsedEval.cpLoss !== null
        ? parsedEval.cpLoss
        : defaultCpLossForSeverity(item.severity);

  const motif = (item.tacticalMotif ?? "").trim().toLowerCase();
  const cognitive = (item.cognitiveCause ?? "").trim().toLowerCase();
  const explanation = (item.coachExplanation ?? "").trim().toLowerCase();
  const hasClockData = Boolean(
    item.hasClockData ||
      (typeof item.clockRemainingSec === "number" &&
        Number.isFinite(item.clockRemainingSec)),
  );

  let board: Chess | null = null;
  let boardAfter: Chess | null = null;
  let movedInfo: ReturnType<typeof parseUciMove> = null;
  let volatility = 32;
  let ply = 24;
  let material = 30;
  let kingAttackersBefore = 0;
  let kingAttackersAfter = 0;

  try {
    board = new Chess(item.fen);
    const movedColor = board.turn();
    ply = (board.moveNumber() - 1) * 2 + (movedColor === "w" ? 1 : 2);
    material = nonKingMaterial(board);
    volatility = computeVolatility(board);
    kingAttackersBefore = kingRingAttackers(board, movedColor);
    movedInfo = parseUciMove(board, item.playedUci, item.playedSan);
    if (movedInfo) {
      boardAfter = new Chess(board.fen());
      boardAfter.move({
        from: movedInfo.from,
        to: movedInfo.to,
        promotion: item.playedUci[4] as PieceSymbol | undefined,
      });
      kingAttackersAfter = kingRingAttackers(boardAfter, movedColor);
    }
  } catch {
    board = null;
    boardAfter = null;
  }

  const gamePhase: GamePhase =
    material <= 14 || explanation.includes("endgame")
      ? "endgame"
      : ply <= 20
        ? "opening"
        : "middlegame";

  const hopeChessSubtype = detectHopeChessSubtype({
    cognitiveCause: cognitive,
    motif,
    evalBeforeCp: parsedEval.evalBeforeCp,
    cpLoss,
    volatility,
    isForcingPlayed: movedInfo?.isForcing ?? false,
  });

  let family: MistakeFamily;
  if (
    cognitive.includes("time trouble") ||
    cognitive.includes("time_trouble") ||
    cognitive.includes("zeitnot")
  ) {
    family = "time_trouble";
  } else if (
    cognitive.includes("tilt") ||
    cognitive.includes("psych") ||
    cognitive.includes("panic") ||
    cognitive.includes("impatient")
  ) {
    family = "psychological";
  } else if (material <= 14 || explanation.includes("endgame")) {
    family = "endgame_technique";
  } else if (
    parsedEval.mateSwing ||
    kingAttackersAfter >= Math.max(2, kingAttackersBefore + 1) ||
    motif.includes("king") ||
    motif.includes("mate") ||
    (board &&
      movedInfo &&
      movedInfo.movedPiece === "p" &&
      ["f", "g", "h"].includes(movedInfo.from[0]) &&
      cpLoss >= 120 &&
      (() => {
        const kSq = findKingSquare(board, board.turn());
        return (
          kSq !== null && FILES.indexOf(kSq[0] as (typeof FILES)[number]) >= 5
        );
      })())
  ) {
    family = "king_safety";
  } else if (
    board &&
    boardAfter &&
    hasUnaddressedOpponentThreat(board, boardAfter, board.turn())
  ) {
    family = "missed_opponent_threat";
  } else if (
    board &&
    boardAfter &&
    hasHangingPieceAfter(boardAfter, board.turn())
  ) {
    family = "hanging_material";
  } else if (
    [
      "fork",
      "pin",
      "skewer",
      "discovered_attack",
      "back_rank",
      "one_move_tactical",
    ].some((tag) => motif.includes(tag)) ||
    Boolean(item.tacticalRefutation)
  ) {
    family = "one_move_tactical";
  } else if (motif === "opening_deviation" || (ply <= 20 && cpLoss >= 80)) {
    family = "opening_time_loss";
  } else {
    family = "calculation_collapse";
  }

  // Keep 4-tier severity ladder aligned with root-cause family semantics.
  let severityTier = classifySeverityTier(cpLoss, parsedEval.mateSwing);
  if (
    family === "hanging_material" &&
    (cpLoss >= 180 || item.severity === "blunder") &&
    severityRank(severityTier) < severityRank("clear_blunder")
  ) {
    severityTier = "clear_blunder";
  } else if (family === "king_safety" && parsedEval.mateSwing) {
    severityTier = "decisive_collapse";
  }

  let decisionCalibration: DecisionCalibration = "calibrated";
  if (family === "time_trouble" || (volatility >= 55 && cpLoss >= 150)) {
    decisionCalibration = "over_trusted_intuition";
  } else if (volatility <= 28 && cognitive.includes("passive")) {
    decisionCalibration = "over_calculating";
  }

  const microFix = hopeChessSubtype
    ? MICRO_FIX_PRESCRIPTIONS[hopeChessSubtype]
    : MICRO_FIX_PRESCRIPTIONS[family];

  return {
    mistakeFamily: family,
    familyLabel: MISTAKE_FAMILY_LABELS[family],
    rootCauseTag: ROOT_CAUSE_TAGS[family],
    gamePhase,
    hopeChessSubtype,
    severityTier,
    decisionCalibration,
    positionVolatility: volatility,
    cpLoss,
    hasClockData,
    microFix,
  };
}

function gameMatchesMistake(
  game: SyncedLichessGame,
  item: MistakePuzzleItem,
): boolean {
  const hay = `${item.id} ${item.sourceGame}`.toLowerCase();
  if (game.id && hay.includes(game.id.toLowerCase())) return true;
  if (game.opponent_name && hay.includes(game.opponent_name.toLowerCase())) {
    return true;
  }
  return false;
}

export function buildMistakesDrillHref(params: {
  family?: MistakeFamily;
  severityTier?: SeverityTier;
  hope?: HopeChessSubtype;
  side?: BlunderDnaSide;
  window?: BlunderDnaWindow;
}): string {
  const sp = new URLSearchParams();
  if (params.family) sp.set("family", params.family);
  if (params.severityTier) sp.set("severityTier", params.severityTier);
  if (params.hope) sp.set("hope", params.hope);
  if (params.side && params.side !== "both") sp.set("side", params.side);
  if (params.window === "otb") sp.set("source", "study");
  const qs = sp.toString();
  return qs ? `/mistakes?${qs}` : "/mistakes";
}

function buildPrimaryAction(args: {
  topFamily?: BlunderFamilyCount;
  hopeChessCounts: Record<HopeChessSubtype, number>;
  side: BlunderDnaSide;
  window: BlunderDnaWindow;
}): MicroFixAction {
  const { topFamily, hopeChessCounts, side, window } = args;
  if (!topFamily) {
    return {
      label: "Open Mistake Queue →",
      href: "/mistakes",
      secondaryLabel: "Open in Studies",
      secondaryHref: "/studies",
    };
  }

  const trapCount = hopeChessCounts.hope_chess_trap_based;
  const overpressCount = hopeChessCounts.hope_chess_overpressing;
  if (trapCount >= topFamily.count && trapCount > 0) {
    return {
      label: "Drill Trap Checks →",
      href: buildMistakesDrillHref({
        hope: "hope_chess_trap_based",
        side,
        window,
      }),
      secondaryLabel: "Open in Studies",
      secondaryHref: "/studies",
    };
  }
  if (overpressCount >= topFamily.count && overpressCount > 0) {
    return {
      label: "Practice Simplification →",
      href: buildMistakesDrillHref({
        hope: "hope_chess_overpressing",
        side,
        window,
      }),
    };
  }

  const labelByFamily: Record<MistakeFamily, string> = {
    hanging_material: "Drill Hanging Pieces →",
    one_move_tactical: "Drill 1-Move Tactics →",
    calculation_collapse: "Drill Calculation Depth →",
    missed_opponent_threat: "Practice Threat Scans →",
    king_safety: "Drill King Safety →",
    opening_time_loss: "Drill Opening Tempo →",
    endgame_technique: "Drill Endgames →",
    time_trouble: "Drill Time-Pressure Set →",
    psychological: "Open Reset Queue →",
  };

  return {
    label: labelByFamily[topFamily.family],
    href: buildMistakesDrillHref({ family: topFamily.family, side, window }),
    ...(topFamily.family === "opening_time_loss" || window === "otb"
      ? { secondaryLabel: "Open in Studies", secondaryHref: "/studies" }
      : {}),
  };
}

/**
 * Builds the aggregated Blunder DNA report with configurable sample window,
 * color side filter, time-control filter, sample-size confidence guardrails,
 * clock-aware calibration copy, multi-dimensional tags, and actionable CTA.
 */
export function buildBlunderDnaReport(
  items: MistakePuzzleItem[],
  recentGames?: SyncedLichessGame[],
  filters?: BlunderDnaFilters,
): BlunderDnaReport {
  const windowApplied: BlunderDnaWindow = filters?.window ?? "last10";
  const sideApplied: BlunderDnaSide = filters?.side ?? "both";
  const timeControlApplied: BlunderDnaControl = filters?.timeControl ?? "all";

  // 1. Apply side & time-control filters first so club/classical games aren't drowned by blitz.
  const baseFiltered = items.filter((item) => {
    if (sideApplied !== "both" && item.sideToMove !== sideApplied) return false;
    if (timeControlApplied === "otb_classical_rapid") {
      if (item.sourceType === "study") return true;
      const spd = (item.sourceDetail ?? "").toLowerCase();
      return spd === "classical" || spd === "rapid" || spd === "correspondence";
    }
    if (timeControlApplied === "online_blitz") {
      if (item.sourceType !== "online") return false;
      const spd = (item.sourceDetail ?? "").toLowerCase();
      return spd === "blitz" || spd === "bullet" || spd === "ultrabullet";
    }
    return true;
  });

  // 2. Apply sample window.
  let scopedItems: MistakePuzzleItem[] = baseFiltered;
  let lossesSampled = 0;
  let scopeLabel = "Last 10 Losses";

  if (windowApplied === "otb") {
    scopedItems = baseFiltered.filter((m) => m.sourceType === "study");
    scopeLabel = "OTB & Club Studies";
  } else if (windowApplied === "all") {
    scopedItems = baseFiltered;
    scopeLabel = "All Games";
  } else if (windowApplied === "last30d") {
    const nowMs = filters?.nowMs ?? Date.now();
    const cutoff = nowMs - 30 * 24 * 60 * 60 * 1000;
    const timestamped = baseFiltered.filter(
      (m) => typeof m.playedAt === "number" && Number.isFinite(m.playedAt),
    );
    if (timestamped.length > 0) {
      scopedItems = timestamped.filter((m) => (m.playedAt ?? 0) >= cutoff);
    } else {
      const recent30 = (recentGames ?? []).filter(
        (g) => (g.created_at || 0) >= cutoff,
      );
      scopedItems =
        recent30.length > 0
          ? baseFiltered.filter((item) =>
              recent30.some((g) => gameMatchesMistake(g, item)),
            )
          : baseFiltered;
    }
    scopeLabel = "Last 30 Days";
  } else {
    const maxLosses = windowApplied === "last5" ? 5 : 10;
    const maxFallbackItems = windowApplied === "last5" ? 15 : 30;
    scopeLabel = windowApplied === "last5" ? "Last 5 Losses" : "Last 10 Losses";

    const recentLosses = (recentGames ?? [])
      .filter((g) => g.result_for_user === "loss")
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
      .slice(0, maxLosses);

    if (recentLosses.length > 0 && baseFiltered.length > 0) {
      const matched = baseFiltered.filter((item) =>
        recentLosses.some((loss) => gameMatchesMistake(loss, item)),
      );
      if (matched.length > 0) {
        scopedItems = matched;
        lossesSampled = recentLosses.filter((loss) =>
          matched.some((item) => gameMatchesMistake(loss, item)),
        ).length;
      } else {
        const serious = baseFiltered.filter((m) => m.severity !== "inaccuracy");
        scopedItems = (serious.length > 0 ? serious : baseFiltered).slice(
          0,
          maxFallbackItems,
        );
        lossesSampled = Math.min(maxLosses, recentLosses.length);
      }
      if (lossesSampled > 0 && lossesSampled < maxLosses) {
        scopeLabel = `Last ${lossesSampled} ${lossesSampled === 1 ? "Loss" : "Losses"}`;
      }
    } else if (baseFiltered.length > 0) {
      const serious = baseFiltered.filter((m) => m.severity !== "inaccuracy");
      scopedItems = (serious.length > 0 ? serious : baseFiltered).slice(
        0,
        maxFallbackItems,
      );
      if (scopedItems.length > 0 && scopedItems.length < maxLosses) {
        scopeLabel = `${scopedItems.length} Recent ${scopedItems.length === 1 ? "Mistake" : "Mistakes"}`;
      }
    }
  }

  const classifications = scopedItems.map(classifyMistakeItem);
  const sampleSize = classifications.length;
  const confidence: BlunderDnaConfidence =
    sampleSize === 0 ? "empty" : sampleSize < 5 ? "low" : "calibrated";
  const isLowSample = confidence === "low";
  const hasClockData = classifications.some((c) => c.hasClockData);

  const familyCounts = new Map<MistakeFamily, number>();
  const familyPhases = new Map<MistakeFamily, Map<GamePhase, number>>();
  const familyMaxSeverity = new Map<MistakeFamily, SeverityTier>();
  const severityLadder: Record<SeverityTier, number> = {
    small_slip: 0,
    strategic_mistake: 0,
    clear_blunder: 0,
    decisive_collapse: 0,
  };
  const hopeChessCounts: Record<HopeChessSubtype, number> = {
    hope_chess_trap_based: 0,
    hope_chess_overpressing: 0,
  };
  const calibrationCounts: Record<DecisionCalibration, number> = {
    over_trusted_intuition: 0,
    over_calculating: 0,
    calibrated: 0,
  };

  for (const c of classifications) {
    familyCounts.set(c.mistakeFamily, (familyCounts.get(c.mistakeFamily) ?? 0) + 1);
    let pMap = familyPhases.get(c.mistakeFamily);
    if (!pMap) {
      pMap = new Map<GamePhase, number>();
      familyPhases.set(c.mistakeFamily, pMap);
    }
    pMap.set(c.gamePhase, (pMap.get(c.gamePhase) ?? 0) + 1);

    const prevSev = familyMaxSeverity.get(c.mistakeFamily);
    if (!prevSev || severityRank(c.severityTier) > severityRank(prevSev)) {
      familyMaxSeverity.set(c.mistakeFamily, c.severityTier);
    }

    severityLadder[c.severityTier] += 1;
    if (c.hopeChessSubtype) {
      hopeChessCounts[c.hopeChessSubtype] += 1;
    }
    calibrationCounts[c.decisionCalibration] += 1;
  }

  const topFamilies: BlunderFamilyCount[] = Array.from(familyCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([family, count]) => {
      const pMap = familyPhases.get(family) ?? new Map<GamePhase, number>();
      const phases = Array.from(pMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([phase, pCount]) => ({
          phase,
          label: GAME_PHASE_LABELS[phase],
          count: pCount,
        }));
      return {
        family,
        label: MISTAKE_FAMILY_LABELS[family],
        rootCauseTag: ROOT_CAUSE_TAGS[family],
        count,
        sharePct: sampleSize > 0 ? Math.round((count / sampleSize) * 100) : 0,
        dominantSeverity: familyMaxSeverity.get(family) ?? "strategic_mistake",
        phases,
        microFix: MICRO_FIX_PRESCRIPTIONS[family],
      };
    });

  const trapCount = hopeChessCounts.hope_chess_trap_based;
  const overpressCount = hopeChessCounts.hope_chess_overpressing;

  let calibrationBadge: CalibrationBadgeKind = "Calibrated";
  let calibrationNote = "";

  if (sampleSize === 0) {
    calibrationBadge = "No Clock Data";
    calibrationNote =
      "No mistakes in this filter window — widen the window or sync recent games to calibrate.";
  } else if (!hasClockData) {
    calibrationBadge = "No Clock Data";
    if (trapCount > 0 || overpressCount > 0) {
      const parts: string[] = [];
      if (trapCount > 0) parts.push(`${trapCount} trap-based`);
      if (overpressCount > 0) parts.push(`${overpressCount} overpressing`);
      calibrationNote = `Clock data unavailable — ${parts.join(" and ")} Hope Chess move${trapCount + overpressCount === 1 ? "" : "s"} flagged. Check the opponent's calmest reply before forcing play.`;
    } else {
      calibrationNote =
        "Clock data unavailable in this sample — sync games with move timestamps to evaluate intuition vs. calculation pace.";
    }
  } else if (isLowSample) {
    calibrationBadge = "Low Sample";
    calibrationNote = `Low sample (n=${sampleSize}) — pace calibration stabilizes once 5+ mistakes with clock data are logged.`;
  } else if (
    calibrationCounts.over_trusted_intuition >
      calibrationCounts.over_calculating &&
    calibrationCounts.over_trusted_intuition > 0
  ) {
    calibrationBadge = "Forcing Discipline";
    calibrationNote =
      "Sharp positions caused fast slips — slow down when checks, captures, or Top Line spreads spike.";
  } else if (calibrationCounts.over_calculating > 0) {
    calibrationBadge = "Quiet Pace";
    calibrationNote =
      "Quiet positions consumed extra energy — save deep calculation budget for forcing moments.";
  } else if (trapCount > 0 || overpressCount > 0) {
    calibrationBadge = "Forcing Discipline";
    calibrationNote = `Clock pace is steady, though ${trapCount + overpressCount} Hope Chess moment${trapCount + overpressCount === 1 ? "" : "s"} appeared — verify defensive refutations first.`;
  } else {
    calibrationBadge = "Calibrated";
    calibrationNote =
      "Move pace aligns well with position volatility across this calibrated sample.";
  }

  const primaryMicroFix =
    trapCount >= (topFamilies[0]?.count ?? 0) && trapCount > 0
      ? MICRO_FIX_PRESCRIPTIONS.hope_chess_trap_based
      : overpressCount >= (topFamilies[0]?.count ?? 0) && overpressCount > 0
        ? MICRO_FIX_PRESCRIPTIONS.hope_chess_overpressing
        : (topFamilies[0]?.microFix ??
          "Import or sync recent games to build your personalized Blunder DNA prescription.");

  const primaryAction = buildPrimaryAction({
    topFamily: topFamilies[0],
    hopeChessCounts,
    side: sideApplied,
    window: windowApplied,
  });

  return {
    sampleSize,
    lossesSampled,
    scopeLabel,
    confidence,
    isLowSample,
    hasClockData,
    windowApplied,
    sideApplied,
    timeControlApplied,
    topFamilies,
    severityLadder,
    hopeChessCounts,
    calibrationCounts,
    calibrationBadge,
    calibrationNote,
    primaryMicroFix,
    primaryAction,
  };
}
