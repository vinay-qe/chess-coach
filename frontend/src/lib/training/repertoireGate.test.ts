import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess } from "chess.js";
import type { StoredStudy } from "../chess/studies.ts";
import { buildCanonicalRepertoireAndEvaluateGames } from "./canonicalRepertoire.ts";
import {
  GATE_PLY_LIMITS,
  computePlayerCpLossFromScores,
  computeProgressiveGateState,
  evaluateDeviationImpact,
  selectActiveRepertoireNodes,
  slicePgnToGatePlies,
} from "./repertoireGate.ts";

function buildMovesPgn(movesSan: string[]): string {
  const b = new Chess();
  for (const m of movesSan) b.move(m);
  return b.pgn();
}

describe("Task 0.2 — Progressive Mastery Gates & Impact-Gated Deviation Filter", () => {
  it("filters canonical repertoire to 2-4 configured focus openings while preserving warm-ups", () => {
    const items = [
      { id: "a", eco: "C44", color: "white" as const, canonicalSource: "study" },
      { id: "b", eco: "B20", color: "black" as const, canonicalSource: "study" },
      { id: "c", eco: "D30", color: "white" as const, canonicalSource: "master_mainline" },
      { id: "d", eco: "C65", color: "black" as const, canonicalSource: "master_mainline" },
      { id: "e", eco: "A04", color: "white" as const, canonicalSource: "master_mainline" },
      { id: "w", eco: "C50", color: "white" as const, isWarmupSaved: true, canonicalSource: "warmup" },
    ];

    const autoPick = selectActiveRepertoireNodes(items, []);
    const canonicalCount = autoPick.active.filter((x) => !x.isWarmupSaved).length;
    assert.equal(canonicalCount, 4);
    assert.equal(autoPick.active.some((x) => x.isWarmupSaved), true);

    const custom = selectActiveRepertoireNodes(items, ["C44::white", "A04::white"]);
    assert.deepEqual(
      custom.active.filter((x) => !x.isWarmupSaved).map((x) => x.eco),
      ["C44", "A04"],
    );
  });

  it("unlocks Gate 1 -> Gate 2 -> Gate 3+ progressively at >=85% Tournament Gold", () => {
    const g1 = computeProgressiveGateState(20, { gate1Pct: 80, gate2Pct: 0, gate3Pct: 0 });
    assert.equal(g1.activeGate, 1);
    assert.deepEqual(g1.unlockedGates, [1]);
    assert.equal(g1.activePlyCap, GATE_PLY_LIMITS[1]);

    const g2 = computeProgressiveGateState(20, { gate1Pct: 85, gate2Pct: 40, gate3Pct: 0 });
    assert.equal(g2.activeGate, 2);
    assert.deepEqual(g2.unlockedGates, [1, 2]);
    assert.equal(g2.activePlyCap, GATE_PLY_LIMITS[2]);

    const g3 = computeProgressiveGateState(20, { gate1Pct: 92, gate2Pct: 85, gate3Pct: 0 });
    assert.equal(g3.activeGate, 3);
    assert.deepEqual(g3.unlockedGates, [1, 2, 3]);
    assert.equal(g3.activePlyCap, GATE_PLY_LIMITS[3]);
  });

  it("slices long PGN lines cleanly to each gate's ply ceiling", () => {
    const longPgn = buildMovesPgn([
      "e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6",
      "O-O", "a6", "Bb3", "Ba7", "Nbd2", "O-O", "h3", "h6",
    ]);
    const g1Check = new Chess();
    g1Check.loadPgn(slicePgnToGatePlies(longPgn, 1));
    assert.equal(g1Check.history().length, 10);

    const g2Check = new Chess();
    g2Check.loadPgn(slicePgnToGatePlies(longPgn, 2));
    assert.equal(g2Check.history().length, 16);
  });

  it("evaluates impact-gated thresholds accurately (sound <50, minor <100, flag >=100 / mate)", () => {
    assert.equal(evaluateDeviationImpact({ cpLoss: 25 }).flagged, false);
    assert.equal(evaluateDeviationImpact({ cpLoss: 25 }).reason, "sound_creative_plan");
    assert.equal(evaluateDeviationImpact({ cpLoss: 80 }).flagged, false);
    assert.equal(evaluateDeviationImpact({ cpLoss: 135 }).flagged, true);
    assert.equal(evaluateDeviationImpact({ cpLoss: 135 }).severity, "mistake");
    assert.equal(evaluateDeviationImpact({ cpLoss: 240 }).severity, "blunder");
    assert.equal(
      evaluateDeviationImpact({ cpLoss: 900, tacticalRefutation: true }).tacticalRefutation,
      true,
    );

    const mateDrop = computePlayerCpLossFromScores({ cp: 20 }, { mate: 3 }, "black");
    assert.equal(mateDrop.tacticalRefutation, true);
  });

  it("ignores cosmetic move-order transpositions and sound creative plans in canonical evaluation", () => {
    const startFen = new Chess().fen();
    const study: StoredStudy = {
      local_id: "rep-1",
      source: "pgn",
      name: "Italian Repertoire",
      relation: "own",
      imported_at: new Date().toISOString(),
      is_repertoire: true,
      warnings: [],
      chapters: [
        {
          index: 1,
          name: "Mainline",
          orientation: "white",
          initial_fen: startFen,
          eco: "C50",
          opening: "Italian Game",
          pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *",
          root_id: "root",
          nodes: {},
          mainline_ply_count: 6,
          variation_count: 0,
          comment_count: 0,
        },
      ],
    };

    const transposed = buildCanonicalRepertoireAndEvaluateGames({
      studies: [study],
      rawGames: [
        {
          id: "g-trans",
          sourceType: "online",
          sourceLabel: "Transposition Game",
          playerColor: "white",
          eco: "C50",
          pgn: "1. e4 e5 2. Bc4 Bc5 3. Nf3 Nc6 *",
        },
      ],
    });
    assert.equal(transposed.deviations.length, 0);
    assert.equal(transposed.candidates[0].verifiedCleanGames, 1);

    const soundCreative = buildCanonicalRepertoireAndEvaluateGames({
      studies: [study],
      rawGames: [
        {
          id: "g-sound",
          sourceType: "online",
          sourceLabel: "Creative Line",
          playerColor: "white",
          eco: "C50",
          pgn: "1. e4 {[%eval +0.20]} e5 {[%eval +0.25]} 2. Nc3 {[%eval +0.05]} Nc6 {[%eval +0.10]} *",
        },
      ],
    });
    assert.equal(soundCreative.deviations.length, 0);
    assert.ok(soundCreative.suppressedDeviationsCount >= 1);

    const badDeviation = buildCanonicalRepertoireAndEvaluateGames({
      studies: [study],
      rawGames: [
        {
          id: "g-bad",
          sourceType: "online",
          sourceLabel: "Blunder Line",
          playerColor: "white",
          eco: "C50",
          pgn: "1. e4 {[%eval +0.20]} e5 {[%eval +0.25]} 2. h3 {[%eval -1.10]} Nf6 *",
        },
      ],
    });
    assert.equal(badDeviation.deviations.length, 1);
    assert.equal(badDeviation.deviations[0].cpLoss, 135);
    assert.equal(badDeviation.deviations[0].engineVerified, true);
  });
});
