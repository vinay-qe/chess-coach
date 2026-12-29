import test from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { buildTrapVsSafeItems } from "./trapVsSafe.ts";
import type { MistakePuzzleItem } from "../training/hub.ts";

test("buildTrapVsSafeItems produces distinct legal A/B moves and valid refutation replay", () => {
  const mistakes: MistakePuzzleItem[] = [
    {
      id: "ts-1",
      sourceGame: "G1",
      sourceType: "online",
      opening: "Italian Game",
      eco: "C54",
      severity: "blunder",
      sideToMove: "white",
      fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5",
      playedSan: "Bxf7+",
      playedUci: "c4f7",
      bestSan: "c3",
      acceptedUci: ["c2c3"],
      coachExplanation: "Sacrificing f7 prematurely loses a piece.",
      evalBeforeAfter: "+0.3 -> -3.1",
      solved: false,
      cpLoss: 340,
    },
  ];

  const items = buildTrapVsSafeItems(mistakes, [], { minItems: 1 });
  assert.equal(items.length, 1);
  const d = items[0];
  assert.equal(d.sourceLabel, "Your Game");
  assert.equal(d.choices.length, 2);
  assert.notEqual(d.choices[0].uci, d.choices[1].uci);
  assert.equal(d.choices.filter((c) => c.isSafe).length, 1);
  assert.ok(d.refutationSan);
  // Confirm refutation replays legally from post-trap FEN
  const trap = d.choices.find((c) => !c.isSafe)!;
  const board = new Chess(trap.afterFen);
  const mv = board.move(d.refutationSan!);
  assert.ok(mv);
});
