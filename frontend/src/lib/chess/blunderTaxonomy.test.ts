import test from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import type { MistakePuzzleItem, SyncedLichessGame } from "../training/hub.ts";
import {
  HOPE_CHESS_LABELS,
  MICRO_FIX_PRESCRIPTIONS,
  buildBlunderDnaReport,
  buildMistakesDrillHref,
  classifyMistakeItem,
  classifySeverityTier,
  parseEvalSwingFromLabel,
} from "./blunderTaxonomy.ts";

function fenFromMoves(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
}

function endgameFen(): string {
  const c = new Chess();
  c.clear();
  c.put({ type: "k", color: "w" }, "e1");
  c.put({ type: "k", color: "b" }, "e8");
  c.put({ type: "r", color: "w" }, "a1");
  c.put({ type: "r", color: "b" }, "a8");
  c.put({ type: "p", color: "w" }, "e4");
  return c.fen();
}

function makeItem(overrides: Partial<MistakePuzzleItem>): MistakePuzzleItem {
  return {
    id: overrides.id ?? "m-1",
    sourceGame: overrides.sourceGame ?? "Test Game",
    sourceType: overrides.sourceType ?? "online",
    sourceDetail: overrides.sourceDetail ?? "rapid",
    opening: overrides.opening ?? "Italian Game",
    eco: overrides.eco ?? "C50",
    severity: overrides.severity ?? "mistake",
    sideToMove: overrides.sideToMove ?? "white",
    fen: overrides.fen ?? fenFromMoves(["e4", "e5", "Nf3", "Nc6"]),
    playedSan: overrides.playedSan ?? "Nxe5",
    playedUci: overrides.playedUci ?? "f3e5",
    bestSan: overrides.bestSan ?? "Bc4",
    acceptedUci: overrides.acceptedUci ?? ["f1c4"],
    coachExplanation:
      overrides.coachExplanation ?? "Check piece safety before capturing.",
    evalBeforeAfter: overrides.evalBeforeAfter ?? "+0.4 → -2.2",
    solved: overrides.solved ?? false,
    ...overrides,
  };
}

test("classifySeverityTier covers all 4 tiers", () => {
  assert.equal(classifySeverityTier(50), "small_slip");
  assert.equal(classifySeverityTier(140), "strategic_mistake");
  assert.equal(classifySeverityTier(240), "clear_blunder");
  assert.equal(classifySeverityTier(380), "decisive_collapse");
  assert.equal(classifySeverityTier(90, true), "decisive_collapse");
});

test("parseEvalSwingFromLabel handles pawn units and mate swings", () => {
  const pawn = parseEvalSwingFromLabel("+1.2 → -1.4");
  assert.equal(pawn.evalBeforeCp, 120);
  assert.equal(pawn.cpLoss, 260);
  assert.equal(pawn.mateSwing, false);

  const mate = parseEvalSwingFromLabel("+0.5 → -M3");
  assert.equal(mate.mateSwing, true);
});

