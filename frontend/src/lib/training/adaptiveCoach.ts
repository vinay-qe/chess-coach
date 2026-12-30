import {
  DEFAULT_MOTIF_ELO,
  applyAdaptiveEloResult,
  loadMotifEloMap,
  saveMotifEloUpdate,
  type MotifEloState,
} from "../chess/adaptiveMotifRamp.ts";
import {
  MISTAKE_FAMILY_LABELS,
  buildBlunderDnaReport,
  classifyMistakeItem,
  type BlunderDnaReport,
  type CalibrationBadgeKind,
  type GamePhase,
  type MistakeFamily,
} from "../chess/blunderTaxonomy.ts";
import {
  getMaiaBotPersona,
  recommendBotTierForRating,
  type MaiaEloTier,
} from "../chess/maiaSparring.ts";
import {
  computeSm2Review,
  createDefaultSm2State,
  normalizeSm2State,
  type Sm2State,
} from "./sm2.ts";
import type {
  MistakePuzzleItem,
  OpeningMasteryNode,
  SyncedLichessGame,
} from "./hub.ts";

export const REACT_COACH_STORAGE_KEY = "vyuham_react_coach_v1";
export const REACT_COACH_EVENT = "vyuham:react-coach-updated";

export type RatingTierKey = "lt1200" | "gt1200" | "gt1600" | "gt1900" | "gt2200";
export type MasteryStage = "New" | "Learning" | "Review" | "Mastered";
export type TransferStatus =
  | "resolved"
  | "pivot_drill"
  | "tracking"
  | "insufficient_games";

export interface RatingTierBaseline {
  tier: RatingTierKey;
  label: string;
  targetElo: number;
  maxBlundersPerGame: number;
  botTier: MaiaEloTier;
}

export interface MotifBaselineRecord {
  motifKey: string;
  startedAtMs: number;
  baselineBlunderRate: number;
  baselineGameCount: number;
  drillCount: number;
  pivotCount: number;
  lastFormat: "queue" | "threat_lab" | "trap_safe" | "quiet_eval" | "endurance";
}

export interface ReactCoachStore {
  version: 1;
  motifSm2: Record<string, Sm2State>;
  transferBaselines: Record<string, MotifBaselineRecord>;
  lastAdaptedAt: string | null;
  lastActionNote: string | null;
}

export interface PhaseAccuracySummary {
  opening: { errors: number; accuracyPct: number };
  middlegame: { errors: number; accuracyPct: number };
  endgame: { errors: number; accuracyPct: number };
  weakestPhase: GamePhase;
}

export interface CoachObservation {
  estimatedRating: number | null;
  baseline: RatingTierBaseline;
  blunderDna: BlunderDnaReport;
  phaseAccuracy: PhaseAccuracySummary;
  sm2Counts: Record<MasteryStage, number>;
  dueMistakesCount: number;
  dueOpeningsCount: number;
  hasClkTags: boolean;
  clkTaggedGames: number;
  calibrationBadge: CalibrationBadgeKind;
  totalMistakes: number;
  totalGames: number;
  weakestOpening: {
    eco: string;
    name: string;
    color: "white" | "black";
    scoreLabel: string;
    masteryPct: number;
  } | null;
  motifEloMap: Record<string, MotifEloState>;
}

export interface RealGameTransferSummary {
  motifKey: string;
  status: TransferStatus;
  baselineRate: number;
  recentRate: number;
  gamesSinceDrill: number;
  windowTarget: number;
  badgeLabel: string;
  recommendedPivotFormat: MotifBaselineRecord["lastFormat"] | null;
  note: string;
}

export interface RankedBottleneck {
  motifKey: string;
  label: string;
  count: number;
  sharePct: number;
  motifElo: number;
  tierTargetElo: number;
  frequencyWeight: number;
  gapScore: number;
  masteryStage: MasteryStage;
  dueForReview: boolean;
  transfer: RealGameTransferSummary;
  microFix: string;
}

export interface CoachTaskItem {
  id: string;
  priority: 1 | 2 | 3;
  title: string;
  subtitle: string;
  badge: string;
  href: string;
  motifKey?: string;
}

