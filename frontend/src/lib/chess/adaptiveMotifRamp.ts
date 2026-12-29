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
  solutionSan?: string[];
  moveNumber?: number;
  themes?: string[];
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
  | "user_study"
  | "related"
  | "transfer_bank";

export type AdaptiveSourceBadgeLabel =
  | "Your Game"
  | "Your Study"
  | "Transfer Bank";

export interface AdaptiveMotifSlot {
  slotNumber: 1 | 2 | 3 | 4;
  label: "1. Exact" | "2. Drill 1" | "3. Drill 2" | "4. Drill 3";
  source: AdaptiveDrillSource | null;
  sourceLabel: AdaptiveSourceBadgeLabel | null;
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

function personalSourceBadge(item: MistakePuzzleItem): AdaptiveSourceBadgeLabel {
  return item.sourceType === "study" ? "Your Study" : "Your Game";
}

function compareCandidates(a: MistakePuzzleItem, b: MistakePuzzleItem): number {
  const lossDiff = (b.cpLoss ?? 0) - (a.cpLoss ?? 0);
  if (lossDiff !== 0) return lossDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Deterministic personal-first selector for the 1:3 Adaptive Motif Progress ramp:
 *  - Step 1 (Exact): Active blunder/inaccuracy from the user's own game or study.
 *  - Tier 1: Unsolved items from the user's own games/studies matching the exact primary motif.
 *  - Tier 2: Unsolved items from the user's own games/studies matching a related motif family.
 *  - Tier 3: Engine-verified, rating-matched Lichess CC0 Transfer Bank (ONLY when personal matches < 3).
 *  - Tier 4: Leave remaining slots disabled (1:N) — zero synthetic fallbacks.
 */
export function selectAdaptiveMotifDrills(
  activeItem: MistakePuzzleItem,
  queueItems: readonly MistakePuzzleItem[],
  options?: {
    classificationsById?: ReadonlyMap<string, BlunderClassificationResult>;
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
    sourceLabel: AdaptiveSourceBadgeLabel;
    sourceTooltip: string;
    matchedMotifLabel: string;
    puzzleRating?: number;
  }> = [];

  // Tier 1: Exact same primary motif from the user's own games/studies
  const tier1 = resolvedQueue
    .filter(({ motif }) => motif.key === activeMotif.key)
    .sort((a, b) => compareCandidates(a.item, b.item));

  for (const entry of tier1) {
    if (selected.length >= 3) break;
    if (!canTake(entry.item)) continue;
    take(entry.item);
    const badge = personalSourceBadge(entry.item);
    selected.push({
      item: entry.item,
      source: entry.item.sourceType === "study" ? "user_study" : "user_game",
      sourceLabel: badge,
      sourceTooltip: `${badge} · Exact ${activeMotif.label} match (${entry.item.eco} ${entry.item.opening})`,
      matchedMotifLabel: entry.motif.label,
    });
  }

  // Tier 2: Related motif family from the user's own games/studies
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
      const badge = personalSourceBadge(entry.item);
      const relatedName =
        (entry.matchedKey && MOTIF_DISPLAY_LABELS[entry.matchedKey]) ||
        entry.motif.label;
      selected.push({
        item: entry.item,
        source: "related",
        sourceLabel: badge,
        sourceTooltip: `${badge} · Related motif ${relatedName} (${entry.item.eco} ${entry.item.opening})`,
        matchedMotifLabel: relatedName,
      });
    }
  }

