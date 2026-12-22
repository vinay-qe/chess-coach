import { Chess, DEFAULT_POSITION } from "chess.js";

export const GATE_PLY_LIMITS = {
  1: 10,
  2: 16,
  3: 24,
} as const;

export const GOLD_MASTERY_THRESHOLD = 85;
export const MIN_CONFIGURED_OPENINGS = 2;
export const MAX_CONFIGURED_OPENINGS = 4;
export const IMPACT_GATE_CP_LOSS_THRESHOLD = 100;
export const SOUND_CREATIVE_CP_LOSS_MAX = 50;

export interface ProgressiveGateState {
  activeGate: 1 | 2 | 3;
  unlockedGates: Array<1 | 2 | 3>;
  activePlyCap: number;
  gate1Pct: number;
  gate2Pct: number;
  gate3Pct: number;
  hasGate2Theory: boolean;
  hasGate3Theory: boolean;
  nextUnlockRequirement?: string;
}

export type DeviationImpactReason =
  | "cosmetic_transposition"
  | "sound_creative_plan"
  | "minor_inaccuracy"
  | "cp_loss_threshold"
  | "tactical_refutation"
  | "unverified_deviation";

export interface DeviationImpactVerdict {
  flagged: boolean;
  reason: DeviationImpactReason;
  cpLoss: number | null;
  tacticalRefutation: boolean;
  severity: "inaccuracy" | "mistake" | "blunder";
}

