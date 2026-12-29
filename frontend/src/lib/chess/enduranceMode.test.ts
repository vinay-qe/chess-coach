import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import type { MistakePuzzleItem } from "../training/hub.ts";
import { parseLichessPuzzleCsv } from "./lichessPuzzleBank.ts";
import {
  ENDURANCE_CLOCK_SECONDS,
  ENDURANCE_MIN_PLIES,
  buildEndurancePuzzleSet,
  computeCctRequirement,
  detectCalculationCutoff,
  evaluateCctSelection,
  formatCountdownClock,
  summarizeEnduranceMetrics,
  type EnduranceRunRecord,
} from "./enduranceMode.ts";

function loadCc0MultiPly() {
  const csvPath = fileURLToPath(
    new URL("../../../public/data/lichess_cc0_puzzles.csv", import.meta.url),
  );
  return parseLichessPuzzleCsv(readFileSync(csvPath, "utf8"), {
    targetRating: 1600,
    ratingWindow: 900,
    minPlies: ENDURANCE_MIN_PLIES,
    limit: 12,
  });
}

describe("Task 3.9 — Deep-Calculation Endurance Mode & CCT Lock (Personal-first + CC0 Backfill)", () => {
  it("enduranceMode source contains zero synthetic ENDURANCE_PUZZLE_SPECS", () => {
    const filePath = fileURLToPath(new URL("./enduranceMode.ts", import.meta.url));
    const src = readFileSync(filePath, "utf8");
    assert.equal(src.includes("ENDURANCE_PUZZLE_SPECS"), false);
    assert.equal(src.includes("backrank-m25"), false);
  });

  it("prioritizes >=4-ply personal positions first and backfills remaining slots from CC0 Transfer Bank", () => {
    const cc0 = loadCc0MultiPly();
    assert.ok(cc0.length >= 5, `Expected >=5 multi-ply CC0 puzzles, got ${cc0.length}`);

    const c = new Chess();
    for (const san of ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"]) c.move(san);
    const personalMultiPly: MistakePuzzleItem = {
      id: "personal-study-4p",
      sourceGame: "My Study · Chapter 1",
      sourceType: "study",
      opening: "Two Knights Defense",
      eco: "C55",
      severity: "blunder",
      sideToMove: "white",
      fen: c.fen(),
      playedSan: "d3",
      playedUci: "d2d3",
      bestSan: "Ng5",
      acceptedUci: ["f3g5"],
      solutionUci: ["f3g5", "d7d5", "e4d5", "c6a5"],
      coachExplanation: "Attack f7 immediately.",
      evalBeforeAfter: "+1.2 → -0.8",
      solved: false,
      tacticalMotif: "kingside_attack",
      cpLoss: 240,
    };

    const shortPersonal: MistakePuzzleItem = {
      ...personalMultiPly,
      id: "personal-short-1p",
      solutionUci: ["f3g5"],
    };

    const set = buildEndurancePuzzleSet({
      personalMistakes: [shortPersonal, personalMultiPly],
      transferBank: cc0,
      targetRating: 1600,
      count: 5,
    });

    assert.equal(set.length, 5);
    assert.equal(set[0].id, "end-personal-personal-study-4p");
    assert.equal(set[0].source, "user_study");
    assert.equal(set[0].sourceLabel, "Your Study");
    assert.equal(set[0].totalPlies, 4);

    for (let i = 1; i < 5; i += 1) {
      assert.equal(set[i].source, "transfer_bank");
      assert.equal(set[i].sourceLabel, "Transfer Bank");
      assert.ok(set[i].totalPlies >= ENDURANCE_MIN_PLIES);
    }

    for (const p of set) {
      const replay = new Chess(p.startFen);
      for (const step of p.steps) {
        const res = replay.move(step.san);
        assert.ok(res, `Illegal move ${step.san} in ${p.id}`);
        assert.equal(`${res.from}${res.to}${res.promotion ?? ""}`, step.uci);
      }
    }
  });

  it("extracts exact legal checks and captures with quiet legal decoy candidates for CCT Lock", () => {
    const set = buildEndurancePuzzleSet({
      transferBank: loadCc0MultiPly(),
      targetRating: 1600,
      count: 5,
    });
    assert.equal(set.length, 5);

    for (const p of set) {
      const cct = computeCctRequirement(p.startFen, p.cct.threatNote);
      const legalSans = new Set(new Chess(p.startFen).moves());
      const checkSet = new Set(cct.checks);
      const captureSet = new Set(cct.captures);

      assert.ok(cct.checkCandidates.every((san) => legalSans.has(san)));
      assert.ok(cct.captureCandidates.every((san) => legalSans.has(san)));
      assert.ok(cct.checks.every((san) => cct.checkCandidates.includes(san)));
      assert.ok(cct.captures.every((san) => cct.captureCandidates.includes(san)));

      if (cct.checks.length > 0) {
        const decoy = cct.checkCandidates.find((san) => !checkSet.has(san));
        assert.ok(decoy, `${p.id} should include non-check decoy`);
        const evalRes = evaluateCctSelection(cct, [...cct.checks, decoy], cct.captures, true);
        assert.equal(evalRes.unlocked, false);
        assert.equal(evalRes.wrongChecks, 1);
      }
      if (cct.captures.length > 0) {
        const decoy = cct.captureCandidates.find((san) => !captureSet.has(san));
        assert.ok(decoy, `${p.id} should include non-capture decoy`);
        const evalRes = evaluateCctSelection(cct, cct.checks, [...cct.captures, decoy], true);
        assert.equal(evalRes.unlocked, false);
        assert.equal(evalRes.wrongCaptures, 1);
      }
    }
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
        puzzleId: "p-pre",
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
        puzzleId: "p-post-1",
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
        puzzleId: "p-post-2",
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
        puzzleId: "p-post-3",
        moveNumber: 28,
        isPostMove22: true,
        totalPlies: 5,
        pliesReached: 1,
        solved: false,
        timedOut: true,
        calculationCutoff: true,
        elapsedSec: ENDURANCE_CLOCK_SECONDS,
        cctUnlockedSec: null,
        recordedAt: "2026-12-26T12:06:00Z",
      },
    ];

    const summary = summarizeEnduranceMetrics(runs);
    assert.equal(summary.totalRuns, 4);
    assert.equal(summary.solvedRuns, 2);
    assert.equal(summary.accuracyPct, 50);
    assert.equal(summary.calculationCutoffCount, 2);
    assert.equal(summary.calculationCutoffRatePct, 50);
    assert.equal(summary.preMove22AccuracyPct, 100);
    assert.equal(summary.postMove22AccuracyPct, 33);
    assert.equal(summary.fatigueDropPct, 67);
    assert.equal(formatCountdownClock(90), "01:30");
  });
});
