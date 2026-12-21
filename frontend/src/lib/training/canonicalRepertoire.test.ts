import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StoredStudy } from "../chess/studies.ts";
import {
  buildCanonicalRepertoireAndEvaluateGames,
  isLegacyUnverifiedOpeningRecord,
  isPlayedGameStudyChapter,
  type MasterMainlineCacheEntry,
  type RawGameForRepertoireCheck,
} from "./canonicalRepertoire.ts";

function makeScotchStudy(): StoredStudy {
  return {
    local_id: "study-scotch-c44",
    lichess_study_id: "ST12345",
    source: "lichess",
    name: "Scotch Game Repertoire",
    relation: "own",
    imported_at: "2026-12-10T00:00:00.000Z",
    warnings: [],
    chapters: [
      {
        index: 0,
        name: "Scotch Classical 4...Bc5",
        orientation: "black",
        initial_fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        eco: "C44",
        opening: "Scotch Game",
        pgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 Qf6 6. c3 Nge7",
        root_id: "root",
        mainline_ply_count: 12,
        variation_count: 2,
        comment_count: 3,
        nodes: {
          root: { id: "root", parent_id: null, ply: 0, fen: "", shapes: [], children: ["n1"] },
          n1: { id: "n1", parent_id: "root", ply: 1, fen: "", san: "e4", uci: "e2e4", shapes: [], children: ["n2"] },
          n2: { id: "n2", parent_id: "n1", ply: 2, fen: "", san: "e5", uci: "e7e5", shapes: [], children: ["n3"] },
          n3: { id: "n3", parent_id: "n2", ply: 3, fen: "", san: "Nf3", uci: "g1f3", shapes: [], children: ["n4"] },
          n4: { id: "n4", parent_id: "n3", ply: 4, fen: "", san: "Nc6", uci: "b8c6", shapes: [], children: ["n5"] },
          n5: { id: "n5", parent_id: "n4", ply: 5, fen: "", san: "d4", uci: "d2d4", shapes: [], children: ["n6"] },
          n6: { id: "n6", parent_id: "n5", ply: 6, fen: "", san: "exd4", uci: "e5d4", shapes: [], children: ["n7"] },
          n7: {
            id: "n7",
            parent_id: "n6",
            ply: 7,
            fen: "",
            san: "Nxd4",
            uci: "f3d4",
            shapes: [],
            children: ["n8", "v_d6", "v_h6"],
          },
          n8: {
            id: "n8",
            parent_id: "n7",
            ply: 8,
            fen: "",
            san: "Bc5",
            uci: "f8c5",
            nag: "!",
            comment: "Develop actively and pressure the d4 knight.",
            shapes: [],
            children: ["n9"],
          },
          v_d6: {
            id: "v_d6",
            parent_id: "n7",
            ply: 8,
            fen: "",
            san: "d6",
            uci: "d7d6",
            nag: "?",
            comment: "Blocks the f8 bishop and surrenders central initiative.",
            shapes: [],
            children: [],
          },
          v_h6: {
            id: "v_h6",
            parent_id: "n7",
            ply: 8,
            fen: "",
            san: "h6",
            uci: "h7h6",
            nag: "?!",
            comment: "Passive flank move — loses an important opening tempo.",
            shapes: [],
            children: [],
          },
          n9: { id: "n9", parent_id: "n8", ply: 9, fen: "", san: "Be3", uci: "c1e3", shapes: [], children: ["n10"] },
          n10: { id: "n10", parent_id: "n9", ply: 10, fen: "", san: "Qf6", uci: "d8f6", shapes: [], children: ["n11"] },
          n11: { id: "n11", parent_id: "n10", ply: 11, fen: "", san: "c3", uci: "c2c3", shapes: [], children: ["n12"] },
          n12: { id: "n12", parent_id: "n11", ply: 12, fen: "", san: "Nge7", uci: "g8e7", shapes: [], children: [] },
        },
      },
    ],
  };
}

