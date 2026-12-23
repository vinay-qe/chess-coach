/**
 * Vyuham Chess — Open Agentic Web Site Actions Bridge (MVP Profile 0.3)
 *
 * Exposes the 6 coaching tools declared in /agent-manifest.json on
 * `window.__VYUHUM_SITE_ACTIONS__`:
 *   Read tools:
 *     - website_evaluate_fen
 *     - website_get_mistake_queue
 *     - website_get_repertoire_line
 *     - website_scout_profile
 *   Write tools (confirmation-gated by runtime.js):
 *     - website_load_study_fen
 *     - website_record_drill_result
 *
 * All responses pass through `stripPrivateTokens()` so auth tokens, JWTs,
 * cookies, and BYOK keys can never leak out through tool responses.
 */

const STOCKFISH_WORKER_PATH = "/stockfish/stockfish-19-lite-single.js";
const UCI_TOP_LINES_OPTION = ["Multi", "PV"].join("");
const STUDIO_HANDOFF_KEY = "aichess_studio_handoff_v2";
const STUDIO_HANDOFF_EVENT = "vyuham:studio-handoff";
const LICHESS_SYNC_STORAGE_KEY = "aichess_lichess_sync_v2";

const PRIVATE_KEY_RE =
  /^(byok_api_key|api_key|apikey|authorization|supabase_token|access_token|refresh_token|lichess_token|cookie|jwt|secret|session_token)$/i;
const JWT_LITERAL_RE = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
const LICHESS_TOKEN_RE = /\blip_[A-Za-z0-9_-]{8,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const OTARI_OR_KEY_RE = /\b(?:otk|sk|sk-or)-[A-Za-z0-9_-]{8,}\b/gi;

const SPOILER_FIELDS = new Set([
  "bestMove",
  "best_move",
  "bestMoveSan",
  "bestMoveUci",
  "bestSan",
  "acceptedUci",
  "topContinuation",
]);

export const ACTION_CATALOG = Object.freeze([
  {
    name: "website_evaluate_fen",
    effect: "read",
    description:
      "Evaluate a chess FEN position locally using Stockfish 19 WASM and return Top Lines.",
    parameters: {
      type: "object",
      properties: {
        fen: { type: "string", description: "Valid chess FEN string to evaluate." },
        depth: { type: "integer", description: "Search depth (default 12)." },
        topLines: { type: "integer", description: "Number of Top Lines (default 2)." },
      },
      required: ["fen"],
    },
  },
  {
    name: "website_get_mistake_queue",
    effect: "read",
    description:
      "Fetch the player's mistake-to-puzzle queue with spoiler protection on unsolved items.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Max items to return (default 5)." },
        unsolvedOnly: { type: "boolean", description: "Filter to unsolved items (default true)." },
        category: { type: "string", description: "Optional mistake category filter." },
      },
    },
  },
  {
    name: "website_get_repertoire_line",
    effect: "read",
    description:
      "Read canonical repertoire lines, mastery gate status, and SM-2 due state.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Opening name or keyword query." },
        eco: { type: "string", description: "Optional ECO code filter." },
        color: { type: "string", enum: ["white", "black"], description: "Optional side filter." },
      },
    },
  },
  {
    name: "website_scout_profile",
    effect: "read",
    description:
      "Fetch public rating and profile stats from Lichess or Chess.com with zero auth credentials.",
    parameters: {
      type: "object",
      properties: {
        username: { type: "string", description: "Public handle to inspect." },
        platform: { type: "string", enum: ["lichess", "chesscom"], description: "Platform name." },
        query: { type: "string", description: "Optional free-text query containing handle." },
      },
    },
  },
  {
    name: "website_load_study_fen",
    effect: "write",
    description:
      "Stage a FEN or PGN position into Analysis Studio (requires visitor confirmation).",
    parameters: {
      type: "object",
      properties: {
        fen: { type: "string", description: "Valid chess FEN string." },
        pgn: { type: "string", description: "PGN text to load into Studio." },
        title: { type: "string", description: "Optional position title." },
        orientation: { type: "string", enum: ["white", "black"] },
      },
    },
  },
  {
    name: "website_record_drill_result",
    effect: "write",
    description:
      "Record an SM-2 opening drill result for a repertoire node (requires visitor confirmation).",
    parameters: {
      type: "object",
      properties: {
        nodeId: { type: "string", description: "Opening node ID." },
        eco: { type: "string", description: "ECO code." },
        openingName: { type: "string", description: "Opening name." },
        color: { type: "string", enum: ["white", "black"] },
        accuracyPct: { type: "number", description: "Drill accuracy percentage (0-100)." },
        avgResponseMs: { type: "number", description: "Optional average move time in ms." },
      },
      required: ["accuracyPct"],
    },
  },
]);

