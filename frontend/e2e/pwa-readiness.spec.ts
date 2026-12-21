/**
 * Vyuham Chess — Lightweight 1-VU (Vercel Hobby Safe) PWA Readiness & Mobile Parity Suite.
 *
 * Run locally against `npm run start` (or preview URL):
 *   BASE_URL=http://localhost:3000 npx playwright test --workers=1
 *
 * Strictly uses 1 Virtual User (`workers: 1`) with 750ms think-time between navigations
 * to guarantee zero risk to Vercel Hobby plan monthly quotas.
 */
import { test, expect } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const CORE_ROUTES = ["/dashboard", "/openings", "/mistakes", "/studio", "/games", "/prep"];

test.describe.configure({ mode: "serial" });

test("TC-PWA-01: Valid standalone Web App Manifest & icons", async ({ request }) => {
  const res = await request.get(`${BASE_URL}/manifest.webmanifest`);
  expect(res.ok()).toBeTruthy();
  const manifest = await res.json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");
  const sizes = (manifest.icons as { sizes: string }[]).map((i) => i.sizes);
  expect(sizes).toContain("192x192");
  expect(sizes).toContain("512x512");
});

test("TC-UX-01: Mobile Zero Horizontal Overflow across core hubs (360x800 & 375x812)", async ({
  page,
}) => {
  for (const vp of [
    { width: 360, height: 800 },
    { width: 375, height: 812 },
  ]) {
    await page.setViewportSize(vp);
    for (const route of CORE_ROUTES) {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(750);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(
        overflow,
        `Horizontal overflow (${overflow}px) on ${route} at ${vp.width}x${vp.height}`,
      ).toBeLessThanOrEqual(1);
    }
  }
});

test("TC-OTB-01: Scan OTB modal exposes native rear camera capture input", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "domcontentloaded" });
  const scanBtn = page.getByRole("button", { name: /Scan OTB/i }).first();
  if (await scanBtn.isVisible()) {
    await scanBtn.click();
    const cameraInput = page.locator("#otb-camera-input");
    await expect(cameraInput).toHaveAttribute("accept", "image/*");
    await expect(cameraInput).toHaveAttribute("capture", "environment");
  }
});

test("TC-UX-04: Games Ledger renders stacked cards on mobile and table on desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/games`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(500);
  const desktopTable = page.locator("table");
  if ((await desktopTable.count()) > 0) {
    await expect(desktopTable.first()).toBeHidden();
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(500);
  if ((await desktopTable.count()) > 0) {
    await expect(desktopTable.first()).toBeVisible();
  }
});

test("TC-REP-01: /openings and /mistakes render in dark theme with zero console errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    consoleErrors.push(err.message);
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  for (const route of ["/openings", "/mistakes"]) {
    await page.goto(`${BASE_URL}${route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(750);
    const bodyBg = await page.evaluate(() => {
      const el = document.querySelector(".vyuham-canvas") ?? document.body;
      return window.getComputedStyle(el).backgroundColor;
    });
    expect(bodyBg).not.toBe("rgb(255, 255, 255)");
    const pageText = await page.locator("body").innerText();
    expect(pageText).not.toContain("games & study");
  }

  expect(consoleErrors, `Console errors detected: ${consoleErrors.join(" | ")}`).toEqual([]);
});

