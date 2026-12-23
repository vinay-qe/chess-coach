"use client";

import { Chess, DEFAULT_POSITION } from "chess.js";
import { StockfishWorkerEngine } from "@/lib/chess/stockfishWorker";
import {
  getMistakeQueue,
  loadOpeningMastery,
  setStudioHandoff,
} from "@/lib/training/hub";
import { recordOpeningDrillReview } from "@/lib/training/openingsStore";

const PRIVATE_KEY_RE =
  /^(byok_api_key|api_key|apikey|authorization|supabase_token|access_token|refresh_token|lichess_token|cookie|jwt|secret|session_token)$/i;
const JWT_LITERAL_RE = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
const LICHESS_TOKEN_RE = /\blip_[A-Za-z0-9_-]{8,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const OTARI_OR_KEY_RE = /\b(?:otk|sk|sk-or)-[A-Za-z0-9_-]{8,}\b/gi;

export interface VyuhamSiteActionMap {
  website_evaluate_fen: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  website_get_mistake_queue: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  website_get_repertoire_line: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  website_scout_profile: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  website_load_study_fen: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  website_record_drill_result: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

declare global {
  interface Window {
    __VYUHUM_SITE_ACTIONS__?: VyuhamSiteActionMap;
    __VYUHUM_SITE_ACTIONS_ADAPTERS__?: Record<string, unknown>;
  }
}

export function stripPrivateTokens<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value === "string") {
    return value
      .replace(JWT_LITERAL_RE, "[REDACTED_JWT]")
      .replace(LICHESS_TOKEN_RE, "[REDACTED_TOKEN]")
      .replace(BEARER_RE, "Bearer [REDACTED]")
      .replace(OTARI_OR_KEY_RE, "[REDACTED_KEY]") as T;
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (seen.has(value as object)) {
    return undefined as T;
  }
  seen.add(value as object);
  if (Array.isArray(value)) {
    return value
      .map((item) => stripPrivateTokens(item, seen))
      .filter((item) => item !== undefined) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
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
  return out as T;
}

function extractHandleFromQuery(query: unknown): string {
  const text = typeof query === "string" ? query.trim() : "";
  const atMatch = text.match(/@([A-Za-z0-9_-]{2,32})/);
  if (atMatch) return atMatch[1];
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
  const tokens = text.split(/\s+/).filter(Boolean);
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const raw = tokens[i].replace(/[^A-Za-z0-9_-]/g, "");
    if (raw.length >= 3 && !stop.has(raw.toLowerCase())) {
      return raw;
    }
  }
  return "";
}

function validateFen(rawFen: unknown): string {
  const candidate = typeof rawFen === "string" && rawFen.trim() ? rawFen.trim() : DEFAULT_POSITION;
  const chess = new Chess();
  chess.load(candidate);
  return chess.fen();
}

let sharedEngine: StockfishWorkerEngine | null = null;

function getSharedEngine(): StockfishWorkerEngine {
  if (!sharedEngine) {
    sharedEngine = new StockfishWorkerEngine({ topLines: 2 });
  }
  return sharedEngine;
}

/**
 * Mounts all 6 live Vyuham Chess client coaching tools onto window.__VYUHUM_SITE_ACTIONS__.
 */
export function mountVyuhamSiteActionsBridge(options?: {
  onNavigate?: (href: string) => void;
}): VyuhamSiteActionMap {
  const actions: VyuhamSiteActionMap = {
    async website_evaluate_fen(args = {}) {
      let validFen: string;
      try {
        validFen = validateFen(args.fen);
      } catch {
        return stripPrivateTokens({ ok: false, reason: "Invalid FEN position supplied." });
      }
      const depth = Math.max(4, Math.min(18, Number(args.depth) || 12));
      try {
        const res = await getSharedEngine().evaluateOnce(validFen, depth);
        return stripPrivateTokens({
          ok: true,
          fen: res.fen,
          depth: res.depth,
          score: res.score,
          bestMoveUci: res.bestMoveUci ?? null,
          topLines: res.lines.map((line) => ({
            rank: line.rank,
            depth: line.depth,
            score: line.score,
            pvSan: line.pvSan,
            pvUci: line.pvUci,
          })),
          source: "stockfish-19-wasm",
        });
      } catch (err) {
        return stripPrivateTokens({
          ok: false,
          fen: validFen,
          reason: err instanceof Error ? err.message : "Stockfish evaluation failed.",
        });
      }
    },

    async website_get_mistake_queue(args = {}) {
      const limit = Math.max(1, Math.min(25, Number(args.limit) || 5));
      const unsolvedOnly = args.unsolvedOnly !== false;
      const category = typeof args.category === "string" ? args.category : undefined;
      const queue = getMistakeQueue();
      const filtered = queue.filter((m) => {
        if (unsolvedOnly && m.solved) return false;
        if (category && m.tacticalMotif !== category && m.severity !== category) return false;
        return true;
      });
      return stripPrivateTokens({
        ok: true,
        total: filtered.length,
        spoilerProtected: true,
        items: filtered.slice(0, limit).map((m) => ({
          id: m.id,
          severity: m.severity,
          category: m.tacticalMotif ?? m.severity,
          cognitiveCause: m.cognitiveCause ?? null,
          eco: m.eco,
          openingName: m.opening,
          sideToMove: m.sideToMove,
          playedMove: m.playedSan,
          evalBeforeAfter: m.evalBeforeAfter,
          solved: m.solved,
          fen: m.fen,
          // Spoiler guard: bestSan & acceptedUci are intentionally omitted until user solves or clicks Show Solution.
        })),
      });
    },

    async website_get_repertoire_line(args = {}) {
      const eco = typeof args.eco === "string" ? args.eco.trim().toUpperCase() : "";
      const color = args.color === "white" || args.color === "black" ? args.color : null;
      const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      const allNodes = loadOpeningMastery();
      const filtered = allNodes.filter((node) => {
        if (eco && node.eco.toUpperCase() !== eco) return false;
        if (color && node.color !== color) return false;
        if (query) {
          const hay = `${node.eco} ${node.name} ${node.color}`.toLowerCase();
          const words = query.split(/\s+/).filter((w) => w.length >= 3 && !["check", "show", "my", "the", "gate", "status", "repertoire", "line", "opening"].includes(w));
          if (words.length > 0 && !words.some((w) => hay.includes(w))) {
            return false;
          }
        }
        return true;
      });
      const sourceNodes = filtered.length > 0 ? filtered : allNodes;
      return stripPrivateTokens({
        ok: true,
        total: allNodes.length,
        matched: filtered.length,
        dueCount: allNodes.filter((n) => n.isDue).length,
        nodes: sourceNodes.slice(0, 6).map((n) => ({
          id: n.id,
          eco: n.eco,
          name: n.name,
          color: n.color,
          gate: n.gate,
          masteryPct: n.masteryPct,
          isDue: n.isDue,
          keyLinePgn: n.keyLinePgn,
          verifiedCleanGames: n.verifiedCleanGames ?? 0,
        })),
      });
    },

    async website_scout_profile(args = {}) {
      const platform = args.platform === "chesscom" ? "chesscom" : "lichess";
      const handle = String(args.username ?? extractHandleFromQuery(args.query) ?? "")
        .trim()
        .replace(/^@/, "");
      if (!handle) {
        return stripPrivateTokens({
          ok: false,
          platform,
          reason: "Enter a public Lichess or Chess.com username to scout.",
        });
      }
      try {
        if (platform === "chesscom") {
          const statsRes = await fetch(
            `https://api.chess.com/pub/player/${encodeURIComponent(handle.toLowerCase())}/stats`,
            { credentials: "omit" },
          );
          if (!statsRes.ok) {
            return stripPrivateTokens({
              ok: false,
              platform,
              username: handle,
              reason: `Chess.com returned HTTP ${statsRes.status}`,
            });
          }
          const stats = (await statsRes.json()) as {
            chess_rapid?: { last?: { rating?: number } };
            chess_blitz?: { last?: { rating?: number } };
            chess_bullet?: { last?: { rating?: number } };
          };
          return stripPrivateTokens({
            ok: true,
            platform,
            username: handle,
            profileUrl: `https://www.chess.com/member/${encodeURIComponent(handle)}`,
            ratings: {
              rapid: stats.chess_rapid?.last?.rating ?? null,
              blitz: stats.chess_blitz?.last?.rating ?? null,
              bullet: stats.chess_bullet?.last?.rating ?? null,
            },
          });
        }

        const res = await fetch(
          `https://lichess.org/api/user/${encodeURIComponent(handle)}`,
          { credentials: "omit" },
        );
        if (!res.ok) {
          return stripPrivateTokens({
            ok: false,
            platform,
            username: handle,
            reason: `Lichess returned HTTP ${res.status}`,
          });
        }
        const data = (await res.json()) as {
          username?: string;
          url?: string;
          count?: { all?: number };
          perfs?: Record<string, { rating?: number; games?: number }>;
        };
        return stripPrivateTokens({
          ok: true,
          platform,
          username: data.username ?? handle,
          profileUrl: data.url ?? `https://lichess.org/@/${encodeURIComponent(handle)}`,
          gamesPlayed: data.count?.all ?? null,
          ratings: {
            classical: data.perfs?.classical?.rating ?? null,
            rapid: data.perfs?.rapid?.rating ?? null,
            blitz: data.perfs?.blitz?.rating ?? null,
            bullet: data.perfs?.bullet?.rating ?? null,
          },
        });
      } catch (err) {
        return stripPrivateTokens({
          ok: false,
          platform,
          username: handle,
          reason: err instanceof Error ? err.message : "Public profile lookup failed.",
        });
      }
    },

    async website_load_study_fen(args = {}) {
      const rawFen = typeof args.fen === "string" ? args.fen.trim() : "";
      const rawPgn = typeof args.pgn === "string" ? args.pgn.trim() : "";
      if (!rawFen && !rawPgn) {
        return stripPrivateTokens({ ok: false, reason: "Provide a valid FEN or PGN." });
      }
      let pgn = rawPgn;
      if (!pgn) {
        try {
          const valid = validateFen(rawFen);
          pgn = `[SetUp "1"]\n[FEN "${valid}"]\n\n*`;
        } catch {
          return stripPrivateTokens({ ok: false, reason: "Invalid FEN position supplied." });
        }
      }
      const title =
        typeof args.title === "string" && args.title.trim()
          ? args.title.trim()
          : "Agent Study Position";
      const orientation = args.orientation === "black" ? "black" : "white";
      setStudioHandoff({
        pgn,
        title,
        orientation,
        source: "scratchpad",
      });
      if (options?.onNavigate) {
        options.onNavigate("/studio");
      }
      return stripPrivateTokens({
        ok: true,
        staged: true,
        title,
        orientation,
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
      const allNodes = loadOpeningMastery();
      const targetId = typeof args.nodeId === "string" ? args.nodeId.trim() : "";
      const targetNode =
        allNodes.find((n) => n.id === targetId) ??
        (typeof args.eco === "string"
          ? allNodes.find((n) => n.eco.toUpperCase() === args.eco?.toString().toUpperCase())
          : undefined);
      if (!targetNode) {
        return stripPrivateTokens({
          ok: false,
          recorded: false,
          reason: "No matching canonical repertoire node found to record this drill.",
        });
      }
      const avgResponseMs =
        typeof args.avgResponseMs === "number" && Number.isFinite(args.avgResponseMs)
          ? args.avgResponseMs
          : null;
      const result = await recordOpeningDrillReview({
        node: targetNode,
        accuracyPct,
        avgResponseMs,
      });
      return stripPrivateTokens({
        ok: true,
        recorded: true,
        nodeId: targetNode.id,
        eco: targetNode.eco,
        openingName: targetNode.name,
        accuracyPct,
        nextIntervalDays: result.outcome.next.intervalDays,
        easeFactor: result.outcome.next.easeFactor,
        dueAt: result.outcome.next.dueAt,
        syncedToCloud: result.syncedToCloud,
      });
    },
  };

  if (typeof window !== "undefined") {
    window.__VYUHUM_SITE_ACTIONS__ = actions;
    window.__VYUHUM_SITE_ACTIONS_ADAPTERS__ = {
      evaluateFen: actions.website_evaluate_fen,
      getMistakeQueue: actions.website_get_mistake_queue,
      getRepertoireLine: actions.website_get_repertoire_line,
      scoutProfile: actions.website_scout_profile,
      loadStudyFen: actions.website_load_study_fen,
      recordDrillResult: actions.website_record_drill_result,
    };
  }
  return actions;
}
