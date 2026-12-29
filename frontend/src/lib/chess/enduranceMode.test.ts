import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess } from "chess.js";
import {
  ENDURANCE_CLOCK_SECONDS,
  buildEndurancePuzzles,
  computeCctRequirement,
  detectCalculationCutoff,
  evaluateCctSelection,
  formatCountdownClock,
  summarizeEnduranceMetrics,
  type EnduranceRunRecord,
} from "./enduranceMode.ts";

describe("Task 3.9 — Deep-Calculation Endurance Mode & CCT Lock", () => {
  it("builds 5 valid 4–6 ply forcing puzzles that all terminate in checkmate", () => {
    const puzzles = buildEndurancePuzzles();
    assert.equal(puzzles.length, 5);

    for (const p of puzzles) {
      assert.ok(p.totalPlies >= 4 && p.totalPlies <= 6, `${p.id} ply count ${p.totalPlies}`);
      const replay = new Chess(p.startFen);
      for (const step of p.steps) {
        const res = replay.move(step.san);
        assert.ok(res, `Illegal move ${step.san} in ${p.id}`);
        assert.equal(`${res.from}${res.to}${res.promotion ?? ""}`, step.uci);
      }
      assert.equal(replay.isCheckmate(), true, `${p.id} must end in checkmate`);
    }

    assert.equal(puzzles.filter((p) => p.isPostMove22).length, 4);
    assert.equal(puzzles.filter((p) => !p.isPostMove22).length, 1);
  });

  it("extracts exact legal checks and captures with quiet legal decoy candidates for CCT Lock", () => {
    const puzzles = buildEndurancePuzzles();
    const backrank = puzzles.find((p) => p.id === "backrank-m25")!;
    const cct = computeCctRequirement(backrank.startFen, backrank.cct.threatNote);
    assert.deepEqual(cct.checks, ["Qxd8+", "Qxg7+"]);
    assert.deepEqual(cct.captures, ["Bxe7", "Qxd8+", "Qxg7+"]);

    for (const p of puzzles) {
      const legalSans = new Set(new Chess(p.startFen).moves());
      const checkSet = new Set(p.cct.checks);
      const captureSet = new Set(p.cct.captures);

      assert.ok(
        p.cct.checkCandidates.every((san) => legalSans.has(san)),
        `${p.id} checkCandidates must all be legal moves`,
      );
      assert.ok(
        p.cct.captureCandidates.every((san) => legalSans.has(san)),
        `${p.id} captureCandidates must all be legal moves`,
      );
      assert.ok(
        p.cct.checks.every((san) => p.cct.checkCandidates.includes(san)),
        `${p.id} checkCandidates must include all real checks`,
      );
      assert.ok(
        p.cct.captures.every((san) => p.cct.captureCandidates.includes(san)),
        `${p.id} captureCandidates must include all real captures`,
      );

      if (p.cct.checks.length > 0) {
        const checkDecoys = p.cct.checkCandidates.filter((san) => !checkSet.has(san));
        assert.ok(
          checkDecoys.length > 0,
          `${p.id} checkCandidates must include at least one non-check decoy`,
        );
        const evalRes = evaluateCctSelection(
          p.cct,
          [...p.cct.checks, checkDecoys[0]],
          p.cct.captures,
          true,
        );
        assert.equal(evalRes.unlocked, false);
        assert.equal(evalRes.wrongChecks, 1);
      }

      if (p.cct.captures.length > 0) {
        const captureDecoys = p.cct.captureCandidates.filter((san) => !captureSet.has(san));
        assert.ok(
          captureDecoys.length > 0,
          `${p.id} captureCandidates must include at least one non-capture decoy`,
        );
        const evalRes = evaluateCctSelection(
          p.cct,
          p.cct.checks,
          [...p.cct.captures, captureDecoys[0]],
          true,
        );
        assert.equal(evalRes.unlocked, false);
        assert.equal(evalRes.wrongCaptures, 1);
      }
    }
  });

  it("keeps board locked until exact checks, captures, and threat scan are selected", () => {
    const puzzle = buildEndurancePuzzles()[0];

    const missingCheck = evaluateCctSelection(
      puzzle.cct,
      puzzle.cct.checks.slice(0, 1),
      puzzle.cct.captures,
      true,
    );
    assert.equal(missingCheck.unlocked, false);
    assert.equal(missingCheck.missingChecks, 1);

    const withDecoy = evaluateCctSelection(
      puzzle.cct,
      [...puzzle.cct.checks, "Kh1"],
      puzzle.cct.captures,
      true,
    );
    assert.equal(withDecoy.unlocked, false);
    assert.equal(withDecoy.wrongChecks, 1);

    const missingThreat = evaluateCctSelection(
      puzzle.cct,
      puzzle.cct.checks,
      puzzle.cct.captures,
      false,
    );
    assert.equal(missingThreat.unlocked, false);

    const unlocked = evaluateCctSelection(
      puzzle.cct,
      puzzle.cct.checks,
      puzzle.cct.captures,
      true,
    );
    assert.equal(unlocked.unlocked, true);
    assert.equal(unlocked.missingChecks, 0);
    assert.equal(unlocked.wrongChecks, 0);
    assert.equal(unlocked.missingCaptures, 0);
    assert.equal(unlocked.wrongCaptures, 0);
  });

  it("detects Calculation Cutoff accurately", () => {
    assert.equal(detectCalculationCutoff({ solved: true, pliesReached: 5, timedOut: false }), false);
    assert.equal(detectCalculationCutoff({ solved: false, pliesReached: 0, timedOut: false }), false);
    assert.equal(detectCalculationCutoff({ solved: false, pliesReached: 2, timedOut: false }), true);
    assert.equal(detectCalculationCutoff({ solved: false, pliesReached: 1, timedOut: true }), true);
  });

  it("summarizes cutoff rates and Move 22+ fatigue drop accurately", () => {
    const runs: EnduranceRunRecord[] = [
      {
        id: "r1",
        puzzleId: "rook-lift-m16",
        moveNumber: 16,
        isPostMove22: false,
        totalPlies: 5,
        pliesReached: 5,
        solved: true,
        timedOut: false,
        calculationCutoff: false,
        elapsedSec: 32,
        cctUnlockedSec: 12,
        recordedAt: "2026-12-26T12:00:00Z",
      },
      {
        id: "r2",
        puzzleId: "backrank-m25",
        moveNumber: 25,
        isPostMove22: true,
        totalPlies: 5,
        pliesReached: 5,
        solved: true,
        timedOut: false,
        calculationCutoff: false,
        elapsedSec: 48,
        cctUnlockedSec: 18,
        recordedAt: "2026-12-26T12:02:00Z",
      },
      {
        id: "r3",
        puzzleId: "anastasia-m24",
        moveNumber: 24,
        isPostMove22: true,
        totalPlies: 5,
        pliesReached: 2,
        solved: false,
        timedOut: false,
        calculationCutoff: true,
        elapsedSec: 40,
        cctUnlockedSec: 15,
        recordedAt: "2026-12-26T12:04:00Z",
      },
      {
        id: "r4",
        puzzleId: "smothered-m28",
        moveNumber: 28,
        isPostMove22: true,
        totalPlies: 5,
        pliesReached: 1,
        solved: false,
        timedOut: true,
        calculationCutoff: true,
        elapsedSec: ENDURANCE_CLOCK_SECONDS,
        cctUnlockedSec: 25,
        recordedAt: "2026-12-26T12:06:00Z",
      },
    ];

    const summary = summarizeEnduranceMetrics(runs);
    assert.equal(summary.totalRuns, 4);
    assert.equal(summary.solvedRuns, 2);
    assert.equal(summary.timeoutRuns, 1);
    assert.equal(summary.accuracyPct, 50);
    assert.equal(summary.calculationCutoffCount, 2);
    assert.equal(summary.calculationCutoffRatePct, 50);
    assert.equal(summary.preMove22AccuracyPct, 100);
    assert.equal(summary.postMove22AccuracyPct, 33);
    assert.equal(summary.fatigueDropPct, 67);
    assert.equal(summary.avgSolveSec, 40);
    assert.equal(formatCountdownClock(90), "01:30");
    assert.equal(formatCountdownClock(7), "00:07");
  });
});