export interface CoachPrimaryFocus {
  title: string;
  motifKey: string;
  motifLabel: string;
  gapScore: number;
  reason: string;
  stage: MasteryStage;
  transferBadge: string;
  ctaLabel: string;
  ctaHref: string;
  botLabel: string;
}

export interface ReactCoachPlan {
  stageTrace: ["Observe", "Reason", "Act", "Adapt"];
  primaryFocus: CoachPrimaryFocus;
  tasks: CoachTaskItem[];
  suppressedClutterCount: number;
}

export interface ReactCoachResult {
  observation: CoachObservation;
  bottlenecks: RankedBottleneck[];
  plan: ReactCoachPlan;
  store: ReactCoachStore;
}

export function createEmptyReactCoachStore(): ReactCoachStore {
  return {
    version: 1,
    motifSm2: {},
    transferBaselines: {},
    lastAdaptedAt: null,
    lastActionNote: null,
  };
}

export function resolveRatingTierBaseline(
  estimatedRating: number | null,
): RatingTierBaseline {
  const r =
    estimatedRating !== null && Number.isFinite(estimatedRating)
      ? estimatedRating
      : 1500;
  if (r < 1200) {
    return {
      tier: "lt1200",
      label: "<1200 Foundation",
      targetElo: 1250,
      maxBlundersPerGame: 3.0,
      botTier: 1100,
    };
  }
  if (r < 1600) {
    return {
      tier: "gt1200",
      label: ">1200 Intermediate",
      targetElo: 1550,
      maxBlundersPerGame: 2.0,
      botTier: recommendBotTierForRating(r),
    };
  }
  if (r < 1900) {
    return {
      tier: "gt1600",
      label: ">1600 Club Tournament",
      targetElo: 1850,
      maxBlundersPerGame: 1.4,
      botTier: recommendBotTierForRating(r),
    };
  }
  if (r < 2200) {
    return {
      tier: "gt1900",
      label: ">1900 Advanced",
      targetElo: 2100,
      maxBlundersPerGame: 0.9,
      botTier: recommendBotTierForRating(r),
    };
  }
  return {
    tier: "gt2200",
    label: ">2200 Master Track",
    targetElo: 2350,
    maxBlundersPerGame: 0.5,
    botTier: 2200,
  };
}

export function deriveMasteryStage(sm2?: Partial<Sm2State> | null): MasteryStage {
  if (!sm2 || !sm2.drilledCount || sm2.drilledCount <= 0) return "New";
  const reps = sm2.repetitions ?? 0;
  const interval = sm2.intervalDays ?? 0;
  const lastAcc = sm2.lastAccuracyPct ?? 0;
  if (reps >= 3 && interval >= 14 && lastAcc >= 85) return "Mastered";
  if (reps >= 2 || interval >= 6) return "Review";
  return "Learning";
}

const CLK_TAG_RE = /\[%clk\s+[^\]]+\]/i;

export function countClockTaggedGames(
  games: readonly SyncedLichessGame[] | undefined,
): number {
  if (!games?.length) return 0;
  let count = 0;
  for (const g of games) {
    if (g.pgn && CLK_TAG_RE.test(g.pgn)) count += 1;
  }
  return count;
}

function computePhaseAccuracy(
  mistakes: readonly MistakePuzzleItem[],
  gamesCount: number,
): PhaseAccuracySummary {
  const counts: Record<GamePhase, number> = {
    opening: 0,
    middlegame: 0,
    endgame: 0,
  };
  for (const m of mistakes) {
    const cls = classifyMistakeItem(m);
    counts[cls.gamePhase] += 1;
  }
  const denom = Math.max(gamesCount, Math.max(1, mistakes.length / 2));
  const toPct = (err: number) =>
    Math.max(25, Math.min(100, Math.round(100 - (err / denom) * 18)));

  const opening = { errors: counts.opening, accuracyPct: toPct(counts.opening) };
  const middlegame = {
    errors: counts.middlegame,
    accuracyPct: toPct(counts.middlegame),
  };
  const endgame = { errors: counts.endgame, accuracyPct: toPct(counts.endgame) };

  const ordered: Array<[GamePhase, number]> = [
    ["opening", opening.errors],
    ["middlegame", middlegame.errors],
    ["endgame", endgame.errors],
  ];
  ordered.sort((a, b) => b[1] - a[1]);

  return {
    opening,
    middlegame,
    endgame,
    weakestPhase: ordered[0][0],
  };
}

