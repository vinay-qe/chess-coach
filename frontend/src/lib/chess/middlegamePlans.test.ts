import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess, DEFAULT_POSITION } from "chess.js";
import {
  MIDDLEGAME_PLANS,
  evaluateStrategicPlanChoice,
  resolveMiddlegamePlan,
} from "./middlegamePlans.ts";

describe("Task 4.3 (R40) — Structure-Linked Middlegame Plan Cards", () => {
  it("provides 5 rich structures with 3 legal strategic drill positions each", () => {
    const ids = Object.keys(MIDDLEGAME_PLANS) as Array<keyof typeof MIDDLEGAME_PLANS>;
    assert.deepEqual(ids.sort(), ["caro_kann", "french", "italian", "qgd", "sicilian"]);

    for (const id of ids) {
      const plan = MIDDLEGAME_PLANS[id];
      assert.ok(plan.pawnBreaks.length >= 2);
      assert.ok(plan.outposts.length >= 2);
      assert.ok(plan.maneuvers.length >= 2);
      assert.ok(plan.topLinesGuidance.includes("Top Lines"));
      assert.equal(plan.drills.length, 3);

      for (const d of plan.drills) {
        const replay = new Chess(DEFAULT_POSITION);
        for (const m of d.moves) {
          assert.ok(replay.move(m), `Invalid move ${m} in ${d.id}`);
        }
        assert.equal(replay.fen(), d.fen);
        assert.ok(d.options.some((o) => o.id === d.correctOptionId));
      }
    }
  });

  it("maps ECO and opening names accurately to structure plans", () => {
    assert.equal(resolveMiddlegamePlan({ eco: "B20", openingName: "Sicilian Najdorf" }).id, "sicilian");
    assert.equal(resolveMiddlegamePlan({ eco: "B13", openingName: "Caro-Kann Exchange" }).id, "caro_kann");
    assert.equal(resolveMiddlegamePlan({ eco: "C02", openingName: "French Advance" }).id, "french");
    assert.equal(resolveMiddlegamePlan({ eco: "D35", openingName: "Queen's Gambit Declined" }).id, "qgd");
    assert.equal(resolveMiddlegamePlan({ eco: "C54", openingName: "Italian Game" }).id, "italian");
  });

  it("evaluates strategic drill choices and returns rationale", () => {
    const drill = MIDDLEGAME_PLANS.sicilian.drills[0];
    const ok = evaluateStrategicPlanChoice(drill, drill.correctOptionId);
    assert.equal(ok.correct, true);
    assert.ok(ok.rationale.length > 10);

    const wrong = evaluateStrategicPlanChoice(drill, "a");
    assert.equal(wrong.correct, false);
    assert.ok(wrong.rationale.length > 10);
  });
});
