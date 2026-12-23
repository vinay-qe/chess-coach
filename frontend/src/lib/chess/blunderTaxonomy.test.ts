import test from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import type { MistakePuzzleItem, SyncedLichessGame } from "../training/hub.ts";
import {
  HOPE_CHESS_LABELS,
  MICRO_FIX_PRESCRIPTIONS,
  buildBlunderDnaReport,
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
    opening: overrides.opening ?? "Italian Game",
    eco: overrides.eco ?? "C50",
    severity: overrides.severity ?? "mistake",
    sideToMove: overrides.sideToMove ?? "white",
    fen: overrides.fen ?? fenFromMoves(["e4", "e5", "Nf3", "Nc6"]),
    playedSan: overrides.playedSan ?? "Nxe5",
    playedUci: overrides.playedUci ?? "f3e5",
    bestSan: overrides.bestSan ?? "Bc4",
    acceptedUci: overrides.acceptedUci ?? ["f1c4"],
    coachExplanation: overrides.coachExplanation ?? "Check piece safety before capturing.",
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

test("classifyMistakeItem covers all 9 families and never leaks bestSan", () => {
  const openingFen = fenFromMoves(["e4", "e5"]);
  const hangingFen = fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  const threatFen = fenFromMoves(["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4", "Qe2"]);
  const calcFen = fenFromMoves([
    "e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7",
    "Re1", "b5", "Bb3", "d6", "c3", "O-O", "h3", "Nb8", "d4", "Nbd7",
    "Nbd2", "Bb7",
  ]);

  const cases: Array<{ name: string; item: MistakePuzzleItem; expected: string }> = [
    {
      name: "time_trouble",
      item: makeItem({ fen: openingFen, playedSan: "Nf3", playedUci: "g1f3", cognitiveCause: "Time Trouble" }),
      expected: "time_trouble",
    },
    {
      name: "psychological",
      item: makeItem({ fen: openingFen, playedSan: "Nf3", playedUci: "g1f3", cognitiveCause: "Tilt" }),
      expected: "psychological",
    },
    {
      name: "endgame_technique",
      item: makeItem({ fen: endgameFen(), playedSan: "Ra2", playedUci: "a1a2", cpLoss: 180 }),
      expected: "endgame_technique",
    },
    {
      name: "king_safety",
      item: makeItem({ fen: openingFen, playedSan: "Qh5", playedUci: "d1h5", evalBeforeAfter: "+0.2 → -M4" }),
      expected: "king_safety",
    },
    {
      name: "missed_opponent_threat",
      item: makeItem({ fen: threatFen, sideToMove: "black", playedSan: "a6", playedUci: "a7a6", cpLoss: 300 }),
      expected: "missed_opponent_threat",
    },
    {
      name: "hanging_material",
      item: makeItem({ fen: hangingFen, playedSan: "Nxe5", playedUci: "f3e5", cpLoss: 280 }),
      expected: "hanging_material",
    },
    {
      name: "one_move_tactical",
      item: makeItem({ fen: openingFen, playedSan: "Nf3", playedUci: "g1f3", tacticalMotif: "fork", cpLoss: 210 }),
      expected: "one_move_tactical",
    },
    {
      name: "opening_time_loss",
      item: makeItem({ fen: openingFen, playedSan: "h3", playedUci: "h2h3", tacticalMotif: "opening_deviation", cpLoss: 120 }),
      expected: "opening_time_loss",
    },
    {
      name: "calculation_collapse",
      item: makeItem({ fen: calcFen, playedSan: "Bc2", playedUci: "b3c2", bestSan: "Qxd4", cpLoss: 165 }),
      expected: "calculation_collapse",
    },
  ];

  for (const tc of cases) {
    const res = classifyMistakeItem(tc.item);
    assert.equal(res.mistakeFamily, tc.expected, `Failed family for ${tc.name}`);
    assert.equal(res.microFix.includes(tc.item.bestSan), false, `Micro-Fix leaked bestSan for ${tc.name}`);
    assert.ok(MICRO_FIX_PRESCRIPTIONS[res.mistakeFamily].length > 0);
  }
});

test("classifyMistakeItem detects both Hope Chess sub-types", () => {
  const fen = fenFromMoves(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6"]);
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
  assert.equal(HOPE_CHESS_LABELS[trap.hopeChessSubtype!], "Trap-Based Hope Chess");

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
  assert.equal(HOPE_CHESS_LABELS[overpress.hopeChessSubtype!], "Overpressing Hope Chess");
});

test("buildBlunderDnaReport aggregates top families, severity ladder, and calibration", () => {
  const hangingFen = fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  const items: MistakePuzzleItem[] = [
    makeItem({
      id: "g1-1",
      sourceGame: "vs Alpha",
      fen: hangingFen,
      playedSan: "Nxe5",
      playedUci: "f3e5",
      severity: "blunder",
      cpLoss: 280,
    }),
    makeItem({
      id: "g2-1",
      sourceGame: "vs Beta",
      fen: hangingFen,
      playedSan: "Nxe5",
      playedUci: "f3e5",
      severity: "blunder",
      cpLoss: 390,
      cognitiveCause: "Time Trouble",
    }),
    makeItem({
      id: "g3-1",
      sourceGame: "vs Gamma",
      fen: fenFromMoves(["e4", "e5"]),
      playedSan: "h3",
      playedUci: "h2h3",
      severity: "mistake",
      cpLoss: 130,
      tacticalMotif: "opening_deviation",
    }),
  ];
  const games: SyncedLichessGame[] = [
    {
      id: "g1",
      url: "https://lichess.org/g1",
      speed: "rapid",
      rated: true,
      status: "resign",
      user_color: "white",
      result_for_user: "loss",
      opponent_name: "Alpha",
      created_at: 1000,
    },
    {
      id: "g2",
      url: "https://lichess.org/g2",
      speed: "rapid",
      rated: true,
      status: "resign",
      user_color: "white",
      result_for_user: "loss",
      opponent_name: "Beta",
      created_at: 2000,
    },
  ];

  const report = buildBlunderDnaReport(items, games);
  assert.equal(report.sampleSize, 2);
  assert.equal(report.lossesSampled, 2);
  assert.equal(report.severityLadder.clear_blunder, 1);
  assert.equal(report.severityLadder.decisive_collapse, 1);
  assert.equal(report.calibrationBadge, "Forcing Discipline");
  assert.ok(report.primaryMicroFix.length > 0);
});
