export type OpeningsViewMode = "tree" | "pinned" | "drill" | "spar";

const WARMUP_ONLY_PARAMS = [
  "eco",
  "moves",
  "color",
  "name",
  "opponent",
  "warmup",
] as const;

/**
 * Builds the next `/openings` URL when switching openings while preserving the
 * active workspace mode (`mode=drill`, `mode=spar`, `tab=pinned`) and dropping
 * one-shot warm-up parameters.
 */
export function buildOpeningSelectionUrl(
  currentSearch: string,
  nodeId: string,
  viewMode?: OpeningsViewMode,
): string {
  const raw = currentSearch.startsWith("?")
    ? currentSearch.slice(1)
    : currentSearch;
  const params = new URLSearchParams(raw);

  for (const key of WARMUP_ONLY_PARAMS) {
    params.delete(key);
  }

  if (viewMode === "drill") {
    params.set("mode", "drill");
    params.delete("tab");
  } else if (viewMode === "spar") {
    params.set("mode", "spar");
    params.delete("tab");
  } else if (viewMode === "pinned") {
    params.set("tab", "pinned");
    params.delete("mode");
  } else if (viewMode === "tree") {
    params.delete("mode");
    params.delete("tab");
  }

  params.set("node", nodeId);
  return `/openings?${params.toString()}`;
}

export const GOLD_ACCURACY_THRESHOLD = 85;
const MS_PER_DAY = 86_400_000;

export interface MemoryDrillNodeLike {
  locked: boolean;
  isDue: boolean;
  dueAt: string;
  drilledCount: number;
  masteryPct: number;
  gate?: 1 | 2 | 3;
  gateProgress?: {
    gate1Pct: number;
    unlockedGates?: Array<1 | 2 | 3>;
  };
  verifiedCleanGames?: number;
}

export type OpeningDrillStatusKind =
  | "unstarted"
  | "remediation_accuracy"
  | "remediation_clean_game"
  | "due"
  | "scheduled";

export interface OpeningDrillStatus {
  status: OpeningDrillStatusKind;
  eligible: boolean;
  inDueQueue: boolean;
  badgeLabel: string;
  shortLabel: string;
}

/** True when a line has cleared Gate 1 accuracy (>= 85%) or progressed past Gate 1. */
export function hasPassedGate1(
  node: Pick<MemoryDrillNodeLike, "masteryPct" | "gate" | "gateProgress">,
): boolean {
  const gate1Pct = node.gateProgress?.gate1Pct ?? node.masteryPct;
  return (
    gate1Pct >= GOLD_ACCURACY_THRESHOLD ||
    (node.gateProgress?.unlockedGates?.includes(2) ?? false) ||
    (node.gate ?? 1) >= 2
  );
}

/**
 * True when a line belongs in Memory Drills — SM-2: either Gate 1 is passed
 * or the line has been drilled at least once and is in active remediation.
 * Strictly excludes unstarted 0% lines.
 */
export function isMemoryDrillEligible(
  node: Pick<
    MemoryDrillNodeLike,
    "locked" | "drilledCount" | "masteryPct" | "gate" | "gateProgress"
  >,
): boolean {
  if (node.locked) return false;
  return (
    hasPassedGate1(node) || node.drilledCount > 0 || node.masteryPct > 0
  );
}

/** Single source of truth for SM-2 eligibility, due-queue membership, and status copy. */
export function getOpeningDrillStatus(
  node: MemoryDrillNodeLike,
  nowMs: number = Date.now(),
): OpeningDrillStatus {
  if (node.locked) {
    return {
      status: "unstarted",
      eligible: false,
      inDueQueue: false,
      badgeLabel: "Locked",
      shortLabel: "Locked",
    };
  }
  if (!isMemoryDrillEligible(node)) {
    return {
      status: "unstarted",
      eligible: false,
      inDueQueue: false,
      badgeLabel: "Unstarted",
      shortLabel: "Unstarted",
    };
  }
  if (!hasPassedGate1(node)) {
    return {
      status: "remediation_accuracy",
      eligible: true,
      inDueQueue: true,
      badgeLabel: "Needs 85% to clear G1",
      shortLabel: "Needs 85% to clear G1",
    };
  }
  if ((node.verifiedCleanGames ?? 0) < 1) {
    return {
      status: "remediation_clean_game",
      eligible: true,
      inDueQueue: true,
      badgeLabel: "G1 passed · Needs 1 clean game",
      shortLabel: "Needs 1 clean game",
    };
  }
  if (node.isDue) {
    return {
      status: "due",
      eligible: true,
      inDueQueue: true,
      badgeLabel: "Due now",
      shortLabel: "Due now",
    };
  }

  const dueMs = Date.parse(node.dueAt);
  let label = "Scheduled";
  if (Number.isFinite(dueMs) && dueMs > nowMs) {
    const diffMs = dueMs - nowMs;
    const hours = Math.ceil(diffMs / 3_600_000);
    if (hours < 24) {
      label = `Due in ${hours}h`;
    } else {
      const days = Math.max(1, Math.round(diffMs / MS_PER_DAY));
      label = `Due in ${days}d`;
    }
  }
  return {
    status: "scheduled",
    eligible: true,
    inDueQueue: false,
    badgeLabel: label,
    shortLabel: label,
  };
}

/** Filters repertoire lines strictly to openings eligible for SM-2 Memory Drills. */
export function filterEligibleSm2Nodes<T extends MemoryDrillNodeLike>(
  nodes: readonly T[],
): T[] {
  return nodes.filter((node) => isMemoryDrillEligible(node));
}

/** Filters repertoire lines strictly to eligible SM-2 items currently due or in Gate 1 remediation. */
export function filterDueSm2Nodes<T extends MemoryDrillNodeLike>(
  nodes: readonly T[],
): T[] {
  return nodes.filter((node) => getOpeningDrillStatus(node).inDueQueue);
}

/** Returns the earliest scheduled `dueAt` ISO timestamp across eligible non-due lines. */
export function findNextScheduledDueAt<T extends MemoryDrillNodeLike>(
  nodes: readonly T[],
): string | null {
  let bestIso: string | null = null;
  let bestMs = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    const status = getOpeningDrillStatus(node);
    if (!status.eligible || status.inDueQueue) continue;
    const ms = Date.parse(node.dueAt);
    if (!Number.isFinite(ms)) continue;
    if (ms < bestMs) {
      bestMs = ms;
      bestIso = node.dueAt;
    }
  }
  return bestIso;
}
