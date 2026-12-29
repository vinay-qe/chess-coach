import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import {
  buildCustomEndgameFen,
  buildEndgameModules,
  computeMaterialBalanceCp,
  evaluateEndgameConversionStatus,
  evaluateGuidedEndgameMove,
  pickDeterministicEndgameReply,
} from "./endgameLab.ts";

function evalWithStockfish(
  fen: string,
  depth = 12,
): Promise<{ bestmove: string; cpWhite: number }> {
  const sfPath = fileURLToPath(
    new URL("../../../public/stockfish/stockfish-19-lite-single.js", import.meta.url),
  );
  const turnSign = fen.trim().split(/\s+/)[1] === "b" ? -1 : 1;
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [sfPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let lastCpSide: number | null = null;
    let settled = false;
    const finish = (err?: Error, val?: { bestmove: string; cpWhite: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.kill();
      if (err) reject(err);
      else if (val) resolve(val);
    };
    const timer = setTimeout(() => {
      finish(new Error(`Stockfish timed out evaluating ${fen}`));
    }, 15_000);

    proc.on("error", (err) => finish(err));
    proc.stdout.on("data", (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        const mateMatch = line.match(/score mate (-?\d+)/);
        if (mateMatch) {
          const m = Number(mateMatch[1]);
          lastCpSide = m > 0 ? 10_000 - m * 10 : -10_000 - m * 10;
        } else {
          const cpMatch = line.match(/score cp (-?\d+)/);
          if (cpMatch) lastCpSide = Number(cpMatch[1]);
        }
        if (line.startsWith("bestmove ")) {
          const bestmove = line.split(" ")[1] ?? "";
          finish(undefined, {
            bestmove,
            cpWhite: (lastCpSide ?? 0) * turnSign,
          });
        }
      }
    });
    proc.stdin.write(`uci\nisready\nposition fen ${fen}\ngo depth ${depth}\n`);
  });
}

function playSanThroughStep(
  fen: string,
  step: ReturnType<typeof buildEndgameModules>[number]["steps"][number],
  san: string,
) {
  const chess = new Chess(fen);
  const m = chess.move(san);
  assert.ok(m, `Expected ${san} to be legal in ${fen}`);
  return evaluateGuidedEndgameMove(step, fen, m.from, m.to);
}