export function loadReactCoachStore(storageOverride?: Storage): ReactCoachStore {
  const storage =
    storageOverride ??
    (typeof window !== "undefined" ? window.localStorage : null);
  if (!storage) return createEmptyReactCoachStore();
  try {
    const raw = storage.getItem(REACT_COACH_STORAGE_KEY);
    if (!raw) return createEmptyReactCoachStore();
    const parsed = JSON.parse(raw) as Partial<ReactCoachStore>;
    if (!parsed || typeof parsed !== "object") {
      return createEmptyReactCoachStore();
    }
    const motifSm2: Record<string, Sm2State> = {};
    if (parsed.motifSm2 && typeof parsed.motifSm2 === "object") {
      for (const [k, v] of Object.entries(parsed.motifSm2)) {
        motifSm2[k] = normalizeSm2State(v);
      }
    }
    const transferBaselines: Record<string, MotifBaselineRecord> = {};
    if (
      parsed.transferBaselines &&
      typeof parsed.transferBaselines === "object"
    ) {
      for (const [k, v] of Object.entries(parsed.transferBaselines)) {
        if (v && typeof v === "object" && typeof v.motifKey === "string") {
          transferBaselines[k] = v as MotifBaselineRecord;
        }
      }
    }
    return {
      version: 1,
      motifSm2,
      transferBaselines,
      lastAdaptedAt:
        typeof parsed.lastAdaptedAt === "string" ? parsed.lastAdaptedAt : null,
      lastActionNote:
        typeof parsed.lastActionNote === "string" ? parsed.lastActionNote : null,
    };
  } catch {
    return createEmptyReactCoachStore();
  }
}

export function saveReactCoachStore(
  store: ReactCoachStore,
  storageOverride?: Storage,
): void {
  const storage =
    storageOverride ??
    (typeof window !== "undefined" ? window.localStorage : null);
  if (!storage) return;
  try {
    storage.setItem(REACT_COACH_STORAGE_KEY, JSON.stringify(store));
    if (!storageOverride && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(REACT_COACH_EVENT));
    }
  } catch {
    // ignore storage quota errors
  }
}

/** Stage 1: Observe telemetry from games, Blunder DNA, SM-2, Motif Elo, and clock tags. */
export function observePlayerState(input: {
  estimatedRating: number | null;
  mistakes: readonly MistakePuzzleItem[];
  syncedGames?: readonly SyncedLichessGame[];
  openings?: readonly OpeningMasteryNode[];
  motifEloMap?: Record<string, MotifEloState>;
  coachStore?: ReactCoachStore;
  nowMs?: number;
}): CoachObservation {
  const baseline = resolveRatingTierBaseline(input.estimatedRating);
  const mistakes = [...input.mistakes];
  const syncedGames = [...(input.syncedGames ?? [])];
  const openings = [...(input.openings ?? [])];
  const motifEloMap = input.motifEloMap ?? {};
  const coachStore = input.coachStore ?? createEmptyReactCoachStore();

  const blunderDna = buildBlunderDnaReport(mistakes, syncedGames, {
    window: "all",
    nowMs: input.nowMs,
  });
  const phaseAccuracy = computePhaseAccuracy(mistakes, syncedGames.length);

  const sm2Counts: Record<MasteryStage, number> = {
    New: 0,
    Learning: 0,
    Review: 0,
    Mastered: 0,
  };
  let dueOpeningsCount = 0;
  let weakestOpening: CoachObservation["weakestOpening"] = null;

  const unlockedOpenings = openings.filter((o) => !o.locked);
  for (const op of unlockedOpenings) {
    const stage = deriveMasteryStage(op);
    sm2Counts[stage] += 1;
    if (op.isDue) dueOpeningsCount += 1;
  }
  for (const sm2 of Object.values(coachStore.motifSm2)) {
    sm2Counts[deriveMasteryStage(sm2)] += 1;
  }

  if (unlockedOpenings.length > 0) {
    const sortedOps = [...unlockedOpenings].sort(
      (a, b) => a.masteryPct - b.masteryPct || Number(b.isDue) - Number(a.isDue),
    );
    const worst = sortedOps[0];
    weakestOpening = {
      eco: worst.eco,
      name: worst.name,
      color: worst.color,
      scoreLabel: `${worst.masteryPct}% mastered`,
      masteryPct: worst.masteryPct,
    };
  }

  const clkTaggedGames = countClockTaggedGames(syncedGames);
  const dueMistakesCount = mistakes.filter((m) => !m.solved).length;

  return {
    estimatedRating: input.estimatedRating,
    baseline,
    blunderDna,
    phaseAccuracy,
    sm2Counts,
    dueMistakesCount,
    dueOpeningsCount,
    hasClkTags: clkTaggedGames > 0 || blunderDna.hasClockData,
    clkTaggedGames,
    calibrationBadge: blunderDna.calibrationBadge,
    totalMistakes: mistakes.length,
    totalGames: syncedGames.length,
    weakestOpening,
    motifEloMap,
  };
}

