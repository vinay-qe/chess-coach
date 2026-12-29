import test from "node:test";
import assert from "node:assert/strict";
import {
  adaptCoachState,
  createEmptyReactCoachStore,
  deriveMasteryStage,
  evaluateRealGameTransfer,
  resolveRatingTierBaseline,
  runDeterministicReactCoach,
} from "./adaptiveCoach.ts";
import type { MistakePuzzleItem, SyncedLichessGame } from "./hub.ts";

function makeMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(k: string) {
      return data.get(k) ?? null;
    },
    key(i: number) {
      return [...data.keys()][i] ?? null;
    },
    removeItem(k: string) {
      data.delete(k);
    },
    setItem(k: string, v: string) {
      data.set(k, v);
    },
  };
}

const SAMPLE_MISTAKES: MistakePuzzleItem[] = [
  {
    id: "m1",
    sourceGame: "Game 1",
    sourceType: "online",
    opening: "Italian Game",
    eco: "C54",
    severity: "blunder",
    sideToMove: "white",
    fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5",
    playedSan: "Ng5",
    playedUci: "f3g5",
    bestSan: "c3",
    acceptedUci: ["c2c3"],
    coachExplanation: "Build center first.",
    evalBeforeAfter: "+0.5 -> -1.5",
    solved: false,
    tacticalMotif: "hanging_piece",
    cpLoss: 200,
    playedAt: 1000,
  },
  {
    id: "m2",
    sourceGame: "Game 2",
    sourceType: "online",
    opening: "Italian Game",
    eco: "C54",
    severity: "blunder",
    sideToMove: "white",
    fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5",
    playedSan: "Ng5",
    playedUci: "f3g5",
    bestSan: "c3",
    acceptedUci: ["c2c3"],
    coachExplanation: "Build center first.",
    evalBeforeAfter: "+0.5 -> -1.5",
    solved: false,
    tacticalMotif: "hanging_piece",
    cpLoss: 220,
    playedAt: 2000,
  },
];

test("resolveRatingTierBaseline maps >1200, >1600, >1900, >2200 baselines accurately", () => {
  assert.equal(resolveRatingTierBaseline(1050).tier, "lt1200");
  assert.equal(resolveRatingTierBaseline(1450).tier, "gt1200");
  assert.equal(resolveRatingTierBaseline(1750).tier, "gt1600");
  assert.equal(resolveRatingTierBaseline(2000).tier, "gt1900");
  assert.equal(resolveRatingTierBaseline(2280).tier, "gt2200");
});

test("deriveMasteryStage progresses New -> Learning -> Review -> Mastered", () => {
  assert.equal(deriveMasteryStage(null), "New");
  assert.equal(
    deriveMasteryStage({ drilledCount: 1, repetitions: 1, intervalDays: 1, lastAccuracyPct: 90 }),
    "Learning",
  );
  assert.equal(
    deriveMasteryStage({ drilledCount: 2, repetitions: 2, intervalDays: 6, lastAccuracyPct: 90 }),
    "Review",
  );
  assert.equal(
    deriveMasteryStage({ drilledCount: 4, repetitions: 3, intervalDays: 15, lastAccuracyPct: 92 }),
    "Mastered",
  );
});

test("ReAct Coach observes clk tags, ranks gap_score, caps tasks at 3, and hides Gate 0 for 1600+", () => {
  const games: SyncedLichessGame[] = [
    {
      id: "g1",
      url: "https://lichess.org/abc",
      speed: "rapid",
      rated: true,
      status: "resign",
      user_color: "white",
      result_for_user: "loss",
      opponent_name: "Opp",
      created_at: 5000,
      pgn: '1. e4 {[%clk 0:09:58]} e5 {[%clk 0:09:55]}',
    },
  ];
  const res = runDeterministicReactCoach({
    estimatedRating: 1750,
    mistakes: SAMPLE_MISTAKES,
    syncedGames: games,
    coachStore: createEmptyReactCoachStore(),
    motifEloMap: {
      hanging_material: {
        rating: 1450,
        streak: 0,
        solvedCount: 0,
        retryCount: 0,
        targetPlies: 2,
        lastDelta: null,
        updatedAt: new Date().toISOString(),
      },
    },
  });

  assert.equal(res.observation.hasClkTags, true);
  assert.equal(res.observation.clkTaggedGames, 1);
  assert.ok(res.bottlenecks.length >= 1);
  assert.ok(res.bottlenecks[0].gapScore > 0);
  assert.ok(res.plan.tasks.length <= 3);
  assert.ok(!res.plan.primaryFocus.ctaHref.includes("gate0"));
  assert.ok(res.plan.tasks.some((t) => t.href.includes("mode=quiet")));
});

test("adaptCoachState updates Motif Elo (+45/-35) and SM-2 mastery stages", () => {
  const storage = makeMemoryStorage();
  const win = adaptCoachState({
    motifKey: "hanging_material",
    outcome: "success",
    accuracyPct: 96,
    format: "queue",
    mistakes: SAMPLE_MISTAKES,
    storageOverride: storage,
    nowMs: 1_000_000,
  });
  assert.equal(win.motifElo.rating, 1545);
  assert.equal(win.stage, "Learning");

  const miss = adaptCoachState({
    motifKey: "hanging_material",
    outcome: "retry",
    accuracyPct: 35,
    format: "queue",
    mistakes: SAMPLE_MISTAKES,
    storageOverride: storage,
    nowMs: 2_000_000,
  });
  assert.equal(miss.motifElo.rating, 1510);
});

test("evaluateRealGameTransfer marks resolved or recommends pivot after 10+ games", () => {
  const gamesAfter: SyncedLichessGame[] = Array.from({ length: 12 }, (_, i) => ({
    id: `ga-${i}`,
    url: "",
    speed: "rapid",
    rated: true,
    status: "mate",
    user_color: "white",
    result_for_user: "win",
    opponent_name: "Opp",
    created_at: 10_000 + i * 1000,
  }));

  const resolved = evaluateRealGameTransfer("hanging_material", [], gamesAfter, {
    motifKey: "hanging_material",
    startedAtMs: 5000,
    baselineBlunderRate: 1.0,
    baselineGameCount: 5,
    drillCount: 2,
    pivotCount: 0,
    lastFormat: "queue",
  });
  assert.equal(resolved.status, "resolved");

  const stalledMistakes: MistakePuzzleItem[] = Array.from({ length: 12 }, (_, i) => ({
    ...SAMPLE_MISTAKES[0],
    id: `st-${i}`,
    tacticalMotif: "hanging_material",
    playedAt: 10_500 + i * 1000,
  }));
  const pivot = evaluateRealGameTransfer(
    "hanging_material",
    stalledMistakes,
    gamesAfter,
    {
      motifKey: "hanging_material",
      startedAtMs: 5000,
      baselineBlunderRate: 0.8,
      baselineGameCount: 5,
      drillCount: 2,
      pivotCount: 0,
      lastFormat: "queue",
    },
  );
  assert.equal(pivot.status, "pivot_drill");
  assert.equal(pivot.recommendedPivotFormat, "threat_lab");
});
