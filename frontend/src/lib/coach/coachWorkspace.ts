import type { CoachConsentRecord } from "../settings/accountSettings.ts";

export type CoachCanonicalConsentStatus = "active" | "pending" | "revoked";
export type CoachScope = "full" | "games_only";

export type CohortHeatmapKey =
  | "openingBlunders"
  | "middlegamePins"
  | "endgameKingActivity"
  | "calculationCutoffs"
  | "timePressure";

export type DrillFocusScope =
  | "gate1_remediation"
  | "adaptive_motif_ramp"
  | "endgame_drill";

export type DrillDueByTag =
  | "before_next_lesson"
  | "tournament_week"
  | "custom_date";

export interface CoachStudentRatings {
  fide: number | null;
  national: number | null;
  nationalLabel?: string;
  tpr: number | null;
}

export interface CoachStudentCompliance {
  weeklyDrillsCompleted: number;
  weeklyDrillsTarget: number;
  compliancePct: number | null;
  sm2RecallPct: number | null;
  lastActiveLabel: string;
  streakDays: number;
}

export interface CoachStudentWeakness {
  title: string;
  severity: "high" | "warning" | "info";
  description: string;
  shareLabel: string;
}

export interface CoachMistakeQueueSummary {
  totalDue: number;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
  solvedCount: number;
}

export interface CoachOpeningGateProgress {
  eco: string;
  name: string;
  color: "white" | "black";
  gate: number;
  masteryPct: number;
  cleanGames: number;
}

export interface CoachSyncedGameRow {
  id: string;
  date: string;
  opponent: string;
  result: string;
  eco?: string;
  opening?: string;
  source?: string;
}

export type CoachHeatmapScores = Record<CohortHeatmapKey, number>;

export interface CoachRosterStudent {
  id: string;
  name: string;
  email?: string;
  consentStatus: CoachCanonicalConsentStatus | "approved";
  consentScope: CoachScope;
  ratings: CoachStudentRatings | null;
  otbGamesCount: number;
  onlineGamesCount: number;
  compliance: CoachStudentCompliance | null;
  heatmap: CoachHeatmapScores | null;
  weaknesses: CoachStudentWeakness[];
  mistakeQueueSummary: CoachMistakeQueueSummary | null;
  openingGates: CoachOpeningGateProgress[];
  recentGames: CoachSyncedGameRow[];
}

export interface SanitizedCoachStudent extends Omit<CoachRosterStudent, "consentStatus"> {
  consentStatus: CoachCanonicalConsentStatus;
  dataHidden: boolean;
  scopeRestricted: boolean;
  hiddenReason: string | null;
}

export interface CohortHeatmapColumn {
  key: CohortHeatmapKey;
  label: string;
}

export interface CohortHeatmapRow {
  studentId: string;
  studentName: string;
  scores: CoachHeatmapScores;
}

export interface CoachDrillAssignment {
  id: string;
  studentId: string;
  studentName: string;
  targetMotif: string;
  focusScope: DrillFocusScope;
  volume: number;
  dueByTag: DrillDueByTag;
  customDueDate?: string | null;
  notifyStudent: boolean;
  status: "assigned" | "in_progress" | "completed";
  createdAt: string;
}

export const COACH_ROSTER_STORAGE_KEY = "vyuham_coach_roster_v1";
export const COACH_ASSIGNMENTS_STORAGE_KEY = "vyuham_coach_assignments_v1";

export const COHORT_HEATMAP_COLUMNS: readonly CohortHeatmapColumn[] = [
  { key: "openingBlunders", label: "Opening Blunders" },
  { key: "middlegamePins", label: "Middlegame Pins" },
  { key: "endgameKingActivity", label: "Endgame King Activity" },
  { key: "calculationCutoffs", label: "Calculation Cutoffs" },
  { key: "timePressure", label: "Time Pressure" },
] as const;

const HEATMAP_COLUMN_LABEL_SET = new Set(
  COHORT_HEATMAP_COLUMNS.map((c) => c.label.toLowerCase()),
);

export const DRILL_FOCUS_SCOPES: readonly {
  id: DrillFocusScope;
  label: string;
}[] = [
  { id: "gate1_remediation", label: "Gate 1 Remediation" },
  { id: "adaptive_motif_ramp", label: "Adaptive Motif Ramp" },
  { id: "endgame_drill", label: "Endgame Drill" },
] as const;

