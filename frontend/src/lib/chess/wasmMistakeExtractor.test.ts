import test from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import {
  classifyCognitiveFailureTag,
  extractBatchMistakesFromPgns,
  parseClockFromComment,
  parseIncrementFromTimeControl,
  splitMultiGamePgn,
  squareDistanceChebyshev,
  type BatchPositionEvaluator,
  type PositionEvalSnapshot,
} from "./wasmMistakeExtractor.ts";

function fenAfter(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
}

test("splitMultiGamePgn parses multi-game batches, clocks, increment move time, and strips RAV variations", () => {
  const batchPgn = `
[Event "Club Rapid"]
[White "PlayerA"]
[Black "PlayerB"]
[ECO "C42"]
[Opening "Petrov's Defense"]
[TimeControl "600+5"]
[UTCDate "2026.12.20"]

1. e4 { [%clk 0:10:00] } (1. d4 d5) 1... e5 { [%clk 0:10:00] } 2. Nf3 { [%clk 0:09:50] } 2... Nf6 { [%clk 0:10:02] } 1-0

[Event "Blitz Round"]
[White "PlayerC"]
[Black "PlayerD"]
[ECO "C20"]
[TimeControl "180+0"]

1. e4 { [%clk 0:03:00] } 1... e5 { [%clk 0:03:00] } 2. Qh5 { [%clk 0:02:57] } 2... g6 { [%clk 0:02:58] } 1-0
`;
  const games = splitMultiGamePgn(batchPgn);
  assert.equal(games.length, 2);
  assert.equal(games[0].incrementSec, 5);
  assert.equal(games[0].plies.length, 4);
  // White went 600 -> 590 with +5 increment => 15s spent
  assert.equal(games[0].plies[2].moveTimeSec, 15);
  // Black went 600 -> 602 with +5 increment => 3s spent
  assert.equal(games[0].plies[3].moveTimeSec, 3);

  assert.equal(games[1].plies[2].moveTimeSec, 3);
  assert.equal(parseClockFromComment("[%clk 1:02:03.5]"), 3723.5);
  assert.equal(parseIncrementFromTimeControl("180+2"), 2);
  assert.equal(squareDistanceChebyshev("a1", "d1"), 3);
});

test("classifyCognitiveFailureTag covers all 4 cognitive failure tags deterministically", () => {
  // 1. Panic (< 5s clock)
  const panic = classifyCognitiveFailureTag({
    fenBefore: fenAfter(["e4", "e5"]),
    playedUci: "h2h3",
    playedSan: "h3",
    refutationPvUci: ["d7d5"],
    cpLoss: 180,
    tacticalRefutation: false,
    moveTimeSec: 2.5,
    clockRemainingSec: 18,
  });
  assert.equal(panic.tag, "Panic");

  // 2. Tunnel Vision (missed opponent threat > 2 squares away)
  const tunnelFen = fenAfter(["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4", "Qe2"]);
  const tunnel = classifyCognitiveFailureTag({
    fenBefore: tunnelFen,
    playedUci: "a7a6",
    playedSan: "a6",
    refutationPvUci: ["e2e4", "d7d5"],
    cpLoss: 320,
    tacticalRefutation: true,
    moveTimeSec: 14,
    clockRemainingSec: 300,
  });
  assert.equal(tunnel.tag, "Tunnel Vision");

  // 3. Calculation Cutoff (2–4 ply tactical sequence, not immediate recapture of played piece)
  const cutoffFen = fenAfter(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]);
  const cutoff = classifyCognitiveFailureTag({
    fenBefore: cutoffFen,
    playedUci: "c2c3",
    playedSan: "c3",
    refutationPvUci: ["g8f6", "d2d4", "e5d4"],
    cpLoss: 190,
    tacticalRefutation: false,
    moveTimeSec: 25,
    clockRemainingSec: 400,
  });
  assert.equal(cutoff.tag, "Calculation Cutoff");

  // 4. Hope Chess (uncalculated forcing move hoping opponent misses immediate refutation)
  const hopeFen = fenAfter(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]);
  const hope = classifyCognitiveFailureTag({
    fenBefore: hopeFen,
    playedUci: "c4f7",
    playedSan: "Bxf7+",
    refutationPvUci: ["e8f7"],
    cpLoss: 240,
    tacticalRefutation: false,
    moveTimeSec: 18,
    clockRemainingSec: 400,
  });
  assert.equal(hope.tag, "Hope Chess");
});

test("extractBatchMistakesFromPgns flags mistakes >= threshold, ignores accurate moves, deduplicates, and honors AbortSignal", async () => {
  const pgn = `
[Event "Test Match"]
[White "Alpha"]
[Black "Beta"]
[ECO "C42"]
[Opening "Petrov's Defense"]
[TimeControl "300+0"]

1. e4 { [%clk 0:05:00] } 1... e5 { [%clk 0:05:00] } 2. Nf3 { [%clk 0:04:50] } 2... Nf6 { [%clk 0:04:55] } 3. Nxe5 { [%clk 0:04:40] } 3... Nxe4 { [%clk 0:04:45] } 4. Qe2 { [%clk 0:04:30] } 4... a6 { [%clk 0:04:42] } 1-0
`;
  const blunderFen = fenAfter(["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4", "Qe2"]);
  const afterBlunderFen = fenAfter(["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4", "Qe2", "a6"]);

  const evaluator: BatchPositionEvaluator = {
    async evaluatePosition(fen: string): Promise<PositionEvalSnapshot> {
      if (fen === blunderFen) {
        return {
          score: { cp: 15, source: "stockfish", depth: 10 },
          bestMoveUci: "d7d5",
          pvUci: ["d7d5", "d2d3"],
          topLinesSan: ["d5 d3 Nf6", "Qe7 Qxe4 d6"],
          depth: 10,
        };
      }
      if (fen === afterBlunderFen) {
        return {
          score: { cp: 360, source: "stockfish", depth: 10 },
          bestMoveUci: "e2e4",
          pvUci: ["e2e4", "d7d5"],
          topLinesSan: ["Qxe4 d5"],
          depth: 10,
        };
      }
      return {
        score: { cp: 20, source: "stockfish", depth: 10 },
        bestMoveUci: "e2e4",
        pvUci: ["e2e4"],
        topLinesSan: ["e4 e5"],
        depth: 10,
      };
    },
  };

  let progressCalls = 0;
  const res = await extractBatchMistakesFromPgns(pgn, evaluator, {
    sideFilter: "black",
    minCpLoss: 100,
    depth: 10,
    onProgress: () => {
      progressCalls += 1;
    },
  });

  assert.equal(res.aborted, false);
  assert.equal(res.gamesScanned, 1);
  assert.equal(res.mistakes.length, 1);
  assert.equal(res.mistakes[0].cognitiveCause, "Panic"); // 4:45 -> 4:42 = 3s < 5s
  assert.equal(res.mistakes[0].bestSan, "d5");
  assert.equal(res.mistakes[0].engineVerified, true);
  assert.ok(progressCalls >= 4);

  // Deduplication check when the exact same PGN appears twice
  const dupRes = await extractBatchMistakesFromPgns(`${pgn}\n\n${pgn}`, evaluator, {
    sideFilter: "black",
    minCpLoss: 100,
  });
  assert.equal(dupRes.mistakes.length, 1);

  // AbortSignal stops immediately
  const controller = new AbortController();
  controller.abort();
  const abortedRes = await extractBatchMistakesFromPgns(pgn, evaluator, {
    signal: controller.signal,
  });
  assert.equal(abortedRes.aborted, true);
  assert.equal(abortedRes.mistakes.length, 0);
});