function nextPivotFormat(
  current: MotifBaselineRecord["lastFormat"],
): MotifBaselineRecord["lastFormat"] {
  if (current === "queue") return "threat_lab";
  if (current === "threat_lab") return "trap_safe";
  if (current === "trap_safe") return "quiet_eval";
  return "threat_lab";
}

export function evaluateRealGameTransfer(
  motifKey: string,
  mistakes: readonly MistakePuzzleItem[],
  syncedGames: readonly SyncedLichessGame[],
  baseline?: MotifBaselineRecord,
): RealGameTransferSummary {
  const windowTarget = 10;
  if (!baseline || baseline.drillCount <= 0) {
    return {
      motifKey,
      status: "insufficient_games",
      baselineRate: 0,
      recentRate: 0,
      gamesSinceDrill: 0,
      windowTarget,
      badgeLabel: "Not yet tracked",
      recommendedPivotFormat: null,
      note: "Complete a drill in this motif to start tracking transfer across your next 10–15 games.",
    };
  }

  const gamesAfter = syncedGames
    .filter((g) => (g.created_at || 0) > baseline.startedAtMs)
    .slice(0, 15);
  const gamesSinceDrill = gamesAfter.length;

  const motifMistakesAfter = mistakes.filter((m) => {
    const playedAt = m.playedAt ?? 0;
    if (playedAt <= baseline.startedAtMs) return false;
    const cls = classifyMistakeItem(m);
    return cls.mistakeFamily === motifKey || m.tacticalMotif === motifKey;
  }).length;

  const recentRate =
    gamesSinceDrill > 0
      ? Math.round((motifMistakesAfter / gamesSinceDrill) * 100) / 100
      : 0;
  const baselineRate = Math.round(baseline.baselineBlunderRate * 100) / 100;

  if (gamesSinceDrill < windowTarget) {
    return {
      motifKey,
      status: "tracking",
      baselineRate,
      recentRate,
      gamesSinceDrill,
      windowTarget,
      badgeLabel: `Tracking ${gamesSinceDrill}/${windowTarget}g`,
      recommendedPivotFormat: null,
      note: `Play ${windowTarget - gamesSinceDrill} more games to verify whether ${MISTAKE_FAMILY_LABELS[motifKey as MistakeFamily] ?? motifKey} errors dropped.`,
    };
  }

  if (recentRate <= baselineRate * 0.7 || motifMistakesAfter === 0) {
    return {
      motifKey,
      status: "resolved",
      baselineRate,
      recentRate,
      gamesSinceDrill,
      windowTarget,
      badgeLabel: "Transfer Verified",
      recommendedPivotFormat: null,
      note: `Blunder rate improved (${baselineRate} -> ${recentRate}/game across ${gamesSinceDrill} games).`,
    };
  }

  const pivot = nextPivotFormat(baseline.lastFormat);
  const pivotLabel =
    pivot === "threat_lab"
      ? "Threat Lab"
      : pivot === "trap_safe"
        ? "Trap vs. Safe"
        : "Quiet Moves & Eval";
  return {
    motifKey,
    status: "pivot_drill",
    baselineRate,
    recentRate,
    gamesSinceDrill,
    windowTarget,
    badgeLabel: `Pivot -> ${pivotLabel}`,
    recommendedPivotFormat: pivot,
    note: `Rate held at ${recentRate}/game vs ${baselineRate}/game baseline across ${gamesSinceDrill} games — pivot format to ${pivotLabel}.`,
  };
}