export const DRILL_DUE_BY_TAGS: readonly {
  id: DrillDueByTag;
  label: string;
}[] = [
  { id: "before_next_lesson", label: "Before Next Lesson" },
  { id: "tournament_week", label: "Tournament Week" },
  { id: "custom_date", label: "Custom Date" },
] as const;

export const DRILL_TARGET_MOTIFS: readonly string[] = [
  "Pins & Deflection Drills",
  "Calculation Cutoff & Candidate Scan",
  "Hanging Pieces & Undefended Checks",
  "Endgame King Activity & Opposition",
  "Opening Trap Refutations",
] as const;

export const DRILL_VOLUME_OPTIONS: readonly number[] = [4, 6, 8, 12] as const;

export interface DrillQuickPreset {
  id: string;
  label: string;
  targetMotif: string;
  focusScope: DrillFocusScope;
  volume: number;
  dueByTag: DrillDueByTag;
}

export const DRILL_QUICK_PRESETS: readonly DrillQuickPreset[] = [
  {
    id: "tactical-ramp",
    label: "Tactical Ramp",
    targetMotif: "Pins & Deflection Drills",
    focusScope: "adaptive_motif_ramp",
    volume: 6,
    dueByTag: "before_next_lesson",
  },
  {
    id: "endgame-focus",
    label: "Endgame Focus",
    targetMotif: "Endgame King Activity & Opposition",
    focusScope: "endgame_drill",
    volume: 4,
    dueByTag: "before_next_lesson",
  },
  {
    id: "opening-refresher",
    label: "Opening Refresher",
    targetMotif: "Opening Trap Refutations",
    focusScope: "gate1_remediation",
    volume: 6,
    dueByTag: "tournament_week",
  },
] as const;

export function normalizeConsentStatus(
  raw: string | null | undefined,
): CoachCanonicalConsentStatus {
  const lowered = (raw ?? "").trim().toLowerCase();
  if (lowered === "active" || lowered === "approved") return "active";
  if (lowered === "revoked") return "revoked";
  return "pending";
}

export function formatConsentBadgeLabel(
  status: CoachCanonicalConsentStatus | "approved",
): "Active" | "Pending" | "Revoked" {
  const normalized = normalizeConsentStatus(status);
  if (normalized === "active") return "Active";
  if (normalized === "revoked") return "Revoked";
  return "Pending";
}

export function getFocusScopeLabel(scope: DrillFocusScope): string {
  return DRILL_FOCUS_SCOPES.find((s) => s.id === scope)?.label ?? scope;
}

export function getDueByTagLabel(
  tag: DrillDueByTag,
  customDueDate?: string | null,
): string {
  if (tag === "custom_date" && customDueDate) return customDueDate;
  return DRILL_DUE_BY_TAGS.find((t) => t.id === tag)?.label ?? tag;
}

/**
 * Reconciles the coach roster against player-owned Coach Access & Consent records.
 * When a player marks this coach as revoked or pending in Settings, access is
 * overridden immediately even if the coach's roster still lists the student.
 */
export function reconcileRosterWithPlayerConsent(
  roster: CoachRosterStudent[],
  playerCoaches: CoachConsentRecord[],
  coachEmail?: string | null,
): CoachRosterStudent[] {
  const cleanCoachEmail = (coachEmail ?? "").trim().toLowerCase();
  if (!cleanCoachEmail || playerCoaches.length === 0) return roster;

  const matchingRecord = playerCoaches.find(
    (c) => c.email.trim().toLowerCase() === cleanCoachEmail,
  );
  if (!matchingRecord) return roster;

  const normalizedPlayerStatus = normalizeConsentStatus(matchingRecord.status);
  if (normalizedPlayerStatus === "active") return roster;

  return roster.map((student) => ({
    ...student,
    consentStatus: normalizedPlayerStatus,
    consentScope: matchingRecord.scope,
  }));
}

/**
 * Enforces strict player-owned consent masking before any student telemetry reaches Coach UI.
 */