test("endgameLab source contains zero hardcoded FEN literals", () => {
  const filePath = fileURLToPath(new URL("./endgameLab.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  const fenRegex = /\b[prnbqkPRNBQK1-8]{1,8}(?:\/[prnbqkPRNBQK1-8]{1,8}){7}\s+[wb]/;
  assert.equal(fenRegex.test(src), false, "Must not contain hardcoded FEN literals");
});

test("all 4 Endgame Conversion Lab modules build valid positions, legal guided lines, and accepted transpositions", () => {
  const modules = buildEndgameModules();
  assert.equal(modules.length, 4);

  for (const mod of modules) {
    const chess = new Chess(mod.fen);
    assert.equal(chess.isGameOver(), false, `${mod.id} must not start as game over`);

    if (mod.mode === "guided") {
      assert.ok(mod.steps.length >= 3, `${mod.id} should have at least 3 guided steps`);
      let curFen = mod.fen;
      for (const step of mod.steps) {
        const res = playSanThroughStep(curFen, step, step.playerSan);
        assert.equal(res.legal, true, `${mod.id} ${step.playerSan} must be legal`);
        assert.equal(res.accepted, true, `${mod.id} ${step.playerSan} must be accepted`);
        curFen = res.nextFen;
      }
    }
  }

  // Verify Lucena transpositions complete the Re4 bridge
  const lucena = modules.find((m) => m.id === "lucena")!;
  assert.equal(lucena.steps[lucena.steps.length - 1].playerSan, "Re4");
  for (const [m2, m4] of [
    ["Kd7", "Kd6"],
    ["Kf7", "Kf6"],
    ["Kd7", "Kf6"],
    ["Kf7", "Kd6"],
  ]) {
    let fen = lucena.fen;
    const moves = ["Rc4", m2, "Ke6", m4, "Ke5", "Re4"];
    for (let i = 0; i < moves.length; i++) {
      const res = playSanThroughStep(fen, lucena.steps[i], moves[i]);
      assert.equal(res.accepted, true, `Lucena transposition ${moves[i]} rejected at step ${i + 1}`);
      fen = res.nextFen;
    }
  }

  // Verify Philidor transpositions on 6th and 1st ranks
  const philidor = modules.find((m) => m.id === "philidor")!;
  for (const [m2, m3] of [
    ["Rb6", "Rb1"],
    ["Rc6", "Rc1"],
    ["Rg6", "Rg1"],
  ]) {
    let fen = philidor.fen;
    for (const [idx, san] of [
      [0, "Ra6"],
      [1, m2],
      [2, m3],
    ] as const) {
      const res = playSanThroughStep(fen, philidor.steps[idx], san);
      assert.equal(res.accepted, true, `Philidor transposition ${san} rejected at step ${idx + 1}`);
      fen = res.nextFen;
    }
  }

  // Verify K+P Opposition final-step transposition (Ke6 or e5)
  const kp = modules.find((m) => m.id === "kp-opposition")!;
  for (const finalSan of ["Ke6", "e5"]) {
    let fen = kp.fen;
    for (const [idx, san] of [
      [0, "e4"],
      [1, "Kf6"],
      [2, finalSan],
    ] as const) {
      const res = playSanThroughStep(fen, kp.steps[idx], san);
      assert.equal(res.accepted, true, `KP transposition ${san} rejected at step ${idx + 1}`);
      fen = res.nextFen;
    }
  }
});

test("Stockfish 19 WASM verifies theoretical outcomes of guided endgame lines and transpositions", async () => {
  const modules = buildEndgameModules();
  const lucena = modules.find((m) => m.id === "lucena")!;
  const philidor = modules.find((m) => m.id === "philidor")!;
  const kp = modules.find((m) => m.id === "kp-opposition")!;

  // Lucena: starts winning and completes Re4 bridge decisively winning (including Kf7/Kf6 transposition)
  const lucenaStart = await evalWithStockfish(lucena.fen, 12);
  assert.ok(lucenaStart.cpWhite >= 300, `Lucena start should be winning, got ${lucenaStart.cpWhite}`);
  let lFen = lucena.fen;
  for (const [idx, san] of ["Rc4", "Kf7", "Ke6", "Kf6", "Ke5", "Re4"].entries()) {
    lFen = playSanThroughStep(lFen, lucena.steps[idx], san).nextFen;
  }
  const lucenaEnd = await evalWithStockfish(lFen, 12);
  assert.ok(lucenaEnd.cpWhite >= 450, `Lucena after Re4 bridge should be winning, got ${lucenaEnd.cpWhite}`);

  // Philidor: starts drawn and stays drawn after Rc6 -> Rc1 transposition
  const philStart = await evalWithStockfish(philidor.fen, 12);
  assert.ok(Math.abs(philStart.cpWhite) <= 100, `Philidor start should be drawn, got ${philStart.cpWhite}`);
  let pFen = philidor.fen;
  for (const [idx, san] of ["Ra6", "Rc6", "Rc1"].entries()) {
    pFen = playSanThroughStep(pFen, philidor.steps[idx], san).nextFen;
  }
  const philEnd = await evalWithStockfish(pFen, 12);
  assert.ok(Math.abs(philEnd.cpWhite) <= 100, `Philidor end should be drawn, got ${philEnd.cpWhite}`);

  // K+P Opposition: starts winning with unique 1. e4! (spare tempo) and ends decisively winning
  const kpStart = await evalWithStockfish(kp.fen, 12);
  assert.ok(kpStart.cpWhite >= 300, `KP start should be winning, got ${kpStart.cpWhite}`);
  assert.equal(kpStart.bestmove, "e3e4", `KP best move should be e3e4 (spare tempo), got ${kpStart.bestmove}`);
  let kFen = kp.fen;
  for (const [idx, san] of ["e4", "Kf6", "Ke6"].entries()) {
    kFen = playSanThroughStep(kFen, kp.steps[idx], san).nextFen;
  }
  const kpEnd = await evalWithStockfish(kFen, 12);
  assert.ok(kpEnd.cpWhite >= 450, `KP end should be winning, got ${kpEnd.cpWhite}`);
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
