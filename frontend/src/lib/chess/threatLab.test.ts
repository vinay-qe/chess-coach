import test from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import {
  analyzeBoardVision,
  computeBlunderPrevented,
  evaluateCandidateBlunderCheck,
} from "./threatLab.ts";

function fenFromMoves(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
}

test("analyzeBoardVision detects loose pieces, hanging pieces, threats, and 5-point checklist", () => {
  // White knight on e5 is undefended and attacked by Black knight on c6
  const fen = fenFromMoves(["e4", "e5", "Nf3", "Nc6", "Nxe5"]);
  const report = analyzeBoardVision(fen);
  assert.equal(report.sideToMove, "black");
  assert.equal(report.safetyChecklist.length, 5);
  assert.ok(report.candidateMoves.length > 0);

  // Switch to a position where White's own knight on e4 is attacked by Qe2 and undefended (Black's turn)
  const threatFen = fenFromMoves(["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4", "Qe2"]);
  const threatReport = analyzeBoardVision(threatFen);
  assert.equal(threatReport.sideToMove, "black");
  assert.ok(threatReport.looseSquares.includes("e4"));
  assert.ok(threatReport.hangingSquares.includes("e4"));
  assert.ok(threatReport.opponentThreats.some((t) => t.targetSquare === "e4"));
  const looseItem = threatReport.safetyChecklist.find((i) => i.id === "loose_pieces");
  assert.equal(looseItem?.status, "alert");
});

test("analyzeBoardVision detects pinned defenders accurately", () => {
  const c = new Chess();
  c.clear();
  c.put({ type: "k", color: "w" }, "e1");
  c.put({ type: "n", color: "w" }, "e4");
  c.put({ type: "r", color: "b" }, "e8");
  c.put({ type: "k", color: "b" }, "a8");
  const report = analyzeBoardVision(c.fen());
  assert.ok(report.pinnedSquares.includes("e4"));
  const pinItem = report.safetyChecklist.find((i) => i.id === "pins_overload");
  assert.equal(pinItem?.status, "alert");
  assert.ok(pinItem!.count >= 1);
});

test("analyzeBoardVision detects overloaded defenders accurately", () => {
  const c = new Chess();
  c.clear();
  c.put({ type: "k", color: "w" }, "g1");
  c.put({ type: "q", color: "w" }, "d2"); // sole defender of both d5 bishop and a5 knight
  c.put({ type: "b", color: "w" }, "d5");
  c.put({ type: "n", color: "w" }, "a5");
  c.put({ type: "r", color: "b" }, "d8");
  c.put({ type: "r", color: "b" }, "a8");
  c.put({ type: "k", color: "b" }, "g8");
  const report = analyzeBoardVision(c.fen());
  assert.ok(report.overloadedSquares.includes("d2"));
});

test("evaluateCandidateBlunderCheck flags hanging moves and clears safe castling", () => {
  const fen = fenFromMoves(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "Nf6"]);
  const risky = evaluateCandidateBlunderCheck(fen, "f3e5"); // Nxe5 leaves knight hanging
  assert.equal(risky.createsNewHanging, true);
  assert.equal(risky.isSafe, false);
  assert.ok(risky.newHangingSquares.includes("e5"));

  const safe = evaluateCandidateBlunderCheck(fen, "e1g1"); // O-O
  assert.equal(safe.createsNewHanging, false);
  assert.equal(safe.isSafe, true);
});

test("computeBlunderPrevented tracks first instinct vs. post-scan correction", () => {
  const prevented = computeBlunderPrevented({
    firstInstinctUci: "f3e5",
    finalUci: "e1g1",
    playedBlunderUci: "f3e5",
    acceptedUci: ["e1g1"],
  });
  assert.equal(prevented.firstInstinctWasError, true);
  assert.equal(prevented.blunderPrevented, true);

  const unchanged = computeBlunderPrevented({
    firstInstinctUci: "e1g1",
    finalUci: "e1g1",
    playedBlunderUci: "f3e5",
    acceptedUci: ["e1g1"],
  });
  assert.equal(unchanged.firstInstinctWasError, false);
  assert.equal(unchanged.blunderPrevented, false);
});
