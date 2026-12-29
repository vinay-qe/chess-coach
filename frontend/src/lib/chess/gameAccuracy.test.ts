import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCanonicalGameKey,
  computeMoveAccuracy,
  computeSideAccuracySummary,
  evalToWhiteWinPct,
  loadPersistedGameAnalysis,
  resolveStudioAnalysisView,
  savePersistedGameAnalysis,
} from "./gameAccuracy.ts";

describe("Studio Game Accuracy Calculation", () => {
  it("scores symmetric equal play near 100% for both sides", () => {
    const res = computeSideAccuracySummary([
      { cp: 20, source: "stockfish" },
      { cp: 20, source: "stockfish" },
      { cp: 20, source: "stockfish" },
      { cp: 20, source: "stockfish" },
      { cp: 20, source: "stockfish" },
    ]);
    assert.equal(res.white.acc, 100);
    assert.equal(res.black.acc, 100);
    assert.equal(res.white.evaluatedMoves, 2);
    assert.equal(res.black.evaluatedMoves, 2);
    assert.equal(res.white.totalMoves, 2);
    assert.equal(res.black.totalMoves, 2);
  });

  it("drops White accuracy sharply on a White-only blunder while keeping Black high", () => {
    const res = computeSideAccuracySummary([
      { cp: 30, source: "stockfish" },
      { cp: -450, source: "stockfish" }, // White blunder
      { cp: -450, source: "stockfish" }, // Black preserves advantage
      { cp: -440, source: "stockfish" }, // White plays fine
      { cp: -440, source: "stockfish" }, // Black plays fine
    ]);
    assert.ok(res.white.acc !== null && res.white.acc < 70, `Expected low White acc, got ${res.white.acc}`);
    assert.equal(res.black.acc, 100);
    assert.notEqual(res.white.acc, res.black.acc);
  });

  it("drops Black accuracy sharply on a Black-only blunder while keeping White high", () => {
    const res = computeSideAccuracySummary([
      { cp: 10, source: "pgn" },
      { cp: 10, source: "pgn" },
      { cp: 520, source: "pgn" }, // Black blunder
      { cp: 520, source: "pgn" },
      { cp: 520, source: "pgn" },
    ]);
    assert.equal(res.white.acc, 100);
    assert.ok(res.black.acc !== null && res.black.acc < 60, `Expected low Black acc, got ${res.black.acc}`);
    assert.notEqual(res.white.acc, res.black.acc);
  });

  it("excludes rough material estimates from accuracy coverage counts", () => {
    assert.equal(
      computeMoveAccuracy({ cp: 0, source: "estimate" }, { cp: 300, source: "stockfish" }, true),
      null,
    );
    const res = computeSideAccuracySummary([
      { cp: 0, source: "estimate" },
      { cp: 30, source: "stockfish" },
      { cp: 30, source: "stockfish" },
    ]);
    assert.equal(res.white.acc, null);
    assert.equal(res.white.evaluatedMoves, 0);
    assert.equal(res.white.totalMoves, 1);
    assert.equal(res.black.acc, 100);
    assert.equal(res.black.evaluatedMoves, 1);
    assert.equal(res.black.totalMoves, 1);
    assert.equal(Math.round(evalToWhiteWinPct({ cp: 0, source: "stockfish" })), 50);
  });

  it("gates accuracy, error counts, and Jump to next error strictly behind analyzed state", () => {
    const summary = {
      whiteAcc: 84,
      blackAcc: 71,
      white: { acc: 84, accCount: 4, totalMoves: 4, blunders: 0, mistakes: 1, inaccuracies: 0, brilliants: 0 },
      black: { acc: 71, accCount: 4, totalMoves: 4, blunders: 1, mistakes: 0, inaccuracies: 1, brilliants: 0 },
      errorPlies: [4, 6, 7],
    };

    const unanalyzed = resolveStudioAnalysisView({
      status: "unanalyzed",
      isCached: false,
      summary,
    });
    assert.equal(unanalyzed.whiteAccLabel, "—");
    assert.equal(unanalyzed.blackAccLabel, "—");
    assert.equal(unanalyzed.showBreakdownCounts, false);
    assert.equal(unanalyzed.showJumpToNextError, false);
    assert.equal(unanalyzed.showAnalyzePrimaryCta, true);
    assert.deepEqual(unanalyzed.errorPlies, []);

    const analyzing = resolveStudioAnalysisView({
      status: "analyzing",
      isCached: false,
      progress: { done: 3, total: 9 },
      summary,
    });
    assert.equal(analyzing.whiteAccLabel, "—");
    assert.equal(analyzing.blackAccLabel, "—");
    assert.equal(analyzing.showBreakdownCounts, false);
    assert.equal(analyzing.showJumpToNextError, false);
    assert.equal(analyzing.showAnalyzePrimaryCta, false);
    assert.equal(analyzing.progressLabel, "Analyzing ply 3/9…");
    assert.equal(analyzing.progressPct, 33);

    const analyzed = resolveStudioAnalysisView({
      status: "analyzed",
      isCached: true,
      summary,
    });
    assert.equal(analyzed.whiteAccLabel, "84%");
    assert.equal(analyzed.blackAccLabel, "71%");
    assert.equal(analyzed.showBreakdownCounts, true);
    assert.equal(analyzed.showJumpToNextError, true);
    assert.equal(analyzed.showAnalyzePrimaryCta, false);
    assert.equal(analyzed.isCached, true);
    assert.deepEqual(analyzed.errorPlies, [4, 6, 7]);
  });

  it("hashes canonical game keys deterministically and persists analysis per game", () => {
    const startFen = "start";
    const keyA = buildCanonicalGameKey({
      gameId: "g1",
      startFen,
      movesSan: ["e4", "e5", "Nf3"],
    });
    const keyB = buildCanonicalGameKey({
      gameId: "g1",
      startFen,
      movesSan: ["e4", "e5", "Nf3"],
    });
    const keyDifferentMoves = buildCanonicalGameKey({
      gameId: "g1",
      startFen,
      movesSan: ["d4", "d5", "c4"],
    });
    assert.equal(keyA, keyB);
    assert.notEqual(keyA, keyDifferentMoves);

    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };
    assert.equal(loadPersistedGameAnalysis(keyA, storage), null);
    savePersistedGameAnalysis(
      {
        gameKey: keyA,
        analyzedAt: "2026-12-29T12:00:00Z",
        plyCount: 3,
        evalsByFen: { f1: { cp: 20, source: "stockfish" } },
      },
      storage,
    );
    const loaded = loadPersistedGameAnalysis(keyA, storage);
    assert.ok(loaded);
    assert.equal(loaded.plyCount, 3);
    assert.equal(loadPersistedGameAnalysis(keyDifferentMoves, storage), null);
  });
});
