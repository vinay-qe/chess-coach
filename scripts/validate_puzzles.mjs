#!/usr/bin/env node
/**
 * Vyuham Chess — Deterministic Puzzle, Endgame Study & Guardrail Validator.
 *
 * Checks:
 *  1. Zero synthetic puzzle arrays (SEED_SPECS, ENDURANCE_PUZZLE_SPECS, getSeededMotifPuzzleBank)
 *     in production source, zero hardcoded FEN literals in chess data modules, and zero dead
 *     Gate 0 draft variables (l2Pos, l2Clean, l2Loose, l3Pos).
 *  2. Byte-identical Lichess CC0 Transfer Bank CSV slices (backend & frontend):
 *     FEN legality, full multi-ply PV legality, checkmate tag parity (`mateIn*`),
 *     rating band checks, and Stockfish 19 WASM evaluation checks (unless --no-engine).
 *  3. Curated public-domain endgame studies (Lucena, Philidor, K+P Opposition, Saavedra 1895,
 *     Reti 1921, Troitsky Line, Play-Out Gate): legality, transpositions, underpromotion
 *     (Saavedra c8=R vs c8=Q), checkmate assertions (Troitsky Nf7#), and Stockfish 19 outcomes.
 *  4. Gate 0 Socratic Curriculum (`acceptedUcis` legality & Lesson 4 Qe2/Re1 acceptance).
 *  5. Optional 7-piece Syzygy tablebase WDL verification (--syzygy / SYZYGY_CHECK=1;
 *     gracefully warns offline unless --syzygy-strict is passed).
 */

import { spawn } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Chess } from "../frontend/node_modules/chess.js/dist/esm/chess.js";
import {
  buildEndgameModules,
  evaluateGuidedEndgameMove,
} from "../frontend/src/lib/chess/endgameLab.ts";
import { buildGate0Lessons } from "../frontend/src/lib/chess/socraticCurriculum.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const BACKEND_CSV = path.join(REPO_ROOT, "backend/app/data/lichess_cc0_puzzles.csv");
const FRONTEND_CSV = path.join(REPO_ROOT, "frontend/public/data/lichess_cc0_puzzles.csv");
const STOCKFISH_PATH = path.join(
  REPO_ROOT,
  "frontend/public/stockfish/stockfish-19-lite-single.js",
);

const args = new Set(process.argv.slice(2));
const RUN_ENGINE = !args.has("--no-engine");
const RUN_SYZYGY = args.has("--syzygy") || process.env.SYZYGY_CHECK === "1";
const SYZYGY_STRICT = args.has("--syzygy-strict");
const depthArg = [...args].find((a) => a.startsWith("--depth="));
const SF_DEPTH = depthArg ? Math.max(8, Math.min(20, Number(depthArg.split("=")[1]) || 12)) : 12;

const failures = [];
const warnings = [];

function fail(section, msg) {
  failures.push(`[${section}] ${msg}`);
  console.error(`  FAIL [${section}] ${msg}`);
}

function warn(section, msg) {
  warnings.push(`[${section}] ${msg}`);
  console.warn(`  WARN [${section}] ${msg}`);
}

function countPieces(fen) {
  const boardPart = fen.trim().split(/\s+/)[0] ?? "";
  let count = 0;
  for (const ch of boardPart) {
    if (/[prnbqkPRNBQK]/.test(ch)) count += 1;
  }
  return count;
}

function evalWithStockfish(fen, depth = SF_DEPTH) {
  const turnSign = fen.trim().split(/\s+/)[1] === "b" ? -1 : 1;
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [STOCKFISH_PATH], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let lastCpSide = null;
    let mateSide = null;
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.kill();
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => {
      finish(new Error(`Stockfish timed out evaluating ${fen}`));
    }, 20_000);

    proc.on("error", (err) => finish(err));
    proc.stdout.on("data", (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        const mateMatch = line.match(/score mate (-?\d+)/);
        if (mateMatch) {
          mateSide = Number(mateMatch[1]);
          lastCpSide =
            mateSide > 0
              ? 10_000 - Math.abs(mateSide) * 10
              : -10_000 + Math.abs(mateSide) * 10;
        } else {
          const cpMatch = line.match(/score cp (-?\d+)/);
          if (cpMatch) {
            mateSide = null;
            lastCpSide = Number(cpMatch[1]);
          }
        }
        if (line.startsWith("bestmove ")) {
          const bestmove = line.split(" ")[1] ?? "";
          finish(null, {
            bestmove,
            cpWhite: (lastCpSide ?? 0) * turnSign,
            cpSideToMove: lastCpSide ?? 0,
            mateWhite: mateSide !== null ? mateSide * turnSign : null,
          });
        }
      }
    });
    proc.stdin.write(`uci\nisready\nposition fen ${fen}\ngo depth ${depth}\n`);
  });
}