/**
 * Stage 2: Reason — rank bottlenecks with:
 * `gap_score = (tier_target_elo - motif_elo) * frequency_weight`
 */
export function reasonBottlenecks(
  observation: CoachObservation,
  mistakes: readonly MistakePuzzleItem[],
  syncedGames: readonly SyncedLichessGame[],
  coachStore: ReactCoachStore,
  nowMs: number = Date.now(),
): RankedBottleneck[] {
  const counts = new Map<
    MistakeFamily,
    { count: number; unsolved: number; microFix: string }
  >();

  for (const item of mistakes) {
    const cls = classifyMistakeItem(item);
    const existing = counts.get(cls.mistakeFamily);
    if (existing) {
      existing.count += 1;
      if (!item.solved) existing.unsolved += 1;
    } else {
      counts.set(cls.mistakeFamily, {
        count: 1,
        unsolved: item.solved ? 0 : 1,
        microFix: cls.microFix,
      });
    }
  }

  const total = mistakes.length;
  const tierTargetElo = observation.baseline.targetElo;

  const ranked: RankedBottleneck[] = [];
  for (const [family, info] of counts.entries()) {
    const sharePct = total > 0 ? Math.round((info.count / total) * 100) : 0;
    const frequencyWeight =
      Math.round(Math.min(2.5, Math.max(0.25, 0.5 + sharePct / 50)) * 100) / 100;
    const motifElo = observation.motifEloMap[family]?.rating ?? DEFAULT_MOTIF_ELO;
    const rawGap = Math.max(40, tierTargetElo - motifElo);
    const gapScore = Math.round(rawGap * frequencyWeight);
    const sm2 = coachStore.motifSm2[family];
    const masteryStage = deriveMasteryStage(sm2);
    const dueForReview =
      info.unsolved > 0 || (sm2 ? Date.parse(sm2.dueAt) <= nowMs : true);
    const transfer = evaluateRealGameTransfer(
      family,
      mistakes,
      syncedGames,
      coachStore.transferBaselines[family],
    );

    ranked.push({
      motifKey: family,
      label: MISTAKE_FAMILY_LABELS[family],
      count: info.count,
      sharePct,
      motifElo,
      tierTargetElo,
      frequencyWeight,
      gapScore,
      masteryStage,
      dueForReview,
      transfer,
      microFix: info.microFix,
    });
  }

  ranked.sort((a, b) => {
    // Give slight priority boost when transfer stalled and needs a drill pivot
    const aScore = a.gapScore + (a.transfer.status === "pivot_drill" ? 120 : 0);
    const bScore = b.gapScore + (b.transfer.status === "pivot_drill" ? 120 : 0);
    if (bScore !== aScore) return bScore - aScore;
    if (b.count !== a.count) return b.count - a.count;
    return a.motifKey.localeCompare(b.motifKey);
  });

  return ranked;
}

