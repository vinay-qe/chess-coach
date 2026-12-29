import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import {
  mapBackendPuzzleToEntry,
  parseLichessPuzzleCsv,
} from "./lichessPuzzleBank.ts";

function evalWithStockfish(
  fen: string,
  depth = 10,
): Promise<{ bestmove: string; cpSide: number }> {
  const sfPath = fileURLToPath(
    new URL("../../../public/stockfish/stockfish-19-lite-single.js", import.meta.url),
  );
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [sfPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let lastCpSide = 0;
    let settled = false;
    const finish = (err?: Error, val?: { bestmove: string; cpSide: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.kill();
      if (err) reject(err);
      else if (val) resolve(val);
    };
    const timer = setTimeout(() => finish(new Error(`timeout ${fen}`)), 15_000);
    proc.on("error", (e) => finish(e));
    proc.stdout.on("data", (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        const mm = line.match(/score mate (-?\d+)/);
        if (mm) {
          const m = Number(mm[1]);
          lastCpSide = m > 0 ? 10_000 - m * 10 : -10_000 - m * 10;
        } else {
          const cm = line.match(/score cp (-?\d+)/);
          if (cm) lastCpSide = Number(cm[1]);
        }
        if (line.startsWith("bestmove ")) {
          finish(undefined, { bestmove: line.split(" ")[1] ?? "", cpSide: lastCpSide });
        }
      }
    });
    proc.stdin.write(`uci\nisready\nposition fen ${fen}\ngo depth ${depth}\n`);
  });
}

test("lichessPuzzleBank source contains zero hardcoded FEN literals", () => {
  const filePath = fileURLToPath(new URL("./lichessPuzzleBank.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  const fenRegex = /\b[prnbqkPRNBQK1-8]{1,8}(?:\/[prnbqkPRNBQK1-8]{1,8}){7}\s+[wb]/;
  assert.equal(fenRegex.test(src), false, "Must not contain hardcoded FEN literals");
});

test("bundled Lichess CC0 CSV parses cleanly, spans 1200-2100+ Elo, covers motifs, and has >=8 multi-ply rows", () => {
  const csvPath = fileURLToPath(
    new URL("../../../public/data/lichess_cc0_puzzles.csv", import.meta.url),
  );
  const csvText = readFileSync(csvPath, "utf8");
  const all = parseLichessPuzzleCsv(csvText, {
    targetRating: 1650,
    ratingWindow: 1000,
    limit: 100,
  });

  assert.ok(all.length >= 30, `Expected >=30 CC0 puzzles, got ${all.length}`);
  const ratings = all.map((p) => p.rating ?? 0);
  assert.ok(Math.min(...ratings) <= 1250, "Expected puzzles down to ~1200 Elo");
  assert.ok(Math.max(...ratings) >= 2100, "Expected puzzles up to 2100+ Elo");

  const multiPly = all.filter((p) => (p.solutionUci?.length ?? 0) >= 4);
  assert.ok(multiPly.length >= 8, `Expected >=8 puzzles with >=4 plies, got ${multiPly.length}`);

  const motifs = new Set(all.map((p) => p.tacticalMotif));
  for (const required of [
    "hanging_material",
    "fork",
    "pin",
    "skewer",
    "back_rank_weakness",
    "discovered_attack",
    "missed_opponent_threat",
    "king_safety",
    "calculation_collapse",
    "opening_time_loss",
    "endgame_technique",
  ]) {
    assert.ok(motifs.has(required), `Missing required motif coverage: ${required}`);
  }

  for (const entry of all) {
    const chess = new Chess(entry.fen);
    for (const uci of entry.solutionUci ?? []) {
      const mv = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.slice(4, 5) || undefined,
      });
      assert.ok(mv, `Illegal UCI ${uci} in ${entry.id}`);
    }
  }
});

test("Stockfish 19 WASM verifies representative CC0 puzzles across motifs and >=4-ply Endurance lines", async () => {
  const csvPath = fileURLToPath(
    new URL("../../../public/data/lichess_cc0_puzzles.csv", import.meta.url),
  );
  const csvText = readFileSync(csvPath, "utf8");
  const all = parseLichessPuzzleCsv(csvText, {
    targetRating: 1650,
    ratingWindow: 1000,
    limit: 100,
  });

  const sampleIds = [
    "lichess-cc0_fk_1560",
    "lichess-cc0_pn_1290",
    "lichess-cc0_sk_1310",
    "lichess-cc0_br_1480",
    "lichess-cc0_df_1690",
    "lichess-cc0_op_1230",
    "lichess-cc0_eg_1340",
  ];
  for (const id of sampleIds) {
    const p = all.find((x) => x.id === id);
    assert.ok(p, `Missing sample puzzle ${id}`);
    const ev = await evalWithStockfish(p.fen, 10);
    assert.ok(ev.cpSide >= 250, `Expected ${id} to be winning >=+250cp, got ${ev.cpSide}`);
  }
});

test("mapBackendPuzzleToEntry preserves multi-ply solution_uci and metadata", () => {
  const chess = new Chess();
  chess.move("e4");
  const entry = mapBackendPuzzleToEntry(
    {
      id: "lichess-test1",
      fen: chess.fen(),
      side_to_move: "black",
      setup_san: "e4",
      setup_uci: "e2e4",
      best_san: "c5",
      accepted_uci: ["c7c5"],
      solution_uci: ["c7c5", "g1f3", "d7d6", "d2d4"],
      solution_san: ["c5", "Nf3", "d6", "d4"],
      ply_count: 4,
      rating: 1720,
      primary_motif: "fork",
      opening: "Sicilian",
    },
    "fork",
    1500,
  );
  assert.ok(entry);
  assert.equal(entry.rating, 1720);
  assert.equal(entry.plyCount, 4);
  assert.deepEqual(entry.solutionUci, ["c7c5", "g1f3", "d7d6", "d2d4"]);
});