async function querySyzygyWdl(fen) {
  if (countPieces(fen) > 7) return { skipped: true, reason: ">7 pieces" };
  const url = `https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      return { error: `HTTP ${resp.status}` };
    }
    const json = await resp.json();
    // Convert Lichess tablebase category from side-to-move perspective to White perspective
    const turn = fen.trim().split(/\s+/)[1] === "b" ? "b" : "w";
    const cat = json.category;
    let whiteOutcome = "unknown";
    if (cat === "draw") whiteOutcome = "draw";
    else if (cat === "win" || cat === "cursed-win" || cat === "maybe-win") {
      whiteOutcome = turn === "w" ? "win" : "loss";
    } else if (cat === "loss" || cat === "blessed-loss" || cat === "maybe-loss") {
      whiteOutcome = turn === "w" ? "loss" : "win";
    }
    return { whiteOutcome, category: cat, dtm: json.dtm ?? null };
  } catch (err) {
    clearTimeout(timer);
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function collectSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry) && !/\.test\.(ts|tsx|js|mjs)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Source Guardrails (zero synthetic arrays, zero hardcoded FEN literals)
// ---------------------------------------------------------------------------
console.log("1. Checking source guardrails...");
const forbiddenTokens = ["SEED_SPECS", "ENDURANCE_PUZZLE_SPECS", "getSeededMotifPuzzleBank"];
const srcFiles = collectSourceFiles(path.join(REPO_ROOT, "frontend/src"));
for (const file of srcFiles) {
  const rel = path.relative(REPO_ROOT, file);
  const content = readFileSync(file, "utf8");
  for (const tok of forbiddenTokens) {
    if (content.includes(tok)) {
      fail("guardrails", `Forbidden synthetic token "${tok}" found in ${rel}`);
    }
  }
}

const fenRegex = /\b[prnbqkPRNBQK1-8]{1,8}(?:\/[prnbqkPRNBQK1-8]{1,8}){7}\s+[wb]/;
for (const rel of [
  "frontend/src/lib/chess/endgameLab.ts",
  "frontend/src/lib/chess/socraticCurriculum.ts",
  "frontend/src/lib/chess/visionLab.ts",
  "frontend/src/lib/chess/lichessPuzzleBank.ts",
  "frontend/src/lib/chess/adaptiveMotifRamp.ts",
  "frontend/src/lib/chess/enduranceMode.ts",
]) {
  const content = readFileSync(path.join(REPO_ROOT, rel), "utf8");
  if (fenRegex.test(content)) {
    fail("guardrails", `Hardcoded FEN literal found in ${rel}`);
  }
}

const socraticSrc = readFileSync(
  path.join(REPO_ROOT, "frontend/src/lib/chess/socraticCurriculum.ts"),
  "utf8",
);
for (const deadVar of ["l2Pos", "l2Clean", "l2Loose", "l3Pos"]) {
  if (new RegExp(`\\b${deadVar}\\b`).test(socraticSrc)) {
    fail("guardrails", `Dead Gate 0 draft variable "${deadVar}" found in socraticCurriculum.ts`);
  }
}
console.log("   Checked", srcFiles.length, "production source files.");

// ---------------------------------------------------------------------------
// 2. Lichess CC0 Transfer Slice CSV
// ---------------------------------------------------------------------------
console.log("2. Validating Lichess CC0 Transfer Bank CSV...");
const backendBuf = readFileSync(BACKEND_CSV);
const frontendBuf = readFileSync(FRONTEND_CSV);
if (!backendBuf.equals(frontendBuf)) {
  fail("csv", "backend/app/data/lichess_cc0_puzzles.csv and frontend/public/data/lichess_cc0_puzzles.csv differ");
}

const csvLines = backendBuf.toString("utf8").trim().split(/\r?\n/);
const header = csvLines[0]?.split(",") ?? [];
if (header[0] !== "PuzzleId" || header[1] !== "FEN" || header[2] !== "Moves") {
  fail("csv", `Unexpected CSV header: ${csvLines[0]}`);
}

let multiPlyCount = 0;
let mateRowsChecked = 0;
let syzygyChecked = 0;
let syzygyOfflineWarned = false;

for (let i = 1; i < csvLines.length; i += 1) {
  const cols = csvLines[i].split(",");
  const [id, fen, movesStr, ratingStr, , , , themes = ""] = cols;
  const rating = Number(ratingStr);
  if (!Number.isFinite(rating) || rating < 1200 || rating > 2500) {
    fail("csv", `${id}: rating ${ratingStr} outside [1200, 2500]`);
  }
  const ucis = (movesStr ?? "").trim().split(/\s+/).filter(Boolean);
  if (ucis.length < 2) {
    fail("csv", `${id}: fewer than 2 plies (${movesStr})`);
    continue;
  }
  if (ucis.length >= 4) multiPlyCount += 1;

  let board;
  try {
    board = new Chess(fen);
  } catch (err) {
    fail("csv", `${id}: invalid FEN (${err.message})`);
    continue;
  }
  if (board.isGameOver()) {
    fail("csv", `${id}: starting FEN is already game over`);
    continue;
  }

  // First move is opponent blunder; solver begins after ucis[0]
  let afterBlunderFen = null;
  let solverColor = null;
  let allLegal = true;
  for (let p = 0; p < ucis.length; p += 1) {
    const u = ucis[p];
    const mv = board.move({
      from: u.slice(0, 2),
      to: u.slice(2, 4),
      promotion: u[4],
    });
    if (!mv) {
      fail("csv", `${id}: illegal PV move #${p + 1} (${u})`);
      allLegal = false;
      break;
    }
    if (p === 0) {
      afterBlunderFen = board.fen();
      solverColor = board.turn();
    }
  }
  if (!allLegal || !afterBlunderFen || !solverColor) continue;

  const hasMateTag = /\bmateIn\d+\b/.test(themes);
  if (hasMateTag) {
    mateRowsChecked += 1;
    if (!board.isCheckmate()) {
      fail("csv", `${id}: tagged "${themes}" but PV does not end in checkmate`);
    }
  }

  if (RUN_ENGINE) {
    const solverSign = solverColor === "w" ? 1 : -1;
    const startEval = await evalWithStockfish(afterBlunderFen, Math.min(SF_DEPTH, 12));
    const startForSolver = startEval.cpWhite * solverSign;
    if (startForSolver < 200) {
      fail("csv-sf", `${id}: start-after-blunder eval too low for solver (${startForSolver} cp)`);
    }
    if (!board.isGameOver()) {
      const endEval = await evalWithStockfish(board.fen(), Math.min(SF_DEPTH, 12));
      const endForSolver = endEval.cpWhite * solverSign;
      if (endForSolver < 200) {
        fail("csv-sf", `${id}: end-of-PV eval too low for solver (${endForSolver} cp)`);
      }
    }
  }

  if (RUN_SYZYGY && countPieces(afterBlunderFen) <= 7 && !syzygyOfflineWarned) {
    const res = await querySyzygyWdl(afterBlunderFen);
    if (res.error) {
      if (SYZYGY_STRICT) fail("syzygy", `${id}: ${res.error}`);
      else {
        warn("syzygy", `Syzygy API unreachable (${res.error}); skipping remaining tablebase checks`);
        syzygyOfflineWarned = true;
      }
    } else if (!res.skipped) {
      syzygyChecked += 1;
      const expected = solverColor === "w" ? "win" : "loss";
      if (res.whiteOutcome !== expected) {
        fail("syzygy", `${id}: expected tablebase ${expected} for White, got ${res.whiteOutcome} (${res.category})`);
      }
    }
  }
}

