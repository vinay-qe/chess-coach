import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";
import type { MistakePuzzleItem } from "@/lib/training/hub";
import {
  MISTAKE_FAMILY_LABELS,
  classifyMistakeItem,
  type BlunderClassificationResult,
  type MistakeFamily,
} from "./blunderTaxonomy.ts";

/**
 * Display labels covering all 9 Blunder DNA families plus granular tactical motifs.
 */
export const MOTIF_DISPLAY_LABELS: Record<string, string> = {
  ...MISTAKE_FAMILY_LABELS,
  loose_piece: "Loose Piece",
  undefended_piece: "Undefended Piece",
  back_rank_weakness: "Back-Rank Weakness",
  fork: "Fork",
  pin: "Pin",
  skewer: "Skewer",
  discovered_attack: "Discovered Attack",
  opening_deviation: "Opening Deviation",
};

/**
 * Deterministic related-motif family graph used by Tier 2 fallback.
 * Ordered strictly from closest tactical cousin to broader cousin; unrelated
 * motifs are intentionally excluded so the ramp never substitutes random blunders.
 */
export const MOTIF_FAMILIES: Record<string, readonly string[]> = {
  hanging_material: [
    "loose_piece",
    "undefended_piece",
    "back_rank_weakness",
    "missed_opponent_threat",
    "one_move_tactical",
  ],
  loose_piece: [
    "hanging_material",
    "undefended_piece",
    "back_rank_weakness",
    "one_move_tactical",
    "missed_opponent_threat",
  ],
  undefended_piece: [
    "hanging_material",
    "loose_piece",
    "back_rank_weakness",
    "missed_opponent_threat",
    "one_move_tactical",
  ],
  back_rank_weakness: [
    "king_safety",
    "missed_opponent_threat",
    "hanging_material",
    "one_move_tactical",
  ],
  one_move_tactical: [
    "fork",
    "pin",
    "skewer",
    "discovered_attack",
    "hanging_material",
    "missed_opponent_threat",
  ],
  fork: ["one_move_tactical", "pin", "skewer", "discovered_attack", "hanging_material"],
  pin: ["one_move_tactical", "skewer", "discovered_attack", "fork", "hanging_material"],
  skewer: ["one_move_tactical", "pin", "discovered_attack", "fork", "hanging_material"],
  discovered_attack: [
    "one_move_tactical",
    "fork",
    "pin",
    "skewer",
    "king_safety",
  ],
  missed_opponent_threat: [
    "hanging_material",
    "loose_piece",
    "undefended_piece",
    "back_rank_weakness",
    "one_move_tactical",
    "king_safety",
  ],
  king_safety: [
    "back_rank_weakness",
    "missed_opponent_threat",
    "calculation_collapse",
    "one_move_tactical",
  ],
  calculation_collapse: [
    "one_move_tactical",
    "missed_opponent_threat",
    "hanging_material",
    "king_safety",
  ],
  opening_time_loss: [
    "opening_deviation",
    "missed_opponent_threat",
    "hanging_material",
  ],
  opening_deviation: ["opening_time_loss", "missed_opponent_threat"],
  endgame_technique: ["calculation_collapse", "king_safety"],
  time_trouble: [],
  psychological: [],
};

const MOTIF_ALIASES: Record<string, string> = {
  back_rank: "back_rank_weakness",
  backrank: "back_rank_weakness",
  back_rank_mate: "back_rank_weakness",
  hanging: "hanging_material",
  hanging_piece: "hanging_material",
  loose: "loose_piece",
  undefended: "undefended_piece",
  double_attack: "fork",
  discovery: "discovered_attack",
};

function normalizeMotifToken(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const token = raw
    .trim()
    .toLowerCase()
    .replaceAll("-", "_")
    .replaceAll(/\s+/g, "_");
  if (!token) return null;
  return MOTIF_ALIASES[token] ?? token;
}

/**
 * First 4 FEN fields (piece placement, side to move, castling, en passant)
 * so positions differing only by halfmove/fullmove counters still deduplicate.
 */
export function normalizeFenPositionKey(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return parts.length >= 4 ? parts.slice(0, 4).join(" ") : fen.trim();
}

export interface ResolvedMotif {
  key: string;
  label: string;
  family: MistakeFamily;
  tags: string[];
}

