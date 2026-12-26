import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { MistakePuzzleItem, OpeningMasteryNode } from "../training/hub.ts";
import { MS_PER_DAY } from "../training/sm2.ts";
import {
  MODEL_GAMES,
  WEEKLY_TRAP_CADENCE_DAYS,
  buildStarterOpeningTraps,
  classifyTrapArchetype,
  createEmptyTrapVaultStore,
  extractPersonalTrapsFromMistakes,
  findSafeCanonicalResponseFromRepertoire,
  getFullmoveNumberFromFen,
  getStructureLinkedModelGames,
  recordTrapSm2Drill,
  selectWeeklyTrapDrill,
} from "./trapVault.ts";

function fenAfter(moves: string[]): string {
  const c = new Chess(DEFAULT_POSITION);
  for (const m of moves) {
    const r = c.move(m);
    assert.ok(r, `Expected legal move ${m}`);
  }
  return c.fen();
}

function makeMistake(
  overrides: Partial<MistakePuzzleItem> & { moves: string[] },
): MistakePuzzleItem {
  const fen = overrides.fen ?? fenAfter(overrides.moves);
  return {
    id: overrides.id ?? "m-1",
    sourceGame: overrides.sourceGame ?? "Club Round 1",
    sourceType: overrides.sourceType ?? "online",
    opening: overrides.opening ?? "Italian Game",
    eco: overrides.eco ?? "C50",
    severity: overrides.severity ?? "blunder",
    sideToMove: overrides.sideToMove ?? "white",
    fen,
    playedSan: overrides.playedSan ?? "Nxe5",
    playedUci: overrides.playedUci ?? "f3e5",
    bestSan: overrides.bestSan ?? "Nxd4",
    acceptedUci: overrides.acceptedUci ?? ["f3d4"],
    coachExplanation: overrides.coachExplanation ?? "",
    evalBeforeAfter: overrides.evalBeforeAfter ?? "+0.4 -> -2.8",
    solved: overrides.solved ?? false,
    tacticalMotif: overrides.tacticalMotif,
    cpLoss: overrides.cpLoss ?? 180,
    tacticalRefutation: overrides.tacticalRefutation ?? false,
  };
}

function makeNode(
  overrides: Partial<OpeningMasteryNode> = {},
): OpeningMasteryNode {
  return {
    id: overrides.id ?? "node-1",
    eco: overrides.eco ?? "C54",
    name: overrides.name ?? "Italian Game",
    color: overrides.color ?? "white",
    gate: overrides.gate ?? 1,
    gateTitle: overrides.gateTitle ?? "Gate 1 · Mainline (1–10)",
    sourceGames: overrides.sourceGames ?? 3,
    keyLinePgn:
      overrides.keyLinePgn ?? "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxd4",
    fullLinePgn:
      overrides.fullLinePgn ?? "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxd4 exd4",
    locked: overrides.locked ?? false,
    masteryPct: overrides.masteryPct ?? 60,
    easeFactor: overrides.easeFactor ?? 2.5,
    intervalDays: overrides.intervalDays ?? 1,
    repetitions: overrides.repetitions ?? 0,
    dueAt: overrides.dueAt ?? new Date(0).toISOString(),
    drilledCount: overrides.drilledCount ?? 0,
    correctCount: overrides.correctCount ?? 0,
    lastAccuracyPct: overrides.lastAccuracyPct ?? 60,
    lastResponseMs: overrides.lastResponseMs ?? null,
    lastDrilledAt: overrides.lastDrilledAt ?? null,
    updatedAt: overrides.updatedAt ?? new Date(0).toISOString(),
    isDue: overrides.isDue ?? true,
    canonicalSource: overrides.canonicalSource ?? "study",
  };
}

