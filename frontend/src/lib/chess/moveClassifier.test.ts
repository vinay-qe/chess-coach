import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess } from "chess.js";
import {
  classifyMoveQuality,
  computeCpLossForSide,
  parseDirectFenOrPgnInput,
  summarizeGameAccuracy,
} from "./moveClassifier.ts";

describe("computeCpLossForSide", () => {
  it("computes cp loss cleanly for white and black perspectives", () => {
    const whiteLoss = computeCpLossForSide({ cp: 120 }, { cp: -90 }, "white");
    assert.equal(whiteLoss.cpLoss, 210);
    assert.equal(whiteLoss.allowedMate, false);

    const blackLoss = computeCpLossForSide({ cp: -80 }, { cp: 140 }, "black");
    assert.equal(blackLoss.cpLoss, 220);
    assert.equal(blackLoss.allowedMate, false);

    const improved = computeCpLossForSide({ cp: 30 }, { cp: 100 }, "white");
    assert.equal(improved.cpLoss, 0);
  });

  it("flags newly allowed checkmate for the moving side", () => {
    const res = computeCpLossForSide({ cp: 50 }, { mate: -2 }, "white");
    assert.equal(res.allowedMate, true);
    assert.ok((res.cpLoss ?? 0) >= 900);

    const blackMate = computeCpLossForSide({ cp: -30 }, { mate: 3 }, "black");
    assert.equal(blackMate.allowedMate, true);
  });
});

describe("classifyMoveQuality", () => {
  it("classifies blunder, mistake, inaccuracy, best, brilliant, and mate", () => {
    const blunder = classifyMoveQuality({
      san: "Qh5",
      side: "white",
      ply: 5,
      evalBefore: { cp: 40 },
      evalAfter: { cp: -210 },
      bestSan: "Nf3",
      bestLineSan: ["Nf3", "Nc6", "Bb5"],
    });
    assert.equal(blunder.quality, "blunder");
    assert.equal(blunder.glyph, "??");
    assert.match(blunder.explanation, /Nf3/);

    const mistake = classifyMoveQuality({
      san: "h3",
      side: "white",
      ply: 7,
      evalBefore: { cp: 60 },
      evalAfter: { cp: -60 },
      bestSan: "d4",
    });
    assert.equal(mistake.quality, "mistake");
    assert.equal(mistake.glyph, "?");

    const inaccuracy = classifyMoveQuality({
      san: "a3",
      side: "white",
      ply: 9,
      evalBefore: { cp: 50 },
      evalAfter: { cp: -10 },
      bestSan: "c3",
    });
    assert.equal(inaccuracy.quality, "inaccuracy");
    assert.equal(inaccuracy.glyph, "?!");

    const best = classifyMoveQuality({
      san: "Nf3",
      side: "white",
      ply: 3,
      evalBefore: { cp: 30 },
      evalAfter: { cp: 30 },
      bestSan: "Nf3",
    });
    assert.equal(best.quality, "best");
    assert.equal(best.glyph, "★");

    const brilliant = classifyMoveQuality({
      san: "Bxf7+",
      side: "white",
      ply: 11,
      evalBefore: { cp: 40 },
      evalAfter: { cp: 260 },
      nag: "!!",
    });
    assert.equal(brilliant.quality, "brilliant");
    assert.equal(brilliant.glyph, "!!");

    const mateBlunder = classifyMoveQuality({
      san: "f3",
      side: "white",
      ply: 1,
      evalBefore: { cp: 20 },
      evalAfter: { mate: -2 },
    });
    assert.equal(mateBlunder.quality, "blunder");
    assert.match(mateBlunder.explanation, /mating/i);
  });
});

describe("summarizeGameAccuracy", () => {
  it("computes side accuracies, counts, and flagged plies", () => {
    const summary = summarizeGameAccuracy([
      { ply: 1, side: "white", quality: "best", cpLoss: 0 },
      { ply: 2, side: "black", quality: "inaccuracy", cpLoss: 65 },
      { ply: 3, side: "white", quality: "blunder", cpLoss: 280 },
      { ply: 4, side: "black", quality: "mistake", cpLoss: 130 },
    ]);

    assert.equal(summary.whiteCounts.blunder, 1);
    assert.equal(summary.whiteCounts.mistake, 0);
    assert.equal(summary.blackCounts.inaccuracy, 1);
    assert.equal(summary.blackCounts.mistake, 1);
    assert.deepEqual(summary.flaggedPlies, [2, 3, 4]);
    assert.ok(summary.whiteAccuracy !== null && summary.whiteAccuracy < 100);
    assert.ok(summary.blackAccuracy !== null && summary.blackAccuracy < 100);
  });
});

describe("parseDirectFenOrPgnInput", () => {
  it("parses valid FEN derived dynamically via chess.js", () => {
    const board = new Chess();
    board.move("e4");
    board.move("e5");
    board.move("Nf3");
    const dynamicFen = board.fen();

    const parsed = parseDirectFenOrPgnInput(dynamicFen);
    assert.equal(parsed.kind, "fen");
    if (parsed.kind === "fen") {
      assert.equal(parsed.initialFen, dynamicFen);
      assert.equal(parsed.movesSan.length, 0);
    }
  });

  it("parses valid PGN movetext and headers", () => {
    const pgn = '[Event "Test Match"]\n[White "Alpha"]\n[Black "Beta"]\n\n1. e4 e5 2. Nf3 Nc6 3. d4 exd4 *';
    const parsed = parseDirectFenOrPgnInput(pgn);
    assert.equal(parsed.kind, "pgn");
    if (parsed.kind === "pgn") {
      assert.equal(parsed.headers.Event, "Test Match");
      assert.equal(parsed.movesSan.length, 6);
    }
  });

  it("returns structured error for invalid input", () => {
    const empty = parseDirectFenOrPgnInput("   ");
    assert.equal(empty.kind, "error");

    const invalid = parseDirectFenOrPgnInput("not-a-valid-pgn-or-fen-123");
    assert.equal(invalid.kind, "error");
  });
});
