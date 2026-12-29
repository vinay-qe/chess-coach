/**
 * Vyuham Chess — Mobile & Tablet Device-Matrix QA (Audit Batch 2).
 *
 * Verifies on phones, 712–960px tablets and a ChromeOS landscape viewport that:
 *   1. there is zero horizontal scroll (`scrollWidth <= clientWidth`),
 *   2. the ⌘K hint never leaks below `lg` (1024px),
 *   3. bottom CTAs are not clipped by the fixed mobile Bottom Nav / safe-area inset,
 *   4. touch viewports expose no visible primary action smaller than 44px tall
 *      inside `.touch-targets` routes (excluding 8×8 grids and opted-out controls).
 *
 * Run against a dev/preview server (guest demo mode, no auth required):
 *   BASE_URL=http://localhost:3000 npx playwright test e2e/device-matrix.spec.ts --workers=1
 */
import { test, expect, type Page } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";

const DEVICES: { name: string; width: number; height: number }[] = [
  // Phones (<768px)
  { name: "phone-360", width: 360, height: 780 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "phone-393", width: 393, height: 852 },
  { name: "phone-412", width: 412, height: 915 },
  // Tablets (712–960px)
  { name: "tablet-712", width: 712, height: 1138 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "tablet-820", width: 820, height: 1180 },
  { name: "tablet-876", width: 876, height: 1400 },
  { name: "tablet-960", width: 960, height: 1536 },
  // Landscape / ChromeOS
  { name: "chromeos-1280", width: 1280, height: 800 },
];

const ROUTES = [
  "/dashboard",
  "/learn",
  "/mistakes",
  "/prep",
  "/openings",
  "/studio",
  "/games",
  "/studies",
  "/settings",
];

async function settle(page: Page, route: string) {
  await page.goto(`${BASE_URL}${route}?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);
}

for (const device of DEVICES) {
  test.describe(`${device.name} (${device.width}×${device.height})`, () => {
    test.use({
      viewport: { width: device.width, height: device.height },
      hasTouch: device.width < 1024,
      isMobile: device.width < 768,
    });

    for (const route of ROUTES) {
      test(`${route}: no horizontal scroll, no ⌘K leak, no clipped bottom CTAs`, async ({ page }) => {
        await settle(page, route);

        // 1) Zero horizontal scroll
        const { sw, cw } = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth,
        }));
        expect(sw, `horizontal overflow on ${route}`).toBeLessThanOrEqual(cw);

        // 2) No ⌘K leak below lg
        if (device.width < 1024) {
          const leaked = await page.evaluate(() =>
            [...document.querySelectorAll("kbd")].some((k) => {
              const r = k.getBoundingClientRect();
              return k.textContent?.includes("⌘K") && r.width > 0 && r.height > 0;
            }),
          );
          expect(leaked, `⌘K hint visible below lg on ${route}`).toBe(false);
        }

        // 3) Bottom CTAs not clipped by the fixed mobile Bottom Nav
        if (device.width < 768) {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await page.waitForTimeout(200);
          const clip = await page.evaluate(() => {
            const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile navigation"]');
            if (!nav || nav.getBoundingClientRect().height === 0) return null;
            const navTop = nav.getBoundingClientRect().top;
            const scan = document.querySelector<HTMLElement>('[data-testid="mobile-scan-otb-link"]');
            const scanRect = scan?.getBoundingClientRect();
            const ctas = [...document.querySelectorAll<HTMLElement>("main button, main a, .flex-1 button, .flex-1 a")]
              .filter((el) => !el.closest("nav, header, [role=dialog], .fixed"))
              .map((el) => el.getBoundingClientRect())
              .filter((r) => r.width > 0 && r.height > 0);
            const lowest = ctas.reduce((m, r) => Math.max(m, r.bottom), 0);
            return {
              navTop,
              lowest,
              scanTop: scanRect?.top ?? 0,
              scanBottom: scanRect?.bottom ?? 0,
              vh: window.innerHeight,
            };
          });
          if (clip) {
            expect(clip.lowest, `last CTA hidden behind bottom nav on ${route}`).toBeLessThanOrEqual(
              clip.navTop + 1,
            );
            expect(clip.scanTop, "Scan OTB button clipped at top").toBeGreaterThanOrEqual(0);
            expect(clip.scanBottom, "Scan OTB button clipped at bottom").toBeLessThanOrEqual(clip.vh);
          }
        }

        // 4) Touch tap targets ≥ 44px tall inside .touch-targets routes
        if (device.width < 1024) {
          const small = await page.evaluate(() => {
            const root = document.querySelector(".touch-targets");
            if (!root) return [];
            return [...root.querySelectorAll<HTMLElement>('button, select, [role="tab"]')]
              .filter(
                (el) =>
                  !el.closest('[role="grid"], .cg-wrap, [data-compact-touch], [role=dialog]') &&
                  !el.hasAttribute("data-compact-touch"),
              )
              .map((el) => ({ el, r: el.getBoundingClientRect() }))
              .filter(({ r }) => r.width > 0 && r.height > 0 && r.height < 43.5)
              .slice(0, 5)
              .map(({ el, r }) => `${el.tagName}"${(el.textContent ?? "").trim().slice(0, 24)}" h=${Math.round(r.height)}`);
          });
          expect(small, `sub-44px tap targets on ${route}`).toEqual([]);
        }
      });
    }
  });
}
