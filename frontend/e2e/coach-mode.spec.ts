/**
 * Verifies Coach Tier end-to-end:
 *   1. Coach Signup on /login reveals Coaching Profile & "Create Coach Account".
 *   2. Zero-student empty state on /coach?demo=1 uses unified top nav (no left sidebar),
 *      concise Coach items (no Settings), Coach pill, and Share Invite / Consent Link card
 *      without mock heatmap rows or 0% compliance gauges.
 *   3. Mixed-consent seeded roster (Active / Pending / Revoked) enforces consent masking,
 *      keeps heatmap rows strictly Active full-scope with zero duplicate phase labels,
 *      highlights selected student, disables Assign & Export on Revoked with inline hint,
 *      dispatches drill queues with Focus Scope & Due-by Tag, and stays overflow-free at
 *      1440×900, 768×1024, and 390×844.
 */
import { test, expect } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3100";

const SEED_ROSTER = [
  {
    id: "stu-active-1",
    name: "Aarav Patel",
    email: "aarav@example.com",
    consentStatus: "active",
    consentScope: "full",
    ratings: { fide: 1512, national: 1545, nationalLabel: "CFC", tpr: 1580 },
    otbGamesCount: 34,
    onlineGamesCount: 68,
    compliance: {
      weeklyDrillsCompleted: 4,
      weeklyDrillsTarget: 4,
      compliancePct: 94,
      sm2RecallPct: 96,
      lastActiveLabel: "2 hours ago",
      streakDays: 8,
    },
    heatmap: {
      openingBlunders: 18,
      middlegamePins: 46,
      endgameKingActivity: 30,
      calculationCutoffs: 78,
      timePressure: 64,
    },
    weaknesses: [
      {
        title: "Calculation Cutoff",
        severity: "high",
        description: "Terminating calculation 2 plies early in tactical exchanges.",
        shareLabel: "42% of errors",
      },
    ],
    mistakeQueueSummary: {
      totalDue: 5,
      blunders: 2,
      mistakes: 2,
      inaccuracies: 1,
      solvedCount: 16,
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
        id: "g-1",
        date: "2026-12-20",
        opponent: "Opponent One",
        result: "1-0",
        eco: "B13",
        opening: "Caro-Kann Exchange",
        source: "OTB",
      },
    ],
  },
  {
    id: "stu-revoked-1",
    name: "Maya Lin",
    email: "maya@example.com",
    consentStatus: "revoked",
    consentScope: "full",
    ratings: { fide: 1400, national: 1420, nationalLabel: "CFC", tpr: 1450 },
    otbGamesCount: 15,
    onlineGamesCount: 30,
    compliance: {
      weeklyDrillsCompleted: 3,
      weeklyDrillsTarget: 4,
      compliancePct: 75,
      sm2RecallPct: 80,
      lastActiveLabel: "1 day ago",
      streakDays: 3,
    },
    heatmap: {
      openingBlunders: 55,
      middlegamePins: 60,
      endgameKingActivity: 40,
      calculationCutoffs: 70,
      timePressure: 50,
    },
    weaknesses: [
      {
        title: "Secret Weakness",
        severity: "high",
        description: "Must never be visible when revoked.",
        shareLabel: "50%",
      },
    ],
    mistakeQueueSummary: {
      totalDue: 9,
      blunders: 4,
      mistakes: 3,
      inaccuracies: 2,
      solvedCount: 4,
    },
    openingGates: [],
    recentGames: [
      {
        id: "g-secret",
        date: "2026-12-19",
        opponent: "Hidden Opponent",
        result: "0-1",
      },
    ],
  },
  {
    id: "stu-pending-1",
    name: "Leo Chen",
    email: "leo@example.com",
    consentStatus: "pending",
    consentScope: "full",
    ratings: null,
    otbGamesCount: 0,
    onlineGamesCount: 0,
    compliance: null,
    heatmap: null,
    weaknesses: [],
    mistakeQueueSummary: null,
    openingGates: [],
    recentGames: [],
  },
  {
    id: "stu-collision",
    name: "Opening Blunders",
    email: "collision@example.com",
    consentStatus: "active",
    consentScope: "full",
    ratings: null,
    otbGamesCount: 1,
    onlineGamesCount: 1,
    compliance: null,
    heatmap: {
      openingBlunders: 10,
      middlegamePins: 10,
      endgameKingActivity: 10,
      calculationCutoffs: 10,
      timePressure: 10,
    },
    weaknesses: [],
    mistakeQueueSummary: null,
    openingGates: [],
    recentGames: [],
  },
];

