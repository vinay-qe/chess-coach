import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeMoveAccuracy,
  computeSideAccuracySummary,
  evalToWhiteWinPct,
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
});
