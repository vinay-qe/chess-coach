import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { isAcceptedMistakeMove, resolveBestMove } from "./mistakeMove.ts";

function buildFenAfter(moves: string[]): string {
  const chess = new Chess();
  for (const mv of moves) {
    const res = chess.move(mv);
    assert.ok(res, `Failed to play setup move ${mv}`);
  }
  return chess.fen();
}

test("resolves valid UCI candidate into from/to/san/afterFen", () => {
  const fen = buildFenAfter(["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4"]);
  const resolved = resolveBestMove({
    fen,
    acceptedUci: ["f8c5"],
    bestSan: "4... Bc5",
  });

  assert.ok(resolved);
  assert.equal(resolved.from, "f8");
  assert.equal(resolved.to, "c5");
  assert.equal(resolved.uci, "f8c5");
  assert.equal(resolved.san, "Bc5");
  assert.notEqual(resolved.afterFen, fen);
});

test("resolves SAN-only bestSan with move-number prefix and alternatives", () => {
  const fen = buildFenAfter(["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4"]);
  const resolvedEmpty = resolveBestMove({
    fen,
    acceptedUci: [],
    bestSan: "4... Bc5 / Nf6",
  });

  assert.ok(resolvedEmpty);
  assert.equal(resolvedEmpty.uci, "f8c5");
  assert.equal(resolvedEmpty.san, "Bc5");

  const resolvedSanInUci = resolveBestMove({
    fen,
    acceptedUci: ["Nf6!"],
    bestSan: "4... Bc5",
  });

  assert.ok(resolvedSanInUci);
  assert.equal(resolvedSanInUci.uci, "g8f6");
  assert.equal(resolvedSanInUci.san, "Nf6");
});

test("falls back to first token of topLinesSan when UCI and bestSan are missing", () => {
  const fen = buildFenAfter(["e4", "e5", "Nf3"]);
  const resolved = resolveBestMove({
    fen,
    acceptedUci: [],
    bestSan: "",
    topLinesSan: ["2... Nc6 3. Bb5 a6"],
  });

  assert.ok(resolved);
  assert.equal(resolved.from, "b8");
  assert.equal(resolved.to, "c6");
  assert.equal(resolved.uci, "b8c6");
  assert.equal(resolved.san, "Nc6");
});

test("isAcceptedMistakeMove accepts matching UCI/SAN moves and rejects wrong moves", () => {
  const fen = buildFenAfter(["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4"]);

  const viaUci = isAcceptedMistakeMove(
    { fen, acceptedUci: ["f8c5"], bestSan: "4... Bc5" },
    "f8",
    "c5",
  );
  assert.ok(viaUci);
  assert.equal(viaUci.san, "Bc5");

  const viaSan = isAcceptedMistakeMove(
    { fen, acceptedUci: [], bestSan: "4... Nf6" },
    "g8",
    "f6",
  );
  assert.ok(viaSan);
  assert.equal(viaSan.uci, "g8f6");

  const wrong = isAcceptedMistakeMove(
    { fen, acceptedUci: ["f8c5"], bestSan: "4... Bc5" },
    "h7",
    "h6",
  );
  assert.equal(wrong, null);
});

test("resolveSolutionSequence replays multi-ply solutionUci and topLinesSan with odd-ply trimming", async () => {
  const { isAcceptedMistakeStepMove, resolveSolutionSequence } = await import("./mistakeMove.ts");
  const fen = buildFenAfter(["e4", "e5", "Nf3", "Nc6"]);

  // 4-ply solutionUci trims to 3 plies by default so player executes final move
  const seqOdd = resolveSolutionSequence({
    fen,
    solutionUci: ["f1c4", "g8f6", "d2d3", "f8c5"],
    acceptedUci: ["f1c4"],
  });
  assert.equal(seqOdd.length, 3);
  assert.deepEqual(seqOdd.map((m) => m.san), ["Bc4", "Nf6", "d3"]);

  // trimToPlayerEnd: false keeps all 4 plies (used by Endurance 90s)
  const seqFull = resolveSolutionSequence(
    {
      fen,
      solutionUci: ["f1c4", "g8f6", "d2d3", "f8c5"],
      acceptedUci: ["f1c4"],
    },
    6,
    { trimToPlayerEnd: false },
  );
  assert.equal(seqFull.length, 4);

  // Parses multi-ply topLinesSan with move numbers
  const seqTopLine = resolveSolutionSequence({
    fen,
    acceptedUci: ["f1b5"],
    topLinesSan: ["3. Bb5 a6 4. Ba4 Nf6"],
  });
  assert.equal(seqTopLine.length, 3);
  assert.deepEqual(seqTopLine.map((m) => m.san), ["Bb5", "a6", "Ba4"]);

  // Step validation checks ply 0 and ply 2
  const params = {
    fen,
    solutionUci: ["f1c4", "g8f6", "d2d3"],
    acceptedUci: ["f1c4"],
  };
  assert.equal(isAcceptedMistakeStepMove(params, seqOdd, 0, "f1", "c4")?.san, "Bc4");
  assert.equal(isAcceptedMistakeStepMove(params, seqOdd, 2, "d2", "d3")?.san, "d3");
  assert.equal(isAcceptedMistakeStepMove(params, seqOdd, 2, "h2", "h3"), null);
});
