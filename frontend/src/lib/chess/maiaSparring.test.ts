import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess, DEFAULT_POSITION } from "chess.js";
import {
  MAIA_ELO_TIERS,
  MAIA_TENSOR_LENGTH,
  MaiaSparringClient,
  encodeBoardToMaiaPlanes,
  resolveMaiaInitTransition,
  selectCalibratedMaiaMove,
} from "./maiaSparring.ts";

describe("Task 4.2 — Browser Maia Chess ONNX Sparring Bot", () => {
  it("encodes board positions into a 112x8x8 float32 tensor", () => {
    const tensor = encodeBoardToMaiaPlanes(DEFAULT_POSITION);
    assert.equal(tensor.length, MAIA_TENSOR_LENGTH);
    assert.equal(tensor instanceof Float32Array, true);
    // White has 16 pieces + Black has 16 pieces = 32 ones in planes 0..11
    let pieceSum = 0;
    for (let i = 0; i < 12 * 64; i += 1) pieceSum += tensor[i];
    assert.equal(pieceSum, 32);
  });

  it("generates strictly legal calibrated moves across all 4 Elo tiers (1100–2200)", () => {
    const c = new Chess(DEFAULT_POSITION);
    for (const m of ["e4", "e5", "Nf3", "Nc6", "Bc4"]) c.move(m);
    const fen = c.fen();

    const topLines = [
      { uci: "f8c5", cp: 15 },
      { uci: "g8f6", cp: 10 },
      { uci: "d7d6", cp: -20 },
    ];

    for (const elo of MAIA_ELO_TIERS) {
      const move = selectCalibratedMaiaMove(fen, elo, topLines, 0.05);
      assert.ok(move, `Expected a move for Elo ${elo}`);
      const probe = new Chess(fen);
      assert.ok(probe.move({ from: move.from, to: move.to }), `Illegal move ${move.uci}`);
      assert.equal(move.source, "calibrated-policy");
      assert.ok(move.confidencePct >= 1 && move.confidencePct <= 99);
    }

    const high = selectCalibratedMaiaMove(fen, 2200, topLines, 0.01);
    const low = selectCalibratedMaiaMove(fen, 1100, topLines, 0.01);
    assert.ok(high && low);
    assert.ok(
      high.confidencePct >= low.confidencePct,
      `Expected 2200 Elo confidence (${high.confidencePct}) >= 1100 Elo confidence (${low.confidencePct})`,
    );
  });

  it("initializes MaiaSparringClient and returns legal moves in fallback mode (no Worker)", async () => {
    const client = new MaiaSparringClient(1900);
    const mode = await client.init(1900);
    assert.equal(mode, "fallback");
    assert.equal(client.getElo(), 1900);
    const mv = await client.chooseMove(DEFAULT_POSITION);
    assert.ok(mv);
    const probe = new Chess(DEFAULT_POSITION);
    assert.ok(probe.move({ from: mv.from, to: mv.to }));
    client.dispose();
  });

  it("resolves Maia init state transitions cleanly across timeout, missing asset, worker error, and ready", () => {
    assert.deepEqual(resolveMaiaInitTransition(null, 1500), {
      ok: false,
      status: "unavailable",
      mode: "fallback",
      elo: 1500,
      reason: "init-timeout",
    });
    assert.deepEqual(
      resolveMaiaInitTransition(
        { ok: false, assetReady: false, reason: "model-asset-missing" },
        1500,
      ),
      {
        ok: false,
        status: "unavailable",
        mode: "fallback",
        elo: 1500,
        reason: "model-asset-missing",
      },
    );
    assert.deepEqual(
      resolveMaiaInitTransition(
        { ok: false, reason: "worker-error" },
        1900,
      ),
      {
        ok: false,
        status: "unavailable",
        mode: "fallback",
        elo: 1900,
        reason: "worker-error",
      },
    );
    assert.deepEqual(
      resolveMaiaInitTransition(
        { ok: true, mode: "onnx", assetReady: true },
        2200,
      ),
      {
        ok: true,
        status: "ready",
        mode: "onnx",
        elo: 2200,
      },
    );
    assert.deepEqual(
      resolveMaiaInitTransition(
        { ok: true, mode: "fallback", assetReady: true },
        1100,
      ),
      {
        ok: true,
        status: "ready",
        mode: "fallback",
        elo: 1100,
      },
    );
  });

  it("returns unavailable from initWithStatus when Worker is absent", async () => {
    const client = new MaiaSparringClient(1500);
    const res = await client.initWithStatus(1500);
    assert.equal(res.status, "unavailable");
    assert.equal(res.ok, false);
    assert.equal(res.reason, "worker-unavailable");
    client.dispose();
  });

  it("reports honest engine badge and status metadata for ONNX vs fallback states", async () => {
    const { getMaiaEngineDisplayMeta } = await import("./maiaSparring.ts");
    assert.deepEqual(getMaiaEngineDisplayMeta("ready", "onnx"), {
      badgeLabel: "Maia ONNX",
      statusLabel: "ONNX Ready",
      isFallback: false,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("idle", "fallback"), {
      badgeLabel: "Calibrated Heuristic (ONNX Pending)",
      statusLabel: "Idle · Click to Spar",
      isFallback: true,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("loading", "fallback"), {
      badgeLabel: "Calibrated Heuristic (ONNX Pending)",
      statusLabel: "Checking ONNX…",
      isFallback: true,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("unavailable", "fallback"), {
      badgeLabel: "Calibrated Heuristic (ONNX Pending)",
      statusLabel: "ONNX Unavailable · Heuristic",
      isFallback: true,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("ready", "fallback"), {
      badgeLabel: "Calibrated Heuristic (ONNX Pending)",
      statusLabel: "Heuristic Ready",
      isFallback: true,
    });
  });
});
