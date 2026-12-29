import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCoachConsentInviteUrl,
  buildCoachConsentMailtoUrl,
  buildCohortHeatmapRows,
  buildPreLessonSummaryMarkdown,
  canAssignDrillsToStudent,
  deriveCoachHeatmapFromMistakes,
  deriveCoachWeaknessesFromMistakes,
  formatAssignmentConfirmation,
  formatConsentBadgeLabel,
  normalizeConsentStatus,
  reconcileRosterWithPlayerConsent,
  sanitizeStudentForCoach,
  type CoachRosterStudent,
} from "./coachWorkspace.ts";

function makeStudent(
  overrides: Partial<CoachRosterStudent> & Pick<CoachRosterStudent, "id" | "name">,
): CoachRosterStudent {
  return {
    consentStatus: "active",
    consentScope: "full",
    ratings: { fide: 1512, national: 1545, nationalLabel: "CFC", tpr: 1580 },
    otbGamesCount: 12,
    onlineGamesCount: 38,
    compliance: {
      weeklyDrillsCompleted: 4,
      weeklyDrillsTarget: 4,
      compliancePct: 94,
      sm2RecallPct: 96,
      lastActiveLabel: "2h ago",
      streakDays: 8,
    },
    heatmap: {
      openingBlunders: 20,
      middlegamePins: 45,
      endgameKingActivity: 35,
      calculationCutoffs: 78,
      timePressure: 62,
    },
    weaknesses: [
      {
        title: "Calculation Cutoff",
        severity: "high",
        description: "Stops calculating 2 plies early.",
        shareLabel: "42% of errors",
      },
    ],
    mistakeQueueSummary: {
      totalDue: 6,
      blunders: 2,
      mistakes: 3,
      inaccuracies: 1,
      solvedCount: 14,
    },
    openingGates: [
      {
        eco: "B13",
        name: "Caro-Kann Exchange",
        color: "black",
        gate: 1,
        masteryPct: 88,
        cleanGames: 3,
      },
    ],
    recentGames: [
      {
        id: "g1",
        date: "2026-12-20",
        opponent: "Rival A",
        result: "1-0",
        eco: "B13",
        opening: "Caro-Kann Exchange",
        source: "OTB",
      },
    ],
    ...overrides,
  };
}

test("normalizeConsentStatus and formatConsentBadgeLabel normalize approved -> active", () => {
  assert.equal(normalizeConsentStatus("approved"), "active");
  assert.equal(normalizeConsentStatus("active"), "active");
  assert.equal(normalizeConsentStatus("revoked"), "revoked");
  assert.equal(normalizeConsentStatus("pending"), "pending");
  assert.equal(normalizeConsentStatus(undefined), "pending");

  assert.equal(formatConsentBadgeLabel("approved"), "Active");
  assert.equal(formatConsentBadgeLabel("pending"), "Pending");
  assert.equal(formatConsentBadgeLabel("revoked"), "Revoked");
});

test("sanitizeStudentForCoach strips all telemetry for revoked/pending and restricts games_only", () => {
  for (const status of ["revoked", "pending"] as const) {
    const safe = sanitizeStudentForCoach(
      makeStudent({ id: "s1", name: "Maya", consentStatus: status }),
    );
    assert.equal(safe.dataHidden, true);
    assert.equal(safe.ratings, null);
    assert.equal(safe.otbGamesCount, 0);
    assert.equal(safe.onlineGamesCount, 0);
    assert.equal(safe.compliance, null);
    assert.equal(safe.heatmap, null);
    assert.deepEqual(safe.weaknesses, []);
    assert.equal(safe.mistakeQueueSummary, null);
    assert.deepEqual(safe.openingGates, []);
    assert.deepEqual(safe.recentGames, []);
  }

  const gamesOnly = sanitizeStudentForCoach(
    makeStudent({ id: "s2", name: "Leo", consentStatus: "active", consentScope: "games_only" }),
  );
  assert.equal(gamesOnly.dataHidden, false);
  assert.equal(gamesOnly.scopeRestricted, true);
  assert.equal(gamesOnly.otbGamesCount, 12);
  assert.equal(gamesOnly.recentGames.length, 1);
  assert.equal(gamesOnly.compliance, null);
  assert.equal(gamesOnly.heatmap, null);
  assert.deepEqual(gamesOnly.weaknesses, []);
  assert.equal(gamesOnly.mistakeQueueSummary, null);
});

test("buildCohortHeatmapRows includes only unique Active full-scope students and excludes phase labels", () => {
  const { columns, rows } = buildCohortHeatmapRows([
    makeStudent({ id: "s1", name: "Aarav", consentStatus: "active", consentScope: "full" }),
    makeStudent({ id: "s1", name: "Aarav", consentStatus: "active", consentScope: "full" }),
    makeStudent({ id: "s2", name: "Maya", consentStatus: "revoked", consentScope: "full" }),
    makeStudent({ id: "s3", name: "Leo", consentStatus: "pending", consentScope: "full" }),
    makeStudent({ id: "s4", name: "Sana", consentStatus: "active", consentScope: "games_only" }),
    makeStudent({ id: "s5", name: "Opening Blunders", consentStatus: "active", consentScope: "full" }),
  ]);
  assert.equal(columns.length, 5);
  assert.deepEqual(
    rows.map((r) => r.studentName),
    ["Aarav"],
  );
});

