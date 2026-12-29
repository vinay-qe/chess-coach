import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import {
  analyzeVisionPositionLocal,
  buildCoverAndMoveDrills,
  buildLoosePieceSweepDrills,
  buildPersonalLoosePieceDrills,
  buildWhatChangedDrills,
  computeLooseSquares,
  createEmptyVisionLabStats,
  extractPersonalVisionCandidates,
  generateLocalCoordinateSprint,
  isLightSquare,
  isQualifyingMiddlegameSweepPosition,
  recordCoordinateSprintResult,
  recordSweepResult,
  type VisionAnalysisResult,
} from "./visionLab.ts";

test("visionLab source contains zero hardcoded FEN literals", () => {
  const filePath = fileURLToPath(new URL("./visionLab.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  const fenRegex = /\b[prnbqkPRNBQK1-8]{1,8}(?:\/[prnbqkPRNBQK1-8]{1,8}){7}\s+[wb]/;
  assert.equal(fenRegex.test(src), false, "Must not contain hardcoded FEN literals");
});

test("coordinate sprint square color parity matches standard chessboard", () => {
  assert.equal(isLightSquare("a1"), false);
  assert.equal(isLightSquare("h1"), true);
  assert.equal(isLightSquare("d4"), false);
  assert.equal(isLightSquare("e4"), true);

  const targets = generateLocalCoordinateSprint(30, 99);
  assert.equal(targets.length, 30);
  for (let i = 1; i < targets.length; i += 1) {
    assert.notEqual(targets[i].square, targets[i - 1].square, "No immediate duplicate targets");
  }
});

test("all 3 tactical vision drill builders produce valid chess.js positions", () => {
  const sweeps = buildLoosePieceSweepDrills();
  assert.equal(sweeps.length, 3);
  for (const s of sweeps) {
    const chess = new Chess(s.fen);
    assert.equal(chess.isGameOver(), false);
    assert.ok(s.looseSquares.length > 0, `${s.id} should contain loose squares`);
    assert.deepEqual(computeLooseSquares(s.fen), s.looseSquares);
    assert.equal(s.sourceLabel, "Starter Drill");
  }

  const wc = buildWhatChangedDrills();
  assert.equal(wc.length, 3);
  for (const d of wc) {
    assert.ok(new Chess(d.prevFen));
    assert.ok(new Chess(d.afterFen));
  }

  const cov = buildCoverAndMoveDrills();
  assert.equal(cov.length, 3);
  for (const c of cov) {
    const chess = new Chess(c.fen);
    const moved = chess.move(c.revealMoveSan);
    assert.ok(moved, `${c.id} reveal move ${c.revealMoveSan} must be legal`);
  }
});

test("wc-b6-hanging copy accurately identifies 7. Bxg7! without Bxg7?", () => {
  const wc = buildWhatChangedDrills().find((d) => d.id === "wc-b6-hanging");
  assert.ok(wc);
  const allText = [
    wc.title,
    wc.prompt,
    wc.explanation,
    ...wc.options.flatMap((o) => [o.label, o.feedback]),
  ].join(" ");
  assert.ok(allText.includes("Bxg7"), "Should explain Bxg7");
  assert.equal(allText.includes("Bxg7?"), false, "Must not label winning Bxg7! as a mistake");
  const chess = new Chess(wc.afterFen);
  assert.ok(chess.move("Bxg7"), "Bxg7 must be legal on wc-b6-hanging afterFen");
});

test("analyzeVisionPositionLocal detects loose pieces, batteries, and opened lines", () => {
  const sweeps = buildLoosePieceSweepDrills();
  const doubledRookDrill = sweeps.find((s) => s.id === "sweep-a-file-battery");
  assert.ok(doubledRookDrill);
  const res = analyzeVisionPositionLocal(doubledRookDrill.fen, "a1a4");
  assert.equal(res.source, "local");
  assert.ok(res.loosePieces.length > 0);
  assert.ok(
    res.batteryRays.some((r) => r.fromSquare === "a4" && r.toSquare === "a1" || r.fromSquare === "a1" && r.toSquare === "a4"),
    "Should detect a-file doubled rook battery",
  );
  assert.ok(res.openedLines.some((l) => l.includes("Vacated a1")));
  assert.ok(res.openedLines.some((l) => l.includes("New piece presence on a4")));
});

test("extractPersonalVisionCandidates and buildPersonalLoosePieceDrills map backend results", async () => {
  const sampleGame = new Chess();
  for (const san of [
    "e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6",
    "d4", "exd4", "cxd4", "Bb4+", "Nc3", "Nxe4", "O-O", "Bxc3",
  ]) {
    sampleGame.move(san);
  }

  const studyReplay = new Chess();
  const nodes: Record<string, { id: string; ply: number; fen: string; san?: string | null; uci?: string | null; children: string[] }> = {
    root: { id: "root", ply: 0, fen: studyReplay.fen(), children: [] },
  };
  let prevId = "root";
  const studyMoves = ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5", "Be3", "Nxd4", "Bxd4", "b6"];
  for (let i = 0; i < studyMoves.length; i += 1) {
    const mv = studyReplay.move(studyMoves[i]);
    const id = `n${i + 1}`;
    nodes[prevId].children.push(id);
    nodes[id] = {
      id,
      ply: i + 1,
      fen: studyReplay.fen(),
      san: mv.san,
      uci: `${mv.from}${mv.to}`,
      children: [],
    };
    prevId = id;
  }

  const candidates = extractPersonalVisionCandidates({
    syncedGames: [
      {
        id: "g1",
        opponent_name: "ClubPlayer",
        user_color: "white",
        opening_name: "Italian Game",
        pgn: sampleGame.pgn(),
      },
    ],
    studies: [
      {
        local_id: "st1",
        name: "Scotch Prep",
        chapters: [
          {
            index: 0,
            name: "Main Line",
            orientation: "white",
            mainline_ply_count: studyMoves.length,
            root_id: "root",
            nodes,
          },
        ],
      },
    ],
    maxItems: 6,
  });

  assert.ok(candidates.some((c) => c.sourceLabel === "Your Game"));
  assert.ok(candidates.some((c) => c.sourceLabel === "Your Study"));

  const mockAnalyze = async (fen: string, lastMoveUci?: string | null): Promise<VisionAnalysisResult> => ({
    fen,
    turn: "white",
    loosePieces: [
      {
        square: "c5",
        piece: "b",
        color: "black",
        attackers: 1,
        defenders: 0,
        isHanging: true,
        isPinned: false,
      },
    ],
    batteryRays: [
      {
        fromSquare: "d1",
        toSquare: "d4",
        piece: "Q+B",
        color: "white",
        raySquares: ["d1", "d2", "d3", "d4"],
      },
    ],
    openedLines: lastMoveUci ? [`Vacated ${lastMoveUci.slice(0, 2)}`] : [],
    source: "backend",
  });

  const drills = await buildPersonalLoosePieceDrills(candidates, mockAnalyze);
  assert.ok(drills.length > 0);
  assert.equal(drills[0].analyzerSource, "backend");
  assert.deepEqual(drills[0].looseSquares, ["c5"]);
  assert.equal(drills[0].batteryRays[0].orig, "d1");
  assert.equal(drills[0].batteryRays[0].dest, "d4");
});

test("VisionLabStats persistence tracks best sprint score and sweep accuracy", () => {
  const s0 = createEmptyVisionLabStats();
  const s1 = recordCoordinateSprintResult(14, 16, s0);
  assert.equal(s1.bestSprintScore, 14);
  assert.equal(s1.bestSprintAccuracyPct, 88);
  assert.equal(s1.sprintsCompleted, 1);

  const s2 = recordCoordinateSprintResult(10, 12, s1);
  assert.equal(s2.bestSprintScore, 14);
  assert.equal(s2.sprintsCompleted, 2);

  const s3 = recordSweepResult(3, 4, s2);
  assert.equal(s3.sweepsCompleted, 1);
  assert.equal(s3.sweepCorrectSquares, 3);
  assert.equal(s3.sweepTotalSquares, 4);
});

test("excludes untouched corner rooks and filters out starting / 1. e4 / early opening positions", () => {
  const start = new Chess();
  assert.deepEqual(computeLooseSquares(start.fen()), []);
  assert.deepEqual(analyzeVisionPositionLocal(start.fen()).loosePieces, []);
  assert.equal(isQualifyingMiddlegameSweepPosition(start.fen(), { ply: 0 }), false);

  const afterE4 = new Chess();
  afterE4.move("e4");
  assert.deepEqual(computeLooseSquares(afterE4.fen()), []);
  assert.deepEqual(analyzeVisionPositionLocal(afterE4.fen()).loosePieces, []);
  assert.equal(isQualifyingMiddlegameSweepPosition(afterE4.fen(), { ply: 1 }), false);

  const earlyDev = new Chess();
  for (const san of ["e4", "e5", "Nf3", "Nc6"]) earlyDev.move(san);
  assert.equal(
    isQualifyingMiddlegameSweepPosition(earlyDev.fen(), {
      ply: 4,
      tacticalMotif: "opening_deviation",
    }),
    false,
  );

  const middlegame = new Chess();
  for (const san of [
    "e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6",
    "d4", "exd4", "cxd4", "Bb4+", "Nc3", "Nxe4",
  ]) {
    middlegame.move(san);
  }
  assert.equal(isQualifyingMiddlegameSweepPosition(middlegame.fen(), { ply: 14 }), true);

  const filtered = extractPersonalVisionCandidates({
    mistakes: [
      {
        id: "m-start",
        title: "Opening start",
        sourceType: "game",
        sideToMove: "white",
        fen: start.fen(),
        ply: 0,
      },
      {
        id: "m-e4",
        title: "1. e4 deviation",
        sourceType: "game",
        sideToMove: "black",
        fen: afterE4.fen(),
        ply: 1,
        tacticalMotif: "opening_deviation",
      },
      {
        id: "m-mid",
        title: "Italian center tension",
        sourceType: "game",
        sideToMove: "white",
        fen: middlegame.fen(),
        ply: 14,
      },
    ],
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, "vision-mistake-m-mid");
});