test("classifyMistakeItem covers all 9 families, game phases, severity alignment, and never leaks bestSan", () => {
  const openingFen = fenFromMoves(["e4", "e5"]);
  const hangingFen = fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  const threatFen = fenFromMoves([
    "e4",
    "e5",
    "Nf3",
    "Nf6",
    "Nxe5",
    "Nxe4",
    "Qe2",
  ]);
  const calcFen = fenFromMoves([
    "e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7",
    "Re1", "b5", "Bb3", "d6", "c3", "O-O", "h3", "Nb8", "d4", "Nbd7",
    "Nbd2", "Bb7",
  ]);

  const cases: Array<{
    name: string;
    item: MistakePuzzleItem;
    expected: string;
    phase: string;
  }> = [
    {
      name: "time_trouble",
      item: makeItem({
        fen: openingFen,
        playedSan: "Nf3",
        playedUci: "g1f3",
        cognitiveCause: "Time Trouble",
      }),
      expected: "time_trouble",
      phase: "opening",
    },
    {
      name: "psychological",
      item: makeItem({
        fen: openingFen,
        playedSan: "Nf3",
        playedUci: "g1f3",
        cognitiveCause: "Tilt",
      }),
      expected: "psychological",
      phase: "opening",
    },
    {
      name: "endgame_technique",
      item: makeItem({
        fen: endgameFen(),
        playedSan: "Ra2",
        playedUci: "a1a2",
        cpLoss: 180,
      }),
      expected: "endgame_technique",
      phase: "endgame",
    },
    {
      name: "king_safety",
      item: makeItem({
        fen: openingFen,
        playedSan: "Qh5",
        playedUci: "d1h5",
        evalBeforeAfter: "+0.2 → -M4",
      }),
      expected: "king_safety",
      phase: "opening",
    },
    {
      name: "missed_opponent_threat",
      item: makeItem({
        fen: threatFen,
        sideToMove: "black",
        playedSan: "a6",
        playedUci: "a7a6",
        cpLoss: 300,
      }),
      expected: "missed_opponent_threat",
      phase: "opening",
    },
    {
      name: "hanging_material",
      item: makeItem({
        fen: hangingFen,
        playedSan: "Nxe5",
        playedUci: "f3e5",
        cpLoss: 190,
        severity: "blunder",
      }),
      expected: "hanging_material",
      phase: "opening",
    },
    {
      name: "one_move_tactical",
      item: makeItem({
        fen: openingFen,
        playedSan: "Nf3",
        playedUci: "g1f3",
        tacticalMotif: "fork",
        cpLoss: 210,
      }),
      expected: "one_move_tactical",
      phase: "opening",
    },
    {
      name: "opening_time_loss",
      item: makeItem({
        fen: openingFen,
        playedSan: "h3",
        playedUci: "h2h3",
        tacticalMotif: "opening_deviation",
        cpLoss: 120,
      }),
      expected: "opening_time_loss",
      phase: "opening",
    },
    {
      name: "calculation_collapse",
      item: makeItem({
        fen: calcFen,
        playedSan: "Bc2",
        playedUci: "b3c2",
        bestSan: "Qxd4",
        cpLoss: 165,
      }),
      expected: "calculation_collapse",
      phase: "middlegame",
    },
  ];

  for (const tc of cases) {
    const res = classifyMistakeItem(tc.item);
    assert.equal(res.mistakeFamily, tc.expected, `Failed family for ${tc.name}`);
    assert.equal(res.gamePhase, tc.phase, `Failed phase for ${tc.name}`);
    assert.equal(
      res.microFix.includes(tc.item.bestSan),
      false,
      `Micro-Fix leaked bestSan for ${tc.name}`,
    );
    assert.ok(MICRO_FIX_PRESCRIPTIONS[res.mistakeFamily].length > 0);
    if (tc.name === "hanging_material") {
      // Hung piece must never be downgraded to strategic_mistake
      assert.equal(res.severityTier, "clear_blunder");
    }
  }
});

test("classifyMistakeItem detects both Hope Chess sub-types", () => {
  const fen = fenFromMoves([
    "e4",
    "e5",
    "Nf3",
    "Nc6",
    "Bc4",
    "Bc5",
    "c3",
    "Nf6",
    "d3",
    "d6",
  ]);
  const trap = classifyMistakeItem(
    makeItem({
      fen,
      playedSan: "Bxf7+",
      playedUci: "c4f7",
      cognitiveCause: "Hope Chess",
      evalBeforeAfter: "+0.2 → -2.2",
      cpLoss: 240,
    }),
  );
  assert.equal(trap.hopeChessSubtype, "hope_chess_trap_based");
  assert.equal(
    HOPE_CHESS_LABELS[trap.hopeChessSubtype!],
    "Trap-Based Hope Chess",
  );

  const overpress = classifyMistakeItem(
    makeItem({
      fen,
      playedSan: "Bxf7+",
      playedUci: "c4f7",
      cognitiveCause: "Hope Chess",
      evalBeforeAfter: "+1.8 → -1.1",
      cpLoss: 290,
    }),
  );
  assert.equal(overpress.hopeChessSubtype, "hope_chess_overpressing");
  assert.equal(
    HOPE_CHESS_LABELS[overpress.hopeChessSubtype!],
    "Overpressing Hope Chess",
  );
});

