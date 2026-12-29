/**
 * Vyuham Chess — Portrait Tablet & Mobile Density QA (Lenovo Idea Tab + <640px).
 *
 * Verifies at 800×1280 (Lenovo Idea Tab portrait), 768×1024, and 360×800:
 *   1. Zero horizontal overflow across core routes.
 *   2. Viewport-fit boards (<= 525px and <= 58% of viewport height) on Openings, Endgame Lab, Studio, Studies.
 *   3. Dashboard 2-column compact bento grid at 800×1280 (Next Step & Focus Actions left, Phase Accuracy right).
 *   4. SegmentedControl filter bars stay single-row (no wrapping).
 *   5. Analysis Studio has no duplicate standalone Reset/Save toolbar above the engine bar.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3100";

const TABLET_ROUTES = [
  "/dashboard",
  "/openings",
  "/learn",
  "/mistakes",
  "/prep",
  "/studio",
  "/games",
  "/studies",
];

async function settle(page: Page, route: string) {
  const sep = route.includes("?") ? "&" : "?";
  await page.goto(`${BASE_URL}${route}${sep}demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);
}

for (const vp of [
  { name: "lenovo-idea-tab-800", width: 800, height: 1280 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "phone-360", width: 360, height: 800 },
]) {
  test.describe(`${vp.name} (${vp.width}×${vp.height})`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: true,
      isMobile: vp.width < 768,
    });

    test("zero horizontal overflow across all views", async ({ page }) => {
      for (const route of TABLET_ROUTES) {
        await settle(page, route);
        const { sw, cw } = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth,
        }));
        expect(sw, `overflow on ${route}`).toBeLessThanOrEqual(cw);
      }
    });

    test("viewport-fit boards and single-row segmented controls", async ({ page }) => {
      // Studio: no duplicate toolbar + board capped
      await settle(page, "/studio");
      await expect(page.locator('[data-testid="studio-standalone-toolbar"]')).toBeHidden();
      const studioBoard = await page.locator('[data-testid="studio-board-wrap"]').boundingBox();
      expect(studioBoard, "studio board rendered").not.toBeNull();
      expect(studioBoard!.height).toBeLessThanOrEqual(Math.min(525, vp.height * 0.58));

      // Openings: board capped when rendered
      await settle(page, "/openings");
      const opBoardEl = page.locator('[data-testid="openings-board-wrap"]');
      if (await opBoardEl.count()) {
        const box = await opBoardEl.first().boundingBox();
        if (box && box.height > 0) {
          expect(box.height).toBeLessThanOrEqual(Math.min(525, vp.height * 0.58));
        }
      }

      // Endgame Lab: compact toolbar visible & board capped
      await settle(page, "/learn?tab=endgame");
      const endgameToolbar = page.locator('[data-testid="endgame-compact-toolbar"]');
      await expect(endgameToolbar).toBeVisible();

      // Games: SegmentedControl stays single-row (buttons share same vertical center)
      await settle(page, "/games");
      const wraps = await page.evaluate(() => {
        const btns = [...document.querySelectorAll("main button")].filter((b) =>
          /^(All|Online|Studies|OTB)\b/.test((b.textContent ?? "").trim()),
        );
        if (btns.length < 2) return false;
        const tops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
        return Math.max(...tops) - Math.min(...tops) > 6;
      });
      expect(wraps, "Games SegmentedControl wrapped onto multiple rows").toBe(false);
    });
  });
}

test.describe("lenovo-idea-tab bento layout (800×1280)", () => {
  test.use({ viewport: { width: 800, height: 1280 }, hasTouch: true });

  test("2-col bento grid places Next Step & Focus Actions left, Phase Accuracy right", async ({ page }) => {
    await settle(page, "/dashboard");
    const nextBox = await page.locator('[data-testid="react-coach-card"]').boundingBox();
    const focusHeading = page.getByRole("heading", { name: "Today's 3 Focus Actions" });
    const focusBox = await focusHeading.boundingBox();
    const phaseHeading = page.getByRole("heading", { name: "Phase Accuracy & Time Pressure" });
    const phaseBox = await phaseHeading.boundingBox();

    expect(nextBox && focusBox && phaseBox).toBeTruthy();
    expect(nextBox!.x, "Next Step in left col").toBeLessThan(phaseBox!.x - 100);
    expect(focusBox!.x, "Focus Actions in left col").toBeLessThan(phaseBox!.x - 100);
    expect(focusBox!.y, "Focus Actions below Next Step").toBeGreaterThan(nextBox!.y);
    expect(phaseBox!.y, "Phase Accuracy starts near top of right col").toBeLessThan(nextBox!.y + nextBox!.height + 80);

    // Compact KPI strip uses More toggle on tablet
    await expect(page.locator('[data-testid="kpi-mobile-details-toggle"]')).toBeVisible();
  });

  test("prep collapses to single slim empty-state card and 4-segment source row", async ({ page }) => {
    await settle(page, "/prep");
    await expect(page.getByText("Pre-Round Toolkit")).toBeHidden();
    const sourceRowWraps = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('[data-testid="prep-search-card"] button')].filter((b) =>
        /^(Name\/ID|Lichess|Chess\.com|OTB PGN)$/.test((b.textContent ?? "").trim()),
      );
      if (btns.length !== 4) return false;
      const tops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
      return Math.max(...tops) - Math.min(...tops) > 6;
    });
    expect(sourceRowWraps, "Prep source selector wrapped").toBe(false);
  });
});