  // Tier 3: Engine-verified Lichess CC0 Transfer Bank backfill (only when personal matches < 3)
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
        source: "transfer_bank",
        sourceLabel: "Transfer Bank",
        sourceTooltip: `Transfer Bank (Lichess CC0) · ${activeMotif.label}${ratingText} (${entry.item.opening})`,
        matchedMotifLabel: activeMotif.label,
        puzzleRating: entry.item.rating,
      });
    }
  }

  // Tier 4: Assemble 4 slots; never substitute unrelated blunders or synthetic puzzles
  const drillLabels = ["2. Drill 1", "3. Drill 2", "4. Drill 3"] as const;
  const activeBadge = personalSourceBadge(activeItem);
  const exactSlot: AdaptiveMotifSlot = {
    slotNumber: 1,
    label: "1. Exact",
    source: "exact",
    sourceLabel: activeBadge,
    sourceTooltip: `${activeBadge} · Exact blunder (${activeMotif.label}, ${activeItem.eco} ${activeItem.opening})`,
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

export interface ZeroDueTransferBatch {
  items: LichessPuzzleEntry[];
  targetElo: number;
  motifKey: string;
  motifLabel: string;
  pivotedMotifLabel: string | null;
  motifLevelUp: true;
}

/**
 * Selects a stepped-up (+100 Elo) Transfer Bank batch from the Lichess CC0 slice
 * when all personal due mistakes are cleared, excluding recently solved IDs and
 * pivoting to adjacent motif families when needed.
 */
export function selectZeroDueTransferBatch(input: {
  motifKey: string;
  motifElo?: number;
  lichessPuzzles: readonly LichessPuzzleEntry[];
  excludeIds?: Iterable<string>;
  count?: number;
}): ZeroDueTransferBatch {
  const count = input.count ?? 4;
  const targetElo = Math.min(2400, (input.motifElo ?? DEFAULT_MOTIF_ELO) + 100);
  const excluded = new Set<string>(input.excludeIds ?? []);
  const primaryKey = normalizeMotifToken(input.motifKey) ?? "one_move_tactical";
  const motifLabel = MOTIF_DISPLAY_LABELS[primaryKey] ?? primaryKey;
  const adjacentKeys = MOTIF_FAMILIES[primaryKey] ?? [];

  const pool = input.lichessPuzzles.filter((p) => !excluded.has(p.id));
  const candidatePool = pool.length >= count ? pool : input.lichessPuzzles;

  const matchesKey = (p: LichessPuzzleEntry, key: string): boolean => {
    const normalized = normalizeMotifToken(p.tacticalMotif);
    if (normalized) {
      if (normalized === key) return true;
      return false;
    }
    const cls = classifyMistakeItem(p);
    const resolved = resolvePrimaryMotif(p, cls);
    return resolved.key === key || resolved.family === key || resolved.tags.includes(key);
  };

  const sortByElo = (arr: LichessPuzzleEntry[]): LichessPuzzleEntry[] =>
    [...arr].sort((a, b) => {
      const da = Math.abs((a.rating ?? targetElo) - targetElo);
      const db = Math.abs((b.rating ?? targetElo) - targetElo);
      if (da !== db) return da - db;
      return a.id.localeCompare(b.id);
    });

  const picked: LichessPuzzleEntry[] = [];
  const seenIds = new Set<string>();
  const seenFens = new Set<string>();
  let pivotedMotifLabel: string | null = null;

  const takeFrom = (
    list: LichessPuzzleEntry[],
    pivotLabel: string | null,
  ): void => {
    for (const item of sortByElo(list)) {
      if (picked.length >= count) break;
      const fenKey = normalizeFenPositionKey(item.fen);
      if (seenIds.has(item.id) || seenFens.has(fenKey)) continue;
      seenIds.add(item.id);
      seenFens.add(fenKey);
      picked.push(item);
      if (pivotLabel && !pivotedMotifLabel) {
        pivotedMotifLabel = pivotLabel;
      }
    }
  };

  // 1) Exact motif match at +100 Elo
  takeFrom(
    candidatePool.filter((p) => matchesKey(p, primaryKey)),
    null,
  );

  // 2) Pivot to adjacent motif families if < count
  if (picked.length < count) {
    for (const adj of adjacentKeys) {
      if (picked.length >= count) break;
      takeFrom(
        candidatePool.filter((p) => matchesKey(p, adj)),
        MOTIF_DISPLAY_LABELS[adj] ?? adj,
      );
    }
  }

  // 3) Closest-rated remaining engine-verified CC0 puzzles if still short
  if (picked.length < count) {
    takeFrom([...candidatePool], "Mixed Transfer");
  }

  return {
    items: picked,
    targetElo,
    motifKey: primaryKey,
    motifLabel,
    pivotedMotifLabel,
    motifLevelUp: true,
  };
}