test("buildBlunderDnaReport applies confidence guardrails and honest clock-missing copy", () => {
  const fen = fenFromMoves([
    "e4",
    "e5",
    "Nf3",
    "Nc6",
    "Bc4",
    "Bc5",
    "c3",
    "Nf6",
    "d3",
    "d6",
  ]);
  const emptyReport = buildBlunderDnaReport([]);
  assert.equal(emptyReport.confidence, "empty");
  assert.equal(emptyReport.calibrationBadge, "No Clock Data");

  // 2 trap-based Hope Chess mistakes WITHOUT clock data
  const lowSampleItems: MistakePuzzleItem[] = [
    makeItem({
      id: "hc-1",
      fen,
      playedSan: "Bxf7+",
      playedUci: "c4f7",
      cognitiveCause: "Hope Chess",
      evalBeforeAfter: "+0.1 → -1.8",
      cpLoss: 190,
      hasClockData: false,
    }),
    makeItem({
      id: "hc-2",
      fen,
      playedSan: "Bxf7+",
      playedUci: "c4f7",
      cognitiveCause: "Hope Chess",
      evalBeforeAfter: "+0.2 → -1.7",
      cpLoss: 190,
      hasClockData: false,
    }),
  ];
  const lowReport = buildBlunderDnaReport(lowSampleItems);
  assert.equal(lowReport.confidence, "low");
  assert.equal(lowReport.isLowSample, true);
  assert.equal(lowReport.hasClockData, false);
  assert.equal(lowReport.calibrationBadge, "No Clock Data");
  assert.match(lowReport.calibrationNote, /Clock data unavailable/i);
  assert.match(lowReport.calibrationNote, /2 trap-based/i);
  assert.equal(
    lowReport.calibrationNote.includes("Move pace aligns well"),
    false,
  );
  assert.ok(lowReport.topFamilies[0].phases.length > 0);
  assert.ok(lowReport.topFamilies[0].rootCauseTag.length > 0);
  assert.equal(lowReport.primaryAction.label, "Drill Trap Checks →");
  assert.ok(lowReport.primaryAction.href.includes("hope=hope_chess_trap_based"));
});