function buildDrillRouteForBottleneck(
  bottleneck: RankedBottleneck,
  observation: CoachObservation,
): { href: string; ctaLabel: string } {
  const family = bottleneck.motifKey;
  if (bottleneck.transfer.recommendedPivotFormat === "trap_safe") {
    return {
      href: `/mistakes?mode=trap-safe&family=${family}`,
      ctaLabel: "Drill Trap vs. Safe →",
    };
  }
  if (
    bottleneck.transfer.recommendedPivotFormat === "quiet_eval" &&
    (observation.estimatedRating ?? 1500) >= 1600
  ) {
    return {
      href: "/learn?tab=calc&mode=quiet",
      ctaLabel: "Open Quiet Moves Lab →",
    };
  }
  if (
    bottleneck.transfer.recommendedPivotFormat === "threat_lab" ||
    family === "missed_opponent_threat" ||
    family === "hanging_material"
  ) {
    return {
      href: `/mistakes?mode=threat-lab&family=${family}`,
      ctaLabel: "Launch Threat Lab →",
    };
  }
  if (family === "endgame_technique") {
    return {
      href: "/learn?tab=endgame",
      ctaLabel: "Open Endgame Lab →",
    };
  }
  if (family === "opening_time_loss") {
    return {
      href: "/openings?mode=drill",
      ctaLabel: "Drill Opening Gate →",
    };
  }
  return {
    href: `/mistakes?mode=adaptive&family=${family}`,
    ctaLabel: "Start Adaptive 1:3 Ramp →",
  };
}

/**
 * Stage 3: Act — surface exactly 1 Primary Focus + at most 3 prioritized tasks,
 * strictly respecting rating-band gating (never suggesting Gate 0 for 1200+).
 */
