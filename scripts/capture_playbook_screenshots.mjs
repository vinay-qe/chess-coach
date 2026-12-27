#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT_DIR, "frontend");
const OUT_DIR = path.join(ROOT_DIR, "docs", "playbook", "images");
const DEFAULT_PORT = 3168;

fs.mkdirSync(OUT_DIR, { recursive: true });

async function loadPlaywright() {
  const candidates = [
    "playwright",
    "playwright-core",
    process.env.PLAYWRIGHT_DRIVER_PATH,
    "/opt/pyenv/versions/3.12.16/lib/python3.12/site-packages/playwright/driver/package/index.mjs",
  ].filter(Boolean);

  for (const mod of candidates) {
    try {
      const imported = await import(mod);
      if (imported.chromium) return imported;
      if (imported.default?.chromium) return imported.default;
    } catch {
      // Try next fallback
    }
  }
  const require = createRequire(import.meta.url);
  for (const mod of ["playwright", "playwright-core"]) {
    try {
      const reqMod = require(mod);
      if (reqMod.chromium) return reqMod;
    } catch {
      // ignore
    }
  }
  throw new Error(
    "Could not load Playwright. Install playwright or set PLAYWRIGHT_DRIVER_PATH.",
  );
}

async function loadChess() {
  const esmPath = path.join(
    FRONTEND_DIR,
    "node_modules",
    "chess.js",
    "dist",
    "esm",
    "chess.js",
  );
  const mod = await import(esmPath);
  return mod.Chess;
}

function buildPgn(moves) {
  const out = [];
  for (let i = 0; i < moves.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    out.push(
      moves[i + 1]
        ? `${moveNum}. ${moves[i]} ${moves[i + 1]}`
        : `${moveNum}. ${moves[i]}`,
    );
  }
  return out.join(" ");
}

function buildFullPgn(headers, moves, result = "*") {
  const tagLines = Object.entries(headers).map(([k, v]) => `[${k} "${v}"]`);
  return `${tagLines.join("\n")}\n\n${buildPgn(moves)} ${result}`;
}

function buildChapter(Chess, { index, id, name, eco, opening, orientation, moves, comments = {}, nags = {} }) {
  const board = new Chess();
  const rootId = "root";
  const nodes = {
    [rootId]: {
      id: rootId,
      parent_id: null,
      ply: 0,
      fen: board.fen(),
      san: null,
      uci: null,
      nag: null,
      eval_text: null,
      comment: comments[0] ?? null,
      shapes: [],
      children: [],
    },
  };
  let prev = rootId;
  let commentCount = comments[0] ? 1 : 0;

  for (let i = 0; i < moves.length; i += 1) {
    const mv = board.move(moves[i]);
    if (!mv) break;
    const ply = i + 1;
    const nodeId = `n${ply}`;
    const comment = comments[ply] ?? null;
    if (comment) commentCount += 1;
    nodes[nodeId] = {
      id: nodeId,
      parent_id: prev,
      ply,
      fen: board.fen(),
      san: mv.san,
      uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
      nag: nags[ply] ?? null,
      eval_text: null,
      comment,
      shapes: [],
      children: [],
    };
    nodes[prev].children.push(nodeId);
    prev = nodeId;
  }

  return {
    index,
    lichess_chapter_id: id,
    name,
    orientation,
    initial_fen: new Chess().fen(),
    eco,
    opening,
    pgn: buildPgn(moves),
    root_id: rootId,
    nodes,
    mainline_ply_count: moves.length,
    variation_count: 0,
    comment_count: commentCount,
  };
}

