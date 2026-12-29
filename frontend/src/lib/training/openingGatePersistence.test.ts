import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeProgressiveGateState } from "./repertoireGate.ts";
import { normalizeSm2State, type Sm2State } from "./sm2.ts";
import {
  buildSupabaseOpeningColumns,
  mergeRemoteOpeningNodeRow,
  normalizeGateSm2Payload,
  type SupabaseOpeningNodeLikeRow,
} from "./openingGatePersistence.ts";

function makeBaseRow(
  overrides: Partial<SupabaseOpeningNodeLikeRow> = {},
): SupabaseOpeningNodeLikeRow {
  return {
    id: "row-1",
    user_id: "user-1",
    parent_id: null,
    color: "white",
    ply: 16,
    move_san: "op-c50-italian-white",
    move_uci: "d2d3",
    fen: "startpos",
    eco_code: "C50",
    opening_name: "Italian Game",
    pgn_line: "1. e4 e5",
    locked: false,
    mastery_pct: 92,
    drill_count: 3,
    correct_count: 3,
    ease_factor: 2.6,
    interval_days: 6,
    due_at: "2026-12-31T00:00:00.000Z",
    updated_at: "2026-12-28T12:00:00.000Z",
    ...overrides,
  };
}

describe("openingGatePersistence", () => {
  it("hydrates legacy base-only rows (gate_sm2 missing or {}) into base and g1 for backward compatibility", () => {
    const mapNull: Record<string, Sm2State> = {};
    const legacyNullRow = makeBaseRow({ gate_sm2: null });
    const res1 = mergeRemoteOpeningNodeRow(mapNull, legacyNullRow);
    assert.equal(res1.changed, true);
    assert.equal(res1.nodeKey, "op-c50-italian-white");
    assert.equal(mapNull["op-c50-italian-white"].bestPct, 92);
    assert.equal(mapNull["op-c50-italian-white::g1"].bestPct, 92);

    const gates = computeProgressiveGateState(16, {
      gate1Pct: mapNull["op-c50-italian-white::g1"].bestPct,
      gate2Pct: 0,
      gate3Pct: 0,
    });
    assert.equal(gates.activeGate, 2);
    assert.deepEqual(gates.unlockedGates, [1, 2]);

    const mapEmpty: Record<string, Sm2State> = {};
    mergeRemoteOpeningNodeRow(mapEmpty, makeBaseRow({ gate_sm2: {} }));
    assert.equal(mapEmpty["op-c50-italian-white::g1"].bestPct, 92);
  });

  it("does not overwrite newer local g1 progress when receiving a legacy base-only row", () => {
    const localG1 = normalizeSm2State({
      bestPct: 98,
      drilledCount: 5,
      correctCount: 5,
      intervalDays: 14,
      updatedAt: "2026-12-29T10:00:00.000Z",
    });
    const map: Record<string, Sm2State> = {
      "op-c50-italian-white::g1": localG1,
    };
    mergeRemoteOpeningNodeRow(map, makeBaseRow({ gate_sm2: null, mastery_pct: 70, updated_at: "2026-12-20T00:00:00.000Z" }));
    assert.equal(map["op-c50-italian-white::g1"].bestPct, 98);
    assert.equal(map["op-c50-italian-white::g1"].drilledCount, 5);
  });

  it("hydrates per-gate g1/g2/g3 independently on a fresh device and merges via LWW", () => {
    const localG2Newer = normalizeSm2State({
      bestPct: 91,
      drilledCount: 3,
      correctCount: 3,
      intervalDays: 6,
      updatedAt: "2026-12-29T08:00:00.000Z",
    });
    const map: Record<string, Sm2State> = {
      "op-c50-italian-white::g2": localG2Newer,
    };
    const row = makeBaseRow({
      gate_level: 3,
      gate_sm2: {
        g1: normalizeSm2State({
          bestPct: 95,
          drilledCount: 4,
          correctCount: 4,
          intervalDays: 12,
          updatedAt: "2026-12-28T08:00:00.000Z",
        }),
        g2: normalizeSm2State({
          bestPct: 80,
          drilledCount: 1,
          correctCount: 1,
          intervalDays: 1,
          updatedAt: "2026-12-27T08:00:00.000Z",
        }),
        g3: normalizeSm2State({
          bestPct: 86,
          drilledCount: 2,
          correctCount: 2,
          intervalDays: 6,
          updatedAt: "2026-12-28T09:00:00.000Z",
        }),
      },
    });

    mergeRemoteOpeningNodeRow(map, row);
    assert.equal(map["op-c50-italian-white::g1"].bestPct, 95);
    assert.equal(map["op-c50-italian-white::g2"].bestPct, 91); // local newer preserved
    assert.equal(map["op-c50-italian-white::g3"].bestPct, 86);

    const gates = computeProgressiveGateState(20, {
      gate1Pct: map["op-c50-italian-white::g1"].bestPct,
      gate2Pct: map["op-c50-italian-white::g2"].bestPct,
      gate3Pct: map["op-c50-italian-white::g3"].bestPct,
    });
    assert.equal(gates.activeGate, 3);
    assert.deepEqual(gates.unlockedGates, [1, 2, 3]);
  });

  it("ignores malformed gate_sm2 payloads and builds gate-aware or legacy upsert columns", () => {
    assert.deepEqual(normalizeGateSm2Payload("bad"), {});
    assert.deepEqual(normalizeGateSm2Payload([1, 2, 3]), {});

    const g1 = normalizeSm2State({ bestPct: 90, drilledCount: 2, correctCount: 2 });
    const payload = {
      nodeId: "op-c50-italian-white",
      color: "white" as const,
      eco: "C50",
      openingName: "Italian Game",
      pgnLine: "1. e4 e5",
      terminalFen: "startpos",
      ply: 2,
      lastUci: "e7e5",
      locked: false,
      gateLevel: 2 as const,
      sm2: g1,
      gateSm2: { g1 },
    };

    const withGates = buildSupabaseOpeningColumns("user-1", payload, true);
    assert.equal(withGates.gate_level, 2);
    assert.equal(
      (withGates.gate_sm2 as Record<string, Sm2State>).g1.bestPct,
      90,
    );

    const legacyOnly = buildSupabaseOpeningColumns("user-1", payload, false);
    assert.equal("gate_level" in legacyOnly, false);
    assert.equal("gate_sm2" in legacyOnly, false);
    assert.equal(legacyOnly.mastery_pct, 90);
  });
});
