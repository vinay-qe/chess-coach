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

test("all 7 Endgame Conversion Lab modules build valid positions, legal guided lines, and accepted transpositions", () => {
  const modules = buildEndgameModules();
  assert.equal(modules.length, 7);

  for (const mod of modules) {
    const chess = new Chess(mod.fen);
    assert.equal(chess.isGameOver(), false, `${mod.id} must not start as game over`);

    if (mod.mode === "guided") {
      assert.ok(mod.steps.length >= 3, `${mod.id} should have at least 3 guided steps`);
      let curFen = mod.fen;
      for (const step of mod.steps) {
        const promoMatch = step.playerSan.match(/=([QRBN])/i);
        const promo = promoMatch
          ? (promoMatch[1].toLowerCase() as "q" | "r" | "b" | "n")
          : "q";
        const board = new Chess(curFen);
        const m = board.move(step.playerSan);
        assert.ok(m, `Expected ${step.playerSan} to be legal in ${curFen} (${mod.id})`);
        const res = evaluateGuidedEndgameMove(step, curFen, m.from, m.to, promo);
        assert.equal(res.legal, true, `${mod.id} ${step.playerSan} must be legal`);
        assert.equal(res.accepted, true, `${mod.id} ${step.playerSan} must be accepted`);
        if (step.playerSan.endsWith("#")) {
          assert.equal(new Chess(res.nextFen).isCheckmate(), true, `${mod.id} ${step.playerSan} must deliver checkmate`);
        }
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

  // Verify Saavedra rejects c8=Q with stalemate explanation and accepts c8=R
  const saavedra = modules.find((m) => m.id === "saavedra")!;
  let sFen = saavedra.fen;
  for (const [idx, san] of ["c7", "Kb5", "Kb4", "Kb3", "Kc2"].entries()) {
    sFen = playSanThroughStep(sFen, saavedra.steps[idx], san).nextFen;
  }
  const queenRes = evaluateGuidedEndgameMove(saavedra.steps[5], sFen, "c7", "c8", "q");
  assert.equal(queenRes.legal, true);
  assert.equal(queenRes.accepted, false);
  assert.match(queenRes.feedback ?? "", /stalemate/i);
  const rookRes = evaluateGuidedEndgameMove(saavedra.steps[5], sFen, "c7", "c8", "r");
  assert.equal(rookRes.accepted, true);
});

test("Stockfish 19 WASM verifies theoretical outcomes of guided endgame lines and famous studies", async () => {
  const modules = buildEndgameModules();
  const lucena = modules.find((m) => m.id === "lucena")!;
  const philidor = modules.find((m) => m.id === "philidor")!;
  const kp = modules.find((m) => m.id === "kp-opposition")!;
  const saavedra = modules.find((m) => m.id === "saavedra")!;
  const reti = modules.find((m) => m.id === "reti")!;
  const troitsky = modules.find((m) => m.id === "troitsky")!;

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

  // Saavedra: starts winning and c8=R forces mate
  const saavStart = await evalWithStockfish(saavedra.fen, 14);
  assert.ok(saavStart.cpWhite >= 200, `Saavedra start should be winning, got ${saavStart.cpWhite}`);
  let svFen = saavedra.fen;
  for (const [idx, san] of ["c7", "Kb5", "Kb4", "Kb3", "Kc2"].entries()) {
    svFen = playSanThroughStep(svFen, saavedra.steps[idx], san).nextFen;
  }
  const svEnd = evaluateGuidedEndgameMove(saavedra.steps[5], svFen, "c7", "c8", "r").nextFen;
  const saavEnd = await evalWithStockfish(svEnd, 14);
  assert.ok(saavEnd.cpWhite >= 9000, `Saavedra after c8=R should be forced mate, got ${saavEnd.cpWhite}`);

  // Reti (1921): starts and ends in a theoretical draw
  const retiStart = await evalWithStockfish(reti.fen, 14);
  assert.ok(Math.abs(retiStart.cpWhite) <= 100, `Reti start should be drawn, got ${retiStart.cpWhite}`);
  let rFen = reti.fen;
  for (const [idx, san] of ["Kg7", "Kf6", "Ke5", "Kd6"].entries()) {
    rFen = playSanThroughStep(rFen, reti.steps[idx], san).nextFen;
  }
  const retiEnd = await evalWithStockfish(rFen, 14);
  assert.ok(Math.abs(retiEnd.cpWhite) <= 100, `Reti end should be drawn, got ${retiEnd.cpWhite}`);

  // Troitsky: starts with forced mate and ends in checkmate (Nf7#)
  const trStart = await evalWithStockfish(troitsky.fen, 14);
  assert.ok(trStart.cpWhite >= 9000, `Troitsky start should be forced mate, got ${trStart.cpWhite}`);
  let tFen = troitsky.fen;
  for (const [idx, san] of ["Kg6", "Nd7", "N5f6", "Ne5", "Nf7#"].entries()) {
    tFen = playSanThroughStep(tFen, troitsky.steps[idx], san).nextFen;
  }
  assert.equal(new Chess(tFen).isCheckmate(), true, "Troitsky final move Nf7# must be checkmate");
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
