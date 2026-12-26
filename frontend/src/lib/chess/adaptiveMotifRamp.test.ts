import test from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import type { MistakePuzzleItem } from "../training/hub.ts";
import {
  DEFAULT_MOTIF_ELO,
  MOTIF_FAMILIES,
  applyAdaptiveEloResult,
  getSeededMotifPuzzleBank,
  normalizeFenPositionKey,
  selectAdaptiveMotifDrills,
  type LichessPuzzleEntry,
} from "./adaptiveMotifRamp.ts";
import { isAcceptedMistakeMove, resolveBestMove } from "./mistakeMove.ts";

function fenFromMoves(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
}

function makeItem(overrides: Partial<MistakePuzzleItem>): MistakePuzzleItem {
  const fen = overrides.fen ?? fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  return {
    id: overrides.id ?? "q-1",
    sourceGame: overrides.sourceGame ?? "Club Rapid",
    sourceType: overrides.sourceType ?? "online",
    sourceDetail: overrides.sourceDetail ?? "rapid",
    opening: overrides.opening ?? "Italian Game",
    eco: overrides.eco ?? "C50",
    severity: overrides.severity ?? "blunder",
    sideToMove: overrides.sideToMove ?? "white",
    fen,
    playedSan: overrides.playedSan ?? "Nxe5",
    playedUci: overrides.playedUci ?? "f3e5",
    bestSan: overrides.bestSan ?? "Bc4",
    acceptedUci: overrides.acceptedUci ?? ["f1c4"],
    coachExplanation: overrides.coachExplanation ?? "Check loose pieces first.",
    evalBeforeAfter: overrides.evalBeforeAfter ?? "+0.4 → -2.4",
    solved: overrides.solved ?? false,
    ...overrides,
  };
}

test("seeded motif puzzle bank contains 100% legal chess.js positions with accepted best moves", () => {
  const bank = getSeededMotifPuzzleBank();
  assert.ok(bank.length >= 21, `expected >=21 seeded puzzles, got ${bank.length}`);

  const ids = new Set<string>();
  const fens = new Set<string>();
  for (const puzzle of bank) {
    assert.equal(ids.has(puzzle.id), false, `duplicate bank id: ${puzzle.id}`);
    ids.add(puzzle.id);

    const fenKey = normalizeFenPositionKey(puzzle.fen);
    assert.equal(fens.has(fenKey), false, `duplicate bank FEN: ${puzzle.id}`);
    fens.add(fenKey);

    const chess = new Chess(puzzle.fen);
    assert.ok(chess.fen().length > 10);

    const resolved = resolveBestMove(puzzle);
    assert.ok(resolved, `resolveBestMove failed for ${puzzle.id}`);
    const accepted = isAcceptedMistakeMove(puzzle, resolved.from, resolved.to);
    assert.ok(accepted, `isAcceptedMistakeMove failed for ${puzzle.id}`);
  }
});

test("MOTIF_FAMILIES links hanging_material to loose_piece, undefended_piece, and back_rank_weakness", () => {
  assert.deepEqual(MOTIF_FAMILIES.hanging_material.slice(0, 3), [
    "loose_piece",
    "undefended_piece",
    "back_rank_weakness",
  ]);
});

test("Tier 1 selects unsolved exact-motif queue items and deduplicates by id and FEN", () => {
  const activeFen = fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  const activeFenDifferentClock = `${activeFen.split(" ").slice(0, 4).join(" ")} 2 9`;
  const otherFen1 = fenFromMoves(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]);
  const otherFen2 = fenFromMoves(["d4", "d5", "c4", "e6", "Nc3", "Nf6"]);
  const otherFen3 = fenFromMoves(["e4", "c5", "Nf3", "d6", "d4", "cxd4"]);

  const active = makeItem({
    id: "active-1",
    fen: activeFen,
    tacticalMotif: "hanging_material",
    cpLoss: 240,
  });
  const dupFen = makeItem({
    id: "dup-fen",
    fen: activeFenDifferentClock,
    tacticalMotif: "hanging_material",
    cpLoss: 500,
  });
  const solvedSame = makeItem({
    id: "solved-same",
    fen: otherFen3,
    tacticalMotif: "hanging_material",
    solved: true,
    cpLoss: 450,
  });
  const exact1 = makeItem({
    id: "exact-1",
    fen: otherFen1,
    tacticalMotif: "hanging_material",
    cpLoss: 280,
  });
  const exact2 = makeItem({
    id: "exact-2",
    fen: otherFen2,
    tacticalMotif: "hanging_material",
    cpLoss: 310,
  });

  const plan = selectAdaptiveMotifDrills(
    active,
    [active, dupFen, solvedSame, exact1, exact2],
    { puzzleBank: [] },
  );

  assert.equal(plan.motifLabel, "Hanging Material");
  assert.equal(plan.ratioLabel, "1:2");
  assert.equal(plan.slots[0].label, "1. Exact");
  assert.equal(plan.slots[1].label, "2. Drill 1");
  assert.equal(plan.slots[2].label, "3. Drill 2");
  assert.equal(plan.slots[3].label, "4. Drill 3");

  assert.equal(plan.slots[1].item?.id, "exact-2");
  assert.equal(plan.slots[1].source, "user_game");
  assert.equal(plan.slots[1].sourceLabel, "Your game");
  assert.equal(plan.slots[2].item?.id, "exact-1");
  assert.equal(plan.slots[2].source, "user_game");
  assert.equal(plan.slots[3].available, false);
  assert.equal(plan.slots[3].item, null);
});

