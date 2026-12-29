import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chess, DEFAULT_POSITION } from "chess.js";
import {
  MAIA_ELO_TIERS,
  MAIA_TENSOR_LENGTH,
  MaiaSparringClient,
  encodeBoardToMaiaPlanes,
  evaluateBotPracticeSession,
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

  it("reports consistent Local Bot Engine badge and status metadata across states", async () => {
    const { getMaiaEngineDisplayMeta } = await import("./maiaSparring.ts");
    assert.deepEqual(getMaiaEngineDisplayMeta("ready", "onnx"), {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Neural Engine Ready",
      isFallback: false,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("idle", "fallback"), {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Idle · Click to Spar",
      isFallback: true,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("loading", "fallback"), {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Starting Bot Engine…",
      isFallback: true,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("unavailable", "fallback"), {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Local Bot Engine",
      isFallback: true,
    });
    assert.deepEqual(getMaiaEngineDisplayMeta("ready", "fallback"), {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Local Bot Engine",
      isFallback: true,
    });
  });

  it("tracks openingPliesHeld from prefix moves and book continuations with 0 deviations", () => {
    const summary = evaluateBotPracticeSession({
      personaLabel: "Aryabhata · 1500",
      prefixMovesSan: ["e4", "e5", "Nf3", "Nc6"],
      sessionMovesSan: ["Bc4", "Bc5", "c3", "Nf6"],
      userColor: "white",
      eco: "C50",
      openingName: "Italian Game: Giuoco Piano",
      result: "*",
      gameId: "practice-1",
    });
    assert.equal(summary.totalPlies, 8);
    assert.equal(summary.openingPliesHeld, 8);
    assert.equal(summary.deviationCount, 0);
    assert.equal(summary.firstDeviationPly, undefined);
    assert.equal(summary.reviewPly, 8);
  });

  it("detects user opening deviations off book/target line and sets reviewPly to first deviation", () => {
    const summary = evaluateBotPracticeSession({
      personaLabel: "Ramanujan · 1900",
      prefixMovesSan: ["e4", "e5", "Nf3", "Nc6"],
      sessionMovesSan: ["h3", "Bc5", "d3", "Nf6"],
      userColor: "white",
      targetOpeningMovesSan: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3"],
      eco: "C50",
    });
    assert.equal(summary.openingPliesHeld, 4);
    assert.equal(summary.deviationCount, 2);
    assert.equal(summary.firstDeviationPly, 5);
    assert.equal(summary.reviewPly, 5);

    const bookOnlyDeviation = evaluateBotPracticeSession({
      personaLabel: "Aryabhata · 1500",
      prefixMovesSan: ["e4", "e5", "Nf3", "Nc6"],
      sessionMovesSan: ["a3", "Bc5"],
      userColor: "white",
    });
    assert.equal(bookOnlyDeviation.openingPliesHeld, 4);
    assert.equal(bookOnlyDeviation.deviationCount, 1);
    assert.equal(bookOnlyDeviation.firstDeviationPly, 5);
    assert.equal(bookOnlyDeviation.reviewPly, 5);
  });

  it("deduplicates evalDeviationPlies and reports 0 openingPliesHeld for customStartFen", () => {
    const deduped = evaluateBotPracticeSession({
      personaLabel: "Chanakya · 2200",
      prefixMovesSan: ["e4", "e5", "Nf3", "Nc6"],
      sessionMovesSan: ["a3", "Bc5", "b4", "Bb6"],
      userColor: "white",
      evalDeviationPlies: [5, 7, 99],
    });
    assert.equal(deduped.deviationCount, 2);
    assert.equal(deduped.firstDeviationPly, 5);
    assert.equal(deduped.reviewPly, 5);

    const custom = evaluateBotPracticeSession({
      personaLabel: "Valluvar · 1100",
      sessionMovesSan: ["e4", "e5", "Nf3"],
      userColor: "white",
      customStartFen: true,
      evalDeviationPlies: [3],
    });
    assert.equal(custom.openingPliesHeld, 0);
    assert.equal(custom.deviationCount, 1);
    assert.equal(custom.reviewPly, 3);
  });
});
