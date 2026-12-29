import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import type { MistakePuzzleItem } from "../training/hub.ts";
import {
  DEFAULT_MOTIF_ELO,
  MOTIF_FAMILIES,
  applyAdaptiveEloResult,
  selectAdaptiveMotifDrills,
  selectZeroDueTransferBatch,
} from "./adaptiveMotifRamp.ts";
import { parseLichessPuzzleCsv } from "./lichessPuzzleBank.ts";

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

test("adaptiveMotifRamp source contains zero synthetic SEED_SPECS or getSeededMotifPuzzleBank", () => {
  const filePath = fileURLToPath(new URL("./adaptiveMotifRamp.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  for (const banned of [
    "SEED_SPECS",
    "getSeededMotifPuzzleBank",
    "buildSeededPuzzle",
    "bank-omt-2",
    "bank-ks-1",
    "bank-eg-1",
  ]) {
    assert.equal(src.includes(banned), false, `Found banned synthetic token: ${banned}`);
  }
});

test("MOTIF_FAMILIES links hanging_material to loose_piece, undefended_piece, and back_rank_weakness", () => {
  assert.deepEqual(MOTIF_FAMILIES.hanging_material.slice(0, 3), [
    "loose_piece",
    "undefended_piece",
    "back_rank_weakness",
  ]);
});

test("Tier 1 selects unsolved exact-motif personal items with explicit Your Game / Your Study badges", () => {
  const activeFen = fenFromMoves(["e4", "e5", "Nf3", "Nc6"]);
  const activeFenDifferentClock = `${activeFen.split(" ").slice(0, 4).join(" ")} 2 9`;
  const otherFen1 = fenFromMoves(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]);
  const otherFen2 = fenFromMoves(["d4", "d5", "c4", "e6", "Nc3", "Nf6"]);
  const otherFen3 = fenFromMoves(["e4", "c5", "Nf3", "d6", "d4", "cxd4"]);

  const active = makeItem({
    id: "active-1",
    fen: activeFen,
    sourceType: "study",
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
    sourceType: "study",
    tacticalMotif: "hanging_material",
    cpLoss: 280,
  });
  const exact2 = makeItem({
    id: "exact-2",
    fen: otherFen2,
    sourceType: "online",
    tacticalMotif: "hanging_material",
    cpLoss: 310,
  });

  const plan = selectAdaptiveMotifDrills(
    active,
    [active, dupFen, solvedSame, exact1, exact2],
  );

  assert.equal(plan.motifLabel, "Hanging Material");
  assert.equal(plan.ratioLabel, "1:2");
  assert.equal(plan.slots[0].sourceLabel, "Your Study");
  assert.equal(plan.slots[1].item?.id, "exact-2");
  assert.equal(plan.slots[1].source, "user_game");
  assert.equal(plan.slots[1].sourceLabel, "Your Game");
  assert.equal(plan.slots[2].item?.id, "exact-1");
  assert.equal(plan.slots[2].source, "user_study");
  assert.equal(plan.slots[2].sourceLabel, "Your Study");
  assert.equal(plan.slots[3].available, false);
  assert.equal(plan.slots[3].sourceLabel, null);
});

test("Tier 2 uses related motif families from personal queue and never substitutes unrelated motifs", () => {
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
    sourceType: "study",
    tacticalMotif: "back_rank",
    cpLoss: 300,
  });
  const unrelatedEndgame = makeItem({
    id: "unrel-eg",
    fen: fenFromMoves(["d4", "d5", "c4", "c6"]),
    tacticalMotif: "endgame_technique",
    cpLoss: 500,
  });

  const plan = selectAdaptiveMotifDrills(
    active,
    [unrelatedEndgame, backRank, loosePiece],
  );

  assert.equal(plan.ratioLabel, "1:2");
  assert.equal(plan.slots[1].item?.id, "rel-loose");
  assert.equal(plan.slots[1].source, "related");
  assert.equal(plan.slots[1].sourceLabel, "Your Game");
  assert.equal(plan.slots[2].item?.id, "rel-backrank");
  assert.equal(plan.slots[2].source, "related");
  assert.equal(plan.slots[2].sourceLabel, "Your Study");
  assert.equal(plan.slots[3].available, false);
});