export function sanitizeStudentForCoach(
  student: CoachRosterStudent,
): SanitizedCoachStudent {
  const status = normalizeConsentStatus(student.consentStatus);

  if (status !== "active") {
    return {
      id: student.id,
      name: student.name,
      email: student.email,
      consentStatus: status,
      consentScope: student.consentScope,
      dataHidden: true,
      scopeRestricted: false,
      hiddenReason:
        status === "revoked"
          ? "Consent revoked by student. Games, Mistake Queue, Blunder DNA, and compliance stats are hidden."
          : "Awaiting student approval in Coach Access & Consent settings.",
      ratings: null,
      otbGamesCount: 0,
      onlineGamesCount: 0,
      compliance: null,
      heatmap: null,
      weaknesses: [],
      mistakeQueueSummary: null,
      openingGates: [],
      recentGames: [],
    };
  }

  if (student.consentScope === "games_only") {
    return {
      id: student.id,
      name: student.name,
      email: student.email,
      consentStatus: status,
      consentScope: student.consentScope,
      dataHidden: false,
      scopeRestricted: true,
      hiddenReason:
        "Games Only consent active. Mistake Queue, Blunder DNA, and compliance stats are hidden.",
      ratings: student.ratings,
      otbGamesCount: student.otbGamesCount,
      onlineGamesCount: student.onlineGamesCount,
      compliance: null,
      heatmap: null,
      weaknesses: [],
      mistakeQueueSummary: null,
      openingGates: student.openingGates,
      recentGames: student.recentGames,
    };
  }

  return {
    ...student,
    consentStatus: status,
    dataHidden: false,
    scopeRestricted: false,
    hiddenReason: null,
  };
}

/**
 * Builds Cohort Error Heatmap rows containing strictly Active, Full-scope students,
 * deduplicated by studentId, with zero duplicate phase-label rows.
 */
export function buildCohortHeatmapRows(students: CoachRosterStudent[]): {
  columns: readonly CohortHeatmapColumn[];
  rows: CohortHeatmapRow[];
} {
  const seenIds = new Set<string>();
  const rows: CohortHeatmapRow[] = [];

  for (const raw of students) {
    const safe = sanitizeStudentForCoach(raw);
    if (safe.consentStatus !== "active" || safe.consentScope !== "full") continue;
    if (!safe.heatmap) continue;
    if (seenIds.has(safe.id)) continue;
    if (HEATMAP_COLUMN_LABEL_SET.has(safe.name.trim().toLowerCase())) continue;

    seenIds.add(safe.id);
    rows.push({
      studentId: safe.id,
      studentName: safe.name.trim(),
      scores: safe.heatmap,
    });
  }

  return {
    columns: COHORT_HEATMAP_COLUMNS,
    rows,
  };
}

export function canAssignDrillsToStudent(
  student: Pick<SanitizedCoachStudent, "consentStatus"> | null | undefined,
): { allowed: boolean; reason?: string } {
  if (!student || normalizeConsentStatus(student.consentStatus) !== "active") {
    return { allowed: false, reason: "Student consent required" };
  }
  return { allowed: true };
}

export function formatAssignmentConfirmation(
  assignment: Pick<CoachDrillAssignment, "volume" | "dueByTag" | "customDueDate" | "studentName">,
): string {
  const dueLabel = getDueByTagLabel(assignment.dueByTag, assignment.customDueDate);
  const noun = assignment.volume === 1 ? "drill" : "drills";
  return `Assigned ${assignment.volume} ${noun} to ${assignment.studentName} · Due: ${dueLabel}`;
}

