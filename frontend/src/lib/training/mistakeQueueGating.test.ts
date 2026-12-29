import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isPendingEngineVerificationDeviation,
  partitionMistakeQueue,
} from "./mistakeQueueGating.ts";

describe("mistakeQueueGating", () => {
  it("flags only unverified opening_deviation items as Pending Engine Check", () => {
    assert.equal(
      isPendingEngineVerificationDeviation({
        solved: false,
        tacticalMotif: "opening_deviation",
        engineVerified: false,
      }),
      true,
    );
    assert.equal(
      isPendingEngineVerificationDeviation({
        solved: false,
        tacticalMotif: "opening_deviation",
        engineVerified: true,
      }),
      false,
    );
    assert.equal(
      isPendingEngineVerificationDeviation({
        solved: false,
        tacticalMotif: "opening_deviation",
      }),
      false,
    );
    assert.equal(
      isPendingEngineVerificationDeviation({
        solved: false,
        tacticalMotif: "fork",
        engineVerified: false,
      }),
      false,
    );
  });

  it("keeps unverified opening deviations out of the default Due queue while preserving them in All", () => {
    const items = [
      { id: "study-1", solved: false, tacticalMotif: "fork", engineVerified: true },
      { id: "dev-unverified", solved: false, tacticalMotif: "opening_deviation", engineVerified: false },
      { id: "dev-verified", solved: false, tacticalMotif: "opening_deviation", engineVerified: true },
      { id: "solved-1", solved: true, tacticalMotif: "pin", engineVerified: true },
    ];

    const out = partitionMistakeQueue(items);
    assert.deepEqual(
      out.dueItems.map((i) => i.id),
      ["study-1", "dev-verified"],
    );
    assert.deepEqual(
      out.pendingEngineCheckItems.map((i) => i.id),
      ["dev-unverified"],
    );
    assert.deepEqual(
      out.solvedItems.map((i) => i.id),
      ["solved-1"],
    );
    assert.equal(out.allItems.length, 4);
  });
});
