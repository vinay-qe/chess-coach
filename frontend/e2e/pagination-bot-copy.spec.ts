/**
 * Verifies:
 *   1. /mistakes Queue Controller PaginationBar keeps Prev, up to 3 page numbers, and Next on
 *      a single horizontal line with zero wrapping and zero horizontal overflow in the right rail
 *      (including mid-window pages like Page 3 of 5).
 *   2. /openings (main right rail & ?mode=spar) and /studio standardize bot-match copy to
 *      "Player vs. Bot" / "Player vs. <Persona>" and "Idle · Ready to play".
 */
import { test, expect } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3100";

function buildSeedMistakes(count: number) {
  const fens = [
    "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
    "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
    "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
  ];
  return Array.from({ length: count }, (_, idx) => ({
    id: `e2e-mistake-${idx + 1}`,
    sourceGame: `Test Game ${idx + 1}`,
    sourceType: "online" as const,
    sourceDetail: "rapid",
    opening: "Italian Game",
    eco: "C50",
    severity: idx % 3 === 0 ? ("blunder" as const) : ("mistake" as const),
    sideToMove: idx % 2 === 0 ? ("white" as const) : ("black" as const),
    fen: fens[idx % fens.length],
    playedSan: `Q${idx}`,
    playedUci: `a${(idx % 7) + 1}b${(idx % 7) + 1}`,
    bestSan: "Nf3",
    acceptedUci: ["g1f3"],
    coachExplanation: "Synthetic E2E mistake item for pagination verification.",
    evalBeforeAfter: "+1.0 -> -1.5",
    solved: false,
    cpLoss: 180,
    tacticalRefutation: true,
    engineVerified: true,
  }));
}