export function actRecommendations(
  observation: CoachObservation,
  bottlenecks: readonly RankedBottleneck[],
): ReactCoachPlan {
  const botPersona = getMaiaBotPersona(observation.baseline.botTier);
  const rating = observation.estimatedRating ?? 1500;
  const top = bottlenecks[0] ?? null;

  let primaryFocus: CoachPrimaryFocus;
  if (top) {
    const route = buildDrillRouteForBottleneck(top, observation);
    primaryFocus = {
      title: `Close your ${top.label} gap`,
      motifKey: top.motifKey,
      motifLabel: top.label,
      gapScore: top.gapScore,
      reason: `${top.sharePct}% of errors · Motif Elo ${top.motifElo} vs. ${top.tierTargetElo} tier target (gap ${top.gapScore}). ${top.microFix}`,
      stage: top.masteryStage,
      transferBadge: top.transfer.badgeLabel,
      ctaLabel: route.ctaLabel,
      ctaHref: route.href,
      botLabel: botPersona.label,
    };
  } else if (observation.dueOpeningsCount > 0 && observation.weakestOpening) {
    primaryFocus = {
      title: `Review ${observation.weakestOpening.eco} ${observation.weakestOpening.name}`,
      motifKey: "opening_time_loss",
      motifLabel: "Opening Repertoire",
      gapScore: Math.max(80, (100 - observation.weakestOpening.masteryPct) * 3),
      reason: `${observation.dueOpeningsCount} opening gate${observation.dueOpeningsCount === 1 ? "" : "s"} due for SM-2 review (${observation.weakestOpening.scoreLabel}).`,
      stage: "Review",
      transferBadge: "SM-2 Due",
      ctaLabel: "Drill Due Openings →",
      ctaHref: "/openings?mode=drill",
      botLabel: botPersona.label,
    };
  } else if (rating < 1200) {
    primaryFocus = {
      title: "Build core tactical safety (Gate 0)",
      motifKey: "hanging_material",
      motifLabel: "Foundation",
      gapScore: 150,
      reason:
        "Complete the 5-step interactive Gate 0 Socratic track to eliminate hanging pieces before timed play.",
      stage: "New",
      transferBadge: "Tier <1200",
      ctaLabel: "Open Gate 0 Track →",
      ctaHref: "/learn?tab=gate0",
      botLabel: botPersona.label,
    };
  } else {
    primaryFocus = {
      title: "Calibrate Endgame & Quiet Calculation",
      motifKey: "endgame_technique",
      motifLabel: "Conversion",
      gapScore: 100,
      reason:
        "Zero urgent blunder spikes queued. Sharpen theoretical conversions or sync recent games to calibrate your Blunder DNA.",
      stage: "New",
      transferBadge: "Baseline",
      ctaLabel: "Open Endgame Lab →",
      ctaHref: "/learn?tab=endgame",
      botLabel: botPersona.label,
    };
  }

  const candidates: Omit<CoachTaskItem, "priority">[] = [];

  if (observation.dueMistakesCount > 0) {
    candidates.push({
      id: "task-due-mistakes",
      title: `Clear ${observation.dueMistakesCount} due mistake${observation.dueMistakesCount === 1 ? "" : "s"}`,
      subtitle: top
        ? `Prioritize ${top.label} positions first`
        : "Personal game & study queue",
      badge: "Queue",
      href: top ? `/mistakes?family=${top.motifKey}` : "/mistakes",
      motifKey: top?.motifKey,
    });
  }

  if (top && top.motifKey !== "opening_time_loss") {
    candidates.push({
      id: "task-trap-safe",
      title: "Two-Choice Trap vs. Safe",
      subtitle: "Mobile micro-drill with 1-tap refutation replay",
      badge: "Micro-Drill",
      href: "/mistakes?mode=trap-safe",
      motifKey: top.motifKey,
    });
  }

  if (rating >= 1600) {
    candidates.push({
      id: "task-quiet-eval",
      title: "Quiet Moves & Eval Drill",
      subtitle: `Tier ${observation.baseline.label}: filter non-forcing candidates & judge +/=/-`,
      badge: "1600+",
      href: "/learn?tab=calc&mode=quiet",
      motifKey: "calculation_collapse",
    });
  }

  if (observation.dueOpeningsCount > 0) {
    candidates.push({
      id: "task-openings-sm2",
      title: `Drill ${observation.dueOpeningsCount} due opening gate${observation.dueOpeningsCount === 1 ? "" : "s"}`,
      subtitle: observation.weakestOpening
        ? `Start with ${observation.weakestOpening.eco} ${observation.weakestOpening.name}`
        : "SM-2 spaced repetition",
      badge: "SM-2",
      href: "/openings?mode=drill",
      motifKey: "opening_time_loss",
    });
  }

  if (bottlenecks.length > 1) {
    const second = bottlenecks[1];
    candidates.push({
      id: `task-second-${second.motifKey}`,
      title: `Secondary focus: ${second.label}`,
      subtitle: `Gap score ${second.gapScore} · Motif Elo ${second.motifElo}`,
      badge: "Gap #2",
      href: `/mistakes?mode=adaptive&family=${second.motifKey}`,
      motifKey: second.motifKey,
    });
  }

  candidates.push({
    id: "task-sparring",
    title: `Player vs. ${botPersona.label}`,
    subtitle: "Convert weak positions, then click Review Full Game",
    badge: "Bot",
    href: `/openings?mode=spar&elo=${botPersona.elo}`,
  });

  // Deduplicate by id and href, cap strictly at 3
  const seenHref = new Set<string>();
  const picked: CoachTaskItem[] = [];
  for (const c of candidates) {
    if (seenHref.has(c.href)) continue;
    seenHref.add(c.href);
    picked.push({
      ...c,
      priority: (picked.length + 1) as 1 | 2 | 3,
    });
    if (picked.length >= 3) break;
  }

  const suppressedClutterCount = Math.max(0, bottlenecks.length - 1);

  return {
    stageTrace: ["Observe", "Reason", "Act", "Adapt"],
    primaryFocus,
    tasks: picked,
    suppressedClutterCount,
  };
}

/**
 * Stage 4: Adapt — update SM-2 mastery interval (`New -> Learning -> Review -> Mastered`),
 * adjust Motif Elo (`+45 / -35`), and stamp transfer-window baseline for the next 10–15 games.
 */
