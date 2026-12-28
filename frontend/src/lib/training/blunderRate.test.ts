import test from "node:test";
import assert from "node:assert/strict";
import { computeBlunderRateSummary } from "./blunderRate.ts";
import type { LichessSyncPayload, MistakePuzzleItem } from "./hub.ts";

function makeSync(
  overrides: Partial<LichessSyncPayload> = {},
): LichessSyncPayload {
  return {
    username: "DemoPlayer",
    profile_url: "https://lichess.org/@/DemoPlayer",
    total_games: 10,
    wins: 5,
    losses: 4,
    draws: 1,
    rapid: { rating: 1500, games: 10, prog: 0, prov: false },
    classical: { rating: null, games: 0, prog: 0, prov: false },
    blitz: { rating: null, games: 0, prog: 0, prov: false },
    puzzle: { rating: null, games: 0, prog: 0, prov: false },
    internal_tpr: null,
    blunder_rate_per_game: 1.0,
    recent_games: [],
    top_openings: [],
    synced_at: "2026-12-27T00:00:00Z",
    ...overrides,
  };
}

function makeMistake(
  overrides: Partial<MistakePuzzleItem> = {},
): MistakePuzzleItem {
  return {
    id: "mistake-1",
    sourceGame: "Club Study · Game 1",
    sourceType: "study",
    opening: "Italian Game",
    eco: "C50",
    severity: "blunder",
    sideToMove: "white",
    fen: "",
    playedSan: "Qh5",
    playedUci: "d1h5",
    bestSan: "d3",
    acceptedUci: ["d2d3"],
    coachExplanation: "Hangs piece",
    evalBeforeAfter: "+0.5 → -2.1",
    solved: false,
    ...overrides,
  };
}

test("blends 1 Lichess server-analyzed game + 3 Study/OTB games accurately with tooltip", () => {
  const sync = makeSync({
    recent_games: [
      {
        id: "abc12345",
        url: "https://lichess.org/abc12345",
        speed: "rapid",
        rated: true,
        status: "resign",
        user_color: "white",
        result_for_user: "loss",
        opponent_name: "OppOne",
        created_at: 1,
        blunders: 1,
      },
      {
        id: "def67890",
        url: "https://lichess.org/def67890",
        speed: "rapid",
        rated: true,
        status: "mate",
        user_color: "black",
        result_for_user: "win",
        opponent_name: "OppTwo",
        created_at: 2,
        blunders: null,
      },
    ],
  });

  const mistakes: MistakePuzzleItem[] = [
    // Game A: 2 blunders
    makeMistake({ id: "s-1", sourceGame: "Club Study · Round 1", severity: "blunder" }),
    makeMistake({ id: "s-2", sourceGame: "Club Study · Round 1", severity: "mistake", cpLoss: 240 }),
    // Game B: 3 blunders
    makeMistake({ id: "s-3", sourceGame: "Club Study · Round 2", severity: "blunder" }),
    makeMistake({ id: "s-4", sourceGame: "Club Study · Round 2", severity: "blunder" }),
    makeMistake({ id: "s-5", sourceGame: "Club Study · Round 2", severity: "blunder" }),
    // Game C: 2 blunders
    makeMistake({ id: "s-6", sourceGame: "OTB Swiss · Rd 3", severity: "blunder" }),
    makeMistake({ id: "s-7", sourceGame: "OTB Swiss · Rd 3", severity: "blunder" }),
  ];

  const summary = computeBlunderRateSummary(sync, mistakes);
  assert.ok(summary);
  assert.equal(summary.totalBlunders, 8);
  assert.equal(summary.analyzedGames, 4);
  assert.equal(summary.lichessAnalyzedGames, 1);
  assert.equal(summary.localAnalyzedGames, 3);
  assert.equal(summary.unanalyzedLichessGames, 1);
  assert.equal(summary.ratePerGame, 2.0);
  assert.equal(summary.label, "2.0 / game · n=4");
  assert.equal(
    summary.tooltip,
    "8 blunders across 4 analyzed games (1 Lichess + 3 Study/OTB/local) · 1 recent Lichess game unanalyzed",
  );
});

test("deduplicates Lichess server-analyzed game mistakes by ID and sourceGame", () => {
  const sync = makeSync({
    recent_games: [
      {
        id: "AbCd1234",
        url: "https://lichess.org/AbCd1234",
        speed: "rapid",
        rated: true,
        status: "resign",
        user_color: "white",
        result_for_user: "loss",
        opponent_name: "RivalX",
        created_at: 1,
        blunders: 2,
      },
    ],
  });

  const mistakes: MistakePuzzleItem[] = [
    // Duplicate by ID prefix
    makeMistake({ id: "lichess-mistake-AbCd1234-12", sourceGame: "Other Label", severity: "blunder" }),
    makeMistake({ id: "wasm-abcd1234-14", sourceGame: "Other Label 2", severity: "blunder" }),
    // Duplicate by sourceGame label
    makeMistake({ id: "dev-xyz99999-8", sourceGame: "Lichess rapid vs RivalX", severity: "blunder" }),
  ];

  const summary = computeBlunderRateSummary(sync, mistakes);
  assert.ok(summary);
  assert.equal(summary.totalBlunders, 2);
  assert.equal(summary.analyzedGames, 1);
  assert.equal(summary.lichessAnalyzedGames, 1);
  assert.equal(summary.localAnalyzedGames, 0);
  assert.equal(summary.label, "2.0 / game · n=1");
});

test("includes clean local games (only mistakes/inaccuracies) in denominator", () => {
  const mistakes: MistakePuzzleItem[] = [
    makeMistake({ id: "m1", sourceGame: "Study · Game A", severity: "blunder" }),
    makeMistake({ id: "m2", sourceGame: "Study · Game A", severity: "blunder" }),
    makeMistake({ id: "m3", sourceGame: "Study · Game B", severity: "mistake", cpLoss: 110 }),
    makeMistake({ id: "m4", sourceGame: "Study · Game C", severity: "inaccuracy", cpLoss: 65 }),
  ];

  const summary = computeBlunderRateSummary(null, mistakes);
  assert.ok(summary);
  assert.equal(summary.totalBlunders, 2);
  assert.equal(summary.analyzedGames, 3);
  assert.equal(summary.ratePerGame, 0.67);
  assert.equal(summary.label, "0.7 / game · n=3");
  assert.equal(
    summary.tooltip,
    "2 blunders across 3 analyzed games (3 Study/OTB/local)",
  );
});

test("skips unverified opening deviations", () => {
  const mistakes: MistakePuzzleItem[] = [
    makeMistake({
      id: "dev-1",
      sourceGame: "OTB · Round 4",
      severity: "mistake",
      tacticalMotif: "opening_deviation",
      engineVerified: false,
      cpLoss: null,
    }),
    makeMistake({
      id: "dev-2",
      sourceGame: "OTB · Round 5",
      severity: "blunder",
      tacticalMotif: "opening_deviation",
      engineVerified: true,
      cpLoss: 260,
    }),
  ];

  const summary = computeBlunderRateSummary(null, mistakes);
  assert.ok(summary);
  assert.equal(summary.totalBlunders, 1);
  assert.equal(summary.analyzedGames, 1);
  assert.equal(summary.label, "1.0 / game · n=1");
});

test("returns null when zero analyzed games exist and no cached rate is set", () => {
  const sync = makeSync({ blunder_rate_per_game: null, recent_games: [] });
  assert.equal(computeBlunderRateSummary(sync, []), null);
  assert.equal(computeBlunderRateSummary(null, []), null);
});