function buildSeedData(Chess) {
  const now = new Date();
  const daysAgoIso = (days) => new Date(now.getTime() - days * 86400_000).toISOString();
  const daysAgoMs = (days) => now.getTime() - days * 86400_000;
  const daysFromNowIso = (days) => new Date(now.getTime() + days * 86400_000).toISOString();

  const italianMoves = [
    "e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6",
    "d3", "d6", "O-O", "O-O", "Re1", "a6", "Bb3", "Ba7",
  ];
  const caroMoves = [
    "e4", "c6", "d4", "d5", "exd5", "cxd5", "Bd3", "Nc6",
    "c3", "Nf6", "Bf4", "Bg4", "Qb3", "Qd7",
  ];
  const sicilianMoves = [
    "e4", "c5", "Bc4", "e6", "Nc3", "a6", "d3", "b5",
    "Bb3", "Bb7", "Nf3", "Nc6",
  ];
  const ruyMoves = [
    "e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6",
    "O-O", "Be7", "Re1", "b5", "Bb3", "d6",
  ];
  const qgdMoves = [
    "d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7",
    "e3", "O-O", "Nf3", "Nbd7",
  ];
  const frenchMoves = [
    "e4", "e6", "d4", "d5", "Nd2", "Nf6", "e5", "Nfd7",
    "Bd3", "c5", "c3", "Nc6",
  ];

  const studies = [
    {
      local_id: "playbook-study-repertoire",
      imported_at: daysAgoIso(3),
      is_repertoire: true,
      source: "lichess",
      lichess_study_id: "pbRep01",
      name: "Italian & Caro-Kann Repertoire",
      author_username: "DemoPlayer",
      relation: "own",
      source_url: "https://lichess.org/study/pbRep01",
      warnings: [],
      chapters: [
        buildChapter(Chess, {
          index: 1,
          id: "chItalian",
          name: "C50 Italian Game: Giuoco Pianissimo",
          eco: "C50",
          opening: "Italian Game: Giuoco Pianissimo",
          orientation: "white",
          moves: italianMoves,
          comments: {
            0: "Core White weapon: build a flexible center and maneuver Nb1-d2-f1-g3.",
            6: "Prepare c3 and d4 while preserving the light-squared bishop.",
            13: "Overprotect e4 before rerouting the knight.",
          },
          nags: { 7: "!", 13: "!" },
        }),
        buildChapter(Chess, {
          index: 2,
          id: "chCaro",
          name: "B13 Caro-Kann Defense: Exchange Variation",
          eco: "B13",
          opening: "Caro-Kann Defense: Exchange Variation",
          orientation: "black",
          moves: caroMoves,
          comments: {
            0: "Solid Black structure: develop the light-squared bishop before e6.",
            11: "Active counterplay against the queenside and d4.",
          },
          nags: { 12: "!" },
        }),
        buildChapter(Chess, {
          index: 3,
          id: "chSicilian",
          name: "B20 Sicilian Defense: Bowdler Attack",
          eco: "B20",
          opening: "Sicilian Defense: Bowdler Attack",
          orientation: "black",
          moves: sicilianMoves,
          comments: {
            0: "Gain tempos against the c4 bishop with ...e6 and ...b5.",
          },
          nags: { 4: "!" },
        }),
      ],
    },
    {
      local_id: "playbook-study-games",
      imported_at: daysAgoIso(1),
      is_repertoire: false,
      source: "lichess",
      lichess_study_id: "pbLog02",
      name: "Autumn Swiss Annotated Games",
      author_username: "DemoPlayer",
      relation: "own",
      source_url: "https://lichess.org/study/pbLog02",
      warnings: [],
      chapters: [
        buildChapter(Chess, {
          index: 1,
          id: "chRd1",
          name: "Round 1 · DemoPlayer vs ClubOpponentA",
          eco: "C84",
          opening: "Ruy Lopez: Closed Defense",
          orientation: "white",
          moves: ruyMoves,
          comments: { 11: "Maintain central tension before striking with d4." },
        }),
        buildChapter(Chess, {
          index: 2,
          id: "chRd2",
          name: "Round 2 · ClubOpponentB vs DemoPlayer",
          eco: "D37",
          opening: "Queen's Gambit Declined",
          orientation: "black",
          moves: qgdMoves,
          comments: { 12: "Classic Capablanca setup preparing ...c5 or ...b6." },
        }),
      ],
    },
  ];

  // Dynamic FENs for mistakes
  const fenAfter = (moves) => {
    const b = new Chess();
    for (const m of moves) b.move(m);
    return b.fen();
  };
  const moveUci = (moves, san) => {
    const b = new Chess();
    for (const m of moves) b.move(m);
    const mv = b.move(san);
    return `${mv.from}${mv.to}${mv.promotion ?? ""}`;
  };

  const sicBase = ["e4", "c5", "Bc4", "e6", "Nc3", "a6", "d3", "b5", "Bb3", "Bb7"];
  const ruyBase = ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"];
  const qgdBase = ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7", "e3", "O-O"];
  const italBase = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6"];
  const caroBase = ["e4", "c6", "d4", "d5", "exd5", "cxd5", "Bd3", "Nc6", "c3", "Nf6"];
  const frenBase = ["e4", "e6", "d4", "d5", "Nd2", "Nf6", "e5", "Nfd7", "Bd3", "c5"];

  const mistakes = [
    {
      id: "pb-m1",
      sourceType: "online",
      sourceGame: "Rapid League · Rd 4",
      eco: "B20",
      opening: "Sicilian Defense: Bowdler Attack",
      sideToMove: "white",
      fen: fenAfter(sicBase),
      playedSan: "Qf3",
      playedUci: moveUci(sicBase, "Qf3"),
      bestSan: "Nf3",
      bestUci: moveUci(sicBase, "Nf3"),
      severity: "blunder",
      cpLoss: 245,
      evalBeforeAfter: "+0.4 → -2.0",
      tacticalMotif: "hanging_material",
      cognitiveCause: "Tunnel Vision",
      coachExplanation: "Developing the knight calmly protects the center instead of exposing the queen to early attacks.",
      topLinesSan: ["Nf3", "a4", "Nge2"],
      solved: false,
    },
    {
      id: "pb-m2",
      sourceType: "online",
      sourceGame: "Club Rapid · Rd 2",
      eco: "C84",
      opening: "Ruy Lopez: Morphy Defense",
      sideToMove: "white",
      fen: fenAfter(ruyBase),
      playedSan: "Bxc6",
      playedUci: moveUci(ruyBase, "Bxc6"),
      bestSan: "Ba4",
      bestUci: moveUci(ruyBase, "Ba4"),
      severity: "mistake",
      cpLoss: 138,
      evalBeforeAfter: "+0.6 → -0.8",
      tacticalMotif: "opening_time_loss",
      cognitiveCause: "Premature Capture",
      coachExplanation: "Retreating the bishop to a4 preserves the bishop pair and keeps lasting pressure against e5.",
      topLinesSan: ["Ba4", "O-O"],
      solved: false,
    },
    {
      id: "pb-m3",
      sourceType: "study",
      sourceGame: "QGD Repertoire Study",
      eco: "D37",
      opening: "Queen's Gambit Declined",
      sideToMove: "white",
      fen: fenAfter(qgdBase),
      playedSan: "Bxf6",
      playedUci: moveUci(qgdBase, "Bxf6"),
      bestSan: "Nf3",
      bestUci: moveUci(qgdBase, "Nf3"),
      severity: "mistake",
      cpLoss: 122,
      evalBeforeAfter: "+0.5 → -0.7",
      tacticalMotif: "calculation_collapse",
      cognitiveCause: "Calculation Cutoff",
      coachExplanation: "Maintain the pin on f6 and complete kingside development with Nf3 before trading.",
      topLinesSan: ["Nf3", "Rc1", "Bd3"],
      solved: false,
    },
    {
      id: "pb-m4",
      sourceType: "online",
      sourceGame: "Weekend Classical · Rd 1",
      eco: "C50",
      opening: "Italian Game: Giuoco Pianissimo",
      sideToMove: "white",
      fen: fenAfter(italBase),
      playedSan: "g4",
      playedUci: moveUci(italBase, "g4"),
      bestSan: "O-O",
      bestUci: moveUci(italBase, "O-O"),
      severity: "blunder",
      cpLoss: 290,
      evalBeforeAfter: "+0.3 → -2.6",
      tacticalMotif: "king_safety",
      cognitiveCause: "Hope Chess",
      coachExplanation: "Castle first to secure the king before launching a kingside pawn advance.",
      topLinesSan: ["O-O", "Bb3", "Nbd2"],
      solved: false,
    },
    {
      id: "pb-m5",
      sourceType: "otb",
      sourceGame: "Autumn Swiss · Rd 3",
      eco: "B13",
      opening: "Caro-Kann Defense: Exchange Variation",
      sideToMove: "white",
      fen: fenAfter(caroBase),
      playedSan: "Qc2",
      playedUci: moveUci(caroBase, "Qc2"),
      bestSan: "Bf4",
      bestUci: moveUci(caroBase, "Bf4"),
      severity: "mistake",
      cpLoss: 112,
      evalBeforeAfter: "+0.4 → -0.7",
      tacticalMotif: "one_move_tactical",
      cognitiveCause: "Rushed Decision",
      coachExplanation: "Develop the dark-squared bishop to f4 to contest the key h2–b8 diagonal.",
      topLinesSan: ["Bf4", "Nf3", "h3"],
      solved: false,
    },
    {
      id: "pb-m6",
      sourceType: "online",
      sourceGame: "Blitz Practice · Rd 6",
      eco: "C03",
      opening: "French Defense: Tarrasch",
      sideToMove: "white",
      fen: fenAfter(frenBase),
      playedSan: "Qh5",
      playedUci: moveUci(frenBase, "Qh5"),
      bestSan: "c3",
      bestUci: moveUci(frenBase, "c3"),
      severity: "blunder",
      cpLoss: 215,
      evalBeforeAfter: "+0.5 → -1.6",
      tacticalMotif: "hanging_material",
      cognitiveCause: "Tunnel Vision",
      coachExplanation: "Reinforce the d4 pawn chain with c3 instead of drifting the queen to h5.",
      topLinesSan: ["c3", "Ne2", "Ngf3"],
      solved: false,
    },
  ];

  const recentGames = [
    {
      id: "pb-g1",
      url: "https://lichess.org/pbGame001",
      speed: "rapid",
      rated: true,
      status: "resign",
      user_color: "white",
      result_for_user: "win",
      user_rating: 1685,
      opponent_name: "ClubOpponentA",
      opponent_rating: 1662,
      eco: "C50",
      opening_name: "Italian Game: Giuoco Pianissimo",
      created_at: daysAgoMs(1),
      pgn: buildFullPgn({ Event: "Rapid League", White: "DemoPlayer", Black: "ClubOpponentA", Result: "1-0", ECO: "C50" }, italianMoves, "1-0"),
      inaccuracies: 2,
      mistakes: 0,
      blunders: 0,
      acpl: 19,
    },
    {
      id: "pb-g2",
      url: "https://lichess.org/pbGame002",
      speed: "classical",
      rated: true,
      status: "mate",
      user_color: "black",
      result_for_user: "win",
      user_rating: 1740,
      opponent_name: "ClubOpponentB",
      opponent_rating: 1715,
      eco: "B13",
      opening_name: "Caro-Kann Defense: Exchange Variation",
      created_at: daysAgoMs(3),
      pgn: buildFullPgn({ Event: "Classical Club", White: "ClubOpponentB", Black: "DemoPlayer", Result: "0-1", ECO: "B13" }, caroMoves, "0-1"),
      inaccuracies: 1,
      mistakes: 1,
      blunders: 0,
      acpl: 26,
    },
    {
      id: "pb-g3",
      url: "https://lichess.org/pbGame003",
      speed: "rapid",
      rated: true,
      status: "resign",
      user_color: "white",
      result_for_user: "loss",
      user_rating: 1672,
      opponent_name: "RegionalPlayerC",
      opponent_rating: 1705,
      eco: "B20",
      opening_name: "Sicilian Defense: Bowdler Attack",
      created_at: daysAgoMs(4),
      pgn: buildFullPgn({ Event: "Rapid Arena", White: "DemoPlayer", Black: "RegionalPlayerC", Result: "0-1", ECO: "B20" }, sicilianMoves, "0-1"),
      inaccuracies: 3,
      mistakes: 2,
      blunders: 2,
      acpl: 58,
    },
    {
      id: "pb-g4",
      url: "https://lichess.org/pbGame004",
      speed: "classical",
      rated: true,
      status: "draw",
      user_color: "white",
      result_for_user: "draw",
      user_rating: 1732,
      opponent_name: "ClubMaster_Priya",
      opponent_rating: 1758,
      eco: "C84",
      opening_name: "Ruy Lopez: Closed Defense",
      created_at: daysAgoMs(6),
      pgn: buildFullPgn({ Event: "Weekend Classical", White: "DemoPlayer", Black: "ClubMaster_Priya", Result: "1/2-1/2", ECO: "C84" }, ruyMoves, "1/2-1/2"),
      inaccuracies: 2,
      mistakes: 1,
      blunders: 0,
      acpl: 28,
    },
    {
      id: "pb-g5",
      url: "https://lichess.org/pbGame005",
      speed: "blitz",
      rated: true,
      status: "resign",
      user_color: "black",
      result_for_user: "loss",
      user_rating: 1590,
      opponent_name: "TacticalPlayerD",
      opponent_rating: 1624,
      eco: "D37",
      opening_name: "Queen's Gambit Declined",
      created_at: daysAgoMs(8),
      pgn: buildFullPgn({ Event: "Evening Blitz", White: "TacticalPlayerD", Black: "DemoPlayer", Result: "1-0", ECO: "D37" }, qgdMoves, "1-0"),
      inaccuracies: 2,
      mistakes: 2,
      blunders: 1,
      acpl: 44,
    },
    {
      id: "pb-g6",
      url: "https://lichess.org/pbGame006",
      speed: "rapid",
      rated: true,
      status: "resign",
      user_color: "white",
      result_for_user: "win",
      user_rating: 1679,
      opponent_name: "ClubPlayerE",
      opponent_rating: 1648,
      eco: "C03",
      opening_name: "French Defense: Tarrasch",
      created_at: daysAgoMs(11),
      pgn: buildFullPgn({ Event: "Rapid League", White: "DemoPlayer", Black: "ClubPlayerE", Result: "1-0", ECO: "C03" }, frenchMoves, "1-0"),
      inaccuracies: 1,
      mistakes: 1,
      blunders: 0,
      acpl: 23,
    },
  ];

  const syncPayload = {
    username: "DemoPlayer",
    profile_url: "https://lichess.org/@/DemoPlayer",
    total_games: 248,
    wins: 132,
    losses: 94,
    draws: 22,
    rapid: { games: 112, rating: 1685, prog: 24, prov: false },
    classical: { games: 34, rating: 1740, prog: 18, prov: false },
    blitz: { games: 102, rating: 1590, prog: -8, prov: false },
    puzzle: { games: 410, rating: 1920, prog: 36, prov: false },
    internal_tpr: 1712,
    blunder_rate_per_game: 1.1,
    recent_games: recentGames,
    top_openings: [
      { eco: "C50", name: "Italian Game: Giuoco Pianissimo", color: "white", games: 24, wins: 15, draws: 3, losses: 6, win_rate: 62.5 },
      { eco: "B13", name: "Caro-Kann Defense: Exchange Variation", color: "black", games: 18, wins: 10, draws: 4, losses: 4, win_rate: 55.6 },
      { eco: "B20", name: "Sicilian Defense: Bowdler Attack", color: "black", games: 14, wins: 8, draws: 1, losses: 5, win_rate: 57.1 },
      { eco: "C84", name: "Ruy Lopez: Closed Defense", color: "white", games: 12, wins: 7, draws: 2, losses: 3, win_rate: 58.3 },
    ],
    synced_at: daysAgoIso(0.02),
  };

  const scoutWatchlist = [
    {
      id: "lichess:clubmaster_priya",
      opponentName: "ClubMaster_Priya",
      platform: "lichess",
      cachedAt: daysAgoIso(0.1),
      payload: {
        platform: "lichess",
        username: "ClubMaster_Priya",
        profile_url: "https://lichess.org/@/ClubMaster_Priya",
        federation: "FIDE",
        federation_id: "12345678",
        ratings: { rapid: 1764, classical: 1805, blitz: 1722 },
        total_games_sampled: 42,
        recent_30d_games: 19,
        recent_form: { games: 19, wins: 11, draws: 3, losses: 5, win_rate: 57.9 },
        blunder_rate_per_game: 0.9,
        avg_acpl: 31,
        analyzed_games: 24,
        avg_game_moves: 36,
        style_notes: [
          "Favors positional maneuvering lines with early castling and c3/d3 setups.",
          "30-day trend shows heavier reliance on Caro-Kann Exchange against 1.e4.",
          "Most tactical errors occur between moves 22–32 under clock pressure.",
        ],
        as_white: [
          {
            eco: "C50",
            name: "Italian Game: Giuoco Pianissimo",
            games: 14,
            recent_30d_games: 8,
            weighted_share_pct: 54,
            win_rate: 64.3,
            sample_moves_san: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6"],
            warmup_color_for_you: "black",
          },
          {
            eco: "D37",
            name: "Queen's Gambit Declined",
            games: 9,
            recent_30d_games: 4,
            weighted_share_pct: 31,
            win_rate: 55.6,
            sample_moves_san: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7"],
            warmup_color_for_you: "black",
          },
        ],
        as_black: [
          {
            eco: "B13",
            name: "Caro-Kann Defense: Exchange Variation",
            games: 11,
            recent_30d_games: 6,
            weighted_share_pct: 48,
            win_rate: 54.5,
            sample_moves_san: ["e4", "c6", "d4", "d5", "exd5", "cxd5", "Bd3", "Nc6"],
            warmup_color_for_you: "white",
          },
          {
            eco: "C03",
            name: "French Defense: Tarrasch",
            games: 8,
            recent_30d_games: 3,
            weighted_share_pct: 29,
            win_rate: 50.0,
            sample_moves_san: ["e4", "e6", "d4", "d5", "Nd2", "Nf6", "e5", "Nfd7"],
            warmup_color_for_you: "white",
          },
        ],
        scouted_at: daysAgoIso(0.1),
      },
    },
    {
      id: "chesscom:gm_candidate_alex",
      opponentName: "Candidate_Alex",
      platform: "chesscom",
      cachedAt: daysAgoIso(1.4),
      payload: {
        platform: "chesscom",
        username: "Candidate_Alex",
        profile_url: "https://www.chess.com/member/Candidate_Alex",
        ratings: { rapid: 1698, classical: 1710, blitz: 1644 },
        total_games_sampled: 30,
        recent_30d_games: 12,
        recent_form: { games: 12, wins: 6, draws: 2, losses: 4, win_rate: 50.0 },
        blunder_rate_per_game: 1.4,
        avg_acpl: 39,
        analyzed_games: 15,
        avg_game_moves: 31,
        style_notes: [
          "Prefers sharp tactical lines and early kingside pawn storms.",
          "Frequently repeats the Sicilian Bowdler Attack as White.",
        ],
        as_white: [
          {
            eco: "B20",
            name: "Sicilian Defense: Bowdler Attack",
            games: 10,
            recent_30d_games: 5,
            weighted_share_pct: 61,
            win_rate: 60.0,
            sample_moves_san: ["e4", "c5", "Bc4", "e6", "Nc3", "a6", "d3", "b5"],
            warmup_color_for_you: "black",
          },
        ],
        as_black: [
          {
            eco: "C84",
            name: "Ruy Lopez: Closed Defense",
            games: 9,
            recent_30d_games: 4,
            weighted_share_pct: 46,
            win_rate: 44.4,
            sample_moves_san: ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6"],
            warmup_color_for_you: "white",
          },
        ],
        scouted_at: daysAgoIso(1.4),
      },
    },
  ];

  const workbenchGames = [
    {
      id: "pb-otb-1",
      title: "Autumn Swiss · Round 1",
      white: "DemoPlayer",
      black: "ClubOpponentA",
      result: "1-0",
      date: daysAgoIso(5).slice(0, 10),
      pgn: buildFullPgn({ Event: "Autumn Swiss Rd 1", White: "DemoPlayer", Black: "ClubOpponentA", Result: "1-0" }, italianMoves, "1-0"),
      plyCount: italianMoves.length,
      savedAt: daysAgoIso(5),
    },
    {
      id: "pb-otb-2",
      title: "Autumn Swiss · Round 2",
      white: "ClubOpponentB",
      black: "DemoPlayer",
      result: "1/2-1/2",
      date: daysAgoIso(2).slice(0, 10),
      pgn: buildFullPgn({ Event: "Autumn Swiss Rd 2", White: "ClubOpponentB", Black: "DemoPlayer", Result: "1/2-1/2" }, caroMoves, "1/2-1/2"),
      plyCount: caroMoves.length,
      savedAt: daysAgoIso(2),
    },
  ];

  const openingProgress = {
    "C50::white": {
      masteryPct: 92,
      drilledCount: 6,
      correctCount: 6,
      easeFactor: 2.6,
      intervalDays: 6,
      repetitions: 2,
      dueAt: daysFromNowIso(4),
      lastDrilledAt: daysAgoIso(2),
      lastAccuracyPct: 92,
      lastResponseMs: 3200,
      updatedAt: daysAgoIso(2),
    },
    "B13::black": {
      masteryPct: 76,
      drilledCount: 3,
      correctCount: 2,
      easeFactor: 2.35,
      intervalDays: 1,
      repetitions: 1,
      dueAt: daysAgoIso(0.2),
      lastDrilledAt: daysAgoIso(1.2),
      lastAccuracyPct: 76,
      lastResponseMs: 5400,
      updatedAt: daysAgoIso(1.2),
    },
    "B20::black": {
      masteryPct: 68,
      drilledCount: 2,
      correctCount: 1,
      easeFactor: 2.2,
      intervalDays: 1,
      repetitions: 0,
      dueAt: daysAgoIso(0.5),
      lastDrilledAt: daysAgoIso(1.5),
      lastAccuracyPct: 68,
      lastResponseMs: 6100,
      updatedAt: daysAgoIso(1.5),
    },
  };

  const studioHandoff = {
    pgn: buildFullPgn(
      {
        Event: "Italian Game: Giuoco Pianissimo",
        White: "DemoPlayer",
        Black: "ClubOpponentA",
        Result: "*",
        ECO: "C50",
      },
      italianMoves,
      "*",
    ),
    title: "Italian Game: Giuoco Pianissimo",
    white: "DemoPlayer",
    black: "ClubOpponentA",
    result: "*",
    date: now.toISOString().slice(0, 10),
    source: "study",
  };

  return {
    shellProfile: {
      displayName: "DemoPlayer",
      email: "demo@vyuhamchess.app",
      lichessHandle: "DemoPlayer",
    },
    otbRating: {
      federation: "FIDE",
      countryCode: "CA",
      membershipActive: true,
      playerName: "DemoPlayer",
      rating: 1640,
      targetRating: 1800,
    },
    syncPayload,
    studies,
    mistakes,
    scoutWatchlist,
    workbenchGames,
    configuredOpenings: ["C50::white", "B13::black", "B20::black", "C84::white"],
    openingProgress,
    studioHandoff,
  };
}

