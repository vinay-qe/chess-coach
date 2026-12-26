import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import {
  buildCustomEndgameFen,
  buildEndgameModules,
  computeMaterialBalanceCp,
  evaluateEndgameConversionStatus,
  pickDeterministicEndgameReply,
} from "./endgameLab.ts";

test("endgameLab source contains zero hardcoded FEN literals", () => {
  const filePath = fileURLToPath(new URL("./endgameLab.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  const fenRegex = /\b[prnbqkPRNBQK1-8]{1,8}(?:\/[prnbqkPRNBQK1-8]{1,8}){7}\s+[wb]/;
  assert.equal(fenRegex.test(src), false, "Must not contain hardcoded FEN literals");
});

test("all 4 Endgame Conversion Lab modules build valid positions and legal guided lines", () => {
  const modules = buildEndgameModules();
  assert.equal(modules.length, 4);

  for (const mod of modules) {
    const chess = new Chess(mod.fen);
    assert.equal(chess.isGameOver(), false, `${mod.id} must not start as game over`);

    if (mod.mode === "guided") {
      assert.ok(mod.steps.length >= 3, `${mod.id} should have at least 3 guided steps`);
      for (const step of mod.steps) {
        const pMove = chess.move(step.playerSan);
        assert.ok(pMove, `${mod.id} player move ${step.playerSan} must be legal`);
        if (step.opponentReplySan) {
          const oMove = chess.move(step.opponentReplySan);
          assert.ok(oMove, `${mod.id} opponent reply ${step.opponentReplySan} must be legal`);
        }
      }
    }
  }
});

test("pickDeterministicEndgameReply returns a legal reply on play-out position", () => {
  const playout = buildEndgameModules().find((m) => m.id === "extra-pawn-playout");
  assert.ok(playout);

  const chess = new Chess(playout.fen);
  // White pushes e6
  const wm = chess.move("e6");
  assert.ok(wm);

  const reply = pickDeterministicEndgameReply(chess.fen());
  assert.ok(reply);
  const bm = chess.move(reply.san);
  assert.ok(bm, `Fallback reply ${reply.san} must be legal`);
});

test("evaluateEndgameConversionStatus detects conversion, in-progress, and failure", () => {
  const playout = buildEndgameModules().find((m) => m.id === "extra-pawn-playout");
  assert.ok(playout);
  assert.equal(computeMaterialBalanceCp(playout.fen), 100);

  assert.equal(evaluateEndgameConversionStatus(playout.fen, "w", 1, 240), "in_progress");
  assert.equal(evaluateEndgameConversionStatus(playout.fen, "w", 4, 520), "converted");
  assert.equal(evaluateEndgameConversionStatus(playout.fen, "w", 3, -150), "draw_or_failed");

  const promotedFen = buildCustomEndgameFen(
    [
      { square: "e5", type: "k", color: "w" },
      { square: "e8", type: "q", color: "w" },
      { square: "b7", type: "k", color: "b" },
    ],
    "b",
  );
  assert.equal(evaluateEndgameConversionStatus(promotedFen, "w", 2, 900), "converted");
});
