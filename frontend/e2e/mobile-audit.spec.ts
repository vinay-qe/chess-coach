/**
 * Vyuham Chess — Mobile Layout, Helper-Text Removal & Safe-Area Audit (<640px).
 *
 * Verifies at 393×852 (iPhone 14 Pro), 480×1040 (Pixel 7 Pro), 360×800 (Samsung S25),
 * and 1280×800 (Desktop parity):
 *   1. Zero horizontal overflow across Home, Openings, Mistakes, Studio, Games, Trap vs. Safe.
 *   2. Zero overlapping text/buttons in Recommended Next Step, Today's 3 Focus Actions, Core Strengths.
 *   3. Targeted `hidden sm:block` helper texts/subtitles are invisible on <640px and visible on >=1024px.
 *   4. Full 8×8 board (and Trap vs. Safe prompt) fit above the fixed bottom navigation bar.
 *   5. Center Scan OTB button stays aligned inside the bottom nav bar without vertical bleed.
 *   6. Scrolling to the bottom leaves final content visible above Scan OTB.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3100";

const MOBILE_VIEWPORTS = [
  { name: "iphone-14-pro", width: 393, height: 852 },
  { name: "pixel-7-pro", width: 480, height: 1040 },
  { name: "samsung-s25", width: 360, height: 800 },
];

const AUDIT_ROUTES = [
  "/dashboard",
  "/openings",
  "/openings?mode=drill",
  "/mistakes",
  "/mistakes?mode=trap-safe",
  "/studio",
  "/games",
];

async function settle(page: Page, route: string) {
  const sep = route.includes("?") ? "&" : "?";
  await page.goto(`${BASE_URL}${route}${sep}demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);
}

for (const vp of MOBILE_VIEWPORTS) {
  test.describe(`${vp.name} (${vp.width}×${vp.height})`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: true,
      isMobile: true,
    });

    test("zero horizontal overflow, aligned Scan OTB, and bottom safe-area clearance", async ({ page }) => {
      for (const route of AUDIT_ROUTES) {
        await settle(page, route);

        const metrics = await page.evaluate(() => {
          const de = document.documentElement;
          const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile navigation"]');
          const scan = document.querySelector<HTMLElement>('[data-testid="mobile-scan-otb-link"]');
          const navRect = nav?.getBoundingClientRect() ?? null;
          const scanRect = scan?.getBoundingClientRect() ?? null;
          return {
            sw: de.scrollWidth,
            iw: window.innerWidth,
            navTop: navRect?.top ?? null,
            scanTop: scanRect?.top ?? null,
          };
        });

        expect(metrics.sw, `horizontal overflow on ${route}`).toBeLessThanOrEqual(metrics.iw);

        if (metrics.navTop !== null && metrics.scanTop !== null) {
          expect(
            metrics.scanTop,
            `Scan OTB bleeds above bottom nav on ${route}`,
          ).toBeGreaterThanOrEqual(metrics.navTop - 1);
        }

        // Scroll to bottom and verify last visible block clears the bottom nav bar
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(150);
        const clip = await page.evaluate(() => {
          const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile navigation"]');
          if (!nav) return null;
          const navTop = nav.getBoundingClientRect().top;
          const targets = [...document.querySelectorAll<HTMLElement>("main button, main a, main h2, main p")]
            .filter((el) => {
              if (el.closest("nav, header, [role=dialog], .fixed")) return false;
              const style = getComputedStyle(el);
              if (style.display === "none" || style.visibility === "hidden") return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            })
            .map((el) => el.getBoundingClientRect().bottom);
          const lowest = targets.length > 0 ? Math.max(...targets) : 0;
          return { navTop, lowest };
        });
        if (clip && clip.lowest > 0) {
          expect(
            clip.lowest,
            `final content occluded by bottom nav on ${route}`,
          ).toBeLessThanOrEqual(clip.navTop + 2);
        }
      }
    });

    test("dashboard: no overlaps, hidden helper texts, compact KPI & scope filter", async ({ page }) => {
      await settle(page, "/dashboard");

      const checks = await page.evaluate(() => {
        const isVisible = (el: Element | null) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && r.height > 0;
        };
        const overlaps = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;

        // 1) Recommended Next Step: heading vs CTA overlap
        const coachHeading = document.querySelector('[data-testid="react-primary-focus"] h2');
        const coachCta = document.querySelector('[data-testid="react-primary-cta"]');
        const coachOverlap =
          coachHeading && coachCta && isVisible(coachHeading) && isVisible(coachCta)
            ? overlaps(coachHeading.getBoundingClientRect(), coachCta.getBoundingClientRect())
            : false;

        // 2) ReAct Trace toggle hidden below sm:
        const traceVisible = isVisible(document.querySelector('[data-testid="react-telemetry-toggle"]'));

        // 3) Focus Actions: p vs Link overlap
        const focusActionsOverlap = [...document.querySelectorAll("div")]
          .filter((d) => {
            const p = d.querySelector(":scope > p");
            const a = d.querySelector(":scope > a");
            return p && a && /^1\.|^2\.|^3\./.test((p.textContent ?? "").trim());
          })
          .some((d) => {
            const p = d.querySelector(":scope > p")!;
            const a = d.querySelector(":scope > a")!;
            return isVisible(p) && isVisible(a) && overlaps(p.getBoundingClientRect(), a.getBoundingClientRect());
          });

        // 4) Learn & Board-Vision subtitle hidden below sm:
        const learnSub = [...document.querySelectorAll('[data-testid="dashboard-learn-vision-card"] p')].find(
          (p) => (p.textContent ?? "").includes("Socratic Track"),
        );
        const learnSubVisible = isVisible(learnSub ?? null);

        // 5) Scope select visible on <sm
        const scopeSelectVisible = isVisible(document.querySelector('[data-testid="dashboard-scope-select"]'));

        // 6) Core Strengths card overflows horizontally?
        const strengthsHeading = [...document.querySelectorAll("h2")].find((h) => h.textContent?.trim() === "Core Strengths");
        const strengthsCard = strengthsHeading?.closest("div");
        const strengthsOverflow = strengthsCard
          ? strengthsCard.scrollWidth > strengthsCard.clientWidth + 1
          : false;

        return {
          coachOverlap,
          traceVisible,
          focusActionsOverlap,
          learnSubVisible,
          scopeSelectVisible,
          strengthsOverflow,
        };
      });

      expect(checks.coachOverlap, "Recommended Next Step heading overlaps CTA").toBe(false);
      expect(checks.traceVisible, "ReAct Trace pill should be hidden <640px").toBe(false);
      expect(checks.focusActionsOverlap, "Focus Action label overlaps button").toBe(false);
      expect(checks.learnSubVisible, "Learn & Board-Vision subtitle should be hidden <640px").toBe(false);
      expect(checks.scopeSelectVisible, "Compact scope select should be visible <640px").toBe(true);
      expect(checks.strengthsOverflow, "Core Strengths card overflows horizontally").toBe(false);

      // Verify KPI Details toggle works
      const detailsBtn = page.locator('[data-testid="kpi-mobile-details-toggle"]');
      await expect(detailsBtn).toBeVisible();
      await detailsBtn.click();
      await expect(page.locator('[data-testid="kpi-mobile-details-panel"]')).toBeVisible();
    });

    test("studio & trap-vs-safe: full 8x8 board and prompt fit above bottom nav", async ({ page }) => {
      // Studio
      await settle(page, "/studio");
      const studioMetrics = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile navigation"]');
        const board = document.querySelector<HTMLElement>('[data-testid="studio-board-wrap"]');
        const subtitle = [...document.querySelectorAll("main p")].find((p) =>
          (p.textContent ?? "").includes("Interactive 8×8 Chessground board"),
        );
        const readyCard = document.querySelector('[data-testid="studio-empty-analysis-card"]');
        const isVis = (el: Element | null | undefined) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return getComputedStyle(el).display !== "none" && r.width > 0 && r.height > 0;
        };
        return {
          navTop: nav?.getBoundingClientRect().top ?? 9999,
          boardBottom: board?.getBoundingClientRect().bottom ?? 0,
          boardHeight: board?.getBoundingClientRect().height ?? 0,
          subtitleVisible: isVis(subtitle),
          readyCardVisible: isVis(readyCard),
          controlsBarVisible: isVis(document.querySelector('[data-testid="studio-mobile-controls-bar"]')),
        };
      });
      expect(studioMetrics.boardHeight, "Studio board must be rendered").toBeGreaterThan(180);
      expect(
        studioMetrics.boardBottom,
        "Studio 8x8 board must sit completely above bottom nav",
      ).toBeLessThanOrEqual(studioMetrics.navTop + 1);
      expect(studioMetrics.subtitleVisible, "Studio subtitle hidden <640px").toBe(false);
      expect(studioMetrics.readyCardVisible, "Studio ready card hidden <640px").toBe(false);
      expect(studioMetrics.controlsBarVisible, "Studio compact collapsible bar visible <640px").toBe(true);

      // Trap vs. Safe
      await settle(page, "/mistakes?mode=trap-safe");
      const trapMetrics = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile navigation"]');
        const board = document.querySelector<HTMLElement>('[data-testid="trap-safe-board-wrap"]');
        const prompt = [...document.querySelectorAll("h2")].find((h) =>
          (h.textContent ?? "").includes("Which move avoids the trap?"),
        );
        return {
          hasDrill: Boolean(board && prompt),
          navTop: nav?.getBoundingClientRect().top ?? 9999,
          boardBottom: board?.getBoundingClientRect().bottom ?? 0,
          promptBottom: prompt?.getBoundingClientRect().bottom ?? 0,
        };
      });
      if (trapMetrics.hasDrill) {
        expect(trapMetrics.boardBottom, "Trap vs. Safe board above bottom nav").toBeLessThanOrEqual(
          trapMetrics.navTop + 1,
        );
        expect(trapMetrics.promptBottom, "Trap vs. Safe prompt above bottom nav").toBeLessThanOrEqual(
          trapMetrics.navTop + 1,
        );
      }
    });

    test("games & openings: helper texts hidden on mobile", async ({ page }) => {
      await settle(page, "/games");
      const gamesChecks = await page.evaluate(() => {
        const isVis = (el: Element | null | undefined) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return getComputedStyle(el).display !== "none" && r.width > 0 && r.height > 0;
        };
        const desc = [...document.querySelectorAll("main p")].find((p) =>
          (p.textContent ?? "").includes("Online games from") ||
          (p.textContent ?? "").includes("Connect your Lichess handle"),
        );
        return {
          descVisible: isVis(desc),
          pillVisible: isVis(document.querySelector('[data-testid="games-mobile-count-pill"]')),
        };
      });
      expect(gamesChecks.descVisible, "Games Ledger subtitle hidden <640px").toBe(false);
      expect(gamesChecks.pillVisible, "Games mobile count pill visible <640px").toBe(true);

      await settle(page, "/openings");
      const openingsChecks = await page.evaluate(() => {
        const isVis = (el: Element | null | undefined) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return getComputedStyle(el).display !== "none" && r.width > 0 && r.height > 0;
        };
        const sub = [...document.querySelectorAll("main p")].find((p) =>
          (p.textContent ?? "").includes("Smart Memory Review for your opening repertoire"),
        );
        return {
          subVisible: isVis(sub),
        };
      });
      expect(openingsChecks.subVisible, "Openings subtitle hidden <640px").toBe(false);
    });
  });
}

test.describe("desktop parity (1280×800)", () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
    isMobile: false,
  });

  test("hidden sm:block helper texts remain visible on desktop", async ({ page }) => {
    await settle(page, "/dashboard");
    await expect(page.locator('[data-testid="react-telemetry-toggle"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="dashboard-learn-vision-card"] p', {
        hasText: "Socratic Track, Endgames & Coordinate Reflexes",
      }),
    ).toBeVisible();

    await settle(page, "/games");
    await expect(
      page.locator("main p", { hasText: /Online games from|Connect your Lichess handle/ }),
    ).toBeVisible();
    await expect(page.locator('[data-testid="games-mobile-count-pill"]')).toBeHidden();

    await settle(page, "/studio");
    await expect(page.locator('[data-testid="studio-maia-bar"]')).toBeVisible();
    await expect(page.locator('[data-testid="studio-mobile-controls-bar"]')).toBeHidden();
  });
});
