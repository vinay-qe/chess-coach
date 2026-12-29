import test from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import {
  extractCalculationPositions,
  extractOpponentThreats,
} from "./calculationLab.ts";
import type { MistakePuzzleItem, SyncedLichessGame } from "../training/hub.ts";
import type { StoredStudy } from "./studies.ts";

test("extractCalculationPositions returns empty array when user has no mistakes, studies, or games", () => {
  const result = extractCalculationPositions({});
  assert.deepEqual(result, []);
});

test("extractOpponentThreats identifies forcing checks and captures from opponent POV", () => {
  const chess = new Chess();
  for (const san of ["e4", "e5", "Qh5", "Nc6", "Bc4", "d6"]) {
    chess.move(san);
  }
  // White has Qxf7# if it were White's turn; flip to inspect threats if Black ignores it
  const afterDummy = new Chess();
  for (const san of ["e4", "e5", "Qh5", "Nc6", "Bc4", "a6", "h3"]) {
    afterDummy.move(san);
  }
  const threats = extractOpponentThreats(afterDummy.fen());
  assert.ok(threats.includes("Qxf7#") || threats.some((t) => t.includes("+") || t.includes("x")));
});

test("extractCalculationPositions prioritizes mistakes, studies, and synced games and deduplicates FENs", () => {
  const c1 = new Chess();
  for (const san of ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "d3", "Bc5"]) {
    c1.move(san);
  }
  const mistakeFen = c1.fen();

  const mistake: MistakePuzzleItem = {
    id: "m1",
    sourceGame: "vs Alice",
    sourceType: "online",
    sourceDetail: "rapid",
    opening: "Italian Game",
    eco: "C50",
    severity: "mistake",
    sideToMove: "white",
    fen: mistakeFen,
    playedSan: "Bg5",
    playedUci: "c1g5",
    bestSan: "c3",
    acceptedUci: ["c2c3"],
    coachExplanation: "Prepare d4 solidly before committing the bishop.",
    evalBeforeAfter: "+0.4 -> -0.6",
    solved: false,
    cpLoss: 100,
  };

  // Duplicate mistake with same FEN should be deduplicated
  const duplicateMistake: MistakePuzzleItem = {
    ...mistake,
    id: "m2",
  };

  const cStudy = new Chess();
  for (const san of ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7", "e3", "O-O"]) {
    cStudy.move(san);
  }
  const studyFenBefore = cStudy.fen();
  const nextMove = cStudy.move("Nf3");
  assert.ok(nextMove);
  const studyFenAfter = cStudy.fen();

  const study: StoredStudy = {
    local_id: "st1",
    imported_at: new Date().toISOString(),
    source: "pgn",
    name: "QGD Repertoire",
    relation: "own",
    warnings: [],
    chapters: [
      {
        index: 0,
        name: "Classical Line",
        orientation: "white",
        initial_fen: new Chess().fen(),
        eco: "D37",
        opening: "Queen's Gambit Declined",
        pgn: "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3",
        root_id: "root",
        mainline_ply_count: 11,
        variation_count: 0,
        comment_count: 1,
        nodes: {
          root: {
            id: "root",
            parent_id: null,
            ply: 10,
            fen: studyFenBefore,
            shapes: [],
            children: ["n1"],
            comment: "Key crossroads in the QGD.",
          },
          n1: {
            id: "n1",
            parent_id: "root",
            ply: 11,
            fen: studyFenAfter,
            san: nextMove.san,
            uci: `${nextMove.from}${nextMove.to}`,
            comment: "Develop the knight and prepare Rc1.",
            shapes: [],
            children: [],
          },
        },
      },
    ],
  };

  const gamePgn =
    "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 11. Nbd2 Bb7 12. Bc2 Re8 13. Nf1 Bf8 14. Ng3 g6 15. Bg5 h6 16. Bd2";
  const syncedGame: SyncedLichessGame = {
    id: "g1",
    url: "https://lichess.org/g1",
    speed: "classical",
    rated: true,
    status: "resign",
    user_color: "white",
    result_for_user: "win",
    user_rating: 1650,
    opponent_name: "Bob",
    eco: "C95",
    opening_name: "Ruy Lopez: Breyer",
    created_at: Date.now(),
    pgn: gamePgn,
  };

  const extracted = extractCalculationPositions({
    mistakes: [mistake, duplicateMistake],
    studies: [study],
    syncedGames: [syncedGame],
  });

  assert.equal(extracted.length, 3);
  assert.equal(extracted[0].sourceType, "mistake");
  assert.equal(extracted[0].targetUci, "c2c3");
  assert.equal(extracted[1].sourceType, "study");
  assert.equal(extracted[1].targetSan, "Nf3");
  assert.equal(extracted[2].sourceType, "game");
  assert.ok(extracted[2].playedSan);
  assert.equal(extracted[2].targetUci, undefined);
});
