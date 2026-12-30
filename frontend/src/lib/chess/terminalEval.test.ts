import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateTerminalFen } from "./terminalEval.ts";

describe("evaluateTerminalFen", () => {
  it("returns negative mate when White is checkmated (Fool's Mate)", () => {
    const foolsMate = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";
    const res = evaluateTerminalFen(foolsMate);
    assert.ok(res);
    assert.equal(res.isComplete, true);
    assert.deepEqual(res.score, { mate: -1, source: "stockfish", depth: 0 });
    assert.deepEqual(res.lines, []);
  });

  it("returns positive mate when Black is checkmated (Scholar's Mate)", () => {
    const scholarsMate = "r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4";
    const res = evaluateTerminalFen(scholarsMate);
    assert.ok(res);
    assert.equal(res.isComplete, true);
    assert.deepEqual(res.score, { mate: 1, source: "stockfish", depth: 0 });
    assert.deepEqual(res.lines, []);
  });

  it("returns 0 cp for stalemate", () => {
    const stalemate = "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1";
    const res = evaluateTerminalFen(stalemate);
    assert.ok(res);
    assert.equal(res.isComplete, true);
    assert.deepEqual(res.score, { cp: 0, source: "stockfish", depth: 0 });
  });

  it("returns 0 cp for insufficient material", () => {
    const bareKings = "8/8/4k3/8/8/4K3/8/8 w - - 0 1";
    const res = evaluateTerminalFen(bareKings);
    assert.ok(res);
    assert.equal(res.isComplete, true);
    assert.deepEqual(res.score, { cp: 0, source: "stockfish", depth: 0 });
  });

  it("returns null for active non-terminal positions and invalid FENs", () => {
    const normal = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    assert.equal(evaluateTerminalFen(normal), null);
    assert.equal(evaluateTerminalFen("not-a-valid-fen"), null);
  });
});