test("reconcileRosterWithPlayerConsent immediately hides data when player revokes coach", () => {
  const roster = [makeStudent({ id: "s1", name: "Aarav", consentStatus: "active" })];
  const reconciled = reconcileRosterWithPlayerConsent(
    roster,
    [
      {
        id: "c1",
        name: "GM Coach",
        email: "coach@vyuham.dev",
        scope: "full",
        status: "revoked",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
    ],
    "COACH@vyuham.dev",
  );
  assert.equal(reconciled[0].consentStatus, "revoked");
  assert.equal(sanitizeStudentForCoach(reconciled[0]).dataHidden, true);
});

test("canAssignDrillsToStudent enforces Active consent and formatAssignmentConfirmation includes count + due tag", () => {
  assert.deepEqual(canAssignDrillsToStudent(null), {
    allowed: false,
    reason: "Student consent required",
  });
  assert.deepEqual(canAssignDrillsToStudent({ consentStatus: "revoked" }), {
    allowed: false,
    reason: "Student consent required",
  });
  assert.deepEqual(canAssignDrillsToStudent({ consentStatus: "pending" }), {
    allowed: false,
    reason: "Student consent required",
  });
  assert.deepEqual(canAssignDrillsToStudent({ consentStatus: "active" }), {
    allowed: true,
  });

  const msg = formatAssignmentConfirmation({
    studentName: "Aarav",
    volume: 6,
    dueByTag: "tournament_week",
  });
  assert.match(msg, /6 drills/i);
  assert.match(msg, /Tournament Week/);

  const customMsg = formatAssignmentConfirmation({
    studentName: "Aarav",
    volume: 1,
    dueByTag: "custom_date",
    customDueDate: "2027-01-12",
  });
  assert.match(customMsg, /1 drill /i);
  assert.match(customMsg, /2027-01-12/);
});

test("buildPreLessonSummaryMarkdown blocks non-active students and uses real synced counts", () => {
  assert.equal(
    buildPreLessonSummaryMarkdown(makeStudent({ id: "s2", name: "Maya", consentStatus: "revoked" })),
    null,
  );
  const md = buildPreLessonSummaryMarkdown(
    makeStudent({ id: "s1", name: "Aarav", consentStatus: "active" }),
    [
      {
        id: "a1",
        studentId: "s1",
        studentName: "Aarav",
        targetMotif: "Pins & Deflection Drills",
        focusScope: "adaptive_motif_ramp",
        volume: 6,
        dueByTag: "before_next_lesson",
        notifyStudent: true,
        status: "assigned",
        createdAt: "2026-12-29T00:00:00.000Z",
      },
    ],
  );
  assert.ok(md);
  assert.match(md, /12 OTB · 38 Online/);
  assert.match(md, /Due:\*\* 6/);
  assert.match(md, /B13 Caro-Kann Exchange/);
  assert.match(md, /2026-12-20: vs\. Rival A \(1-0\)/);
  assert.match(md, /Adaptive Motif Ramp/);
});

test("buildCoachConsentInviteUrl builds player settings deep-link", () => {
  const url = buildCoachConsentInviteUrl({
    origin: "https://vyuham.app/",
    coachName: "GM Rao",
    coachEmail: "rao@vyuham.app",
  });
  assert.equal(
    url,
    "https://vyuham.app/settings?tab=coach&inviteCoach=GM+Rao&inviteEmail=rao%40vyuham.app",
  );

  const withId = buildCoachConsentInviteUrl({
    origin: "https://vyuham.app",
    coachName: "GM Rao",
    coachEmail: "rao@vyuham.app",
    coachId: "123e4567-e89b-12d3-a456-426614174000",
  });
  assert.equal(
    withId,
    "https://vyuham.app/settings?tab=coach&inviteCoach=GM+Rao&inviteEmail=rao%40vyuham.app&coachId=123e4567-e89b-12d3-a456-426614174000",
  );

  const mailto = buildCoachConsentMailtoUrl({
    studentEmail: "student@example.com",
    coachName: "GM Rao",
    inviteUrl: withId,
  });
  assert.ok(mailto.startsWith("mailto:student%40example.com?subject="));
  assert.match(decodeURIComponent(mailto), /Grant Access/);
  assert.match(decodeURIComponent(mailto), /coachId=123e4567-e89b-12d3-a456-426614174000/);
});

test("deriveCoachHeatmapFromMistakes and deriveCoachWeaknessesFromMistakes compute real metrics", () => {
  assert.equal(deriveCoachHeatmapFromMistakes([]), null);
  assert.deepEqual(deriveCoachWeaknessesFromMistakes([]), []);

  const sample = [
    { severity: "blunder", phase: "opening", tactical_motif: "opening_deviation", cognitive_mode: null },
    { severity: "mistake", phase: "opening", tactical_motif: "opening_deviation", cognitive_mode: null },
    { severity: "blunder", phase: "middlegame", tactical_motif: "pin", cognitive_mode: "Hope Chess" },
    { severity: "mistake", phase: "endgame", tactical_motif: null, cognitive_mode: "Time Pressure" },
    { severity: "inaccuracy", phase: "middlegame", tactical_motif: null, cognitive_mode: "Passive Drift" },
  ];

  const heatmap = deriveCoachHeatmapFromMistakes(sample);
  assert.ok(heatmap);
  assert.equal(heatmap.openingBlunders, 40);
  assert.equal(heatmap.middlegamePins, 40);
  assert.equal(heatmap.endgameKingActivity, 20);
  assert.equal(heatmap.calculationCutoffs, 40);
  assert.equal(heatmap.timePressure, 40);

  const weaknesses = deriveCoachWeaknessesFromMistakes(sample);
  assert.equal(weaknesses.length, 3);
  assert.equal(weaknesses[0].title, "Opening Deviations");
  assert.equal(weaknesses[0].severity, "high");
  assert.equal(weaknesses[0].shareLabel, "40% of mistakes (2)");
});

