import test from "node:test";
import assert from "node:assert/strict";
import {
  GATE0_RATING_THRESHOLD,
  resolveLearnTab,
  resolvePlayerEstimatedRating,
  shouldShowGate0Track,
} from "./learnGating.ts";
import type { LichessSyncPayload, OtbRatingConfig } from "./hub.ts";

function makeSync(overrides: Partial<LichessSyncPayload> = {}): LichessSyncPayload {
  return {
    username: "tester",
    profile_url: "https://lichess.org/@/tester",
    total_games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    rapid: { games: 0, rating: null, prog: 0, prov: false },
    classical: { games: 0, rating: null, prog: 0, prov: false },
    blitz: { games: 0, rating: null, prog: 0, prov: false },
    puzzle: { games: 0, rating: null, prog: 0, prov: false },
    internal_tpr: null,
    blunder_rate_per_game: null,
    recent_games: [],
    top_openings: [],
    synced_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeOtb(rating: number | null): OtbRatingConfig {
  return {
    federation: "FIDE",
    rating,
    targetRating: null,
  };
}

test("resolvePlayerEstimatedRating follows OTB -> Classical -> Rapid -> TPR -> Blitz -> recent game priority", () => {
  assert.equal(resolvePlayerEstimatedRating(null, null), null);
  assert.equal(
    resolvePlayerEstimatedRating(
      makeSync({
        rapid: { games: 10, rating: 1450, prog: 0, prov: false },
        classical: { games: 10, rating: 1520, prog: 0, prov: false },
      }),
      makeOtb(1610),
    ),
    1610,
  );
  assert.equal(
    resolvePlayerEstimatedRating(
      makeSync({
        rapid: { games: 10, rating: 1450, prog: 0, prov: false },
        classical: { games: 10, rating: 1520, prog: 0, prov: false },
      }),
      makeOtb(null),
    ),
    1520,
  );
  assert.equal(
    resolvePlayerEstimatedRating(
      makeSync({
        rapid: { games: 10, rating: 1450, prog: 0, prov: false },
        internal_tpr: 1380,
      }),
    ),
    1450,
  );
  assert.equal(
    resolvePlayerEstimatedRating(makeSync({ internal_tpr: 1380, blitz: { games: 5, rating: 1290, prog: 0, prov: false } })),
    1380,
  );
  assert.equal(
    resolvePlayerEstimatedRating(makeSync({ blitz: { games: 5, rating: 1120, prog: 0, prov: false } })),
    1120,
  );
  assert.equal(
    resolvePlayerEstimatedRating(
      makeSync({
        recent_games: [
          {
            id: "g1",
            url: "https://lichess.org/g1",
            speed: "rapid",
            rated: true,
            status: "mate",
            user_color: "white",
            result_for_user: "win",
            user_rating: 1185,
            opponent_name: "opp",
            created_at: 1,
          },
        ],
      }),
    ),
    1185,
  );
});

test("shouldShowGate0Track enforces 1200 threshold, Guest Mode hiding, and explicit Settings override", () => {
  assert.equal(GATE0_RATING_THRESHOLD, 1200);

  // Under 1200 (non-guest) -> shown automatically
  assert.equal(
    shouldShowGate0Track({ estimatedRating: 1199, isGuestMode: false, showGate0Foundation: false }),
    true,
  );
  // Exactly 1200 or higher -> hidden by default
  assert.equal(
    shouldShowGate0Track({ estimatedRating: 1200, isGuestMode: false, showGate0Foundation: false }),
    false,
  );
  assert.equal(
    shouldShowGate0Track({ estimatedRating: 1750, isGuestMode: false, showGate0Foundation: false }),
    false,
  );
  // Unrated -> hidden by default
  assert.equal(
    shouldShowGate0Track({ estimatedRating: null, isGuestMode: false, showGate0Foundation: false }),
    false,
  );
  // Guest mode -> hidden even if a stale rating < 1200 exists
  assert.equal(
    shouldShowGate0Track({ estimatedRating: 950, isGuestMode: true, showGate0Foundation: false }),
    false,
  );
  // Explicit Settings override -> always shown (1200+ or Guest Mode)
  assert.equal(
    shouldShowGate0Track({ estimatedRating: 2100, isGuestMode: false, showGate0Foundation: true }),
    true,
  );
  assert.equal(
    shouldShowGate0Track({ estimatedRating: null, isGuestMode: true, showGate0Foundation: true }),
    true,
  );
});

test("resolveLearnTab defaults to endgame when Gate 0 is hidden and respects explicit tabs", () => {
  assert.equal(resolveLearnTab(null, false), "endgame");
  assert.equal(resolveLearnTab(undefined, false), "endgame");
  assert.equal(resolveLearnTab("gate0", false), "endgame");
  assert.equal(resolveLearnTab("calc", false), "calc");
  assert.equal(resolveLearnTab("endgame", false), "endgame");

  assert.equal(resolveLearnTab(null, true), "gate0");
  assert.equal(resolveLearnTab("gate0", true), "gate0");
  assert.equal(resolveLearnTab("calc", true), "calc");
  assert.equal(resolveLearnTab("endgame", true), "endgame");
});