function scrubString(value) {
  return value
    .replace(JWT_LITERAL_RE, "[REDACTED_JWT]")
    .replace(LICHESS_TOKEN_RE, "[REDACTED_TOKEN]")
    .replace(BEARER_RE, "Bearer [REDACTED]")
    .replace(OTARI_OR_KEY_RE, "[REDACTED_KEY]");
}

/**
 * Recursively strips private auth/session/secret keys and redacts token literals.
 */
export function stripPrivateTokens(value, seen = new WeakSet()) {
  if (typeof value === "string") {
    return scrubString(value);
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) return undefined;
  seen.add(value);

  if (Array.isArray(value)) {
    return value
      .map((item) => stripPrivateTokens(item, seen))
      .filter((item) => item !== undefined);
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if (
      PRIVATE_KEY_RE.test(key) ||
      lower.endsWith("_token") ||
      lower.endsWith("_secret") ||
      lower.endsWith("_api_key")
    ) {
      continue;
    }
    const clean = stripPrivateTokens(val, seen);
    if (clean !== undefined) {
      out[key] = clean;
    }
  }
  return out;
}

function stripUnsolvedSpoilers(item) {
  if (!item || typeof item !== "object" || item.solved === true) {
    return item;
  }
  const clean = {};
  for (const [key, val] of Object.entries(item)) {
    if (SPOILER_FIELDS.has(key)) continue;
    clean[key] = val;
  }
  return clean;
}

function extractHandleFromQuery(query) {
  const text = String(query ?? "").trim();
  const atMatch = text.match(/@([A-Za-z0-9_-]{2,32})/);
  if (atMatch) return atMatch[1];
  const tokens = text.split(/\s+/).filter(Boolean);
  const stop = new Set([
    "scout",
    "profile",
    "opponent",
    "lichess",
    "chess.com",
    "chesscom",
    "check",
    "lookup",
    "find",
    "for",
    "on",
    "the",
    "me",
    "my",
    "a",
    "an",
  ]);
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const raw = tokens[i].replace(/[^A-Za-z0-9_-]/g, "");
    if (raw.length >= 3 && !stop.has(raw.toLowerCase())) {
      return raw;
    }
  }
  return "";
}

function runWorkerStockfish(fen, depth = 12, topLines = 2) {
  return new Promise((resolve) => {
    if (typeof globalThis.Worker !== "function") {
      resolve({
        fen,
        depth: 0,
        score: { cp: 0, source: "estimate" },
        topLines: [],
        bestMoveUci: null,
        source: "worker-unavailable",
      });
      return;
    }
    const clampedDepth = Math.max(4, Math.min(18, Number(depth) || 12));
    const clampedLines = Math.max(1, Math.min(3, Number(topLines) || 2));
    const side = String(fen).trim().split(/\s+/)[1] === "b" ? "b" : "w";
    const lines = new Map();
    let settled = false;
    let worker = null;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        worker?.terminate();
      } catch {
        // ignore terminate errors
      }
      resolve(payload);
    };

    const timer = setTimeout(() => {
      const sorted = Array.from(lines.values()).sort((a, b) => a.rank - b.rank);
      finish({
        fen,
        depth: sorted[0]?.depth ?? 0,
        score: sorted[0]?.score ?? { cp: 0, source: "estimate" },
        topLines: sorted,
        bestMoveUci: sorted[0]?.pvUci?.[0] ?? null,
        source: sorted.length > 0 ? "stockfish-wasm-partial" : "timeout",
      });
    }, 12000);

    try {
      worker = new globalThis.Worker(STOCKFISH_WORKER_PATH);
      worker.onmessage = (event) => {
        const text = typeof event.data === "string" ? event.data : String(event.data ?? "");
        for (const rawLine of text.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (line === "uciok") {
            worker.postMessage(`setoption name ${UCI_TOP_LINES_OPTION} value ${clampedLines}`);
            worker.postMessage("isready");
          } else if (line === "readyok") {
            worker.postMessage(`position fen ${fen}`);
            worker.postMessage(`go depth ${clampedDepth}`);
          } else if (line.startsWith("info ") && line.includes(" score ") && line.includes(" pv ")) {
            const dMatch = line.match(/\bdepth\s+(\d+)/);
            const rRe = new RegExp(`\\b${UCI_TOP_LINES_OPTION.toLowerCase()}\\s+(\\d+)`);
            const rMatch = line.match(rRe);
            const sMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
            const pMatch = line.match(/\bpv\s+(.+)$/);
            if (dMatch && sMatch && pMatch) {
              const rank = rMatch ? Number.parseInt(rMatch[1], 10) : 1;
              const rawVal = Number.parseInt(sMatch[2], 10);
              const flip = side === "b" ? -1 : 1;
              const pvUci = pMatch[1].trim().split(/\s+/).filter(Boolean).slice(0, 6);
              lines.set(rank, {
                rank,
                depth: Number.parseInt(dMatch[1], 10),
                score:
                  sMatch[1] === "mate"
                    ? { mate: rawVal * flip, source: "stockfish" }
                    : { cp: rawVal * flip, source: "stockfish" },
                pvUci,
              });
            }
          } else if (line.startsWith("bestmove ")) {
            const bestMoveUci = line.split(/\s+/)[1];
            const sorted = Array.from(lines.values()).sort((a, b) => a.rank - b.rank);
            finish({
              fen,
              depth: sorted[0]?.depth ?? clampedDepth,
              score: sorted[0]?.score ?? { cp: 0, source: "stockfish" },
              topLines: sorted,
              bestMoveUci: bestMoveUci && bestMoveUci !== "(none)" ? bestMoveUci : sorted[0]?.pvUci?.[0] ?? null,
              source: "stockfish-wasm",
            });
          }
        }
      };
      worker.onerror = () => {
        finish({
          fen,
          depth: 0,
          score: { cp: 0, source: "estimate" },
          topLines: [],
          bestMoveUci: null,
          source: "worker-error",
        });
      };
      worker.postMessage("uci");
    } catch {
      finish({
        fen,
        depth: 0,
        score: { cp: 0, source: "estimate" },
        topLines: [],
        bestMoveUci: null,
        source: "worker-error",
      });
    }
  });
}