test("Tier 2 falls back to related motif families and never substitutes unrelated motifs", () => {
  const active = makeItem({
    id: "active-hm",
    fen: fenFromMoves(["e4", "e5", "Nf3", "Nc6"]),
    tacticalMotif: "hanging_material",
    cpLoss: 250,
  });
  const loosePiece = makeItem({
    id: "rel-loose",
    fen: fenFromMoves(["e4", "e5", "Nf3", "Nf6"]),
    tacticalMotif: "loose_piece",
    cpLoss: 220,
  });
  const backRank = makeItem({
    id: "rel-backrank",
    fen: fenFromMoves(["e4", "c6", "d4", "d5"]),
    tacticalMotif: "back_rank",
    cpLoss: 300,
  });
  const unrelatedEndgame = makeItem({
    id: "unrel-eg",
    fen: (() => {
      const c = new Chess();
      c.clear();
      c.put({ type: "k", color: "w" }, "e5");
      c.put({ type: "p", color: "w" }, "e4");
      c.put({ type: "k", color: "b" }, "e7");
      return c.fen();
    })(),
    tacticalMotif: "endgame_technique",
    cpLoss: 500,
  });

  const plan = selectAdaptiveMotifDrills(
    active,
    [unrelatedEndgame, backRank, loosePiece],
    { puzzleBank: [] },
  );

  assert.equal(plan.ratioLabel, "1:2");
  assert.equal(plan.slots[1].item?.id, "rel-loose");
  assert.equal(plan.slots[1].source, "related");
  assert.equal(plan.slots[1].sourceLabel, "Related");
  assert.equal(plan.slots[2].item?.id, "rel-backrank");
  assert.equal(plan.slots[2].source, "related");
  assert.equal(plan.slots[3].available, false);
});

test("Tier 3 populates Guest Demo from seeded local puzzle bank when queue is empty", () => {
  const active = makeItem({
    id: "guest-hm",
    fen: fenFromMoves(["e4", "e5", "Nf3", "Nc6"]),
    tacticalMotif: "hanging_material",
    cpLoss: 260,
  });

  const plan = selectAdaptiveMotifDrills(active, []);
  assert.equal(plan.ratioLabel, "1:3");
  for (const idx of [1, 2, 3] as const) {
    assert.equal(plan.slots[idx].available, true);
    assert.equal(plan.slots[idx].source, "practice_bank");
    assert.equal(plan.slots[idx].sourceLabel, "Practice bank");
    assert.ok(plan.slots[idx].item);
    assert.notEqual(plan.slots[idx].item?.id, active.id);
  }
});

test("Tier 4 leaves unfilled slots disabled with ratio 1:0 when no matching or related drills exist", () => {
  const active = makeItem({
    id: "tt-1",
    fen: fenFromMoves(["e4", "e5"]),
    cognitiveCause: "Time Trouble",
    cpLoss: 260,
  });
  const unrelated = makeItem({
    id: "unrel-1",
    fen: fenFromMoves(["d4", "d5", "c4", "dxc4"]),
    tacticalMotif: "hanging_material",
    cpLoss: 400,
  });

  const plan = selectAdaptiveMotifDrills(active, [unrelated]);
  assert.equal(plan.ratioLabel, "1:0");
  assert.equal(plan.availableDrillCount, 0);
  for (const idx of [1, 2, 3] as const) {
    assert.equal(plan.slots[idx].available, false);
    assert.equal(plan.slots[idx].item, null);
    assert.match(plan.slots[idx].sourceTooltip, /unrelated blunders/i);
  }
});

