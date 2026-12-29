/**
 * Verifies:
 *   1. Analysis Studio (/studio) renders `—` for White and Black accuracy, hides `?? / ? / ?!`
 *      breakdown counts and `Jump to next error`, and shows `Analyze Game` for a newly loaded game.
 *   2. Board-Vision Lab (/learn/vision) Loose-Piece & Ray Sweep accepts direct Chessground board
 *      clicks to increment `Found 1 / N`, and `Reveal Battery Rays` strictly hints without
 *      auto-solving or disabling clicks on remaining loose pieces.
 */
import { test, expect } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3100";

test("Studio renders — accuracy and hides error breakdown before analysis", async ({ page }) => {
  await page.goto(`${BASE_URL}/studio?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  // Load a sample PGN into Studio via direct load textarea
  const samplePgn = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 5. O-O d6";
  await page.getByRole("button", { name: "Load Library / PGN" }).click();
  const textarea = page.locator("textarea").first();
  await textarea.waitFor({ state: "visible", timeout: 10000 });
  await textarea.fill(samplePgn);
  await page.getByRole("button", { name: "Load onto Board" }).click();
  await page.waitForTimeout(800);

  const summary = page.locator('[data-testid="studio-accuracy-summary"]');
  await expect(summary).toBeVisible();
  await expect(summary).toHaveAttribute("data-analysis-status", "unanalyzed");
  await expect(page.locator('[data-testid="studio-white-accuracy"]')).toHaveText("—");
  await expect(page.locator('[data-testid="studio-black-accuracy"]')).toHaveText("—");
  await expect(page.locator('[data-testid="studio-white-errors"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="studio-black-errors"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="studio-jump-next-error-btn"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="studio-analyze-game-primary-btn"]')).toBeVisible();
});

test("Board-Vision Lab accepts board clicks directly and decouples Reveal Battery Rays", async ({ page }) => {
  await page.goto(`${BASE_URL}/learn/vision?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);

  // Starter drill 1 ("Center Tension & Undefended Pieces") has loose pieces on c4, b4, e4
  const foundText = page.locator("main, aside, section").filter({ hasText: /Found \d+ \/ \d+ loose pieces/ }).first();
  await expect(foundText).toContainText(/Found 0 \/ [2-9]/);

  // Click square e4 directly on the Chessground board (pointer-events-none overlay passes through)
  const boardWrap = page.locator('[data-testid="vision-board-wrap"] cg-board');
  const box = await boardWrap.boundingBox();
  expect(box, "Chessground cg-board must have a bounding box").not.toBeNull();
  const sqSize = box!.width / 8;
  // White orientation: file e = col 4, rank 4 = row 4 (from top: 8-4=4)
  await page.mouse.click(box!.x + sqSize * 4.5, box!.y + sqSize * 4.5);
  await expect(page.locator("body")).toContainText(/Found 1 \/ [2-9]/);

  // Reveal Battery Rays MUST be a pure hint: must NOT auto-solve or block clicking remaining loose pieces
  const revealBtn = page.locator('[data-testid="vision-reveal-rays-btn"]');
  await revealBtn.click();
  await expect(revealBtn).toHaveText("Hide Battery Rays");
  await expect(page.locator("body")).toContainText(/Found 1 \/ [2-9]/);

  // Click another loose piece (b4: col 1, row 4) after revealing rays — must still increment!
  await page.mouse.click(box!.x + sqSize * 1.5, box!.y + sqSize * 4.5);
  await expect(page.locator("body")).toContainText(/Found 2 \/ [2-9]/);
});