function waitForServer(url, timeoutMs = 45_000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else {
          retry();
        }
      });
      req.on("error", retry);
      req.setTimeout(2000, () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Server at ${url} did not start within ${timeoutMs}ms`));
        return;
      }
      setTimeout(attempt, 450);
    };
    attempt();
  });
}

async function seedContext(page, baseUrl, seed) {
  await page.goto(`${baseUrl}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate((data) => {
    localStorage.setItem("vyuham.shellProfile.v1", JSON.stringify(data.shellProfile));
    localStorage.setItem("aichess_lichess_sync_v2", JSON.stringify(data.syncPayload));
    localStorage.setItem("aichess_otb_rating_v2", JSON.stringify(data.otbRating));
    localStorage.setItem("chess_coach_studies_v1", JSON.stringify(data.studies));
    localStorage.setItem("vyuham_wasm_extracted_mistakes_v1", JSON.stringify(data.mistakes));
    localStorage.setItem("aichess_mistake_queue_v2", JSON.stringify(data.mistakes));
    localStorage.setItem("vyuham_scout_watchlist_v1", JSON.stringify(data.scoutWatchlist));
    localStorage.setItem("chess_coach_workbench_games_v1", JSON.stringify(data.workbenchGames));
    localStorage.setItem("vyuham_configured_openings_v1", JSON.stringify(data.configuredOpenings));
    localStorage.setItem("aichess_opening_progress_v2", JSON.stringify(data.openingProgress));
    localStorage.removeItem("aichess_solved_mistakes_v2");
  }, seed);
}

