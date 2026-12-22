import assert from "node:assert/strict";
import test from "node:test";
import {
  computeProgressiveGateState,
  deriveGateState,
  hydrateGateForNode,
} from "./repertoireGate.ts";

const LONG = 24; // plies: Gate 1, 2 and 3 theory all exist

test("(a) 1/1 passed at 80% keeps Gate 2 locked with an explicit reason", () => {
  const node = {
    totalPlies: LONG,
    drilledCount: 1,
    correctCount: 1,
    gateProgress: computeProgressiveGateState(LONG, { gate1Pct: 80, gate2Pct: 0, gate3Pct: 0 }),
  };
  const s = deriveGateState(node);
  assert.equal(s.activeGate, 1);
  assert.equal(s.badge, "G1 Mainline");
  assert.equal(s.isGold, false);
  const g2 = s.tabs.find((t) => t.gate === 2)!;
  assert.equal(g2.status, "locked");
  assert.match(g2.lockReason ?? "", /85%/);
  assert.match(g2.lockReason ?? "", /1 more pass/);
});

test("(b) 2/2 passed at 88% unlocks Gate 2 and makes it the active gate", () => {
  const node = {
    totalPlies: LONG,
    drilledCount: 2,
    correctCount: 2,
    gateProgress: computeProgressiveGateState(LONG, { gate1Pct: 88, gate2Pct: 0, gate3Pct: 0 }),
  };
  const s = deriveGateState(node);
  assert.deepEqual(s.unlockedGates, [1, 2]);
  assert.equal(s.activeGate, 2);
  assert.equal(s.badge, "G2 Variations");
  assert.equal(s.tabs.find((t) => t.gate === 1)!.status, "mastered");
  assert.equal(s.tabs.find((t) => t.gate === 3)!.status, "locked");
});

test("all gates mastered renders Tournament Gold", () => {
  const s = deriveGateState({
    totalPlies: LONG,
    gateProgress: computeProgressiveGateState(LONG, { gate1Pct: 90, gate2Pct: 90, gate3Pct: 90 }),
  });
  assert.equal(s.badge, "Tournament Gold");
  assert.equal(s.isGold, true);
});

test("(c) reload hydration on ?node=op-c50-italian-game-giuoco-pianissimo-normal-black uses the derived gate, not Gate 1", () => {
  const id = "op-c50-italian-game-giuoco-pianissimo-normal-black";
  const list = [
    {
      id: "op-other",
      totalPlies: LONG,
      gateProgress: computeProgressiveGateState(LONG, { gate1Pct: 0, gate2Pct: 0, gate3Pct: 0 }),
    },
    {
      id,
      totalPlies: LONG,
      drilledCount: 2,
      gateProgress: computeProgressiveGateState(LONG, { gate1Pct: 88, gate2Pct: 0, gate3Pct: 0 }),
    },
  ];
  const hydrated = hydrateGateForNode(list, id);
  assert.equal(hydrated?.node.id, id);
  assert.equal(hydrated?.gate, 2);
  // Same helper drives badge + panel
  assert.equal(deriveGateState(hydrated!.node).badge, "G2 Variations");
  // A 80% node reloads on Gate 1 and tells the user why Gate 2 is locked
  const low = hydrateGateForNode(
    [{ id, totalPlies: LONG, drilledCount: 1, gateProgress: computeProgressiveGateState(LONG, { gate1Pct: 80, gate2Pct: 0, gate3Pct: 0 }) }],
    id,
  );
  assert.equal(low?.gate, 1);
  assert.ok(deriveGateState(low!.node).nextLockReason);
});
