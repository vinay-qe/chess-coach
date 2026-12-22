import assert from "node:assert/strict";
import test from "node:test";
import {
  formatMistakeDiagnosis,
  formatStudioCoachExplanation,
  getAdvantageRegime,
} from "./coachExplanation.ts";

test("classifies an advantage retained after an evaluation drop", () => {
  assert.equal(
    getAdvantageRegime("+4.32 → +0.79", "white"),
    "reduced a decisive advantage",
  );
});

test("classifies a lost advantage and an already disadvantaged side", () => {
  assert.equal(
    getAdvantageRegime("+1.20 → -0.40", "white"),
    "surrendered the advantage",
  );
  assert.equal(
    getAdvantageRegime("+1.20 → +2.40", "black"),
    "deepened the disadvantage",
  );
});

test("diagnosis includes side, move, transition, and engine continuation", () => {
  const diagnosis = formatMistakeDiagnosis({
    sideToMove: "white",
    playedMove: "Nf3",
    sourceGame: "Fixture Game",
    evalTransition: "+4.32 → +0.79",
    topContinuation: "d4",
  });

  assert.match(diagnosis, /White to move/);
  assert.match(diagnosis, /Nf3 reduced a decisive advantage/);
  assert.match(diagnosis, /\+4\.32 → \+0\.79/);
  assert.match(diagnosis, /top continuation is d4/);
});

test("Studio explanation formats a non-empty three-move Line continuation", () => {
  const explanation = formatStudioCoachExplanation({
    sideToMove: "white",
    playedMove: "Nf3",
    bestMove: "d4",
    evalSwingPawns: 3.5,
    pv: ["d4", "exd4", "Nxd4"],
    eco: "C20",
    openingName: "King's Pawn Game",
  });

  assert.match(explanation, /White played Nf3 in C20 King's Pawn Game/);
  assert.match(explanation, /^Line: d4 exd4 Nxd4$/m);
});
