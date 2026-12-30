import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess } from "chess.js";
import {
  COACH_ENGINE_VERSION,
  COACH_PROMPT_VERSION,
  buildCoachCacheKey,
  buildDeterministicStudioCoaching,
  validateCoachOutput,
} from "./studioCoachLlm.ts";

describe("studioCoachLlm", () => {
  it("builds deterministic cache keys including fen, move, engine version, and prompt version", () => {
    const k1 = buildCoachCacheKey({
      fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveSan: "e4",
    });
    const k2 = buildCoachCacheKey({
      fen: "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1",
      moveSan: "d4",
    });
    const k3 = buildCoachCacheKey({
      fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveSan: "e4",
      promptVersion: "v3",
    });
    assert.ok(k1.includes(COACH_PROMPT_VERSION));
    assert.ok(k1.includes(COACH_ENGINE_VERSION));
    assert.notEqual(k1, k2);
    assert.notEqual(k1, k3);
  });

  it("validates LLM output against canned clichés and requires concrete PV/square grounding", () => {
    assert.equal(validateCoachOutput("Too short").valid, false);
    assert.equal(
      validateCoachOutput("Rc5 concedes an advantage to the opponent.", {
        pvMoves: ["d4"],
      }).valid,
      false,
    );
    assert.equal(
      validateCoachOutput("This move looks inaccurate and gives away the initiative.", {
        pvMoves: ["Nc7+", "Qxf7"],
        targetSquares: ["c7", "f7"],
      }).valid,
      false,
    );
    assert.equal(
      validateCoachOutput("White answers with Nc7+, forking your king and rook on a8.", {
        pvMoves: ["Nc7+"],
        targetSquares: ["c7"],
      }).valid,
      true,
    );
  });

  it("uses engine_pv when refutation PV is provided and never repeats generic fallback text", () => {
    const chess = new Chess();
    chess.move("e4");
    const prevFen = chess.fen();
    chess.move("e5");
    const afterFen = chess.fen();

    const result = buildDeterministicStudioCoaching({
      prevFen,
      afterFen,
      playedSan: "e5",
      sideToMove: "black",
      quality: "mistake",
      cpLoss: 110,
      bestMoveSan: "c5",
      bestLineSan: ["c5", "Nf3", "d6"],
      refutationLineSan: ["Qh5", "Nc6", "Bc4"],
    });

    assert.equal(result.source, "engine_pv");
    assert.match(result.explanation, /Qh5/);
    assert.match(result.explanation, /c5/);
    assert.doesNotMatch(result.explanation, /concedes an advantage to the opponent/i);
  });

  it("uses tactical_scan when refutation PV is missing but prevFen exposes a concrete threat", () => {
    const prevFen = "r3k3/4p3/8/1N6/8/8/P7/4K3 b q - 0 1";
    const board = new Chess(prevFen);
    board.move("e6");
    const afterFen = board.fen();

    const result = buildDeterministicStudioCoaching({
      prevFen,
      afterFen,
      playedSan: "e6",
      sideToMove: "black",
      quality: "blunder",
      cpLoss: 450,
    });

    assert.equal(result.source, "tactical_scan");
    assert.match(result.explanation, /Nc7\+/);
    assert.doesNotMatch(result.explanation, /concedes an advantage to the opponent/i);
  });
});