if (multiPlyCount < 10) {
  fail("csv", `Expected >= 10 multi-ply (>=4 plies) puzzles, found ${multiPlyCount}`);
}
console.log(
  `   Validated ${csvLines.length - 1} CC0 puzzles (${multiPlyCount} multi-ply, ${mateRowsChecked} mateIn* verified).`,
);

// ---------------------------------------------------------------------------
// 3. Curated Famous Studies & Endgame Conversion Lab
// ---------------------------------------------------------------------------
console.log("3. Validating Endgame Lab & famous public-domain studies...");
const modules = buildEndgameModules();
const requiredIds = [
  "lucena",
  "philidor",
  "kp-opposition",
  "saavedra",
  "reti",
  "troitsky",
  "extra-pawn-playout",
];
for (const id of requiredIds) {
  if (!modules.some((m) => m.id === id)) {
    fail("studies", `Missing required endgame module: ${id}`);
  }
}

for (const mod of modules) {
  let chess;
  try {
    chess = new Chess(mod.fen);
  } catch (err) {
    fail("studies", `${mod.id}: invalid FEN (${err.message})`);
    continue;
  }
  if (chess.isGameOver()) {
    fail("studies", `${mod.id}: starting position is already game over`);
    continue;
  }

  let endFen = mod.fen;
  if (mod.mode === "guided") {
    let curFen = mod.fen;
    let reachableFens = [mod.fen];
    for (let s = 0; s < mod.steps.length; s += 1) {
      const step = mod.steps[s];
      const promoMatch = step.playerSan.match(/=([QRBN])/i);
      const promo = promoMatch ? promoMatch[1].toLowerCase() : "q";
      const tmp = new Chess(curFen);
      let mv = null;
      try {
        mv = tmp.move(step.playerSan);
      } catch {
        mv = null;
      }
      if (!mv) {
        fail("studies", `${mod.id} step ${s + 1}: illegal SAN ${step.playerSan}`);
        break;
      }
      const res = evaluateGuidedEndgameMove(step, curFen, mv.from, mv.to, promo);
      if (!res.legal || !res.accepted) {
        fail("studies", `${mod.id} step ${s + 1}: rejected ${step.playerSan}`);
        break;
      }
      if (step.playerSan.endsWith("#") && !new Chess(res.nextFen).isCheckmate()) {
        fail("studies", `${mod.id} step ${s + 1}: ${step.playerSan} is not checkmate`);
      }

      // Verify every declared acceptedSans transposition is legal & accepted from at least one reachable branch FEN
      const nextReachable = new Set([res.nextFen]);
      for (const alt of step.acceptedSans ?? []) {
        const altPromoMatch = alt.match(/=([QRBN])/i);
        const altPromo = altPromoMatch ? altPromoMatch[1].toLowerCase() : "q";
        let matched = false;
        for (const rf of reachableFens) {
          const altBoard = new Chess(rf);
          let altMv = null;
          try {
            altMv = altBoard.move(alt);
          } catch {
            continue;
          }
          if (!altMv) continue;
          const altRes = evaluateGuidedEndgameMove(step, rf, altMv.from, altMv.to, altPromo);
          if (altRes.accepted) {
            matched = true;
            nextReachable.add(altRes.nextFen);
          }
        }
        if (!matched) {
          fail("studies", `${mod.id} step ${s + 1}: acceptedSans move ${alt} is not legal/accepted on any reachable branch`);
        }
      }
      curFen = res.nextFen;
      reachableFens = [...nextReachable];
    }
    endFen = curFen;

    // Explicit Saavedra stalemate trap check
    if (mod.id === "saavedra") {
      let sv = mod.fen;
      for (let s = 0; s < 5; s += 1) {
        const b = new Chess(sv);
        const m = b.move(mod.steps[s].playerSan);
        sv = evaluateGuidedEndgameMove(mod.steps[s], sv, m.from, m.to).nextFen;
      }
      const trap = evaluateGuidedEndgameMove(mod.steps[5], sv, "c7", "c8", "q");
      if (trap.accepted) {
        fail("studies", "saavedra: c8=Q should be rejected as stalemate trap");
      }
    }

    if (RUN_ENGINE) {
      const sign = mod.orientation === "white" ? 1 : -1;
      const evalStart = await evalWithStockfish(mod.fen, Math.max(SF_DEPTH, 14));
      const startOrient = evalStart.cpWhite * sign;
      if (mod.theoreticalOutcome === "win" && startOrient < 200) {
        fail("studies-sf", `${mod.id}: expected winning start, got ${startOrient} cp`);
      } else if (mod.theoreticalOutcome === "draw" && Math.abs(evalStart.cpWhite) > 100) {
        fail("studies-sf", `${mod.id}: expected drawn start, got ${evalStart.cpWhite} cp`);
      }
      if (!new Chess(endFen).isGameOver()) {
        const evalEnd = await evalWithStockfish(endFen, Math.max(SF_DEPTH, 14));
        const endOrient = evalEnd.cpWhite * sign;
        if (mod.theoreticalOutcome === "win" && endOrient < 200) {
          fail("studies-sf", `${mod.id}: expected winning end, got ${endOrient} cp`);
        } else if (mod.theoreticalOutcome === "draw" && Math.abs(evalEnd.cpWhite) > 100) {
          fail("studies-sf", `${mod.id}: expected drawn end, got ${evalEnd.cpWhite} cp`);
        }
      }
    }

    if (RUN_SYZYGY && countPieces(mod.fen) <= 7 && !syzygyOfflineWarned) {
      const syz = await querySyzygyWdl(mod.fen);
      if (syz.error) {
        if (SYZYGY_STRICT) fail("syzygy", `${mod.id}: ${syz.error}`);
        else {
          warn("syzygy", `Syzygy API unreachable (${syz.error}); skipping remaining tablebase checks`);
          syzygyOfflineWarned = true;
        }
      } else if (!syz.skipped) {
        syzygyChecked += 1;
        const expected =
          mod.theoreticalOutcome === "draw"
            ? "draw"
            : mod.orientation === "white"
              ? "win"
              : "loss";
        if (syz.whiteOutcome !== expected) {
          fail("syzygy", `${mod.id}: expected ${expected}, got ${syz.whiteOutcome} (${syz.category})`);
        }
      }
    }
  }
}
console.log(
  `   Validated ${modules.length} endgame modules (Syzygy checked: ${syzygyChecked}).`,
);