test("selection is deterministic regardless of queue input order", () => {
  const active = makeItem({
    id: "det-active",
    fen: fenFromMoves(["e4", "e5"]),
    tacticalMotif: "hanging_material",
  });
  const a = makeItem({
    id: "det-a",
    fen: fenFromMoves(["e4", "c5"]),
    tacticalMotif: "hanging_material",
    cpLoss: 200,
  });
  const b = makeItem({
    id: "det-b",
    fen: fenFromMoves(["d4", "d5"]),
    tacticalMotif: "hanging_material",
    cpLoss: 200,
  });

  const plan1 = selectAdaptiveMotifDrills(active, [a, b], { puzzleBank: [] });
  const plan2 = selectAdaptiveMotifDrills(active, [b, a], { puzzleBank: [] });
  assert.deepEqual(
    plan1.slots.map((s) => s.item?.id ?? null),
    plan2.slots.map((s) => s.item?.id ?? null),
  );
});

test("applyAdaptiveEloResult applies +45/-35, clamps [800, 2600], and scales +2 plies on streak", () => {
  const s1 = applyAdaptiveEloResult(undefined, "success", "2026-12-26T00:00:00Z");
  assert.equal(s1.rating, DEFAULT_MOTIF_ELO + 45);
  assert.equal(s1.streak, 1);
  assert.equal(s1.targetPlies, 2);
  assert.equal(s1.lastDelta, 45);

  const s2 = applyAdaptiveEloResult(s1, "success", "2026-12-26T00:01:00Z");
  assert.equal(s2.rating, DEFAULT_MOTIF_ELO + 90);
  assert.equal(s2.streak, 2);
  assert.equal(s2.targetPlies, 4);

  const s3 = applyAdaptiveEloResult(s2, "success");
  const s4 = applyAdaptiveEloResult(s3, "success");
  assert.equal(s4.targetPlies, 6);

  const r1 = applyAdaptiveEloResult(s4, "retry");
  assert.equal(r1.rating, s4.rating - 35);
  assert.equal(r1.streak, 0);
  assert.equal(r1.targetPlies, 2);
  assert.equal(r1.lastDelta, -35);

  const lowClamp = applyAdaptiveEloResult({ ...r1, rating: 810 }, "retry");
  assert.equal(lowClamp.rating, 800);
  const highClamp = applyAdaptiveEloResult({ ...s4, rating: 2590 }, "success");
  assert.equal(highClamp.rating, 2600);
});

test("Tier 3 prefers Lichess bank puzzles ranked by Elo proximity before local seeded bank", () => {
  const active = makeItem({
    id: "lic-active",
    fen: fenFromMoves(["e4", "e5"]),
    tacticalMotif: "hanging_material",
  });
  const farPuzzle: LichessPuzzleEntry = {
    ...makeItem({
      id: "lic-far",
      fen: fenFromMoves(["e4", "e5", "Nf3", "Nc6"]),
      tacticalMotif: "hanging_material",
      sourceGame: "Lichess",
    }),
    rating: 1850,
    plyCount: 2,
  };
  const closePuzzle: LichessPuzzleEntry = {
    ...makeItem({
      id: "lic-close",
      fen: fenFromMoves(["d4", "d5", "c4", "e6"]),
      tacticalMotif: "hanging_material",
      sourceGame: "Lichess",
    }),
    rating: 1515,
    plyCount: 4,
  };

  const plan = selectAdaptiveMotifDrills(active, [], {
    lichessPuzzles: [farPuzzle, closePuzzle],
    eloState: {
      rating: 1520,
      streak: 0,
      solvedCount: 0,
      retryCount: 0,
      targetPlies: 2,
      lastDelta: null,
      updatedAt: "2026-12-26T00:00:00Z",
    },
  });

  assert.equal(plan.targetElo, 1520);
  assert.equal(plan.slots[1].item?.id, "lic-close");
  assert.equal(plan.slots[1].sourceLabel, "Lichess bank");
  assert.equal(plan.slots[1].puzzleRating, 1515);
  assert.equal(plan.slots[2].item?.id, "lic-far");
  assert.equal(plan.slots[2].sourceLabel, "Lichess bank");
  assert.equal(plan.slots[3].sourceLabel, "Practice bank");
});