export function buildPreLessonSummaryMarkdown(
  student: CoachRosterStudent,
  assignments: CoachDrillAssignment[] = [],
): string | null {
  const safe = sanitizeStudentForCoach(student);
  if (safe.consentStatus !== "active") return null;

  const lines: string[] = [
    `# Pre-Lesson Summary — ${safe.name}`,
    "",
    `- **Consent Status:** Active (${safe.consentScope === "full" ? "Full Access" : "Games Only"})`,
    `- **Synced Games:** ${safe.otbGamesCount} OTB · ${safe.onlineGamesCount} Online`,
  ];

  if (safe.ratings) {
    const ratingParts: string[] = [];
    if (safe.ratings.fide !== null) ratingParts.push(`FIDE ${safe.ratings.fide}`);
    if (safe.ratings.national !== null) {
      ratingParts.push(`${safe.ratings.nationalLabel ?? "National"} ${safe.ratings.national}`);
    }
    if (safe.ratings.tpr !== null) ratingParts.push(`TPR ${safe.ratings.tpr}`);
    if (ratingParts.length > 0) {
      lines.push(`- **Ratings:** ${ratingParts.join(" · ")}`);
    }
  }

  if (safe.mistakeQueueSummary) {
    const mq = safe.mistakeQueueSummary;
    lines.push(
      "",
      "## Mistake Queue Counts",
      `- **Due:** ${mq.totalDue}`,
      `- **Blunders:** ${mq.blunders} · **Mistakes:** ${mq.mistakes} · **Inaccuracies:** ${mq.inaccuracies}`,
      `- **Solved:** ${mq.solvedCount}`,
    );
  }

  lines.push("", "## Opening Gate Progress");
  if (safe.openingGates.length > 0) {
    for (const g of safe.openingGates) {
      lines.push(
        `- **${g.eco} ${g.name}** (${g.color === "white" ? "White" : "Black"}) — Gate ${g.gate}, ${g.masteryPct}%, ${g.cleanGames} clean games`,
      );
    }
  } else {
    lines.push("- No synced opening gate records yet.");
  }

  lines.push("", "## Recent Synced Games");
  if (safe.recentGames.length > 0) {
    for (const game of safe.recentGames) {
      const ecoPart = game.eco ? ` · ${game.eco}` : "";
      const opPart = game.opening ? ` ${game.opening}` : "";
      lines.push(`- ${game.date}: vs. ${game.opponent} (${game.result})${ecoPart}${opPart}`);
    }
  } else {
    lines.push("- No synced games recorded yet.");
  }

  const studentAssignments = assignments.filter((a) => a.studentId === safe.id);
  if (studentAssignments.length > 0) {
    lines.push("", "## Assigned Drill Queues");
    for (const a of studentAssignments) {
      lines.push(
        `- ${a.volume} drills · ${a.targetMotif} (${getFocusScopeLabel(a.focusScope)}) — Due: ${getDueByTagLabel(a.dueByTag, a.customDueDate)}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

export function buildCoachConsentInviteUrl(params: {
  origin: string;
  coachName: string;
  coachEmail: string;
  coachId?: string | null;
}): string {
  const base = params.origin.replace(/\/+$/, "");
  const query = new URLSearchParams({
    tab: "coach",
    inviteCoach: params.coachName.trim() || "Coach",
    inviteEmail: params.coachEmail.trim(),
  });
  const cleanCoachId = params.coachId?.trim();
  if (cleanCoachId) {
    query.set("coachId", cleanCoachId);
  }
  return `${base}/settings?${query.toString()}`;
}

export function buildCoachConsentMailtoUrl(params: {
  studentEmail?: string | null;
  coachName: string;
  inviteUrl: string;
}): string {
  const recipient = (params.studentEmail ?? "").trim();
  const safeCoach = params.coachName.trim() || "Your Coach";
  const subject = encodeURIComponent(
    `${safeCoach} requested access on Vyuham Chess`,
  );
  const body = encodeURIComponent(
    `Hi,\n\nI'd like to connect with you on Vyuham Chess so we can review your games and training progress together.\n\n1. Open this consent link:\n${params.inviteUrl}\n\n2. Sign in to your Player account.\n3. Choose Full (Games, Mistakes & DNA) or Games Only, then click Grant Access.\n\nYou own your data and can revoke access anytime.\n\n— ${safeCoach}`,
  );
  return `mailto:${encodeURIComponent(recipient)}?subject=${subject}&body=${body}`;
}

export function loadCoachRoster(): CoachRosterStudent[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(COACH_ROSTER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CoachRosterStudent[]) : [];
  } catch {
    return [];
  }
}

export function saveCoachRoster(roster: CoachRosterStudent[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COACH_ROSTER_STORAGE_KEY, JSON.stringify(roster));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCoachAssignments(): CoachDrillAssignment[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(COACH_ASSIGNMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CoachDrillAssignment[]) : [];
  } catch {
    return [];
  }
}

export function saveCoachAssignments(assignments: CoachDrillAssignment[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      COACH_ASSIGNMENTS_STORAGE_KEY,
      JSON.stringify(assignments),
    );
  } catch {
    // ignore storage quota errors
  }
}

export interface RawCoachMistakeRow {
  severity?: string | null;
  phase?: string | null;
  tactical_motif?: string | null;
  cognitive_mode?: string | null;
  solved?: boolean | null;
}