test("Coach signup flow on /login shows Coaching Profile and Create Coach Account", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${BASE_URL}/login?mode=signup`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  await page.locator('[data-testid="signup-role-coach"]').click();
  await expect(page.locator('[data-testid="signup-coach-profile"]')).toBeVisible();
  await expect(page.locator('[data-testid="auth-submit-btn"]')).toHaveText("Create Coach Account");
});

test("Coach zero-student empty state uses unified top nav with no left sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/coach?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  await expect(page.locator("aside")).toHaveCount(0);
  await expect(page.locator('[data-testid="coach-role-pill"]')).toContainText(/Coach/i);
  const topNav = page.locator('nav[aria-label="Primary navigation"]');
  await expect(topNav).toContainText("Dashboard");
  await expect(topNav).toContainText("Roster");
  await expect(topNav).toContainText("Mistakes");
  await expect(topNav).toContainText("Repertoires");
  await expect(topNav).toContainText("Prep");
  await expect(topNav).toContainText("Lessons");
  await expect(topNav).toContainText("Games");
  await expect(topNav).not.toContainText("Settings");

  await expect(page.locator('[data-testid="coach-empty-onboarding"]')).toBeVisible();
  await expect(page.locator('[data-testid="coach-share-invite-btn"]')).toBeVisible();
  await expect(page.locator('[data-testid="cohort-error-heatmap"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="coach-export-summary-btn"]')).toBeDisabled();

  await page.locator('[data-testid="coach-share-invite-btn"]').click();
  await expect(page.locator('[data-testid="coach-invite-link-box"]')).toBeVisible();
});

test("Coach roster enforces consent gating, cleans heatmap rows, dispatches drills, and fits viewports", async ({ page }) => {
  await page.addInitScript((roster) => {
    window.localStorage.setItem("vyuham_coach_roster_v1", JSON.stringify(roster));
  }, SEED_ROSTER);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/coach?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  // No fixed left sidebar
  await expect(page.locator("aside")).toHaveCount(0);

  // Heatmap contains ONLY Active full-scope Aarav (not Revoked Maya, Pending Leo, or phase-label collision)
  const heatmapRows = page.locator('[data-testid="cohort-error-heatmap"] tbody tr');
  await expect(heatmapRows).toHaveCount(1);
  await expect(heatmapRows.first()).toHaveAttribute("data-selected", "true");
  await expect(heatmapRows.first()).toContainText("Aarav Patel");

  // Assign custom drill queue with Focus Scope + Due-by Tag
  await page.locator('[data-testid="assign-focus-scope"]').selectOption("endgame_drill");
  await page.locator('[data-testid="assign-due-by-tag"]').selectOption("tournament_week");
  await page.locator('[data-testid="coach-assign-submit-btn"]').click();
  await expect(page.locator('[data-testid="coach-toast"]')).toContainText(/6 drills/i);
  await expect(page.locator('[data-testid="coach-toast"]')).toContainText("Tournament Week");

  // Switch to Revoked student -> telemetry hidden, Assign disabled with hint, Export disabled
  await page.locator('[data-testid="coach-student-selector"]').selectOption("stu-revoked-1");
  await expect(page.locator('[data-testid="coach-student-consent-blocked"]')).toHaveCount(2);
  await expect(page.locator('[data-testid="coach-student-consent-blocked"]').first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Secret Weakness");
  await expect(page.locator("body")).not.toContainText("Hidden Opponent");
  await expect(page.locator('[data-testid="coach-assign-submit-btn"]')).toBeDisabled();
  await expect(page.locator('[data-testid="coach-consent-required-hint"]')).toHaveText("Student consent required");
  await expect(page.locator('[data-testid="coach-export-summary-btn"]')).toBeDisabled();

  // Check zero horizontal page overflow across desktop, tablet, and phone
  for (const vp of [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(overflow, `Horizontal overflow at ${vp.width}x${vp.height}`).toBe(true);
  }
});

test("Settings Coach tab shows Student Consent & Invites for Coach accounts", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "vyuham.accountSettings.v1",
      JSON.stringify({
        role: "coach",
        primaryPlatform: "lichess",
        coaches: [],
        showGate0Foundation: false,
      }),
    );
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${BASE_URL}/settings?tab=coach&demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  await expect(page.locator('[data-testid="settings-panel-coach-invites"]')).toBeVisible();
  await expect(page.locator('[data-testid="settings-copy-consent-link-btn"]')).toBeVisible();
  await expect(page.locator('[data-testid="settings-send-consent-email-link"]')).toBeVisible();
  await expect(page.locator('[data-testid="settings-panel-coach"]')).toHaveCount(0);
});

test("Settings Coach tab shows unclipped Coach Access & Consent for Players with invite prefill", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "vyuham.accountSettings.v1",
      JSON.stringify({
        role: "player",
        primaryPlatform: "lichess",
        coaches: [],
        showGate0Foundation: false,
      }),
    );
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(
    `${BASE_URL}/settings?tab=coach&inviteCoach=GM+Rao&inviteEmail=rao%40example.com&coachId=123e4567-e89b-12d3-a456-426614174000&demo=1`,
    { waitUntil: "domcontentloaded" },
  );
  await page.waitForLoadState("networkidle").catch(() => {});

  await expect(page.locator('[data-testid="settings-panel-coach"]')).toBeVisible();
  await expect(page.locator('[data-testid="settings-coach-name-input"]')).toHaveValue("GM Rao");
  await expect(page.locator('[data-testid="settings-coach-email-input"]')).toHaveValue("rao@example.com");

  for (const vp of [
    { width: 1280, height: 800 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(100);
    const fits = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="settings-add-coach-btn"]');
      const panel = document.querySelector('[data-testid="settings-panel-coach"]');
      if (!btn || !panel) return false;
      const btnRect = btn.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      return (
        document.documentElement.scrollWidth <= window.innerWidth + 1 &&
        btnRect.right <= panelRect.right + 1
      );
    });
    expect(fits, `Grant Access clipped or horizontal overflow at ${vp.width}x${vp.height}`).toBe(true);
  }
});

test("Player accounts never see Coach pill, Switch to Coach Mode, or editable role toggle", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "vyuham.accountSettings.v1",
      JSON.stringify({
        role: "player",
        primaryPlatform: "lichess",
        coaches: [],
        showGate0Foundation: false,
      }),
    );
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/studio?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  await expect(page.locator('[data-testid="coach-role-pill"]')).toHaveCount(0);
  await page.locator("#profile-menu-btn").click();
  await expect(page.locator("#profile-menu-dropdown")).toBeVisible();
  await expect(page.locator('[data-testid="profile-switch-role-btn"]')).toHaveCount(0);

  await page.goto(`${BASE_URL}/settings?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  await expect(page.locator('[data-testid="coach-role-pill"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="settings-account-role-readonly"]')).toContainText("Player Account");
  await expect(page.locator('[data-testid="settings-role-coach"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="settings-role-player"]')).toHaveCount(0);
});