test("Tier 3 backfills strictly from engine-verified CC0 Transfer Bank when personal matches < 3", () => {
  const csvPath = fileURLToPath(
    new URL("../../../public/data/lichess_cc0_puzzles.csv", import.meta.url),
  );
  const cc0Forks = parseLichessPuzzleCsv(readFileSync(csvPath, "utf8"), {
    motif: "fork",
    targetRating: 1550,
    ratingWindow: 800,
    limit: 6,
  });
  assert.ok(cc0Forks.length >= 2);

  const active = makeItem({
    id: "active-fork",
    fen: fenFromMoves(["e4", "e5", "Nf3", "Nc6"]),
    tacticalMotif: "fork",
    cpLoss: 260,
  });

  const plan = selectAdaptiveMotifDrills(active, [], {
    lichessPuzzles: cc0Forks,
    eloState: {
      rating: 1550,
      streak: 0,
      solvedCount: 0,
      retryCount: 0,
      targetPlies: 2,
      lastDelta: null,
      updatedAt: new Date().toISOString(),
    },
  });

  assert.ok(plan.availableDrillCount >= 2);
  assert.equal(plan.slots[0].sourceLabel, "Your Game");
  assert.equal(plan.slots[1].source, "transfer_bank");
  assert.equal(plan.slots[1].sourceLabel, "Transfer Bank");
  assert.equal(plan.slots[1].puzzleRating, 1560);
});

test("Tier 4 leaves unfilled slots disabled with ratio 1:0 when no personal matches or Transfer Bank provided", () => {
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
    assert.equal(plan.slots[idx].sourceLabel, null);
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

  const plan1 = selectAdaptiveMotifDrills(active, [a, b]);
  const plan2 = selectAdaptiveMotifDrills(active, [b, a]);
  assert.deepEqual(
    plan1.slots.map((s) => s.item?.id),
    plan2.slots.map((s) => s.item?.id),
  );
});

test("applyAdaptiveEloResult ramps Elo and target plies on clean solve and resets on retry", () => {
  const s1 = applyAdaptiveEloResult(undefined, "success");
  assert.equal(s1.rating, DEFAULT_MOTIF_ELO + 45);
  assert.equal(s1.streak, 1);

  const s2 = applyAdaptiveEloResult(s1, "success");
  assert.equal(s2.rating, DEFAULT_MOTIF_ELO + 90);
  assert.equal(s2.targetPlies, 4);

  const s3 = applyAdaptiveEloResult(s2, "retry");
  assert.equal(s3.rating, s2.rating - 35);
  assert.equal(s3.streak, 0);
  assert.equal(s3.targetPlies, 2);
});

test("selectZeroDueTransferBatch steps Elo +100, excludes solved IDs, and pivots to adjacent motifs", () => {
  const bank = [
    {
      ...makeItem({
        id: "cc0-hang-1",
        fen: fenFromMoves(["e4", "e5", "Nf3", "Nc6"]),
        tacticalMotif: "hanging_piece",
      }),
      rating: 1610,
    },
    {
      ...makeItem({
        id: "cc0-hang-2",
        fen: fenFromMoves(["d4", "d5", "c4", "e6"]),
        tacticalMotif: "hanging_piece",
      }),
      rating: 1620,
    },
    {
      ...makeItem({
        id: "cc0-adj-1",
        fen: fenFromMoves(["e4", "c5", "Nf3", "d6"]),
        tacticalMotif: "back_rank_weakness",
      }),
      rating: 1605,
    },
  ];

  const batch = selectZeroDueTransferBatch({
    motifKey: "hanging_material",
    motifElo: 1500,
    lichessPuzzles: bank,
    excludeIds: ["cc0-hang-1"],
    count: 2,
  });

  assert.equal(batch.motifLevelUp, true);
  assert.equal(batch.targetElo, 1600);
  assert.ok(!batch.items.some((p) => p.id === "cc0-hang-1"));
  assert.equal(batch.items.length, 2);
  assert.equal(batch.items[0].id, "cc0-hang-2");
  assert.equal(batch.items[1].id, "cc0-adj-1");
  assert.ok(batch.pivotedMotifLabel);
});