export function deriveCoachHeatmapFromMistakes(
  mistakes: RawCoachMistakeRow[],
): CoachHeatmapScores | null {
  if (mistakes.length === 0) return null;
  const total = mistakes.length;
  const pct = (predicate: (m: RawCoachMistakeRow) => boolean) =>
    Math.min(100, Math.round((mistakes.filter(predicate).length / total) * 100));

  return {
    openingBlunders: pct(
      (m) =>
        (m.phase ?? "").toLowerCase() === "opening" ||
        (m.tactical_motif ?? "").toLowerCase().includes("opening"),
    ),
    middlegamePins: pct(
      (m) =>
        (m.phase ?? "").toLowerCase() === "middlegame" ||
        (m.tactical_motif ?? "").toLowerCase().includes("pin") ||
        (m.tactical_motif ?? "").toLowerCase().includes("tactic"),
    ),
    endgameKingActivity: pct((m) => (m.phase ?? "").toLowerCase() === "endgame"),
    calculationCutoffs: pct((m) => {
      const cm = (m.cognitive_mode ?? "").toLowerCase();
      return (
        cm.includes("cutoff") ||
        cm.includes("hope") ||
        cm.includes("calculation") ||
        (m.severity ?? "").toLowerCase() === "blunder"
      );
    }),
    timePressure: pct((m) => {
      const cm = (m.cognitive_mode ?? "").toLowerCase();
      return cm.includes("time") || cm.includes("drift") || cm.includes("passive");
    }),
  };
}

export function deriveCoachWeaknessesFromMistakes(
  mistakes: RawCoachMistakeRow[],
): CoachStudentWeakness[] {
  if (mistakes.length === 0) return [];
  const total = mistakes.length;

  const buckets = new Map<
    string,
    { title: string; count: number; description: string }
  >();
  const bump = (key: string, title: string, description: string) => {
    const prev = buckets.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      buckets.set(key, { title, count: 1, description });
    }
  };

  for (const m of mistakes) {
    const cm = (m.cognitive_mode ?? "").trim();
    const cmLower = cm.toLowerCase();
    const motifLower = (m.tactical_motif ?? "").toLowerCase();
    const phaseLower = (m.phase ?? "").toLowerCase();
    const sevLower = (m.severity ?? "").toLowerCase();

    if (cmLower.includes("hope")) {
      bump(
        "hope_chess",
        "Hope Chess",
        "Relies on opponent missing a refutation rather than forcing checks, captures, and threats.",
      );
    } else if (cmLower.includes("time")) {
      bump(
        "time_pressure",
        "Time Pressure",
        "Accuracy drops sharply under clock pressure; focus on faster candidate pruning.",
      );
    } else if (cmLower.includes("cutoff") || cmLower.includes("calculation")) {
      bump(
        "calculation_cutoffs",
        "Calculation Cutoffs",
        "Stops calculating tactical lines before checking the opponent's strongest reply.",
      );
    } else if (motifLower.includes("opening") || phaseLower === "opening") {
      bump(
        "opening_deviations",
        "Opening Deviations",
        "Early deviations or inaccuracies during the opening phase before middlegame plans stabilize.",
      );
    } else if (phaseLower === "endgame") {
      bump(
        "endgame_technique",
        "Endgame Technique",
        "Inaccuracies converting or defending simplified endgame positions.",
      );
    } else if (sevLower === "blunder") {
      bump(
        "hanging_material",
        "Hanging Material / Blunders",
        "High-cost tactical oversights or undefended pieces dropping material.",
      );
    } else if (phaseLower === "middlegame" || motifLower.includes("pin")) {
      bump(
        "middlegame_tactics",
        "Middlegame Tactics",
        "Missed tactical threats, pins, or deflection patterns during middlegame play.",
      );
    } else {
      bump(
        "general_inaccuracies",
        "Positional & Tactical Slips",
        "Recurring inaccuracies logged in the student's synced Mistake Queue.",
      );
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((entry) => {
      const sharePct = Math.round((entry.count / total) * 100);
      const severity: CoachStudentWeakness["severity"] =
        sharePct >= 40 ? "high" : sharePct >= 20 ? "warning" : "info";
      return {
        title: entry.title,
        severity,
        description: entry.description,
        shareLabel: `${sharePct}% of mistakes (${entry.count})`,
      };
    });
}