const EVAL_TAG_RE = /\[%eval\s+(#?[+-]?\d+(?:\.\d+)?)\]/;

export function getOpeningFamilyKey(
  eco: string,
  color: "white" | "black",
): string {
  return `${eco.trim().toUpperCase()}::${color}`;
}

export function selectActiveRepertoireNodes<
  T extends {
    id: string;
    eco: string;
    color: "white" | "black";
    canonicalSource?: string;
    verifiedCleanGames?: number;
    playedGamesInEco?: number;
    sourceGames?: number;
    isWarmupSaved?: boolean;
  },
>(
  candidates: T[],
  configuredKeys: string[],
  maxOpenings = MAX_CONFIGURED_OPENINGS,
): { active: T[]; available: T[]; activeKeys: string[] } {
  const cap = Math.max(1, Math.min(MAX_CONFIGURED_OPENINGS, maxOpenings));
  const warmups = candidates.filter(
    (c) => c.isWarmupSaved || c.canonicalSource === "warmup",
  );
  const available = candidates.filter(
    (c) => !c.isWarmupSaved && c.canonicalSource !== "warmup",
  );

  // Deduplicate family keys in priority order (Study first, then verified/played volume)
  const sortedAvailable = [...available].sort((a, b) => {
    const aStudy = a.canonicalSource === "study" ? 0 : 1;
    const bStudy = b.canonicalSource === "study" ? 0 : 1;
    if (aStudy !== bStudy) return aStudy - bStudy;
    const aVer = a.verifiedCleanGames ?? 0;
    const bVer = b.verifiedCleanGames ?? 0;
    if (bVer !== aVer) return bVer - aVer;
    const aPlayed = a.playedGamesInEco ?? a.sourceGames ?? 0;
    const bPlayed = b.playedGamesInEco ?? b.sourceGames ?? 0;
    return bPlayed - aPlayed || a.eco.localeCompare(b.eco);
  });

  const chosenKeys: string[] = [];
  const normalizedConfigured = configuredKeys
    .map((k) => k.trim())
    .filter(Boolean);

  if (normalizedConfigured.length > 0) {
    const availableKeys = new Set(
      sortedAvailable.map((c) => getOpeningFamilyKey(c.eco, c.color)),
    );
    const availableIds = new Set(sortedAvailable.map((c) => c.id));
    for (const raw of normalizedConfigured) {
      const upper = raw.toUpperCase();
      if (availableKeys.has(upper.replace(/::(WHITE|BLACK)$/, (m) => m.toLowerCase()))) {
        const canonicalKey = upper.replace(/::(WHITE|BLACK)$/, (m) => m.toLowerCase());
        if (!chosenKeys.includes(canonicalKey)) chosenKeys.push(canonicalKey);
      } else if (availableIds.has(raw)) {
        const found = sortedAvailable.find((c) => c.id === raw);
        if (found) {
          const fk = getOpeningFamilyKey(found.eco, found.color);
          if (!chosenKeys.includes(fk)) chosenKeys.push(fk);
        }
      }
      if (chosenKeys.length >= cap) break;
    }
  }

  // Default auto-selection: pick up to `cap` openings, balancing White and Black when both exist
  if (chosenKeys.length === 0 && sortedAvailable.length > 0) {
    const whiteFirst = sortedAvailable.filter((c) => c.color === "white");
    const blackFirst = sortedAvailable.filter((c) => c.color === "black");
    const interleaved: T[] = [];
    const maxLen = Math.max(whiteFirst.length, blackFirst.length);
    for (let i = 0; i < maxLen; i++) {
      if (whiteFirst[i]) interleaved.push(whiteFirst[i]);
      if (blackFirst[i]) interleaved.push(blackFirst[i]);
    }
    for (const item of interleaved) {
      const fk = getOpeningFamilyKey(item.eco, item.color);
      if (!chosenKeys.includes(fk)) chosenKeys.push(fk);
      if (chosenKeys.length >= cap) break;
    }
  }

  const chosenSet = new Set(chosenKeys);
  const filteredCanonical = sortedAvailable.filter((c) =>
    chosenSet.has(getOpeningFamilyKey(c.eco, c.color)),
  );
  // Keep at most `cap` primary canonical entries when filtering to the 2-4 focus openings
  const seenFamily = new Set<string>();
  const activeCanonical: T[] = [];
  for (const c of filteredCanonical) {
    const fk = getOpeningFamilyKey(c.eco, c.color);
    if (seenFamily.has(fk)) continue;
    seenFamily.add(fk);
    activeCanonical.push(c);
    if (activeCanonical.length >= cap) break;
  }

  return {
    active: [...activeCanonical, ...warmups],
    available: sortedAvailable,
    activeKeys: chosenKeys,
  };
}

export function computeProgressiveGateState(
  totalPlies: number,
  progress: { gate1Pct: number; gate2Pct: number; gate3Pct: number },
): ProgressiveGateState {
  const g1 = Math.max(0, Math.min(100, Math.round(progress.gate1Pct || 0)));
  const g2 = Math.max(0, Math.min(100, Math.round(progress.gate2Pct || 0)));
  const g3 = Math.max(0, Math.min(100, Math.round(progress.gate3Pct || 0)));

  const hasGate2Theory = totalPlies > GATE_PLY_LIMITS[1];
  const hasGate3Theory = totalPlies > GATE_PLY_LIMITS[2];

  const unlockedGates: Array<1 | 2 | 3> = [1];
  if (g1 >= GOLD_MASTERY_THRESHOLD) {
    unlockedGates.push(2);
    if (g2 >= GOLD_MASTERY_THRESHOLD) {
      unlockedGates.push(3);
    }
  }

  let activeGate: 1 | 2 | 3 = 1;
  if (unlockedGates.includes(3) && hasGate3Theory) {
    activeGate = 3;
  } else if (unlockedGates.includes(2) && hasGate2Theory) {
    activeGate = 2;
  }

  let nextUnlockRequirement: string | undefined;
  if (activeGate === 1 && hasGate2Theory && !unlockedGates.includes(2)) {
    nextUnlockRequirement = `Reach ≥${GOLD_MASTERY_THRESHOLD}% Tournament Gold on Gate 1 to unlock Gate 2 (Variations).`;
  } else if (activeGate === 2 && hasGate3Theory && !unlockedGates.includes(3)) {
    nextUnlockRequirement = `Reach ≥${GOLD_MASTERY_THRESHOLD}% Tournament Gold on Gate 2 to unlock Gate 3+ (Deep Theory).`;
  }

  return {
    activeGate,
    unlockedGates,
    activePlyCap: GATE_PLY_LIMITS[activeGate],
    gate1Pct: g1,
    gate2Pct: g2,
    gate3Pct: g3,
    hasGate2Theory,
    hasGate3Theory,
    nextUnlockRequirement,
  };
}

export function slicePgnToGatePlies(pgn: string, gate: 1 | 2 | 3): string {
  const cap = GATE_PLY_LIMITS[gate];
  try {
    const parsed = new Chess();
    parsed.loadPgn(pgn);
    const startFen = parsed.getHeaders().FEN || DEFAULT_POSITION;
    const moves = parsed.history({ verbose: true });
    if (moves.length <= cap) return pgn;

    const replay = new Chess(startFen);
    for (let i = 0; i < cap && i < moves.length; i++) {
      replay.move({
        from: moves[i].from,
        to: moves[i].to,
        promotion: moves[i].promotion,
      });
    }
    return replay.pgn();
  } catch {
    return pgn;
  }
}

export function parseEmbeddedPgnEval(comment?: string | null): {
  cpWhite: number | null;
  mateWhite: number | null;
} {
  if (!comment) return { cpWhite: null, mateWhite: null };
  const match = comment.match(EVAL_TAG_RE);
  if (!match) return { cpWhite: null, mateWhite: null };
  const raw = match[1].trim();
  if (raw.startsWith("#")) {
    const mateVal = Number.parseInt(raw.slice(1), 10);
    return {
      cpWhite: null,
      mateWhite: Number.isFinite(mateVal) ? mateVal : null,
    };
  }
  const num = Number.parseFloat(raw);
  return {
    cpWhite: Number.isFinite(num) ? Math.round(num * 100) : null,
    mateWhite: null,
  };
}

export function computePlayerCpLossFromScores(
  before: { cp?: number | null; mate?: number | null },
  after: { cp?: number | null; mate?: number | null },
  sideToMove: "white" | "black",
): { cpLoss: number | null; tacticalRefutation: boolean } {
  const sign = sideToMove === "white" ? 1 : -1;

  if (typeof after.mate === "number") {
    const playerMateAfter = after.mate * sign;
    if (playerMateAfter < 0) {
      const hadMateAgainst =
        typeof before.mate === "number" && before.mate * sign < 0;
      return {
        cpLoss: hadMateAgainst ? null : 900,
        tacticalRefutation: true,
      };
    }
  }

  if (typeof before.cp === "number" && typeof after.cp === "number") {
    const drop = before.cp * sign - after.cp * sign;
    return {
      cpLoss: Math.max(0, Math.round(drop)),
      tacticalRefutation: false,
    };
  }

  return { cpLoss: null, tacticalRefutation: false };
}

export function evaluateDeviationImpact(params: {
  cpLoss: number | null;
  tacticalRefutation?: boolean;
  isTransposition?: boolean;
  requireEngineConfirmation?: boolean;
}): DeviationImpactVerdict {
  const {
    cpLoss,
    tacticalRefutation = false,
    isTransposition = false,
    requireEngineConfirmation = false,
  } = params;

  if (isTransposition) {
    return {
      flagged: false,
      reason: "cosmetic_transposition",
      cpLoss,
      tacticalRefutation: false,
      severity: "inaccuracy",
    };
  }

  if (tacticalRefutation) {
    return {
      flagged: true,
      reason: "tactical_refutation",
      cpLoss,
      tacticalRefutation: true,
      severity: "blunder",
    };
  }

  if (cpLoss !== null) {
    if (cpLoss >= IMPACT_GATE_CP_LOSS_THRESHOLD) {
      return {
        flagged: true,
        reason: "cp_loss_threshold",
        cpLoss,
        tacticalRefutation: false,
        severity: cpLoss >= 200 ? "blunder" : "mistake",
      };
    }
    return {
      flagged: false,
      reason:
        cpLoss < SOUND_CREATIVE_CP_LOSS_MAX
          ? "sound_creative_plan"
          : "minor_inaccuracy",
      cpLoss,
      tacticalRefutation: false,
      severity: "inaccuracy",
    };
  }

  if (requireEngineConfirmation) {
    return {
      flagged: false,
      reason: "unverified_deviation",
      cpLoss: null,
      tacticalRefutation: false,
      severity: "mistake",
    };
  }

  return {
    flagged: true,
    reason: "unverified_deviation",
    cpLoss: null,
    tacticalRefutation: false,
    severity: "mistake",
  };
}

export type GateStatus = "mastered" | "active" | "unlocked" | "locked";

export interface GateTabState {
  gate: 1 | 2 | 3;
  label: string;
  /** Plain label used in tooltips/headers, e.g. "Gate 1 · Mainline (1–10)". */
  longLabel: string;
  status: GateStatus;
  pct: number;
  /** Explicit, user-facing reason when `status === "locked"`. */
  lockReason?: string;
}

export interface DerivedGateState {
  /** Highest unlocked gate that is not yet mastered (or the last gate when all are mastered). */
  activeGate: 1 | 2 | 3;
  unlockedGates: Array<1 | 2 | 3>;
  /** Badge text — single source of truth for list badges AND the drill panel header. */
  badge: string;
  isGold: boolean;
  /** Only gates that exist for this line's length (Gate 1 always). */
  tabs: GateTabState[];
  /** Lock reason for the next gate, if any. */
  nextLockReason?: string;
  progress: ProgressiveGateState;
}

export interface GateDerivableNode {
  gateProgress?: ProgressiveGateState | null;
  totalPlies?: number;
  drilledCount?: number;
  correctCount?: number;
}

const GATE_LABELS: Record<1 | 2 | 3, { short: string; long: string }> = {
  1: { short: "G1 Mainline", long: "Gate 1 · Mainline (1–10)" },
  2: { short: "G2 Variations", long: "Gate 2 · Variations (11–16)" },
  3: { short: "G3+ Deep", long: "Gate 3+ · Deep" },
};

function lockReasonFor(
  gate: 2 | 3,
  prevPct: number,
  node: GateDerivableNode,
): string {
  const prev = gate - 1;
  const gap = GOLD_MASTERY_THRESHOLD - prevPct;
  const drilled = node.drilledCount ?? 0;
  if (drilled === 0) {
    return `Complete a Gate ${prev} drill and reach ${GOLD_MASTERY_THRESHOLD}% accuracy to unlock Gate ${gate}.`;
  }
  return `Reach ${GOLD_MASTERY_THRESHOLD}% accuracy on Gate ${prev} (best ${prevPct}%, ${gap}% to go) — complete 1 more pass.`;
}

/**
 * Single source of truth for gate state. The list badge, the gate tabs and the
 * active drill panel must all read from this helper so they cannot disagree.
 */
export function deriveGateState(node: GateDerivableNode): DerivedGateState {
  const progress =
    node.gateProgress ??
    computeProgressiveGateState(node.totalPlies ?? 0, {
      gate1Pct: 0,
      gate2Pct: 0,
      gate3Pct: 0,
    });
  const pcts: Record<1 | 2 | 3, number> = {
    1: progress.gate1Pct,
    2: progress.gate2Pct,
    3: progress.gate3Pct,
  };
  const exists: Record<1 | 2 | 3, boolean> = {
    1: true,
    2: progress.hasGate2Theory,
    3: progress.hasGate3Theory,
  };

  const tabs: GateTabState[] = [];
  for (const g of [1, 2, 3] as const) {
    if (!exists[g]) continue;
    const unlocked = progress.unlockedGates.includes(g);
    const mastered = unlocked && pcts[g] >= GOLD_MASTERY_THRESHOLD;
    const status: GateStatus = !unlocked
      ? "locked"
      : g === progress.activeGate && !mastered
        ? "active"
        : mastered
          ? "mastered"
          : "unlocked";
    tabs.push({
      gate: g,
      label: GATE_LABELS[g].short,
      longLabel: GATE_LABELS[g].long,
      status,
      pct: pcts[g],
      lockReason:
        status === "locked"
          ? lockReasonFor(g as 2 | 3, pcts[(g - 1) as 1 | 2], node)
          : undefined,
    });
  }

  const allMastered = tabs.every((t) => t.status === "mastered");
  const activeGate = progress.activeGate;
  const badge = allMastered ? "Tournament Gold" : GATE_LABELS[activeGate].short;
  const nextLocked = tabs.find((t) => t.status === "locked");

  return {
    activeGate,
    unlockedGates: progress.unlockedGates,
    badge,
    isGold: allMastered,
    tabs,
    nextLockReason: nextLocked?.lockReason,
    progress,
  };
}

/**
 * Resolve the node + gate to show when `/openings?node=<id>` mounts or switches.
 * Never defaults to Gate 1 blindly: it uses the node's derived active gate.
 */
export function hydrateGateForNode<
  N extends GateDerivableNode & { id: string; locked?: boolean },
>(
  list: N[],
  requestedId: string | null,
): { node: N; gate: 1 | 2 | 3 } | null {
  const node =
    list.find((n) => n.id === requestedId && !n.locked) ??
    list.find((n) => !n.locked) ??
    list[0];
  if (!node) return null;
  return { node, gate: deriveGateState(node).activeGate };
}