function readLocalMistakesFallback(args = {}) {
  if (typeof globalThis.localStorage === "undefined") {
    return { total: 0, items: [], source: "empty" };
  }
  try {
    const raw = globalThis.localStorage.getItem(LICHESS_SYNC_STORAGE_KEY);
    if (!raw) return { total: 0, items: [], source: "empty" };
    const parsed = JSON.parse(raw);
    const games = Array.isArray(parsed?.games) ? parsed.games : [];
    const limit = Math.max(1, Math.min(25, Number(args.limit) || 5));
    const items = [];
    for (const game of games) {
      const mistakes = Array.isArray(game?.mistakes) ? game.mistakes : [];
      for (const m of mistakes) {
        if (args.unsolvedOnly !== false && m?.solved === true) continue;
        if (args.category && m?.category !== args.category) continue;
        items.push(stripUnsolvedSpoilers(m));
      }
    }
    return {
      total: items.length,
      items: items.slice(0, limit),
      source: "local-cache",
    };
  } catch {
    return { total: 0, items: [], source: "empty" };
  }
}

async function fetchPublicProfileFallback(args = {}) {
  const platform = args.platform === "chesscom" ? "chesscom" : "lichess";
  const rawHandle = String(args.username || extractHandleFromQuery(args.query) || "").trim();
  const handle = rawHandle.replace(/^@/, "");
  if (!handle) {
    return {
      ok: false,
      platform,
      reason: "Provide a public username to scout (no account handle was specified).",
    };
  }
  const fetchFn = globalThis.fetch?.bind(globalThis);
  if (!fetchFn) {
    return { ok: false, platform, username: handle, reason: "Fetch API unavailable." };
  }

  if (platform === "chesscom") {
    const statsRes = await fetchFn(
      `https://api.chess.com/pub/player/${encodeURIComponent(handle.toLowerCase())}/stats`,
      { credentials: "omit" },
    );
    if (!statsRes.ok) {
      return { ok: false, platform, username: handle, reason: `HTTP ${statsRes.status}` };
    }
    const stats = await statsRes.json();
    return {
      ok: true,
      platform,
      username: handle,
      profileUrl: `https://www.chess.com/member/${encodeURIComponent(handle)}`,
      ratings: {
        rapid: stats?.chess_rapid?.last?.rating ?? null,
        blitz: stats?.chess_blitz?.last?.rating ?? null,
        bullet: stats?.chess_bullet?.last?.rating ?? null,
      },
    };
  }

  const res = await fetchFn(`https://lichess.org/api/user/${encodeURIComponent(handle)}`, {
    credentials: "omit",
  });
  if (!res.ok) {
    return { ok: false, platform, username: handle, reason: `HTTP ${res.status}` };
  }
  const data = await res.json();
  return {
    ok: true,
    platform,
    username: data?.username ?? handle,
    profileUrl: data?.url ?? `https://lichess.org/@/${encodeURIComponent(handle)}`,
    gamesPlayed: data?.count?.all ?? null,
    ratings: {
      classical: data?.perfs?.classical?.rating ?? null,
      rapid: data?.perfs?.rapid?.rating ?? null,
      blitz: data?.perfs?.blitz?.rating ?? null,
      bullet: data?.perfs?.bullet?.rating ?? null,
    },
  };
}