// ---------------------------------------------------------------------------
// 4. Gate 0 Socratic Curriculum (`acceptedUcis`)
// ---------------------------------------------------------------------------
console.log("4. Validating Gate 0 Socratic Curriculum acceptedUcis...");
const lessons = buildGate0Lessons();
for (const lesson of lessons) {
  let chess;
  try {
    chess = new Chess(lesson.fen);
  } catch (err) {
    fail("gate0", `${lesson.id}: invalid FEN (${err.message})`);
    continue;
  }
  if (!Array.isArray(lesson.acceptedUcis) || lesson.acceptedUcis.length === 0) {
    fail("gate0", `${lesson.id}: acceptedUcis must be non-empty`);
    continue;
  }
  if (!lesson.acceptedUcis.includes(lesson.solutionUci)) {
    fail("gate0", `${lesson.id}: acceptedUcis missing primary solutionUci ${lesson.solutionUci}`);
  }
  for (const uci of lesson.acceptedUcis) {
    const tmp = new Chess(lesson.fen);
    const mv = tmp.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    });
    if (!mv) {
      fail("gate0", `${lesson.id}: acceptedUci ${uci} is illegal`);
    }
  }
}
const lesson4 = lessons.find((l) => l.order === 4);
if (lesson4) {
  const sans = new Set(
    lesson4.acceptedUcis.map((uci) => {
      const mv = new Chess(lesson4.fen).move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4],
      });
      return mv?.san;
    }),
  );
  if (!sans.has("Qe2") || !sans.has("Re1")) {
    fail("gate0", `Lesson 4 must accept both Qe2 and Re1, got ${[...sans].join(", ")}`);
  }
} else {
  fail("gate0", "Lesson 4 missing from buildGate0Lessons()");
}
console.log(`   Validated ${lessons.length} Gate 0 lessons.`);

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log("");
if (warnings.length > 0) {
  console.log(`Warnings: ${warnings.length}`);
}
if (failures.length > 0) {
  console.error(`VALIDATION FAILED (${failures.length} error(s)).`);
  process.exit(1);
}
console.log(
  `VALIDATION PASSED (engine=${RUN_ENGINE ? `SF19 depth ${SF_DEPTH}` : "skipped"}, syzygy=${RUN_SYZYGY ? `${syzygyChecked} checked` : "off"}).`,
);