export function adaptCoachState(input: {
  motifKey: string;
  outcome: "success" | "retry";
  accuracyPct?: number;
  format?: MotifBaselineRecord["lastFormat"];
  mistakes?: readonly MistakePuzzleItem[];
  syncedGames?: readonly SyncedLichessGame[];
  nowMs?: number;
  storageOverride?: Storage;
}): {
  store: ReactCoachStore;
  sm2: Sm2State;
  stage: MasteryStage;
  motifElo: MotifEloState;
} {
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const storage = input.storageOverride;
  const store = loadReactCoachStore(storage);

  const prevSm2 = store.motifSm2[input.motifKey] ?? createDefaultSm2State(nowIso);
  const accuracy =
    typeof input.accuracyPct === "number"
      ? input.accuracyPct
      : input.outcome === "success"
        ? 95
        : 40;
  const review = computeSm2Review(prevSm2, accuracy, { nowMs });

  let motifElo: MotifEloState;
  if (storage) {
    const rawMap = storage.getItem("vyuham_motif_elo_v1");
    const parsedMap = rawMap ? (JSON.parse(rawMap) as Record<string, MotifEloState>) : {};
    motifElo = applyAdaptiveEloResult(parsedMap[input.motifKey], input.outcome, nowIso);
    storage.setItem(
      "vyuham_motif_elo_v1",
      JSON.stringify({ ...parsedMap, [input.motifKey]: motifElo }),
    );
  } else {
    const updatedMap = saveMotifEloUpdate(input.motifKey, input.outcome);
    motifElo = updatedMap[input.motifKey];
  }

  const prevBaseline = store.transferBaselines[input.motifKey];
  const gamesCount = Math.max(1, input.syncedGames?.length ?? 1);
  const motifErrors = (input.mistakes ?? []).filter((m) => {
    const cls = classifyMistakeItem(m);
    return cls.mistakeFamily === input.motifKey || m.tacticalMotif === input.motifKey;
  }).length;
  const nextBaseline: MotifBaselineRecord = prevBaseline
    ? {
        ...prevBaseline,
        drillCount: prevBaseline.drillCount + 1,
        lastFormat: input.format ?? prevBaseline.lastFormat,
      }
    : {
        motifKey: input.motifKey,
        startedAtMs: nowMs,
        baselineBlunderRate: motifErrors / gamesCount,
        baselineGameCount: input.syncedGames?.length ?? 0,
        drillCount: 1,
        pivotCount: 0,
        lastFormat: input.format ?? "queue",
      };

  const stage = deriveMasteryStage(review.next);
  const nextStore: ReactCoachStore = {
    ...store,
    motifSm2: {
      ...store.motifSm2,
      [input.motifKey]: review.next,
    },
    transferBaselines: {
      ...store.transferBaselines,
      [input.motifKey]: nextBaseline,
    },
    lastAdaptedAt: nowIso,
    lastActionNote: `${MISTAKE_FAMILY_LABELS[input.motifKey as MistakeFamily] ?? input.motifKey}: ${
      input.outcome === "success" ? "+45" : "-35"
    } Elo -> ${motifElo.rating} · Stage ${stage} (next ${review.next.intervalDays}d)`,
  };

  saveReactCoachStore(nextStore, storage);
  return { store: nextStore, sm2: review.next, stage, motifElo };
}

/** Run the complete Observe -> Reason -> Act pipeline deterministically. */
export function runDeterministicReactCoach(input: {
  estimatedRating: number | null;
  mistakes: readonly MistakePuzzleItem[];
  syncedGames?: readonly SyncedLichessGame[];
  openings?: readonly OpeningMasteryNode[];
  motifEloMap?: Record<string, MotifEloState>;
  coachStore?: ReactCoachStore;
  nowMs?: number;
}): ReactCoachResult {
  const store = input.coachStore ?? loadReactCoachStore();
  const motifEloMap = input.motifEloMap ?? loadMotifEloMap();
  const nowMs = input.nowMs ?? Date.now();
  const syncedGames = input.syncedGames ?? [];

  const observation = observePlayerState({
    estimatedRating: input.estimatedRating,
    mistakes: input.mistakes,
    syncedGames,
    openings: input.openings,
    motifEloMap,
    coachStore: store,
    nowMs,
  });

  const bottlenecks = reasonBottlenecks(
    observation,
    input.mistakes,
    syncedGames,
    store,
    nowMs,
  );

  const plan = actRecommendations(observation, bottlenecks);

  return { observation, bottlenecks, plan, store };
}
