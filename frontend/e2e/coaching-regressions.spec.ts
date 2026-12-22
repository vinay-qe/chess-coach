import { expect, test } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";

function makeRegressionFixtures() {
  const recent_games = Array.from({ length: 25 }, (_, index) => ({
    id: `fixture-${index}`,
    url: `https://lichess.org/fixture-${index}`,
    speed: "rapid",
    rated: true,
    status: "mate",
    user_color: "white" as const,
    result_for_user: "win" as const,
    opponent_name: "Opponent",
    created_at: index,
    pgn: [
      `[Event "Fixture ${index}"]`,
      '[White "NagunV"]',
      '[Black "Opponent"]',
      '[ECO "C20"]',
      '[Opening "King\'s Pawn Game"]',
      "",
      "1. e4 {[%eval +0.20]} e5 {[%eval +4.32]} 2. Nf3 {[%eval +0.79] mistake: d4 was best} Nc6 *",
    ].join("\n"),
  }));

  return {
    profile: {
      displayName: "NagunV",
      email: null,
      lichessHandle: "NagunVChess",
    },
    sync: {
      username: "NagunVChess",
      profile_url: "https://lichess.org/@/NagunVChess",
      total_games: 25,
      wins: 25,
      losses: 0,
      draws: 0,
      rapid: { games: 25, rating: 1800, prog: 0, prov: false },
      classical: { games: 0, rating: null, prog: 0, prov: false },
      blitz: { games: 0, rating: null, prog: 0, prov: false },
      puzzle: { games: 0, rating: null, prog: 0, prov: false },
      internal_tpr: null,
      blunder_rate_per_game: null,
      recent_games,
      top_openings: [],
      synced_at: new Date().toISOString(),
    },
  };
}

test.describe("coaching UI regressions", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const fixtures = makeRegressionFixtures();
    await page.addInitScript(({ profile, sync }) => {
      localStorage.setItem("vyuham.shellProfile.v1", JSON.stringify(profile));
      localStorage.setItem("aichess_lichess_sync_v2", JSON.stringify(sync));
    }, fixtures);
  });

  test("Mistake Queue pagination buttons remain inside the card at 1280x720", async ({
    page,
  }) => {
    await page.goto(`${BASE_URL}/mistakes`);
    const pageLabel = page.getByText("Page 1 of 4");
    await expect(pageLabel).toBeVisible();
    const pagination = pageLabel.locator("xpath=..");
    const card = pageLabel.locator("xpath=ancestor::div[contains(@class,'vyuham-card')][1]");

    const bounds = await pagination.evaluate((element) => {
      const cardElement = element.closest(".vyuham-card");
      if (!cardElement) throw new Error("Pagination card wrapper not found");
      const cardRect = cardElement.getBoundingClientRect();
      const buttons = Array.from(element.querySelectorAll("button")).map((button) => {
        const rect = button.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      });
      return {
        cardLeft: cardRect.left,
        cardRight: cardRect.right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        buttons,
      };
    });

    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth + 1);
    for (const button of bounds.buttons) {
      expect(button.left).toBeGreaterThanOrEqual(bounds.cardLeft);
      expect(button.right).toBeLessThanOrEqual(bounds.cardRight);
    }
    await expect(card).toBeVisible();
  });

  test("shared navigation has one account identity and an explicit sync label", async ({
    page,
  }) => {
    await page.goto(`${BASE_URL}/mistakes`);
    const primaryNavigation = page
      .getByRole("navigation", { name: "Primary navigation" })
      .last();
    const accountControl = primaryNavigation.getByRole("button", {
      name: "Sign out",
    });
    await expect(accountControl).toHaveCount(1);
    await expect(accountControl.getByText("NagunV", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Synced: @NagunVChess/ }),
    ).toBeVisible();
  });

  test("Socratic diagnosis uses the eval regime instead of generic advantage copy", async ({
    page,
  }) => {
    await page.goto(`${BASE_URL}/mistakes?id=game-mistake-fixture-0-3`);
    await expect(page.getByText(/reduced a decisive advantage/)).toBeVisible();
    await expect(page.getByText(/\+4\.32 → \+0\.79/)).toBeVisible();
  });

  test("Studio explanation shows a non-empty Line continuation", async ({ page }) => {
    await page.goto(`${BASE_URL}/studio`);
    await page.getByRole("button", { name: "Load Library / PGN" }).click();
    await page
      .getByRole("textbox", { name: "Paste PGN or single-line FEN..." })
      .fill(
        '[Event "Coach Fixture"]\n[White "NagunV"]\n[Black "Opponent"]\n[ECO "C20"]\n[Opening "King\'s Pawn Game"]\n\n1. e4 {[%eval +0.20]} e5 {[%eval +4.32]} 2. Nf3 {[%eval +0.79] mistake: d4 was best} Nc6 *',
      );
    await page.getByRole("button", { name: "Load onto Board" }).click();
    await expect(page.getByRole("button", { name: "Next move" })).toBeEnabled();
    for (let ply = 0; ply < 3; ply += 1) {
      await page.getByRole("button", { name: "Next move" }).click();
    }

    const coachExplanation = page.locator("p").filter({ hasText: "Line:" }).first();
    await expect(coachExplanation).toContainText(/Line:\s+\S+/);
    await expect(page.getByRole("button", { name: "Retry Position" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Show Threat Line" })).toBeVisible();
  });
});