function buildSeedStudy() {
  const nodes = {
    r0: { id: "r0", parent_id: null, ply: 0, fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", shapes: [], children: ["n1"] },
    n1: { id: "n1", parent_id: "r0", ply: 1, fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", san: "e4", uci: "e2e4", shapes: [], children: ["n2"] },
    n2: { id: "n2", parent_id: "n1", ply: 2, fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", san: "e5", uci: "e7e5", shapes: [], children: ["n3"] },
    n3: { id: "n3", parent_id: "n2", ply: 3, fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2", san: "Nf3", uci: "g1f3", shapes: [], children: ["n4"] },
    n4: { id: "n4", parent_id: "n3", ply: 4, fen: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3", san: "Nc6", uci: "b8c6", shapes: [], children: ["n5"] },
    n5: { id: "n5", parent_id: "n4", ply: 5, fen: "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3", san: "Bc4", uci: "f1c4", shapes: [], children: ["n6"] },
    n6: { id: "n6", parent_id: "n5", ply: 6, fen: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", san: "Bc5", uci: "f8c5", shapes: [], children: [] },
  };
  return [
    {
      local_id: "e2e-study-1",
      imported_at: "2026-12-29T00:00:00.000Z",
      source: "pgn",
      name: "Italian Repertoire",
      relation: "own",
      chapters: [
        {
          index: 0,
          name: "Italian Game Mainline",
          orientation: "white",
          initial_fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
          eco: "C50",
          opening: "Italian Game",
          pgn: '[Event "Italian"]\n[ECO "C50"]\n[Opening "Italian Game"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *',
          root_id: "r0",
          nodes,
          mainline_ply_count: 6,
          variation_count: 0,
          comment_count: 0,
        },
      ],
    },
  ];
}

test("Mistakes Queue Controller pagination stays single-line without overflow", async ({ page }) => {
  await page.addInitScript((mistakes) => {
    window.localStorage.setItem("vyuham_wasm_extracted_mistakes_v1", JSON.stringify(mistakes));
  }, buildSeedMistakes(40));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/mistakes?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(600);

  const panel = page.locator('[data-testid="queue-controller-panel"]');
  await expect(panel).toBeVisible({ timeout: 10000 });
  const controls = panel.locator('[data-testid="pagination-controls"]');
  await expect(controls).toBeVisible({ timeout: 10000 });

  const assertSingleLine = async (label: string) => {
    const metrics = await page.evaluate(() => {
      const panelEl = document.querySelector('[data-testid="queue-controller-panel"]');
      const controlsEl = document.querySelector('[data-testid="pagination-controls"]');
      if (!panelEl || !controlsEl) return null;
      const buttons = Array.from(controlsEl.querySelectorAll("button"));
      const rects = buttons.map((b) => {
        const r = b.getBoundingClientRect();
        return { text: b.textContent?.trim() ?? "", top: r.top, height: r.height, right: r.right };
      });
      const panelRect = panelEl.getBoundingClientRect();
      const numericButtons = rects.filter((r) => /^\d+$/.test(r.text));
      return {
        rects,
        numericLabels: numericButtons.map((b) => b.text),
        panelScrollWidth: panelEl.scrollWidth,
        panelClientWidth: panelEl.clientWidth,
        panelRight: panelRect.right,
        controlsScrollWidth: controlsEl.scrollWidth,
        controlsClientWidth: controlsEl.clientWidth,
      };
    });

    expect(metrics, `${label}: metrics missing`).not.toBeNull();
    expect(metrics!.numericLabels.length, `${label}: cap visible window to 3`).toBeLessThanOrEqual(3);
    expect(metrics!.panelScrollWidth, `${label}: panel horizontal overflow`).toBeLessThanOrEqual(metrics!.panelClientWidth + 1);
    expect(metrics!.controlsScrollWidth, `${label}: controls horizontal overflow`).toBeLessThanOrEqual(metrics!.controlsClientWidth + 1);

    const firstTop = metrics!.rects[0].top;
    for (const r of metrics!.rects) {
      expect(Math.abs(r.top - firstTop), `${label}: Button "${r.text}" wrapped`).toBeLessThanOrEqual(2);
      expect(r.right, `${label}: Button "${r.text}" overflowed panel`).toBeLessThanOrEqual(metrics!.panelRight + 1);
    }
    return metrics!.numericLabels;
  };

  const page1Labels = await assertSingleLine("page 1 of 5");
  expect(page1Labels).toEqual(["1", "2", "3"]);

  // Advance to page 3 and verify sliding window [2, 3, 4]
  await controls.getByRole("button", { name: "3" }).click();
  await page.waitForTimeout(200);
  const page3Labels = await assertSingleLine("page 3 of 5");
  expect(page3Labels).toEqual(["2", "3", "4"]);
});

test("Openings right rail and mode=spar use Player vs. Bot copy", async ({ page }) => {
  await page.addInitScript((studies) => {
    window.localStorage.setItem("chess_coach_studies_v1", JSON.stringify(studies));
  }, buildSeedStudy());

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/openings?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(600);

  const card = page.locator('[data-testid="openings-maia-card"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  await expect(card).toContainText("Player vs. Bot");
  await expect(card).toContainText("Idle · Ready to play");
  await expect(page.locator('[data-testid="openings-spar-maia-btn"]')).toHaveText(/^Player vs\. /i);

  await page.goto(`${BASE_URL}/openings?mode=spar&demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(600);

  await expect(page.locator('[data-testid="openings-spar-bar"]')).toContainText("Player vs. Bot");
  await expect(page.locator("header")).toContainText("Player vs. Bot");
  await expect(page.locator('[data-testid="openings-maia-card"]')).toContainText("Player vs. Bot");
  await expect(page.locator('[data-testid="openings-spar-maia-btn"]')).toHaveText(/^Player vs\. /i);
});

test("Studio top bar uses Player vs. Bot copy", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/studio?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);

  await expect(page.locator('[data-testid="studio-spar-maia-btn"]')).toHaveText("Player vs. Bot");
});