export function resolvePrimaryMotif(
  item: MistakePuzzleItem,
  classification?: BlunderClassificationResult,
): ResolvedMotif {
  const cls = classification ?? classifyMistakeItem(item);
  const normalizedTactical = normalizeMotifToken(item.tacticalMotif);
  const family = cls.mistakeFamily;

  const isGranularPrimary =
    normalizedTactical !== null &&
    normalizedTactical !== "opening_deviation" &&
    normalizedTactical in MOTIF_DISPLAY_LABELS;

  const key = isGranularPrimary ? normalizedTactical : family;
  const label =
    MOTIF_DISPLAY_LABELS[key] ?? cls.familyLabel ?? MISTAKE_FAMILY_LABELS[family];

  const tagSet = new Set<string>([key, family]);
  if (normalizedTactical) tagSet.add(normalizedTactical);

  return {
    key,
    label,
    family,
    tags: [...tagSet],
  };
}

export const ADAPTIVE_ELO_STEP_WIN = 45;
export const ADAPTIVE_ELO_STEP_RETRY = 35;
export const DEFAULT_MOTIF_ELO = 1500;
export const MOTIF_ELO_STORAGE_KEY = "vyuham_motif_elo_v1";

export interface MotifEloState {
  rating: number;
  streak: number;
  solvedCount: number;
  retryCount: number;
  targetPlies: number;
  lastDelta: number | null;
  updatedAt: string;
}

export interface LichessPuzzleEntry extends MistakePuzzleItem {
  rating?: number;
  plyCount?: number;
}

export function applyAdaptiveEloResult(
  prev: MotifEloState | undefined,
  outcome: "success" | "retry",
  nowIso: string = new Date().toISOString(),
): MotifEloState {
  const baseRating = prev?.rating ?? DEFAULT_MOTIF_ELO;
  const baseStreak = prev?.streak ?? 0;
  const baseSolved = prev?.solvedCount ?? 0;
  const baseRetry = prev?.retryCount ?? 0;

  if (outcome === "success") {
    const streak = baseStreak + 1;
    return {
      rating: Math.min(2600, baseRating + ADAPTIVE_ELO_STEP_WIN),
      streak,
      solvedCount: baseSolved + 1,
      retryCount: baseRetry,
      targetPlies: Math.min(6, 2 + Math.floor(streak / 2) * 2),
      lastDelta: ADAPTIVE_ELO_STEP_WIN,
      updatedAt: nowIso,
    };
  }

  return {
    rating: Math.max(800, baseRating - ADAPTIVE_ELO_STEP_RETRY),
    streak: 0,
    solvedCount: baseSolved,
    retryCount: baseRetry + 1,
    targetPlies: 2,
    lastDelta: -ADAPTIVE_ELO_STEP_RETRY,
    updatedAt: nowIso,
  };
}

export function loadMotifEloMap(): Record<string, MotifEloState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(MOTIF_ELO_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, MotifEloState>)
      : {};
  } catch {
    return {};
  }
}