describe("Canonical Repertoire Separation", () => {
  it("never inserts raw C44 Scotch 4...d6 or 4...h6 game moves into opening_nodes and routes them to opening_deviation mistakes", () => {
    const study = makeScotchStudy();
    const rawGames: RawGameForRepertoireCheck[] = [
      {
        id: "game-d6",
        sourceType: "online",
        sourceLabel: "Lichess rapid vs RivalA",
        sourceDetail: "rapid",
        playerColor: "black",
        eco: "C44",
        openingName: "Scotch Game",
        pgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 d6 5. Nc3 Nf6 1-0",
      },
      {
        id: "game-h6",
        sourceType: "otb",
        sourceLabel: "Club Tournament R2",
        playerColor: "black",
        eco: "C44",
        openingName: "Scotch Game",
        pgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 h6 5. Nc3 Nf6 1-0",
      },
      {
        id: "game-clean",
        sourceType: "online",
        sourceLabel: "Lichess rapid vs RivalC",
        sourceDetail: "rapid",
        playerColor: "black",
        eco: "C44",
        openingName: "Scotch Game",
        pgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 Qf6 6. c3 Nge7 7. Bc4 O-O 0-1",
      },
    ];

    const res = buildCanonicalRepertoireAndEvaluateGames({
      studies: [study],
      rawGames,
    });

    // Only the canonical Study node exists; raw 4...d6 / 4...h6 moves are NOT in any candidate
    assert.equal(res.candidates.length, 1);
    const node = res.candidates[0];
    assert.equal(node.canonicalSource, "study");
    assert.ok(!node.movesSan.includes("d6"));
    assert.ok(!node.movesSan.includes("h6"));
    assert.equal(node.movesSan[7], "Bc5");
    assert.equal(node.verifiedCleanGames, 1);
    assert.equal(node.verifiedOnlineGames, 1);

    // Both deviant games produced opening_deviation mistakes pointing to canonical 4...Bc5
    assert.equal(res.deviations.length, 2);

    const devD6 = res.deviations.find((d) => d.gameId === "game-d6");
    assert.ok(devD6);
    assert.equal(devD6.tacticalMotif, "opening_deviation");
    assert.equal(devD6.cognitiveCause, "Hope Chess");
    assert.equal(devD6.bestMoveUci, "f8c5");
    assert.match(devD6.coachExplanation, /Blocks the f8 bishop/i);

    const devH6 = res.deviations.find((d) => d.gameId === "game-h6");
    assert.ok(devH6);
    assert.equal(devH6.tacticalMotif, "opening_deviation");
    assert.equal(devH6.cognitiveCause, "Passive Drift");
    assert.equal(devH6.bestMoveUci, "f8c5");
    assert.match(devH6.coachExplanation, /Passive flank move/i);
  });

  it("seeds Master Mainline strictly from Explorer cache (zero hardcoded fallbacks) when user has >= 2 games in an ECO without a Study", () => {
    const rawGames: RawGameForRepertoireCheck[] = [
      {
        id: "scotch-1",
        sourceType: "online",
        sourceLabel: "Lichess rapid vs Opp1",
        playerColor: "black",
        eco: "C44",
        openingName: "Scotch Game",
        pgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 d6 5. Nc3 Nf6 1-0",
      },
      {
        id: "scotch-2",
        sourceType: "online",
        sourceLabel: "Lichess rapid vs Opp2",
        playerColor: "black",
        eco: "C44",
        openingName: "Scotch Game",
        pgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 h6 5. Nc3 Nf6 1-0",
      },
      {
        id: "single-game-c50",
        sourceType: "online",
        sourceLabel: "Lichess rapid vs Opp3",
        playerColor: "white",
        eco: "C50",
        openingName: "Italian Game",
        pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. a3 Nf6 1-0",
      },
    ];

    // Without Explorer cache: ZERO hardcoded candidates are invented; C44 is queued for live Explorer fetch
    const uncached = buildCanonicalRepertoireAndEvaluateGames({
      studies: [],
      rawGames,
    });
    assert.equal(uncached.candidates.length, 0);
    assert.equal(uncached.missingExplorerEcos.length, 1);
    assert.equal(uncached.missingExplorerEcos[0].eco, "C44");
    assert.equal(uncached.missingExplorerEcos[0].color, "black");
    assert.equal(uncached.missingExplorerEcos[0].gameCount, 2);
    assert.ok(uncached.missingExplorerEcos[0].seedMovesUci.length >= 8);

    // With Explorer Masters cache populated: Master Mainline teaches 4...Bc5 and flags both deviations
    const explorerCache: Record<string, MasterMainlineCacheEntry> = {
      "C44::black": {
        eco: "C44",
        color: "black",
        name: "Scotch Game: Classical Variation",
        pgnLine: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 Qf6",
        movesSan: ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5", "Be3", "Qf6"],
        movesUci: ["e2e4", "e7e5", "g1f3", "b8c6", "d2d4", "e5d4", "f3d4", "f8c5", "c1e3", "d8f6"],
        explorerSource: "masters",
        fetchedAt: "2026-12-21T00:00:00.000Z",
      },
    };

    const res = buildCanonicalRepertoireAndEvaluateGames({
      studies: [],
      rawGames,
      explorerCache,
    });

    assert.equal(res.candidates.length, 1);
    const c44 = res.candidates[0];
    assert.equal(c44.eco, "C44");
    assert.equal(c44.canonicalSource, "master_mainline");
    assert.equal(c44.movesSan[7], "Bc5");
    assert.ok(!c44.movesSan.includes("d6"));
    assert.ok(!c44.movesSan.includes("h6"));

    assert.equal(res.deviations.length, 2);
    assert.equal(res.deviations[0].bestMoveUci, "f8c5");
    assert.equal(res.deviations[1].bestMoveUci, "f8c5");
    assert.equal(res.deviations[1].cognitiveCause, "Passive Drift");
  });

  it("classifies an own OTB game-log study as played games unless explicitly pinned to repertoire", () => {
    const gameLogStudy: StoredStudy = {
      local_id: "otb-study-1",
      source: "lichess",
      name: "Autumn Open Games",
      relation: "own",
      imported_at: "2026-12-21T00:00:00.000Z",
      warnings: [],
      chapters: [
        {
          index: 0,
          name: "Round 1 OpponentW vs PlayerB",
          orientation: "black",
          initial_fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
          eco: "C44",
          opening: "Scotch Game",
          pgn: `[Event "Autumn Open"]\n[White "OpponentW"]\n[Black "PlayerB"]\n[Result "1-0"]\n[ECO "C44"]\n\n1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 d6 5. Nc3 Nf6 1-0`,
          root_id: "root",
          mainline_ply_count: 10,
          variation_count: 0,
          comment_count: 0,
          nodes: {},
        },
      ],
    };

    assert.equal(isPlayedGameStudyChapter(gameLogStudy, gameLogStudy.chapters[0]), true);

    const explorerCache: Record<string, MasterMainlineCacheEntry> = {
      "C44::black": {
        eco: "C44",
        color: "black",
        name: "Scotch Game: Classical Variation",
        pgnLine: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 Qf6",
        movesSan: ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5", "Be3", "Qf6"],
        movesUci: ["e2e4", "e7e5", "g1f3", "b8c6", "d2d4", "e5d4", "f3d4", "f8c5", "c1e3", "d8f6"],
        explorerSource: "masters",
        fetchedAt: "2026-12-21T00:00:00.000Z",
      },
    };

    const resUnpinned = buildCanonicalRepertoireAndEvaluateGames({
      studies: [gameLogStudy],
      rawGames: [
        {
          id: "g-otb-1",
          sourceType: "otb",
          sourceLabel: "Autumn Open · Round 1",
          playerColor: "black",
          eco: "C44",
          openingName: "Scotch Game",
          pgn: gameLogStudy.chapters[0].pgn,
        },
        {
          id: "g-otb-2",
          sourceType: "otb",
          sourceLabel: "Autumn Open · Round 3",
          playerColor: "black",
          eco: "C44",
          openingName: "Scotch Game",
          pgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 h6 5. Nc3 Nf6 1-0",
        },
      ],
      explorerCache,
    });

    // Unpinned Game Log study NEVER produces a "study" repertoire candidate
    assert.equal(resUnpinned.candidates.length, 1);
    assert.equal(resUnpinned.candidates[0].canonicalSource, "master_mainline");
    assert.equal(resUnpinned.deviations.length, 2);

    // Explicit Pin to Repertoire override promotes it to canonical Study
    const pinnedStudy: StoredStudy = { ...gameLogStudy, is_repertoire: true };
    assert.equal(isPlayedGameStudyChapter(pinnedStudy, pinnedStudy.chapters[0]), false);
    const resPinned = buildCanonicalRepertoireAndEvaluateGames({
      studies: [pinnedStudy],
      rawGames: [],
    });
    assert.equal(resPinned.candidates.length, 1);
    assert.equal(resPinned.candidates[0].canonicalSource, "study");
  });

  it("identifies legacy raw-game-only cached records for purge while keeping canonical records", () => {
    assert.equal(
      isLegacyUnverifiedOpeningRecord({
        id: "op-c44-scotch-game-black",
      }),
      true,
    );
    assert.equal(
      isLegacyUnverifiedOpeningRecord({
        id: "op-study-c44-scotch-game-black",
        canonicalSource: "study",
        studyId: "ST123",
      }),
      false,
    );
    assert.equal(
      isLegacyUnverifiedOpeningRecord({
        id: "op-master-c44-scotch-game-black",
        canonicalSource: "master_mainline",
      }),
      false,
    );
    assert.equal(
      isLegacyUnverifiedOpeningRecord({
        id: "warmup-c50-white",
        isWarmupSaved: true,
      }),
      false,
    );
  });
});