async function main() {
  const { chromium } = await loadPlaywright();
  const Chess = await loadChess();
  const seed = buildSeedData(Chess);

  const externalBase = process.env.PLAYBOOK_BASE_URL?.trim();
  const baseUrl = externalBase ? externalBase.replace(/\/+$/, "") : `http://127.0.0.1:${DEFAULT_PORT}`;
  let serverProc = null;

  try {
    if (!externalBase) {
      const hasBuild = fs.existsSync(path.join(FRONTEND_DIR, ".next", "BUILD_ID"));
      const args = hasBuild
        ? ["next", "start", "-H", "127.0.0.1", "-p", String(DEFAULT_PORT)]
        : ["next", "dev", "-H", "127.0.0.1", "-p", String(DEFAULT_PORT)];
      serverProc = spawn("npx", args, {
        cwd: FRONTEND_DIR,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      await waitForServer(`${baseUrl}/login`, 60_000);
    }

    const browser = await chromium.launch({ headless: true });

    // Desktop 1440x900
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "dark",
    });
    const page = await desktopCtx.newPage();

    // Prevent external Lichess rate-limit (429) hangs during capture
    await page.route("https://lichess.org/**", (route) => {
      const url = route.request().url();
      if (url.includes("cloud-eval")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            depth: 22,
            pvs: [
              { moves: "e2e4 e7e5 g1f3 b8c6", cp: 32 },
              { moves: "d2d4 d7d5 c2c4 e7e6", cp: 28 },
            ],
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });

    await seedContext(page, baseUrl, seed);

    const shot = async (filename, url, waitFn, opts = {}) => {
      console.log(`Capturing ${filename} -> ${url}`);
      await page.goto(`${baseUrl}${url}`, { waitUntil: "networkidle", timeout: 45_000 });
      if (waitFn) await waitFn(page);
      await page.waitForTimeout(opts.settleMs ?? 550);
      const target = path.join(OUT_DIR, filename);
      await page.screenshot({ path: target, fullPage: Boolean(opts.fullPage) });
      const size = fs.statSync(target).size;
      console.log(`  saved ${filename} (${Math.round(size / 1024)} KB)`);
    };

    await shot("01_dashboard.png", "/dashboard", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    await shot("02_openings_gates.png", "/openings", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    await shot("03_mistakes_queue.png", "/mistakes", async (p) => {
      await p.waitForSelector('[data-testid="mistakes-center-rail"]', { timeout: 15_000 });
    });

    await shot("04_threat_lab.png", "/mistakes?mode=threat-lab", async (p) => {
      await p.waitForSelector('[data-testid="mistakes-board-wrap"]', { timeout: 15_000 });
    });

    await shot("05_blunder_dna.png", "/mistakes?view=dna", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    await shot("06_prep_scout.png", "/prep", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
      const dossierBtn = p.locator("button:visible", { hasText: "ClubMaster_Priya" }).first();
      if (await dossierBtn.count()) {
        await dossierBtn.click();
        await p.waitForTimeout(350);
      }
    });

    await shot("06b_prep_cache.png", "/prep?view=cache", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    await shot("07_studies.png", "/studies", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    await shot("07b_studies_drills.png", "/studies?mode=drill", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    await shot("07c_openings_pinned.png", "/openings?tab=pinned", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    // Seed Studio handoff right before visiting /studio
    await page.evaluate((handoff) => {
      sessionStorage.setItem("aichess_studio_handoff_v2", JSON.stringify(handoff));
    }, seed.studioHandoff);

    await shot(
      "08_analysis_studio.png",
      "/studio",
      async (p) => {
        await p.waitForSelector("main", { timeout: 15_000 });
        await p.waitForTimeout(800);
        // Step forward a few plies so board, scoresheet & Top Lines rail show a rich mid-opening position
        const nextBtn = p.locator('button[aria-label="Next move"], button[title="Next move"]').first();
        if (await nextBtn.count()) {
          for (let i = 0; i < 6; i += 1) {
            await nextBtn.click();
            await p.waitForTimeout(80);
          }
        }
      },
      { settleMs: 900 },
    );

    await shot("09_import_ocr.png", "/import", async (p) => {
      await p.waitForSelector('[data-testid="import-page-card"]', { timeout: 15_000 });
    });

    await shot("10_games_ledger.png", "/games", async (p) => {
      await p.waitForSelector("main", { timeout: 15_000 });
    });

    await shot("11_desktop_submenu_open.png", "/mistakes", async (p) => {
      await p.waitForSelector('[data-testid="nav-chevron-mistakes"]', { timeout: 15_000 });
      await p.locator('[data-testid="nav-chevron-mistakes"]').click();
      await p.waitForSelector('[data-testid="nav-submenu-mistakes"]', { timeout: 5_000 });
    });

    await desktopCtx.close();

    // Mobile 390x844
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: "dark",
      isMobile: true,
      hasTouch: true,
    });
    const mPage = await mobileCtx.newPage();
    await mPage.route("https://lichess.org/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
    );
    await seedContext(mPage, baseUrl, seed);
    await mPage.goto(`${baseUrl}/dashboard`, { waitUntil: "networkidle", timeout: 45_000 });
    await mPage.waitForSelector('button[aria-label="More sections"]', { timeout: 15_000 });
    await mPage.locator('button[aria-label="More sections"]').click();
    await mPage.waitForSelector('[data-testid="mobile-nav-drawer"]', { timeout: 5_000 });
    await mPage.waitForSelector('[data-testid="mobile-accordion-mistakes"]', { timeout: 5_000 });
    await mPage.locator('[data-testid="mobile-accordion-mistakes"]').click();
    await mPage.waitForTimeout(450);
    const mobileTarget = path.join(OUT_DIR, "12_mobile_drawer_accordion.png");
    await mPage.screenshot({ path: mobileTarget });
    console.log(
      `  saved 12_mobile_drawer_accordion.png (${Math.round(fs.statSync(mobileTarget).size / 1024)} KB)`,
    );
    await mobileCtx.close();
    await browser.close();
  } finally {
    if (serverProc && serverProc.pid) {
      try {
        process.kill(-serverProc.pid, "SIGTERM");
      } catch {
        try {
          serverProc.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