export function saveMotifEloUpdate(
  motifKey: string,
  outcome: "success" | "retry",
): Record<string, MotifEloState> {
  const current = loadMotifEloMap();
  const next: Record<string, MotifEloState> = {
    ...current,
    [motifKey]: applyAdaptiveEloResult(current[motifKey], outcome),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(MOTIF_ELO_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export type AdaptiveDrillSource =
  | "exact"
  | "user_game"
  | "related"
  | "practice_bank";

export interface AdaptiveMotifSlot {
  slotNumber: 1 | 2 | 3 | 4;
  label: "1. Exact" | "2. Drill 1" | "3. Drill 2" | "4. Drill 3";
  source: AdaptiveDrillSource | null;
  sourceLabel:
    | "Exact blunder"
    | "Your game"
    | "Related"
    | "Lichess bank"
    | "Practice bank"
    | null;
  sourceTooltip: string;
  item: MistakePuzzleItem | null;
  available: boolean;
  matchedMotifLabel?: string;
  puzzleRating?: number;
}

export interface AdaptiveMotifRampPlan {
  motifKey: string;
  motifLabel: string;
  family: MistakeFamily;
  availableDrillCount: number;
  ratioLabel: string;
  targetElo: number;
  targetPlies: number;
  lastEloDelta: number | null;
  slots: [
    AdaptiveMotifSlot,
    AdaptiveMotifSlot,
    AdaptiveMotifSlot,
    AdaptiveMotifSlot,
  ];
}

interface SeedSpec {
  id: string;
  family: MistakeFamily;
  tacticalMotif: string;
  opening: string;
  eco: string;
  severity: "blunder" | "mistake";
  cpLoss: number;
  evalBeforeAfter: string;
  coachExplanation: string;
  moves?: string[];
  pieces?: Array<{ sq: Square; type: PieceSymbol; color: Color }>;
  turn?: Color;
  playedSan: string;
  bestSan: string;
}

function buildSeededPuzzle(spec: SeedSpec): MistakePuzzleItem {
  const chess = new Chess();
  if (spec.pieces) {
    chess.clear();
    for (const p of spec.pieces) {
      chess.put({ type: p.type, color: p.color }, p.sq);
    }
    const turn = spec.turn ?? "w";
    const fields = chess.fen().split(" ");
    fields[1] = turn;
    fields[2] = "-";
    fields[3] = "-";
    chess.load(fields.join(" "));
  } else if (spec.moves) {
    for (const san of spec.moves) {
      chess.move(san);
    }
  }

  const fen = chess.fen();
  const sideToMove: "white" | "black" = chess.turn() === "w" ? "white" : "black";

  const playedProbe = new Chess(fen);
  const played = playedProbe.move(spec.playedSan);
  if (!played) {
    throw new Error(`Invalid seeded playedSan "${spec.playedSan}" for ${spec.id}`);
  }

  const bestProbe = new Chess(fen);
  const best = bestProbe.move(spec.bestSan);
  if (!best) {
    throw new Error(`Invalid seeded bestSan "${spec.bestSan}" for ${spec.id}`);
  }

  return {
    id: spec.id,
    sourceGame: "Practice Bank",
    sourceType: "online",
    sourceDetail: "practice",
    opening: spec.opening,
    eco: spec.eco,
    severity: spec.severity,
    sideToMove,
    fen,
    playedSan: played.san,
    playedUci: `${played.from}${played.to}${played.promotion ?? ""}`,
    bestSan: best.san,
    acceptedUci: [`${best.from}${best.to}${best.promotion ?? ""}`],
    coachExplanation: spec.coachExplanation,
    evalBeforeAfter: spec.evalBeforeAfter,
    solved: false,
    tacticalMotif: spec.tacticalMotif,
    cpLoss: spec.cpLoss,
  };
}

const SEED_SPECS: readonly SeedSpec[] = [
  // --- hanging_material (3) ---
  {
    id: "bank-hm-1",
    family: "hanging_material",
    tacticalMotif: "hanging_material",
    opening: "Petrov's Defense",
    eco: "C42",
    severity: "blunder",
    cpLoss: 320,
    evalBeforeAfter: "+0.1 → -3.1",
    coachExplanation:
      "The knight on e4 is directly attacked down the open e-file. Defend it or counter-attack immediately with Qe7 before making a slow wing move.",
    moves: ["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4", "Qe2"],
    playedSan: "a6",
    bestSan: "Qe7",
  },
  {
    id: "bank-hm-2",
    family: "hanging_material",
    tacticalMotif: "hanging_material",
    opening: "Italian Game",
    eco: "C50",
    severity: "blunder",
    cpLoss: 310,
    evalBeforeAfter: "+0.5 → -2.6",
    coachExplanation:
      "Leaving the knight on c6 undefended after the bishop check drops material. Retake cleanly or develop with a protecting piece.",
    pieces: [
      { sq: "e1", type: "k", color: "w" },
      { sq: "d1", type: "q", color: "w" },
      { sq: "c4", type: "b", color: "w" },
      { sq: "f3", type: "n", color: "w" },
      { sq: "a2", type: "p", color: "w" },
      { sq: "e8", type: "k", color: "b" },
      { sq: "d8", type: "q", color: "b" },
      { sq: "e5", type: "n", color: "b" },
      { sq: "c6", type: "n", color: "b" },
      { sq: "h7", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "a3",
    bestSan: "Nxe5",
  },
  {
    id: "bank-hm-3",
    family: "hanging_material",
    tacticalMotif: "hanging_material",
    opening: "Queen's Gambit Declined",
    eco: "D30",
    severity: "blunder",
    cpLoss: 480,
    evalBeforeAfter: "+0.2 → -4.6",
    coachExplanation:
      "The bishop on g5 is completely undefended. Scan every enemy loose piece first — capturing it with the queen wins a clean piece.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "d1", type: "q", color: "w" },
      { sq: "g5", type: "b", color: "w" },
      { sq: "f2", type: "p", color: "w" },
      { sq: "g2", type: "p", color: "w" },
      { sq: "h2", type: "p", color: "w" },
      { sq: "g8", type: "k", color: "b" },
      { sq: "e7", type: "q", color: "b" },
      { sq: "f7", type: "p", color: "b" },
      { sq: "g7", type: "p", color: "b" },
      { sq: "h7", type: "p", color: "b" },
    ],
    turn: "b",
    playedSan: "h6",
    bestSan: "Qxg5",
  },

  // --- missed_opponent_threat (3) ---
  {
    id: "bank-mot-1",
    family: "missed_opponent_threat",
    tacticalMotif: "missed_opponent_threat",
    opening: "Scandinavian Defense",
    eco: "B01",
    severity: "blunder",
    cpLoss: 300,
    evalBeforeAfter: "+0.4 → -2.6",
    coachExplanation:
      "Always ask what your opponent's last move attacks. With Qb4+ hitting both e1 and b2/f4, block actively with Bd2.",
    moves: ["d4", "e5", "dxe5", "Nc6", "Nf3", "Qe7", "Bf4", "Qb4+"],
    playedSan: "c3",
    bestSan: "Bd2",
  },
  {
    id: "bank-mot-2",
    family: "missed_opponent_threat",
    tacticalMotif: "missed_opponent_threat",
    opening: "Scholar's Attack Defense",
    eco: "C20",
    severity: "blunder",
    cpLoss: 420,
    evalBeforeAfter: "+0.2 → -4.0",
    coachExplanation:
      "Qh5 threatens both the undefended e5 pawn and mate ideas on f7. Defend e5 cleanly with Nc6 before trying to chase the queen.",
    moves: ["e4", "e5", "Qh5"],
    playedSan: "g6",
    bestSan: "Nc6",
  },
  {
    id: "bank-mot-3",
    family: "missed_opponent_threat",
    tacticalMotif: "missed_opponent_threat",
    opening: "Back-Rank Alert",
    eco: "C60",
    severity: "blunder",
    cpLoss: 900,
    evalBeforeAfter: "+0.1 → -M1",
    coachExplanation:
      "The enemy rook threatens an immediate back-rank mate on e1. Create luft or challenge the back rank with Re1 before grabbing a pawn.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "f2", type: "p", color: "w" },
      { sq: "g2", type: "p", color: "w" },
      { sq: "h2", type: "p", color: "w" },
      { sq: "a1", type: "r", color: "w" },
      { sq: "g8", type: "k", color: "b" },
      { sq: "e8", type: "r", color: "b" },
      { sq: "f7", type: "p", color: "b" },
      { sq: "g7", type: "p", color: "b" },
      { sq: "h7", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "Ra7",
    bestSan: "h3",
  },

  // --- one_move_tactical (3) ---
  {
    id: "bank-omt-1",
    family: "one_move_tactical",
    tacticalMotif: "fork",
    opening: "Two Knights Defense",
    eco: "C57",
    severity: "blunder",
    cpLoss: 380,
    evalBeforeAfter: "+1.2 → -2.6",
    coachExplanation:
      "Nxf7 forks the queen on d8 and the rook on h8 in a classic Two Knights tactical blow.",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5", "Nxd5"],
    playedSan: "d3",
    bestSan: "Nxf7",
  },
  {
    id: "bank-omt-2",
    family: "one_move_tactical",
    tacticalMotif: "pin",
    opening: "Ruy Lopez Motif",
    eco: "C65",
    severity: "blunder",
    cpLoss: 450,
    evalBeforeAfter: "+0.8 → -3.7",
    coachExplanation:
      "The knight on e6 is pinned to nothing, while moving the rook to e1 pins the enemy queen straight to the king on e8.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "a1", type: "r", color: "w" },
      { sq: "g2", type: "p", color: "w" },
      { sq: "e8", type: "k", color: "b" },
      { sq: "e5", type: "q", color: "b" },
      { sq: "h7", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "Ra7",
    bestSan: "Re1",
  },
  {
    id: "bank-omt-3",
    family: "one_move_tactical",
    tacticalMotif: "skewer",
    opening: "Rook Skewer",
    eco: "B20",
    severity: "blunder",
    cpLoss: 500,
    evalBeforeAfter: "+0.5 → -4.5",
    coachExplanation:
      "Checking along the a-file skewers the king on a8 to the rook on a4. Always scan checks that line up high-value pieces.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "c1", type: "r", color: "w" },
      { sq: "h2", type: "p", color: "w" },
      { sq: "a8", type: "k", color: "b" },
      { sq: "a4", type: "r", color: "b" },
      { sq: "h7", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "Rc7",
    bestSan: "Ra1+",
  },

  // --- king_safety (3) ---
  {
    id: "bank-ks-1",
    family: "king_safety",
    tacticalMotif: "back_rank_weakness",
    opening: "Back-Rank Escape",
    eco: "C50",
    severity: "blunder",
    cpLoss: 600,
    evalBeforeAfter: "0.0 → -M2",
    coachExplanation:
      "Your king is trapped behind its pawns on the first rank. Give it an escape square (h3) or contest the open e-file immediately.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "f2", type: "p", color: "w" },
      { sq: "g2", type: "p", color: "w" },
      { sq: "h2", type: "p", color: "w" },
      { sq: "b1", type: "r", color: "w" },
      { sq: "g8", type: "k", color: "b" },
      { sq: "d8", type: "r", color: "b" },
      { sq: "f7", type: "p", color: "b" },
      { sq: "g7", type: "p", color: "b" },
      { sq: "h7", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "Rb7",
    bestSan: "Re1",
  },
  {
    id: "bank-ks-2",
    family: "king_safety",
    tacticalMotif: "king_safety",
    opening: "Italian Castling Priority",
    eco: "C50",
    severity: "mistake",
    cpLoss: 190,
    evalBeforeAfter: "+0.6 → -1.3",
    coachExplanation:
      "When the center is opening up, prioritize king safety. Castle kingside (O-O) to tuck the king away and connect the rooks.",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6"],
    playedSan: "h3",
    bestSan: "O-O",
  },
  {
    id: "bank-ks-3",
    family: "king_safety",
    tacticalMotif: "king_safety",
    opening: "Fool's Mate Diagonal",
    eco: "A02",
    severity: "blunder",
    cpLoss: 500,
    evalBeforeAfter: "+0.3 → -4.7",
    coachExplanation:
      "Do not weaken the e1-h4 diagonal unnecessarily. Block the check safely with g3 instead of exposing the king.",
    moves: ["f3", "e5", "e3", "Qh4+"],
    playedSan: "Ke2",
    bestSan: "g3",
  },

  // --- calculation_collapse (3) ---
  {
    id: "bank-cc-1",
    family: "calculation_collapse",
    tacticalMotif: "calculation_collapse",
    opening: "Ruy Lopez Central Tension",
    eco: "C91",
    severity: "mistake",
    cpLoss: 185,
    evalBeforeAfter: "+0.9 → -0.9",
    coachExplanation:
      "Calculate the exchange sequence carefully before retreating. Releasing central tension passively lets Black equalize cleanly.",
    moves: [
      "e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7",
      "Re1", "b5", "Bb3", "d6", "c3", "O-O", "h3", "Nb8", "d4", "Nbd7",
      "Nbd2", "Bb7",
    ],
    playedSan: "Bc2",
    bestSan: "a4",
  },
  {
    id: "bank-cc-2",
    family: "calculation_collapse",
    tacticalMotif: "calculation_collapse",
    opening: "Intermediate Check Scan",
    eco: "B33",
    severity: "blunder",
    cpLoss: 260,
    evalBeforeAfter: "+1.1 → -1.5",
    coachExplanation:
      "Recapture with the active piece after verifying your opponent has no forcing checks or captures in between.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "d4", type: "q", color: "w" },
      { sq: "c3", type: "n", color: "w" },
      { sq: "g2", type: "p", color: "w" },
      { sq: "g8", type: "k", color: "b" },
      { sq: "d7", type: "q", color: "b" },
      { sq: "d5", type: "n", color: "b" },
      { sq: "h7", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "Nb5",
    bestSan: "Nxd5",
  },
  {
    id: "bank-cc-3",
    family: "calculation_collapse",
    tacticalMotif: "calculation_collapse",
    opening: "Counting Attackers vs Defenders",
    eco: "C45",
    severity: "mistake",
    cpLoss: 210,
    evalBeforeAfter: "+0.8 → -1.3",
    coachExplanation:
      "Count all attackers and defenders on the target square before trading queens or entering a forcing line.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "d1", type: "r", color: "w" },
      { sq: "f3", type: "n", color: "w" },
      { sq: "d4", type: "p", color: "w" },
      { sq: "g8", type: "k", color: "b" },
      { sq: "d8", type: "r", color: "b" },
      { sq: "c6", type: "n", color: "b" },
      { sq: "e5", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "dxe5",
    bestSan: "Nxe5",
  },

  // --- opening_time_loss (3) ---
  {
    id: "bank-otl-1",
    family: "opening_time_loss",
    tacticalMotif: "opening_time_loss",
    opening: "Open Game Development",
    eco: "C20",
    severity: "mistake",
    cpLoss: 135,
    evalBeforeAfter: "+0.5 → -0.8",
    coachExplanation:
      "Develop your minor pieces toward the center rather than spending early tempi on edge pawns.",
    moves: ["e4", "e5"],
    playedSan: "h3",
    bestSan: "Nf3",
  },
  {
    id: "bank-otl-2",
    family: "opening_time_loss",
    tacticalMotif: "opening_time_loss",
    opening: "Queen's Pawn Tempo",
    eco: "D00",
    severity: "mistake",
    cpLoss: 130,
    evalBeforeAfter: "+0.4 → -0.9",
    coachExplanation:
      "Claim central space and open piece diagonals with c4 or Nf3 instead of pushing a flank pawn.",
    moves: ["d4", "d5"],
    playedSan: "a3",
    bestSan: "c4",
  },
  {
    id: "bank-otl-3",
    family: "opening_time_loss",
    tacticalMotif: "opening_time_loss",
    opening: "Caro-Kann Development",
    eco: "B10",
    severity: "mistake",
    cpLoss: 125,
    evalBeforeAfter: "+0.3 → -0.9",
    coachExplanation:
      "After 1. e4 c6, challenge the center immediately with d4 to gain space and smooth development.",
    moves: ["e4", "c6"],
    playedSan: "h4",
    bestSan: "d4",
  },

  // --- endgame_technique (3) ---
  {
    id: "bank-eg-1",
    family: "endgame_technique",
    tacticalMotif: "endgame_technique",
    opening: "King & Pawn Opposition",
    eco: "A00",
    severity: "blunder",
    cpLoss: 400,
    evalBeforeAfter: "+4.5 → 0.0",
    coachExplanation:
      "In king and pawn endgames, lead with your king and push the passed pawn when you control the key squares ahead of it.",
    pieces: [
      { sq: "e5", type: "k", color: "w" },
      { sq: "e4", type: "p", color: "w" },
      { sq: "e7", type: "k", color: "b" },
    ],
    turn: "w",
    playedSan: "Kd4",
    bestSan: "Kd5",
  },
  {
    id: "bank-eg-2",
    family: "endgame_technique",
    tacticalMotif: "endgame_technique",
    opening: "Active Rook Principle",
    eco: "A00",
    severity: "mistake",
    cpLoss: 180,
    evalBeforeAfter: "+1.4 → -0.4",
    coachExplanation:
      "Keep your rook active behind or along the open file instead of tucking it passively on the side.",
    pieces: [
      { sq: "g1", type: "k", color: "w" },
      { sq: "a1", type: "r", color: "w" },
      { sq: "e4", type: "p", color: "w" },
      { sq: "g8", type: "k", color: "b" },
      { sq: "a8", type: "r", color: "b" },
      { sq: "e6", type: "p", color: "b" },
    ],
    turn: "w",
    playedSan: "Ra2",
    bestSan: "Rd1",
  },
  {
    id: "bank-eg-3",
    family: "endgame_technique",
    tacticalMotif: "endgame_technique",
    opening: "Passed Pawn Promotion Race",
    eco: "A00",
    severity: "blunder",
    cpLoss: 360,
    evalBeforeAfter: "+5.0 → 0.0",
    coachExplanation:
      "Push the outside passed pawn immediately when the enemy king is too far away to enter the square.",
    pieces: [
      { sq: "d4", type: "k", color: "w" },
      { sq: "h5", type: "p", color: "w" },
      { sq: "a8", type: "k", color: "b" },
    ],
    turn: "w",
    playedSan: "Kc4",
    bestSan: "h6",
  },
];

let cachedBank: MistakePuzzleItem[] | null = null;

/**
 * Deterministic, offline-safe seeded puzzle bank built via chess.js replay
 * (zero hardcoded FEN literals). Keeps Guest Demo populated with zero API keys.
 */
export function getSeededMotifPuzzleBank(): MistakePuzzleItem[] {
  if (!cachedBank) {
    cachedBank = SEED_SPECS.map((spec) => buildSeededPuzzle(spec));
  }
  return cachedBank;
}

function compareCandidates(a: MistakePuzzleItem, b: MistakePuzzleItem): number {
  const lossDiff = (b.cpLoss ?? 0) - (a.cpLoss ?? 0);
  if (lossDiff !== 0) return lossDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Deterministic 4-tier selector for the 1:3 Adaptive Motif Progress ramp:
 *  - Tier 1: Unsolved items from the user's queue with the exact same primary motif.
 *  - Tier 2: Unsolved items from the user's queue matching a related motif family.
 *  - Tier 3: Seeded local motif puzzle bank filtered by the exact same motif.
 *  - Tier 4: Leave remaining slots muted/disabled (1:N) — never substitute unrelated blunders.
 */
export function selectAdaptiveMotifDrills(
  activeItem: MistakePuzzleItem,
  queueItems: readonly MistakePuzzleItem[],
  options?: {
    classificationsById?: ReadonlyMap<string, BlunderClassificationResult>;
    puzzleBank?: readonly MistakePuzzleItem[];
    lichessPuzzles?: readonly LichessPuzzleEntry[];
    eloState?: MotifEloState;
  },
): AdaptiveMotifRampPlan {
  const activeCls =
    options?.classificationsById?.get(activeItem.id) ??
    classifyMistakeItem(activeItem);
  const activeMotif = resolvePrimaryMotif(activeItem, activeCls);
  const targetElo = options?.eloState?.rating ?? DEFAULT_MOTIF_ELO;
  const targetPlies = options?.eloState?.targetPlies ?? 2;
  const lastEloDelta = options?.eloState?.lastDelta ?? null;

  const seenIds = new Set<string>([activeItem.id]);
  const seenFens = new Set<string>([normalizeFenPositionKey(activeItem.fen)]);

  const canTake = (candidate: MistakePuzzleItem): boolean => {
    if (seenIds.has(candidate.id)) return false;
    const fenKey = normalizeFenPositionKey(candidate.fen);
    if (seenFens.has(fenKey)) return false;
    return true;
  };

  const take = (candidate: MistakePuzzleItem): void => {
    seenIds.add(candidate.id);
    seenFens.add(normalizeFenPositionKey(candidate.fen));
  };

  const resolvedQueue = queueItems
    .filter((item) => !item.solved && item.id !== activeItem.id)
    .map((item) => {
      const cls =
        options?.classificationsById?.get(item.id) ?? classifyMistakeItem(item);
      return { item, motif: resolvePrimaryMotif(item, cls) };
    });

  const selected: Array<{
    item: MistakePuzzleItem;
    source: Exclude<AdaptiveDrillSource, "exact">;
    sourceLabel: "Your game" | "Related" | "Lichess bank" | "Practice bank";
    sourceTooltip: string;
    matchedMotifLabel: string;
    puzzleRating?: number;
  }> = [];

  // Tier 1: Exact same primary motif from the user's unsolved queue
  const tier1 = resolvedQueue
    .filter(({ motif }) => motif.key === activeMotif.key)
    .sort((a, b) => compareCandidates(a.item, b.item));

  for (const entry of tier1) {
    if (selected.length >= 3) break;
    if (!canTake(entry.item)) continue;
    take(entry.item);
    selected.push({
      item: entry.item,
      source: "user_game",
      sourceLabel: "Your game",
      sourceTooltip: `Your game · Exact ${activeMotif.label} match (${entry.item.eco} ${entry.item.opening})`,
      matchedMotifLabel: entry.motif.label,
    });
  }

  // Tier 2: Related motif family from the user's unsolved queue
  if (selected.length < 3) {
    const relatedOrder =
      MOTIF_FAMILIES[activeMotif.key] ?? MOTIF_FAMILIES[activeMotif.family] ?? [];
    const rankMap = new Map<string, number>();
    relatedOrder.forEach((key, idx) => rankMap.set(key, idx));

    const tier2 = resolvedQueue
      .map((entry) => {
        let bestRank = Number.POSITIVE_INFINITY;
        let matchedKey: string | null = null;
        for (const tag of entry.motif.tags) {
          const rank = rankMap.get(tag);
          if (rank !== undefined && rank < bestRank) {
            bestRank = rank;
            matchedKey = tag;
          }
        }
        return { ...entry, bestRank, matchedKey };
      })
      .filter((entry) => entry.matchedKey !== null)
      .sort((a, b) => {
        if (a.bestRank !== b.bestRank) return a.bestRank - b.bestRank;
        return compareCandidates(a.item, b.item);
      });

    for (const entry of tier2) {
      if (selected.length >= 3) break;
      if (!canTake(entry.item)) continue;
      take(entry.item);
      const relatedName =
        (entry.matchedKey && MOTIF_DISPLAY_LABELS[entry.matchedKey]) ||
        entry.motif.label;
      selected.push({
        item: entry.item,
        source: "related",
        sourceLabel: "Related",
        sourceTooltip: `Related motif · ${relatedName} from your queue (${entry.item.eco} ${entry.item.opening})`,
        matchedMotifLabel: relatedName,
      });
    }
  }

  // Tier 3a: Lichess puzzle bank ranked by proximity to adaptive targetElo
  if (selected.length < 3 && options?.lichessPuzzles?.length) {
    const tier3Lichess = options.lichessPuzzles
      .map((item) => {
        const normalized = normalizeMotifToken(item.tacticalMotif);
        const cls = classifyMistakeItem(item);
        const motif = resolvePrimaryMotif(item, cls);
        const matches =
          motif.key === activeMotif.key ||
          motif.family === activeMotif.key ||
          motif.family === activeMotif.family ||
          normalized === activeMotif.key ||
          normalized === activeMotif.family;
        const eloDiff = Math.abs((item.rating ?? targetElo) - targetElo);
        return { item, matches, eloDiff };
      })
      .filter((entry) => entry.matches)
      .sort((a, b) => {
        if (a.eloDiff !== b.eloDiff) return a.eloDiff - b.eloDiff;
        return a.item.id.localeCompare(b.item.id);
      });

    for (const entry of tier3Lichess) {
      if (selected.length >= 3) break;
      if (!canTake(entry.item)) continue;
      take(entry.item);
      const ratingText =
        typeof entry.item.rating === "number" ? ` · ${entry.item.rating} Elo` : "";
      selected.push({
        item: entry.item,
        source: "practice_bank",
        sourceLabel: "Lichess bank",
        sourceTooltip: `Lichess puzzle bank · ${activeMotif.label}${ratingText} (${entry.item.opening})`,
        matchedMotifLabel: activeMotif.label,
        puzzleRating: entry.item.rating,
      });
    }
  }

  // Tier 3b: Seeded local motif puzzle bank (same motif only, offline/Guest Demo safe)
  if (selected.length < 3) {
    const bank = options?.puzzleBank ?? getSeededMotifPuzzleBank();
    const tier3 = bank
      .map((item) => {
        const normalized = normalizeMotifToken(item.tacticalMotif);
        const cls = classifyMistakeItem(item);
        const motif = resolvePrimaryMotif(item, cls);
        const matches =
          motif.key === activeMotif.key ||
          motif.family === activeMotif.key ||
          motif.family === activeMotif.family ||
          normalized === activeMotif.key ||
          normalized === activeMotif.family;
        return { item, motif, matches };
      })
      .filter((entry) => entry.matches)
      .sort((a, b) => compareCandidates(a.item, b.item));

    for (const entry of tier3) {
      if (selected.length >= 3) break;
      if (!canTake(entry.item)) continue;
      take(entry.item);
      selected.push({
        item: entry.item,
        source: "practice_bank",
        sourceLabel: "Practice bank",
        sourceTooltip: `Practice bank · Offline ${activeMotif.label} drill (${entry.item.opening})`,
        matchedMotifLabel: activeMotif.label,
      });
    }
  }

  // Tier 4: Assemble 4 slots; never substitute unrelated blunders for unfilled slots
  const drillLabels = ["2. Drill 1", "3. Drill 2", "4. Drill 3"] as const;
  const exactSlot: AdaptiveMotifSlot = {
    slotNumber: 1,
    label: "1. Exact",
    source: "exact",
    sourceLabel: "Exact blunder",
    sourceTooltip: `Exact game position · ${activeMotif.label} (${activeItem.eco} ${activeItem.opening})`,
    item: activeItem,
    available: true,
    matchedMotifLabel: activeMotif.label,
  };

  const drillSlots = drillLabels.map((label, idx): AdaptiveMotifSlot => {
    const pick = selected[idx];
    const slotNumber = (idx + 2) as 2 | 3 | 4;
    if (!pick) {
      return {
        slotNumber,
        label,
        source: null,
        sourceLabel: null,
        sourceTooltip: `No additional matching ${activeMotif.label} drill available — unrelated blunders are never substituted.`,
        item: null,
        available: false,
      };
    }
    return {
      slotNumber,
      label,
      source: pick.source,
      sourceLabel: pick.sourceLabel,
      sourceTooltip: pick.sourceTooltip,
      item: pick.item,
      available: true,
      matchedMotifLabel: pick.matchedMotifLabel,
      puzzleRating: pick.puzzleRating,
    };
  });

  const availableDrillCount = selected.length;
  return {
    motifKey: activeMotif.key,
    motifLabel: activeMotif.label,
    family: activeMotif.family,
    availableDrillCount,
    ratioLabel: `1:${availableDrillCount}`,
    targetElo,
    targetPlies,
    lastEloDelta,
    slots: [exactSlot, drillSlots[0], drillSlots[1], drillSlots[2]],
  };
}