test("buildBlunderDnaReport filters by window, side, and timeControl and reaches calibrated at n>=5", () => {
  const hangingFen = fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  const nowMs = Date.UTC(2026, 11, 23);
  const fiveDaysAgo = nowMs - 5 * 24 * 60 * 60 * 1000;
  const sixtyDaysAgo = nowMs - 60 * 24 * 60 * 60 * 1000;

  const items: MistakePuzzleItem[] = [
    makeItem({
      id: "otb-1",
      sourceType: "study",
      sourceDetail: "Club Study",
      sideToMove: "white",
      fen: hangingFen,
      playedSan: "Nxe5",
      playedUci: "f3e5",
      severity: "blunder",
      cpLoss: 280,
      playedAt: fiveDaysAgo,
      hasClockData: true,
      clockRemainingSec: 1200,
    }),
    makeItem({
      id: "rapid-1",
      sourceType: "online",
      sourceDetail: "rapid",
      sideToMove: "black",
      fen: hangingFen,
      playedSan: "Nxe5",
      playedUci: "f3e5",
      severity: "blunder",
      cpLoss: 300,
      playedAt: fiveDaysAgo,
      hasClockData: true,
      clockRemainingSec: 600,
    }),
    makeItem({
      id: "blitz-1",
      sourceType: "online",
      sourceDetail: "blitz",
      sideToMove: "white",
      fen: hangingFen,
      playedSan: "Nxe5",
      playedUci: "f3e5",
      severity: "blunder",
      cpLoss: 390,
      cognitiveCause: "Time Trouble",
      playedAt: fiveDaysAgo,
      hasClockData: true,
      clockRemainingSec: 12,
    }),
    makeItem({
      id: "old-1",
      sourceType: "study",
      sourceDetail: "Club Study",
      sideToMove: "white",
      fen: fenFromMoves(["e4", "e5"]),
      playedSan: "h3",
      playedUci: "h2h3",
      severity: "mistake",
      cpLoss: 130,
      tacticalMotif: "opening_deviation",
      playedAt: sixtyDaysAgo,
      hasClockData: true,
      clockRemainingSec: 1800,
    }),
    makeItem({
      id: "rapid-2",
      sourceType: "online",
      sourceDetail: "rapid",
      sideToMove: "white",
      fen: hangingFen,
      playedSan: "Nxe5",
      playedUci: "f3e5",
      severity: "blunder",
      cpLoss: 250,
      playedAt: fiveDaysAgo,
      hasClockData: true,
      clockRemainingSec: 400,
    }),
  ];

  const allReport = buildBlunderDnaReport(items, [], { window: "all", nowMs });
  assert.equal(allReport.confidence, "calibrated");
  assert.equal(allReport.isLowSample, false);
  assert.equal(allReport.sampleSize, 5);
  assert.equal(allReport.calibrationBadge, "Forcing Discipline");

  const otbOnly = buildBlunderDnaReport(items, [], { window: "otb", nowMs });
  assert.equal(otbOnly.sampleSize, 2);
  assert.equal(otbOnly.scopeLabel, "OTB & Club Studies");

  const last30d = buildBlunderDnaReport(items, [], { window: "last30d", nowMs });
  assert.equal(last30d.sampleSize, 4);

  const classicalRapid = buildBlunderDnaReport(items, [], {
    window: "all",
    timeControl: "otb_classical_rapid",
    nowMs,
  });
  assert.equal(classicalRapid.sampleSize, 4);

  const blitzOnly = buildBlunderDnaReport(items, [], {
    window: "all",
    timeControl: "online_blitz",
    nowMs,
  });
  assert.equal(blitzOnly.sampleSize, 1);

  const whiteOnly = buildBlunderDnaReport(items, [], {
    window: "all",
    side: "white",
    nowMs,
  });
  assert.equal(whiteOnly.sampleSize, 4);

  const drillHref = buildMistakesDrillHref({
    family: "opening_time_loss",
    side: "white",
    window: "otb",
  });
  assert.equal(
    drillHref,
    "/mistakes?family=opening_time_loss&side=white&source=study",
  );
});

test("buildBlunderDnaReport matches synced recent losses without mutating caller filters", () => {
  const hangingFen = fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  const items: MistakePuzzleItem[] = [
    makeItem({ id: "g1-1", sourceGame: "vs Alpha", fen: hangingFen, cpLoss: 260, severity: "blunder" }),
    makeItem({ id: "g2-1", sourceGame: "vs Beta", fen: hangingFen, cpLoss: 370, severity: "blunder" }),
  ];
  const games: SyncedLichessGame[] = [
    {
      id: "g1", url: "https://lichess.org/g1", speed: "rapid", rated: true,
      status: "resign", user_color: "white", result_for_user: "loss",
      opponent_name: "Alpha", created_at: 1000,
    },
    {
      id: "g2", url: "https://lichess.org/g2", speed: "rapid", rated: true,
      status: "resign", user_color: "white", result_for_user: "loss",
      opponent_name: "Beta", created_at: 2000,
    },
  ];
  const report = buildBlunderDnaReport(items, games);
  assert.equal(report.sampleSize, 2);
  assert.equal(report.lossesSampled, 2);
  assert.equal(report.scopeLabel, "Last 2 Losses");
  assert.equal(report.severityLadder.clear_blunder, 1);
  assert.equal(report.severityLadder.decisive_collapse, 1);

  const noGamesReport = buildBlunderDnaReport(items, []);
  assert.equal(noGamesReport.scopeLabel, "2 Recent Mistakes");
});