describe("Task 2.6 — Personal Opening Trap Vault", () => {
  it("extracts only moves 1-12 mistakes meeting cp_loss >= 100 or tactical refutation", () => {
    const openingBlunder = makeMistake({
      id: "m-open",
      moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nd4"],
      playedSan: "Nxe5",
      playedUci: "f3e5",
      bestSan: "Nxd4",
      acceptedUci: ["f3d4"],
      cpLoss: 250,
    });
    const openingRepeat = makeMistake({
      id: "m-open-2",
      moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nd4"],
      playedSan: "Nxe5",
      playedUci: "f3e5",
      bestSan: "Nxd4",
      acceptedUci: ["f3d4"],
      cpLoss: 300,
    });
    const minorInaccuracy = makeMistake({
      id: "m-minor",
      moves: ["e4", "e5", "Nf3", "Nc6"],
      playedSan: "h3",
      playedUci: "h2h3",
      bestSan: "Bb5",
      acceptedUci: ["f1b5"],
      severity: "inaccuracy",
      cpLoss: 45,
      tacticalRefutation: false,
    });
    const lateMiddlegame = makeMistake({
      id: "m-late",
      moves: [
        "e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6",
        "O-O", "O-O", "Re1", "a6", "Nbd2", "Ba7", "h3", "h6", "Nf1", "Be6",
        "Bb3", "Qd7", "Ng3", "Rfe8", "Be3", "Bxe3",
      ],
      playedSan: "Rxe3",
      playedUci: "e1e3",
      bestSan: "fxe3",
      acceptedUci: ["f2e3"],
      cpLoss: 200,
    });
    assert.ok((getFullmoveNumberFromFen(lateMiddlegame.fen) ?? 0) > 12);

    const traps = extractPersonalTrapsFromMistakes(
      [openingBlunder, openingRepeat, minorInaccuracy, lateMiddlegame],
      [makeNode()],
      createEmptyTrapVaultStore(),
      1_700_000_000_000,
    );

    assert.equal(traps.length, 1);
    assert.equal(traps[0].frequency, 2);
    assert.equal(traps[0].cpLoss, 300);
    assert.equal(traps[0].safeCanonicalResponse, "Nxd4");
    assert.equal(traps[0].safeResponseSource, "repertoire");
    assert.equal(traps[0].isStarterBlueprint, false);
  });

  it("classifies all 4 trap archetypes accurately", () => {
    const earlyQ = classifyTrapArchetype({
      fen: fenAfter(["e4", "e5", "Qh5", "Nc6", "Bc4"]),
      playedSan: "Nf6",
      playedUci: "g8f6",
    });
    assert.equal(earlyQ.archetype, "early_queen_attack");

    const f7Fork = classifyTrapArchetype({
      fen: fenAfter(["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5"]),
      playedSan: "Nxe4",
      playedUci: "f6e4",
    });
    assert.equal(f7Fork.archetype, "central_f2_f7_fork");

    const poisoned = classifyTrapArchetype({
      fen: fenAfter(["e4", "e5", "Nf3", "Nc6", "Bc4", "Nd4"]),
      playedSan: "Nxe5",
      playedUci: "f3e5",
      coachExplanation: "Grabbing the poisoned e5 pawn surrenders tempo",
    });
    assert.equal(poisoned.archetype, "poisoned_pawn");

    const pinDef = classifyTrapArchetype({
      fen: fenAfter(["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Nbd7", "cxd5", "exd5"]),
      playedSan: "Nxd5",
      playedUci: "c3d5",
      tacticalMotif: "pin",
    });
    assert.equal(pinDef.archetype, "pin_defender_removal");
  });

  it("resolves safe canonical response from Gate 1-2 repertoire lines", () => {
    const fen = fenAfter(["e4", "e5", "Nf3", "Nc6", "Bc4", "Nd4"]);
    const match = findSafeCanonicalResponseFromRepertoire(fen, [makeNode()]);
    assert.deepEqual(match, { san: "Nxd4", uci: "f3d4" });
  });

  it("enforces max 1 weekly SM-2 trap drill and unlocks after 7 days", () => {
    const now = 1_700_000_000_000;
    const store = createEmptyTrapVaultStore();
    const starters = buildStarterOpeningTraps([makeNode()], store, now, 3);
    assert.equal(starters.length, 3);

    const before = selectWeeklyTrapDrill(starters, store, now);
    assert.equal(before.completedThisWeek, false);
    assert.ok(before.trap);

    const { nextStore, nextSm2, passed } = recordTrapSm2Drill(
      store,
      before.trap,
      100,
      now,
    );
    assert.equal(passed, true);
    assert.ok(nextSm2.intervalDays >= WEEKLY_TRAP_CADENCE_DAYS);

    const withinWeek = selectWeeklyTrapDrill(
      starters,
      nextStore,
      now + 3 * MS_PER_DAY,
    );
    assert.equal(withinWeek.completedThisWeek, true);
    assert.equal(withinWeek.daysUntilNext, 4);

    const afterWeek = selectWeeklyTrapDrill(
      starters,
      nextStore,
      now + 8 * MS_PER_DAY,
    );
    assert.equal(afterWeek.completedThisWeek, false);
  });

  it("validates all starter blueprints and structure-linked model game PGNs via chess.js", () => {
    const starters = buildStarterOpeningTraps(
      [makeNode({ eco: "D31", name: "Queen's Gambit Declined", color: "black" })],
      createEmptyTrapVaultStore(),
      1_700_000_000_000,
      4,
    );
    assert.equal(starters.length, 4);
    for (const s of starters) {
      const c = new Chess(s.fen);
      assert.ok(c.move(s.safeCanonicalResponse), `Invalid safe move ${s.safeCanonicalResponse}`);
    }

    for (const g of MODEL_GAMES) {
      const c = new Chess(DEFAULT_POSITION);
      c.loadPgn(g.pgn);
      assert.ok(c.history().length >= 16, `Model game ${g.id} too short`);
    }

    const matched = getStructureLinkedModelGames(
      [
        makeNode({ id: "n1", eco: "B20", name: "Sicilian Defense", color: "black" }),
        makeNode({ id: "n2", eco: "D35", name: "Queen's Gambit Declined", color: "white" }),
      ],
      3,
    );
    assert.equal(matched.length, 3);
    const ids = matched.map((m) => m.id);
    assert.ok(ids.includes("model-sicilian-open"));
    assert.ok(ids.includes("model-carlsbad-qgd"));
  });
});