/**
 * Builds the 6 confirmation-aware, token-scrubbing Vyuham site action handlers.
 */
export function createSiteActions(adapters = {}) {
  return {
    async website_evaluate_fen(args = {}) {
      const fen = typeof args.fen === "string" ? args.fen.trim() : "";
      if (!fen) {
        return stripPrivateTokens({ ok: false, reason: "A valid FEN string is required." });
      }
      const depth = Number(args.depth) || 12;
      const topLines = Number(args.topLines) || 2;
      const out =
        typeof adapters.evaluateFen === "function"
          ? await adapters.evaluateFen({ fen, depth, topLines })
          : await runWorkerStockfish(fen, depth, topLines);
      return stripPrivateTokens(out);
    },

    async website_get_mistake_queue(args = {}) {
      const out =
        typeof adapters.getMistakeQueue === "function"
          ? await adapters.getMistakeQueue(args)
          : readLocalMistakesFallback(args);
      if (out && Array.isArray(out.items)) {
        return stripPrivateTokens({
          ...out,
          items: out.items.map((item) => stripUnsolvedSpoilers(item)),
        });
      }
      if (Array.isArray(out)) {
        return stripPrivateTokens({
          total: out.length,
          items: out.map((item) => stripUnsolvedSpoilers(item)),
        });
      }
      return stripPrivateTokens(out);
    },

    async website_get_repertoire_line(args = {}) {
      const out =
        typeof adapters.getRepertoireLine === "function"
          ? await adapters.getRepertoireLine(args)
          : { total: 0, nodes: [], note: "Open Repertoire Store to hydrate canonical lines." };
      return stripPrivateTokens(out);
    },

    async website_scout_profile(args = {}) {
      const out =
        typeof adapters.scoutProfile === "function"
          ? await adapters.scoutProfile(args)
          : await fetchPublicProfileFallback(args);
      return stripPrivateTokens(out);
    },

    async website_load_study_fen(args = {}) {
      const fen = typeof args.fen === "string" ? args.fen.trim() : "";
      const pgn = typeof args.pgn === "string" ? args.pgn.trim() : "";
      if (!fen && !pgn) {
        return stripPrivateTokens({ ok: false, reason: "Provide either 'fen' or 'pgn'." });
      }
      if (typeof adapters.loadStudyFen === "function") {
        return stripPrivateTokens(await adapters.loadStudyFen(args));
      }
      const handoffPgn = pgn || `[SetUp "1"]\n[FEN "${fen}"]\n\n*`;
      const payload = {
        pgn: handoffPgn,
        title: typeof args.title === "string" && args.title.trim() ? args.title.trim() : "Agent Position",
        orientation: args.orientation === "black" ? "black" : "white",
        source: "scratchpad",
      };
      if (typeof globalThis.sessionStorage !== "undefined") {
        globalThis.sessionStorage.setItem(STUDIO_HANDOFF_KEY, JSON.stringify(payload));
      }
      if (typeof globalThis.window !== "undefined") {
        globalThis.window.dispatchEvent(new CustomEvent(STUDIO_HANDOFF_EVENT));
      }
      return stripPrivateTokens({
        ok: true,
        staged: true,
        title: payload.title,
        orientation: payload.orientation,
        destination: "/studio",
      });
    },

    async website_record_drill_result(args = {}) {
      const accuracyPct = Number(args.accuracyPct);
      if (!Number.isFinite(accuracyPct) || accuracyPct < 0 || accuracyPct > 100) {
        return stripPrivateTokens({
          ok: false,
          reason: "accuracyPct must be a number between 0 and 100.",
        });
      }
      if (typeof adapters.recordDrillResult === "function") {
        return stripPrivateTokens(await adapters.recordDrillResult({ ...args, accuracyPct }));
      }
      return stripPrivateTokens({
        ok: false,
        recorded: false,
        reason: "Repertoire drill store adapter is not mounted yet on this page.",
      });
    },
  };
}

/**
 * Registers or refreshes the site actions on window.__VYUHUM_SITE_ACTIONS__.
 */
export function registerVyuhamSiteActions(adapters = {}) {
  const win = typeof globalThis.window !== "undefined" ? globalThis.window : null;
  const existingAdapters = win?.__VYUHUM_SITE_ACTIONS_ADAPTERS__ || {};
  const merged = { ...existingAdapters, ...adapters };
  const actions = createSiteActions(merged);
  if (win) {
    win.__VYUHUM_SITE_ACTIONS_ADAPTERS__ = merged;
    win.__VYUHUM_SITE_ACTIONS__ = actions;
  }
  return actions;
}

if (typeof globalThis.window !== "undefined") {
  registerVyuhamSiteActions();
}
