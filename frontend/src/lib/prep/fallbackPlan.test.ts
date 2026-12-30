import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDossierMarkdown,
  buildOtbPublicLookupLinks,
  buildRatingBandFallbackPlan,
  formatOpponentDisplayName,
} from "./fallbackPlan.ts";

describe("buildRatingBandFallbackPlan", () => {
  it("maps rating ranges to the expected Maia tiers and unrated fallback", () => {
    assert.equal(
      buildRatingBandFallbackPlan({ classical: 1180, rapid: null, blitz: null }).maiaElo,
      1100,
    );
    assert.equal(
      buildRatingBandFallbackPlan({ classical: 1542, rapid: 1627, blitz: 1461 }).maiaElo,
      1500,
    );
    assert.equal(
      buildRatingBandFallbackPlan({ classical: 1850, rapid: null, blitz: null }).maiaElo,
      1900,
    );
    assert.equal(
      buildRatingBandFallbackPlan({ classical: 2140, rapid: null, blitz: null }).maiaElo,
      2200,
    );
    const unrated = buildRatingBandFallbackPlan({
      classical: null,
      rapid: null,
      blitz: null,
    });
    assert.equal(unrated.maiaElo, 1500);
    assert.equal(unrated.bandLabel, "Unrated / General OTB");
    assert.equal(unrated.ratingBreakdown.length, 0);
  });

  it("produces rating breakdown and spread note when rapid exceeds standard", () => {
    const plan = buildRatingBandFallbackPlan({
      classical: 1542,
      rapid: 1627,
      blitz: 1461,
    });
    assert.equal(plan.primaryRating, 1542);
    assert.equal(plan.bandLabel, "1460–1630 OTB Band");
    assert.deepEqual(plan.ratingBreakdown, [
      { label: "Standard", value: 1542 },
      { label: "Rapid", value: 1627 },
      { label: "Blitz", value: 1461 },
    ]);
    assert.match(plan.ratingSpreadNote, /85 points above Standard/);
    assert.equal(plan.prepChecklist.length, 3);
  });

  it("produces classical-above-blitz spread note when classical is much higher", () => {
    const plan = buildRatingBandFallbackPlan({
      classical: 1750,
      rapid: 1720,
      blitz: 1610,
    });
    assert.equal(plan.maiaElo, 1900);
    assert.match(plan.ratingSpreadNote, /140 points above Blitz/);
  });
});

describe("buildOtbPublicLookupLinks", () => {
  it("builds FIDE profile link and URL-encoded Lichess search link", () => {
    const links = buildOtbPublicLookupLinks({
      name: "Demo OTB Player",
      federation: "FIDE",
      federationId: "9900112",
      profileUrl: null,
    });
    const byLabel = new Map(links.map((l) => [l.label, l.href]));
    assert.equal(byLabel.get("FIDE Profile"), "https://ratings.fide.com/profile/9900112");
    assert.equal(
      byLabel.get("Lichess Search"),
      "https://lichess.org/player/search?q=Demo%20OTB%20Player",
    );
    assert.equal(byLabel.has("Chess-Results"), true);
    assert.equal(byLabel.has("CFC Ratings"), true);
    assert.equal(byLabel.has("ChessBase DB"), true);
  });

  it("builds CFC profile link and omits duplicate generic CFC Ratings link", () => {
    const links = buildOtbPublicLookupLinks({
      name: "Club Player",
      federation: "CFC",
      federationId: "123456",
      profileUrl: null,
    });
    const byLabel = new Map(links.map((l) => [l.label, l.href]));
    assert.equal(
      byLabel.get("CFC Profile"),
      "https://www.chess.ca/en/ratings/p/?id=123456",
    );
    assert.equal(byLabel.has("CFC Ratings"), false);
  });
});

describe("buildDossierMarkdown", () => {
  it("includes rating breakdown, hall notes, and fallback plan when 0 games are parsed", () => {
    const md = buildDossierMarkdown({
      platform: "otb",
      username: "Demo OTB Player",
      federation: "FIDE",
      federation_id: "9900112",
      ratings: { classical: 1542, rapid: 1627, blitz: 1461 },
      total_games_sampled: 0,
      recent_30d_games: 0,
      recent_form: { wins: 0, draws: 0, losses: 0, win_rate: 0 },
      avg_acpl: null,
      blunder_rate_per_game: null,
      as_white: [],
      as_black: [],
      style_notes: ["No public handle auto-linked."],
      hall_notes: "Board 4, Round 2 — keep clock buffer.",
    });
    assert.match(md, /Standard 1542 \/ Rapid 1627 \/ Blitz 1461/);
    assert.match(md, /## Hall Notes\nBoard 4, Round 2 — keep clock buffer\./);
    assert.match(md, /## Rating-Band Fallback Practice Plan/);
    assert.match(md, /Aryabhata · 1500/);
    assert.match(md, /_Unverified — 0 games parsed\._/);
  });

  it("omits fallback plan when games are already parsed", () => {
    const md = buildDossierMarkdown({
      platform: "lichess",
      username: "demo_alias",
      federation: "FIDE",
      federation_id: "9900112",
      ratings: { classical: 1542, rapid: 1610, blitz: null },
      total_games_sampled: 12,
      recent_30d_games: 4,
      recent_form: { wins: 7, draws: 2, losses: 3, win_rate: 66.7 },
      avg_acpl: 42,
      blunder_rate_per_game: 1.2,
      as_white: [{ eco: "C50", name: "Italian Game", games: 6, weighted_share_pct: 50, win_rate: 60 }],
      as_black: [{ eco: "B20", name: "Sicilian Defense", games: 6, weighted_share_pct: 50, win_rate: 70 }],
      style_notes: [],
    });
    assert.doesNotMatch(md, /Rating-Band Fallback Practice Plan/);
    assert.match(md, /C50 Italian Game/);
    assert.match(md, /B20 Sicilian Defense/);
  });
});

describe("formatOpponentDisplayName", () => {
  it("prepends @ only for plain online handles and avoids double-@ on linked FIDE names", () => {
    assert.equal(formatOpponentDisplayName("lichess", "demo_alias"), "@demo_alias");
    assert.equal(formatOpponentDisplayName("chesscom", "@demo_alias"), "@demo_alias");
    assert.equal(
      formatOpponentDisplayName("lichess", "Demo OTB Opponent (@demo_alias)"),
      "Demo OTB Opponent (@demo_alias)",
    );
    assert.equal(formatOpponentDisplayName("otb", "Demo OTB Opponent"), "Demo OTB Opponent");
  });
});
