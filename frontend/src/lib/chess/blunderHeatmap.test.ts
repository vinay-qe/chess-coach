import test from "node:test";
import assert from "node:assert/strict";
import { buildBlunderSquareHeatmap, extractBlunderSquare } from "./blunderHeatmap.ts";
import type { MistakePuzzleItem } from "../training/hub.ts";

const ITEMS: MistakePuzzleItem[] = [
  {
    id: "h1",
    sourceGame: "G1",
    sourceType: "online",
    opening: "Italian",
    eco: "C54",
    severity: "blunder",
    sideToMove: "white",
    fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5",
    playedSan: "Ng5",
    playedUci: "f3g5",
    bestSan: "c3",
    acceptedUci: ["c2c3"],
    coachExplanation: "",
    evalBeforeAfter: "",
    solved: false,
    cpLoss: 200,
  },
  {
    id: "h2",
    sourceGame: "G2",
    sourceType: "online",
    opening: "Italian",
    eco: "C54",
    severity: "mistake",
    sideToMove: "black",
    fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5",
    playedSan: "Ng5",
    playedUci: "",
    bestSan: "c3",
    acceptedUci: ["c2c3"],
    coachExplanation: "",
    evalBeforeAfter: "",
    solved: true,
    cpLoss: 150,
  },
];

test("extractBlunderSquare extracts destination from UCI and falls back to chess.js SAN", () => {
  assert.equal(extractBlunderSquare(ITEMS[0]), "g5");
  assert.equal(extractBlunderSquare(ITEMS[1]), "g5");
});

test("buildBlunderSquareHeatmap aggregates 64 squares with intensity and side filtering", () => {
  const report = buildBlunderSquareHeatmap(ITEMS, "both");
  assert.equal(report.cells.length, 64);
  assert.equal(report.bySquare.g5.count, 2);
  assert.equal(report.bySquare.g5.unsolvedCount, 1);
  assert.equal(report.bySquare.g5.intensity, 4);
  assert.equal(report.hotSquares[0].square, "g5");

  const whiteOnly = buildBlunderSquareHeatmap(ITEMS, "white");
  assert.equal(whiteOnly.bySquare.g5.count, 1);
});
