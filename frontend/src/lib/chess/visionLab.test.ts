import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import {
  buildCoverAndMoveDrills,
  buildLoosePieceSweepDrills,
  buildWhatChangedDrills,
  computeLooseSquares,
  createEmptyVisionLabStats,
  generateLocalCoordinateSprint,
  isLightSquare,
  recordCoordinateSprintResult,
  recordSweepResult,
} from "./visionLab.ts";

test("visionLab source contains zero hardcoded FEN literals", () => {
  const filePath = fileURLToPath(new URL("./visionLab.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  const fenRegex = /\b[prnbqkPRNBQK1-8]{1,8}(?:\/[prnbqkPRNBQK1-8]{1,8}){7}\s+[wb]/;
  assert.equal(fenRegex.test(src), false, "Must not contain hardcoded FEN literals");
});

test("coordinate sprint square color parity matches standard chessboard", () => {
  assert.equal(isLightSquare("a1"), false);
  assert.equal(isLightSquare("h1"), true);
  assert.equal(isLightSquare("d4"), false);
  assert.equal(isLightSquare("e4"), true);

  const targets = generateLocalCoordinateSprint(30, 99);
  assert.equal(targets.length, 30);
  for (let i = 1; i < targets.length; i += 1) {
    assert.notEqual(targets[i].square, targets[i - 1].square, "No immediate duplicate targets");
  }
});

test("all 3 tactical vision drill builders produce valid chess.js positions", () => {
  const sweeps = buildLoosePieceSweepDrills();
  assert.equal(sweeps.length, 3);
  for (const s of sweeps) {
    const chess = new Chess(s.fen);
    assert.equal(chess.isGameOver(), false);
    assert.ok(s.looseSquares.length > 0, `${s.id} should contain loose squares`);
    assert.deepEqual(computeLooseSquares(s.fen), s.looseSquares);
  }

  const wc = buildWhatChangedDrills();
  assert.equal(wc.length, 3);
  for (const d of wc) {
    assert.ok(new Chess(d.prevFen));
    assert.ok(new Chess(d.afterFen));
  }

  const cov = buildCoverAndMoveDrills();
  assert.equal(cov.length, 3);
  for (const c of cov) {
    const chess = new Chess(c.fen);
    const moved = chess.move(c.revealMoveSan);
    assert.ok(moved, `${c.id} reveal move ${c.revealMoveSan} must be legal`);
  }
});

test("VisionLabStats persistence tracks best sprint score and sweep accuracy", () => {
  const s0 = createEmptyVisionLabStats();
  const s1 = recordCoordinateSprintResult(14, 16, s0);
  assert.equal(s1.bestSprintScore, 14);
  assert.equal(s1.bestSprintAccuracyPct, 88);
  assert.equal(s1.sprintsCompleted, 1);

  const s2 = recordCoordinateSprintResult(10, 12, s1);
  assert.equal(s2.bestSprintScore, 14);
  assert.equal(s2.sprintsCompleted, 2);

  const s3 = recordSweepResult(3, 4, s2);
  assert.equal(s3.sweepsCompleted, 1);
  assert.equal(s3.sweepCorrectSquares, 3);
  assert.equal(s3.sweepTotalSquares, 4);
});
