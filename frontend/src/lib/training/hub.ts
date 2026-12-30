import { Chess, DEFAULT_POSITION } from "chess.js";
import { ApiError, apiFetch } from "@/lib/api/client";
import {
  isBlankStudyChapter,
  loadStoredStudies,
  persistStoredStudies,
  type ImportedStudyData,
  type LichessUserStudiesResponse,
  type StoredStudy,
} from "@/lib/chess/studies";
import { loadSavedWorkbenchGames } from "@/lib/chess/workbench";
import type { BotSessionSummary } from "@/lib/chess/maiaSparring";
import {
  computeSm2Review,
  isNodeDue,
  normalizeSm2State,
  type Sm2State,
} from "@/lib/training/sm2";
import {
  buildCanonicalRepertoireAndEvaluateGames,
  isPlayedGameStudyChapter,
  type CanonicalEvaluationResult,
  type CanonicalRepertoireSource,
  type MasterMainlineCacheEntry,
  type RawGameForRepertoireCheck,
} from "@/lib/training/canonicalRepertoire";
import {
  MAX_CONFIGURED_OPENINGS,
  computeProgressiveGateState,
  getOpeningFamilyKey,
  selectActiveRepertoireNodes,
  slicePgnToGatePlies,
  type DeviationImpactReason,
  type ProgressiveGateState,
} from "@/lib/training/repertoireGate";
import {
  isSupportedFederation,
  type OtbFederation,
} from "@/lib/training/federation";
import {
  computeBlunderRateSummary,
  type BlunderRateSummary,
} from "./blunderRate";
export { computeBlunderRateSummary, type BlunderRateSummary };
import { clearAllOfflineDbStores } from "@/lib/storage/offlineDb";
import {
  getLastActiveUserId,
  purgeLegacyUserVaults,
  restoreUserLocalStateFromVault,
  setLastActiveUserId,
  snapshotUserLocalStateWithKeys,
  switchSessionOwnerWithKeys,
} from "@/lib/training/userVault";

export { getLastActiveUserId, setLastActiveUserId };
export type { OtbFederation };

export interface PerfStat {
  games: number;
  rating: number | null;
  prog: number;
  prov: boolean;
}

export interface SyncedLichessGame {
  id: string;
  url: string;
  speed: string;
  rated: boolean;
  status: string;
  user_color: "white" | "black";
  result_for_user: "win" | "loss" | "draw";
  user_rating?: number | null;
  opponent_name: string;
  opponent_rating?: number | null;
  eco?: string | null;
  opening_name?: string | null;
  created_at: number;
  pgn?: string | null;
  inaccuracies?: number | null;
  mistakes?: number | null;
  blunders?: number | null;
  acpl?: number | null;
}

export interface OpeningAggregate {
  eco: string;
  name: string;
  color: "white" | "black";
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
}

export interface LichessSyncPayload {
  username: string;
  profile_url: string;
  total_games: number;
  wins: number;
  losses: number;
  draws: number;
  rapid: PerfStat;
  classical: PerfStat;
  blitz: PerfStat;
  puzzle: PerfStat;
  internal_tpr: number | null;
  blunder_rate_per_game: number | null;
  recent_games: SyncedLichessGame[];
  top_openings: OpeningAggregate[];
  synced_at: string;
}

export interface OtbFederationEntry {
  playerId?: string;
  playerName?: string;
  rating: number | null;
  targetRating: number | null;
}

export interface OtbRatingConfig {
  federation: OtbFederation;
  countryCode?: string;
  membershipActive?: boolean;
  playerId?: string;
  playerName?: string;
  rating: number | null;
  targetRating: number | null;
  byFederation?: Partial<Record<OtbFederation, OtbFederationEntry>>;
}

export interface MistakePuzzleItem {
  id: string;
  sourceGame: string;
  sourceType: "study" | "online";
  /** For online games: time-control speed (e.g. "rapid"). For studies: study name. */
  sourceDetail?: string;
  opening: string;
  eco: string;
  severity: "blunder" | "mistake" | "inaccuracy";
  sideToMove: "white" | "black";
  fen: string;
  playedSan: string;
  playedUci: string;
  bestSan: string;
  acceptedUci: string[];
  /** Optional full multi-ply principal variation in UCI (alternating player/opponent moves). */
  solutionUci?: string[];
  coachExplanation: string;
  evalBeforeAfter: string;
  solved: boolean;
  /** Optional motif tag such as "opening_deviation" */
  tacticalMotif?: string;
  /** Optional cognitive failure cause such as "Hope Chess" | "Passive Drift" */
  cognitiveCause?: string;
  /** Impact-Gated Deviation Filter metadata (Stockfish Top Lines) */
  cpLoss?: number | null;
  tacticalRefutation?: boolean;
  engineVerified?: boolean;
  impactReason?: DeviationImpactReason | string;
  topLinesSan?: string[];
  /** Timestamp & clock metadata for Blunder DNA windowing and pace calibration */
  playedAt?: number | null;
  hasClockData?: boolean;
  clockRemainingSec?: number | null;
}

export interface CachedDeviationEval {
  cpLoss: number | null;
  tacticalRefutation: boolean;
  flagged: boolean;
  reason: DeviationImpactReason;
  severity: "inaccuracy" | "mistake" | "blunder";
  bestMoveUci?: string;
  topLinesSan?: string[];
  evaluatedAt: string;
}

export const SMART_MEMORY_REVIEW_TOOLTIP =
  "Schedules each opening line right before you would forget it—easy moves wait longer, tricky moves return sooner.";

export function getOpeningStageMeta(gate: number): {
  label: string;
  tooltip: string;
} {
  if (gate <= 0) {
    return {
      label: "Chess Fundamentals",
      tooltip:
        "Core rules, opening principles, and essential tactical patterns.",
    };
  }
  if (gate === 1) {
    return {
      label: "Gate 1 · Mainline (1–10)",
      tooltip:
        "Master plies 1–10 at ≥85% Tournament Gold to unlock Gate 2 Key Variations.",
    };
  }
  if (gate === 2) {
    return {
      label: "Gate 2 · Variations (11–16)",
      tooltip:
        "Key responses and middlegame transitions (plies 11–16). Hit ≥85% Gold to unlock Gate 3+.",
    };
  }
  return {
    label: "Gate 3+ · Deep Theory",
    tooltip:
      "Deep theoretical lines (plies 17+) unlocked after achieving Tournament Gold on Gate 2.",
  };
}

export type OpeningSourceKind =
  | "study"
  | "master_mainline"
  | "warmup"
  | "online"
  | "otb";

export interface OpeningMasteryNode {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  gate: 1 | 2 | 3;
  gateTitle: string;
  masteryPct: number;
  drilledCount: number;
  correctCount: number;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  dueAt: string;
  lastDrilledAt: string | null;
  lastAccuracyPct: number;
  lastResponseMs: number | null;
  updatedAt: string;
  isDue: boolean;
  sourceGames: number;
  locked: boolean;
  unlockRequirement?: string;
  keyLinePgn: string;
  /** Full canonical PGN line up to 24 plies so unlocked Gate 2 / Gate 3+ can switch depth seamlessly */
  fullLinePgn?: string;
  totalPlies?: number;
  gateProgress?: ProgressiveGateState;
  familyKey?: string;
  isConfiguredFocus?: boolean;
  studyId?: string;
  isWarmupSaved?: boolean;
  sourceKind?: OpeningSourceKind;
  sourceKinds?: OpeningSourceKind[];
  onlineSpeeds?: string[];
  /** Explicit canonical provenance: Lichess Study, Master Mainline, or Saved Warm-Up */
  canonicalSource?: CanonicalRepertoireSource;
  /** Number of OTB/Online games where the player executed the full canonical branch cleanly */
  verifiedCleanGames?: number;
  verifiedOtbGames?: number;
  verifiedOnlineGames?: number;
  /** 1-indexed ply -> Study { ... } annotation on the canonical move */
  stepComments?: Record<number, string>;
  /** 1-indexed ply -> NAG glyph (!, !!, !?, etc.) on the canonical move */
  stepNags?: Record<number, string>;
  /** 1-indexed ply -> { playedUci: Study warning comment } for anti-pattern deviations */
  deviationWarnings?: Record<number, Record<string, string>>;
}

export interface SavedWarmupLine {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  keyLinePgn: string;
  savedAt: string;
}

const SYNC_KEY = "aichess_lichess_sync_v2";
const OTB_KEY = "aichess_otb_rating_v2";
const SOLVED_MISTAKES_KEY = "aichess_solved_mistakes_v2";
const OPENING_PROGRESS_KEY = "aichess_opening_progress_v2";
const SAVED_WARMUP_LINES_KEY = "vyuham_saved_warmups_v1";
const EXPLORER_MAINLINE_CACHE_KEY = "vyuham_explorer_mainlines_v1";
const CONFIGURED_OPENINGS_KEY = "vyuham_configured_openings_v1";
const DEVIATION_EVAL_CACHE_KEY = "vyuham_deviation_eval_cache_v1";
const STUDIO_HANDOFF_KEY = "aichess_studio_handoff_v2";
const SYNC_STATUS_KEY = "aichess_sync_status_v1";
const WASM_EXTRACTED_MISTAKES_KEY = "vyuham_wasm_extracted_mistakes_v1";

export const SYNC_EVENT = "aichess:sync-updated";
export const SYNC_STATUS_EVENT = "aichess:sync-status-updated";
export const MISTAKES_EVENT = "aichess:mistakes-updated";
export const OPENINGS_EVENT = "aichess:openings-updated";
export const SESSION_USER_CHANGED_EVENT = "vyuham:session-user-changed";

export interface SyncHealthState {
  status: "ok" | "error" | "offline";
  message?: string | null;
  updatedAt: string;
  lastSyncedAt?: string | null;
}

export function loadSyncHealth(): SyncHealthState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_STATUS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncHealthState> | null;
    if (
      !parsed ||
      (parsed.status !== "ok" &&
        parsed.status !== "error" &&
        parsed.status !== "offline")
    ) {
      return null;
    }
    return {
      status: parsed.status,
      message: typeof parsed.message === "string" ? parsed.message : null,
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : new Date().toISOString(),
      lastSyncedAt:
        typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : null,
    };
  } catch {
    return null;
  }
}

export function saveSyncHealth(next: SyncHealthState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SYNC_STATUS_KEY, JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent(SYNC_STATUS_EVENT, { detail: next }),
    );
  } catch {
    // ignore storage quota
  }
}

export function loadConfiguredOpeningKeys(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CONFIGURED_OPENINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string").slice(0, MAX_CONFIGURED_OPENINGS)
      : [];
  } catch {
    return [];
  }
}

export function saveConfiguredOpeningKeys(keys: string[]): string[] {
  const unique = Array.from(
    new Set(keys.map((k) => k.trim()).filter(Boolean)),
  ).slice(0, MAX_CONFIGURED_OPENINGS);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        CONFIGURED_OPENINGS_KEY,
        JSON.stringify(unique),
      );
      window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    } catch {
      // ignore storage quota
    }
  }
  return unique;
}

export function loadDeviationEvalCache(): Record<string, CachedDeviationEval> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DEVIATION_EVAL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, CachedDeviationEval>)
      : {};
  } catch {
    return {};
  }
}

export function saveDeviationEvalVerdict(
  id: string,
  verdict: Omit<CachedDeviationEval, "evaluatedAt">,
): void {
  if (typeof window === "undefined") return;
  try {
    const map = loadDeviationEvalCache();
    map[id] = {
      ...verdict,
      evaluatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(DEVIATION_EVAL_CACHE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
  } catch {
    // ignore storage quota
  }
}

export function loadExplorerMainlinesCache(): Record<
  string,
  MasterMainlineCacheEntry
> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(EXPLORER_MAINLINE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, MasterMainlineCacheEntry>)
      : {};
  } catch {
    return {};
  }
}

export function saveExplorerMainlineCacheEntry(
  entry: MasterMainlineCacheEntry,
): void {
  if (typeof window === "undefined") return;
  try {
    const map = loadExplorerMainlinesCache();
    map[`${entry.eco.toUpperCase()}::${entry.color}`] = entry;
    window.localStorage.setItem(
      EXPLORER_MAINLINE_CACHE_KEY,
      JSON.stringify(map),
    );
  } catch {
    // ignore storage quota
  }
}

export function loadCachedLichessSync(): LichessSyncPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_KEY);
    return raw ? (JSON.parse(raw) as LichessSyncPayload) : null;
  } catch {
    return null;
  }
}

export function clearCachedLichessSync(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SYNC_KEY);
}

const LICHESS_COOLDOWN_KEY = "aichess_lichess_cooldown_until_v1";
const LICHESS_PUBLIC_BASE = "https://lichess.org";
let inFlightLichessSync: Promise<LichessSyncPayload> | null = null;

export function getLichessCooldownRemainingSec(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(LICHESS_COOLDOWN_KEY);
    if (!raw) return 0;
    const untilMs = Number.parseInt(raw, 10);
    if (!Number.isFinite(untilMs)) return 0;
    return Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
  } catch {
    return 0;
  }
}

export function setLichessCooldownSec(seconds: number): void {
  if (typeof window === "undefined") return;
  try {
    const clamped = Math.max(30, Math.min(300, Math.round(seconds)));
    window.localStorage.setItem(
      LICHESS_COOLDOWN_KEY,
      String(Date.now() + clamped * 1000),
    );
  } catch {
    // ignore storage quota
  }
}

export function clearLichessCooldown(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LICHESS_COOLDOWN_KEY);
  } catch {
    // ignore
  }
}

function isRateLimitError(err: unknown): boolean {
  if (err instanceof ApiError && err.status === 429) return true;
  if (err instanceof Error && /\b429\b|rate[- ]limit/i.test(err.message)) {
    return true;
  }
  return false;
}

function computeBrowserTpr(
  games: SyncedLichessGame[],
  fallbackRating: number | null,
): number | null {
  const oppRatings: number[] = [];
  let score = 0;
  for (const g of games) {
    if (g.opponent_rating && g.opponent_rating >= 800) {
      oppRatings.push(g.opponent_rating);
      if (g.result_for_user === "win") score += 1;
      else if (g.result_for_user === "draw") score += 0.5;
    }
  }
  if (oppRatings.length === 0) return fallbackRating;
  const avgOpp = oppRatings.reduce((a, b) => a + b, 0) / oppRatings.length;
  const pct = Math.max(0.08, Math.min(0.92, score / oppRatings.length));
  const dp = -400 * Math.log10(1 / pct - 1);
  return Math.round(avgOpp + dp);
}

/**
 * Direct browser-IP fallback using Lichess's public CORS-enabled API.
 * Keeps sync working when the backend's shared cloud IP hits Lichess HTTP 429.
 */
async function fetchLichessDirectFromBrowser(
  username: string,
  maxGames = 15,
): Promise<Omit<LichessSyncPayload, "synced_at">> {
  const enc = encodeURIComponent(username);
  const userResp = await fetch(`${LICHESS_PUBLIC_BASE}/api/user/${enc}`, {
    headers: { Accept: "application/json" },
  });
  if (userResp.status === 404) {
    throw new Error(`Lichess user '${username}' not found.`);
  }
  if (userResp.status === 429) {
    const retryHdr = userResp.headers.get("Retry-After");
    const parsed = retryHdr ? Number.parseInt(retryHdr, 10) : NaN;
    const waitSec = Number.isFinite(parsed) && parsed > 0 ? parsed : 90;
    setLichessCooldownSec(waitSec);
    throw new Error(
      `Lichess rate limit reached — paused for ${waitSec}s (using cached data).`,
    );
  }
  if (!userResp.ok) {
    throw new Error(`Lichess profile API returned HTTP ${userResp.status}.`);
  }

  const profile = (await userResp.json()) as {
    username?: string;
    url?: string;
    count?: { all?: number; win?: number; loss?: number; draw?: number };
    perfs?: Record<string, { games?: number; rating?: number; prog?: number; prov?: boolean }>;
  };
  const extractPerf = (key: string): PerfStat => {
    const raw = profile.perfs?.[key] ?? {};
    return {
      games: Number(raw.games ?? 0),
      rating: typeof raw.rating === "number" ? raw.rating : null,
      prog: Number(raw.prog ?? 0),
      prov: Boolean(raw.prov),
    };
  };

  const canonical = profile.username || username;
  const rapid = extractPerf("rapid");
  const classical = extractPerf("classical");
  const blitz = extractPerf("blitz");
  const puzzle = extractPerf("puzzle");

  const recentGames: SyncedLichessGame[] = [];
  const openingBuckets = new Map<
    string,
    { eco: string; name: string; color: "white" | "black"; games: number; wins: number; draws: number; losses: number }
  >();
  let analyzedCount = 0;
  let totalBlunders = 0;

  try {
    const gamesResp = await fetch(
      `${LICHESS_PUBLIC_BASE}/api/games/user/${encodeURIComponent(canonical)}?max=${maxGames}&pgnInJson=true&opening=true&evals=true&literate=true`,
      { headers: { Accept: "application/x-ndjson" } },
    );
    if (gamesResp.status === 429) {
      setLichessCooldownSec(90);
    } else if (gamesResp.ok) {
      const text = await gamesResp.text();
      const lowerTarget = canonical.toLowerCase();
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const g = JSON.parse(trimmed) as {
            id?: string;
            speed?: string;
            rated?: boolean;
            status?: string;
            winner?: string;
            createdAt?: number;
            pgn?: string;
            opening?: { eco?: string; name?: string };
            players?: {
              white?: {
                user?: { name?: string };
                aiLevel?: number;
                rating?: number;
                analysis?: { inaccuracy?: number; mistake?: number; blunder?: number; acpl?: number };
              };
              black?: {
                user?: { name?: string };
                aiLevel?: number;
                rating?: number;
                analysis?: { inaccuracy?: number; mistake?: number; blunder?: number; acpl?: number };
              };
            };
          };
          if (!g.id) continue;
          const wInfo = g.players?.white ?? {};
          const bInfo = g.players?.black ?? {};
          const wName =
            wInfo.user?.name ??
            (wInfo.aiLevel ? `Stockfish Lv.${wInfo.aiLevel}` : "Anonymous");
          const bName =
            bInfo.user?.name ??
            (bInfo.aiLevel ? `Stockfish Lv.${bInfo.aiLevel}` : "Anonymous");
          const isWhite = wName.toLowerCase() === lowerTarget;
          const userColor: "white" | "black" = isWhite ? "white" : "black";
          const mine = isWhite ? wInfo : bInfo;
          const opp = isWhite ? bInfo : wInfo;
          const oppName = isWhite ? bName : wName;
          const resultForUser: "win" | "loss" | "draw" =
            !g.winner
              ? "draw"
              : g.winner === userColor
                ? "win"
                : "loss";
          const analysis = mine.analysis ?? {};
          if (typeof analysis.blunder === "number") {
            analyzedCount += 1;
            totalBlunders += analysis.blunder;
          }
          const eco = g.opening?.eco;
          const opName = g.opening?.name;
          if (eco && opName) {
            const key = `${eco}::${opName}::${userColor}`;
            const cur = openingBuckets.get(key) ?? {
              eco,
              name: opName,
              color: userColor,
              games: 0,
              wins: 0,
              draws: 0,
              losses: 0,
            };
            cur.games += 1;
            if (resultForUser === "win") cur.wins += 1;
            else if (resultForUser === "draw") cur.draws += 1;
            else cur.losses += 1;
            openingBuckets.set(key, cur);
          }
          recentGames.push({
            id: g.id,
            url: `${LICHESS_PUBLIC_BASE}/${g.id}`,
            speed: g.speed || "rapid",
            rated: Boolean(g.rated),
            status: g.status || "finished",
            user_color: userColor,
            result_for_user: resultForUser,
            user_rating: mine.rating ?? null,
            opponent_name: oppName,
            opponent_rating: opp.rating ?? null,
            eco: eco ?? null,
            opening_name: opName ?? null,
            created_at: Number(g.createdAt ?? 0),
            pgn: g.pgn ?? null,
            inaccuracies: analysis.inaccuracy ?? null,
            mistakes: analysis.mistake ?? null,
            blunders: analysis.blunder ?? null,
            acpl: analysis.acpl ?? null,
          });
        } catch {
          // skip malformed ndjson line
        }
      }
    }
  } catch {
    // Profile still succeeded; games fetch is best-effort
  }

  const topOpenings: OpeningAggregate[] = Array.from(openingBuckets.values())
    .sort((a, b) => b.games - a.games)
    .slice(0, 6)
    .map((b) => ({
      eco: b.eco,
      name: b.name,
      color: b.color,
      games: b.games,
      wins: b.wins,
      draws: b.draws,
      losses: b.losses,
      win_rate: Math.round(((b.wins + 0.5 * b.draws) / Math.max(1, b.games)) * 100),
    }));

  const primaryRating = rapid.rating ?? classical.rating ?? blitz.rating;
  return {
    username: canonical,
    profile_url: profile.url || `${LICHESS_PUBLIC_BASE}/@/${canonical}`,
    total_games: Number(profile.count?.all ?? 0),
    wins: Number(profile.count?.win ?? 0),
    losses: Number(profile.count?.loss ?? 0),
    draws: Number(profile.count?.draw ?? 0),
    rapid,
    classical,
    blitz,
    puzzle,
    internal_tpr: computeBrowserTpr(recentGames, primaryRating),
    blunder_rate_per_game:
      analyzedCount > 0 ? Math.round((totalBlunders / analyzedCount) * 100) / 100 : null,
    recent_games: recentGames,
    top_openings: topOpenings,
  };
}

/**
 * Syncs a user's live Lichess profile & recent games with deduplication, 429 cooldown,
 * and automatic browser-IP fallback when the shared backend egress IP is rate-limited.
 */
export async function runLiveLichessSync(
  username: string,
  options?: { force?: boolean },
): Promise<LichessSyncPayload> {
  const clean = username.trim();
  if (!clean) {
    throw new Error("Configure your Lichess username first.");
  }

  const remaining = getLichessCooldownRemainingSec();
  if (remaining > 0) {
    const cached = loadCachedLichessSync();
    if (
      !options?.force &&
      cached &&
      cached.username.toLowerCase() === clean.toLowerCase()
    ) {
      return cached;
    }
    throw new Error(
      `Lichess rate limit active — retry in ${remaining}s (using cached data).`,
    );
  }

  if (inFlightLichessSync) {
    return inFlightLichessSync;
  }

  inFlightLichessSync = (async () => {
    let res: Omit<LichessSyncPayload, "synced_at">;
    try {
      res = await apiFetch<Omit<LichessSyncPayload, "synced_at">>(
        `/lichess/sync/${encodeURIComponent(clean)}?max_games=15`,
      );
    } catch (err) {
      if (isRateLimitError(err)) {
        res = await fetchLichessDirectFromBrowser(clean, 15);
      } else {
        throw err;
      }
    }

    clearLichessCooldown();
    const payload: LichessSyncPayload = {
      ...res,
      synced_at: new Date().toISOString(),
    };

    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(SYNC_KEY, JSON.stringify(payload));
      } catch {
        // ignore storage quota
      }
    }

    // Only auto-fetch 1 public study on first-time empty setup to avoid bursting Lichess API limits.
    if (loadStoredStudies().length === 0) {
      try {
        const studyList = await apiFetch<LichessUserStudiesResponse>(
          `/studies/lichess/user/${encodeURIComponent(clean)}`,
        );
        const first = studyList.studies[0];
        if (first) {
          const imported = await apiFetch<ImportedStudyData>(
            "/studies/lichess/fetch",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                study_id_or_url: first.id,
                relation: "own",
              }),
            },
          );
          const nonBlankChapters = imported.chapters.filter(
            (ch) => !isBlankStudyChapter(ch),
          );
          if (nonBlankChapters.length > 0) {
            const autoStudy: StoredStudy = {
              ...imported,
              chapters: nonBlankChapters,
              local_id: imported.lichess_study_id || first.id,
              imported_at: new Date().toISOString(),
            };
            persistStoredStudies([autoStudy]);
            snapshotUserLocalState();
            void import("@/lib/training/cloudSync")
              .then(({ persistStudyToCloud }) => persistStudyToCloud(autoStudy))
              .catch(() => {});
          }
        }
      } catch {
        // Study auto-fetch is best-effort
      }
    }

    if (typeof window !== "undefined") {
      saveSyncHealth({ status: "ok", updatedAt: payload.synced_at });
      window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: payload }));
      window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
      window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    }
    return payload;
  })().finally(() => {
    inFlightLichessSync = null;
  });

  return inFlightLichessSync;
}

export function loadOtbConfig(): OtbRatingConfig {
  if (typeof window === "undefined") {
    return { federation: "FIDE", rating: null, targetRating: null };
  }
  try {
    const raw = window.localStorage.getItem(OTB_KEY);
    if (!raw) return { federation: "FIDE", rating: null, targetRating: null };
    const parsed = JSON.parse(raw) as Partial<OtbRatingConfig> | null;
    if (!parsed || typeof parsed !== "object") {
      return { federation: "FIDE", rating: null, targetRating: null };
    }
    const fed: OtbFederation = isSupportedFederation(parsed.federation)
      ? parsed.federation
      : "FIDE";
    return {
      ...parsed,
      federation: fed,
      rating: typeof parsed.rating === "number" ? parsed.rating : null,
      targetRating:
        typeof parsed.targetRating === "number" ? parsed.targetRating : null,
    };
  } catch {
    return { federation: "FIDE", rating: null, targetRating: null };
  }
}

export function saveOtbConfig(cfg: OtbRatingConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OTB_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadSolvedMistakeIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(SOLVED_MISTAKES_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr as string[]) : new Set();
  } catch {
    return new Set();
  }
}

export function markMistakeSolved(id: string): Set<string> {
  const solved = loadSolvedMistakeIds();
  solved.add(id);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        SOLVED_MISTAKES_KEY,
        JSON.stringify(Array.from(solved)),
      );
      window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    } catch {
      // ignore
    }
  }
  return solved;
}

export function resetSolvedMistakes(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SOLVED_MISTAKES_KEY);
  window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
}

function buildHandleTokens(handle?: string | null): string[] {
  if (!handle) return [];
  const lower = handle.trim().toLowerCase();
  if (!lower) return [];
  const tokens = new Set<string>([lower]);
  // Strip common suffixes like "chess" or trailing digits so "PlayerChess" also matches base name
  const withoutChess = lower.replace(/chess$/i, "").replace(/[_\-\d]+$/, "");
  if (withoutChess.length >= 4) tokens.add(withoutChess);
  const coreAlpha = withoutChess.replace(/[a-z]$/, "");
  if (coreAlpha.length >= 4 && withoutChess.length <= 7) tokens.add(coreAlpha);
  return Array.from(tokens);
}

function detectUserSideInChapter(
  chPgn: string,
  chName: string,
  chOrientation: "white" | "black",
  tokens: string[],
): "white" | "black" | null {
  if (tokens.length === 0) return null;
  const whiteHdr = chPgn.match(/\[White\s+"([^"]+)"\]/i)?.[1] ?? "";
  const blackHdr = chPgn.match(/\[Black\s+"([^"]+)"\]/i)?.[1] ?? "";
  const matches = (name: string) => {
    const n = name.trim().toLowerCase();
    if (!n || n === "?" || n === "white" || n === "black") return false;
    return tokens.some((t) => n.includes(t) || (n.length >= 4 && t.includes(n)));
  };
  const wMatch = matches(whiteHdr);
  const bMatch = matches(blackHdr);
  if (wMatch && !bMatch) return "white";
  if (bMatch && !wMatch) return "black";

  // Fallback: parse "PlayerA vs PlayerB" from chapter name
  const vs = chName.match(/(.+?)\s+vs\.?\s+(.+)/i);
  if (vs) {
    const leftMatch = matches(vs[1]);
    const rightMatch = matches(vs[2]);
    if (leftMatch && !rightMatch) return "white";
    if (rightMatch && !leftMatch) return "black";
  }

  return chOrientation;
}

function parseClkSecondsFromComment(comment?: string | null): number | null {
  if (!comment) return null;
  const match = comment.match(/\[%clk\s+(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\]/i);
  if (!match) return null;
  const hrs = match[1] ? Number.parseInt(match[1], 10) : 0;
  const mins = Number.parseInt(match[2], 10);
  const secs = Number.parseFloat(match[3]);
  if (!Number.isFinite(hrs) || !Number.isFinite(mins) || !Number.isFinite(secs)) {
    return null;
  }
  return Math.max(0, Math.round(hrs * 3600 + mins * 60 + secs));
}

function parsePgnDateMs(pgn?: string | null, fallbackIso?: string): number | null {
  if (pgn) {
    const match = pgn.match(/\[(?:UTC)?Date\s+"(\d{4})\.(\d{2})\.(\d{2})"\]/i);
    if (match) {
      const y = Number.parseInt(match[1], 10);
      const m = Number.parseInt(match[2], 10);
      const d = Number.parseInt(match[3], 10);
      if (y >= 1970 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return Date.UTC(y, m - 1, d);
      }
    }
  }
  if (fallbackIso) {
    const parsed = Date.parse(fallbackIso);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Dynamically extracts Mistake-to-Puzzle items from the user's imported studies
 * (any move annotated with ??, ?, ?!, or coach/engine mistake commentary).
 * When `onlyMine` is true (default), filters to the connected player's own side.
 */
const STUDIES_RAW_KEY = "chess_coach_studies_v1";
const WORKBENCH_GAMES_RAW_KEY = "chess_coach_workbench_games_v1";

function readRawStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

let cachedCanonicalEval: {
  key: string;
  value: CanonicalEvaluationResult;
} | null = null;

function buildCanonicalCacheKey(): string {
  return [
    readRawStorage(STUDIES_RAW_KEY) ?? "",
    readRawStorage(SYNC_KEY) ?? "",
    readRawStorage(WORKBENCH_GAMES_RAW_KEY) ?? "",
    readRawStorage(EXPLORER_MAINLINE_CACHE_KEY) ?? "",
  ].join("\x1f");
}

function getCachedCanonicalEvaluation(params?: {
  studies?: StoredStudy[];
  syncData?: LichessSyncPayload | null;
  otbGames?: ReturnType<typeof loadSavedWorkbenchGames>;
}): CanonicalEvaluationResult {
  const canCache = typeof window !== "undefined";
  const cacheKey = canCache ? buildCanonicalCacheKey() : "";
  if (canCache && cachedCanonicalEval && cachedCanonicalEval.key === cacheKey) {
    return cachedCanonicalEval.value;
  }
  const studies = params?.studies ?? loadStoredStudies();
  const syncData = params?.syncData !== undefined ? params.syncData : loadCachedLichessSync();
  const otbGames = params?.otbGames ?? loadSavedWorkbenchGames();
  const handleTokens = buildHandleTokens(syncData?.username);
  const rawGames = collectRawGamesForRepertoireCheck(
    syncData,
    otbGames,
    studies,
    handleTokens,
  );
  const value = buildCanonicalRepertoireAndEvaluateGames({
    studies,
    rawGames,
    explorerCache: loadExplorerMainlinesCache(),
  });
  if (canCache) {
    cachedCanonicalEval = { key: cacheKey, value };
  }
  return value;
}

const cachedMistakeQueues = new Map<
  string,
  { key: string; value: MistakePuzzleItem[] }
>();

const cachedOpeningMasteries = new Map<
  string,
  { key: string; value: OpeningMasteryNode[] }
>();

export function getMistakeQueue(options?: {
  onlyMine?: boolean;
  impactGatedOnly?: boolean;
}): MistakePuzzleItem[] {
  const onlyMine = options?.onlyMine ?? true;
  const impactGatedOnly = options?.impactGatedOnly ?? true;
  const optionKey = `${onlyMine ? "1" : "0"}:${impactGatedOnly ? "1" : "0"}`;
  const canCache = typeof window !== "undefined";
  const cacheKey = canCache
    ? [
        buildCanonicalCacheKey(),
        readRawStorage(DEVIATION_EVAL_CACHE_KEY) ?? "",
        readRawStorage(SOLVED_MISTAKES_KEY) ?? "",
        readRawStorage(WASM_EXTRACTED_MISTAKES_KEY) ?? "",
      ].join("\x1f")
    : "";
  if (canCache) {
    const hit = cachedMistakeQueues.get(optionKey);
    if (hit && hit.key === cacheKey) {
      return hit.value;
    }
  }
  const evalCache = loadDeviationEvalCache();
  const studies = loadStoredStudies();
  const solved = loadSolvedMistakeIds();
  const syncData = loadCachedLichessSync();
  const handleTokens = buildHandleTokens(syncData?.username);
  const items: MistakePuzzleItem[] = [];

  for (const study of studies) {
    for (const ch of study.chapters) {
      const userSide = detectUserSideInChapter(
        ch.pgn,
        ch.name,
        ch.orientation,
        handleTokens,
      );
      const chapterPlayedAt = parsePgnDateMs(ch.pgn, study.imported_at);

      for (const node of Object.values(ch.nodes)) {
        if (!node.parent_id || !node.san || !node.uci) continue;
        const parent = ch.nodes[node.parent_id];
        if (!parent) continue;

        const sideToMove: "white" | "black" =
          (parent.fen.split(" ")[1] ?? "w") === "w" ? "white" : "black";

        if (onlyMine && userSide && sideToMove !== userSide) {
          continue;
        }

        const commentLower = (node.comment ?? "").toLowerCase();
        let severity: "blunder" | "mistake" | "inaccuracy" | null = null;
        if (node.nag === "??" || commentLower.includes("blunder")) {
          severity = "blunder";
        } else if (node.nag === "?" || commentLower.includes("mistake")) {
          severity = "mistake";
        } else if (node.nag === "?!" || commentLower.includes("inaccuracy")) {
          severity = "inaccuracy";
        }
        if (!severity) continue;

        const chess = new Chess(parent.fen);
        const legalVerbose = chess.moves({ verbose: true });
        const acceptedUci: string[] = [];
        const bestSanList: string[] = [];

        // 1. Check sibling variations on the parent node (e.g. (17. Kb1))
        let solutionUci: string[] | undefined;
        for (const sibId of parent.children.slice(1)) {
          const sib = ch.nodes[sibId];
          if (sib?.uci && sib.san && sib.uci !== node.uci) {
            if (!acceptedUci.includes(sib.uci)) {
              acceptedUci.push(sib.uci);
              bestSanList.push(sib.san);
            }
            if (!solutionUci) {
              const lineUcis: string[] = [];
              let cursor: typeof sib | undefined = sib;
              while (cursor?.uci && lineUcis.length < 5) {
                lineUcis.push(cursor.uci);
                const nextId: string | undefined = cursor.children?.[0];
                cursor = nextId ? ch.nodes[nextId] : undefined;
              }
              if (lineUcis.length >= 2) {
                solutionUci = lineUcis;
              }
            }
          }
        }

        // 2. Parse coach/engine suggested SAN moves inside the comment text
        if (node.comment) {
          for (const mv of legalVerbose) {
            const uci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
            if (uci === node.uci || acceptedUci.includes(uci)) continue;
            const escaped = mv.san.replace(/[+#?!]/g, "\\$&");
            const pattern = new RegExp(
              `(?:^|[\\s.\\-$])(${escaped})(?:\\s+was\\s+best|(?=[\\s.,;\\-\\n]|$))`,
            );
            if (
              pattern.test(node.comment) &&
              (node.comment.includes(`${mv.san} was best`) ||
                /better move|best move/i.test(node.comment))
            ) {
              acceptedUci.push(uci);
              bestSanList.push(mv.san);
            }
          }
        }

        if (acceptedUci.length === 0) continue;

        const moveNumber = Math.ceil(node.ply / 2);
        const prefix = node.ply % 2 === 1 ? `${moveNumber}.` : `${moveNumber}...`;
        const evalShift =
          parent.eval_text && node.eval_text
            ? `${parent.eval_text} → ${node.eval_text}`
            : (node.eval_text ?? "");
        const clockRemainingSec = parseClkSecondsFromComment(node.comment);

        const id = `mistake-${study.local_id}-${ch.index}-${node.id}`;
        items.push({
          id,
          sourceGame: `${study.name} · ${ch.name}`,
          sourceType: "study",
          sourceDetail: study.name,
          opening: ch.opening ?? study.name,
          eco: ch.eco ?? "STD",
          severity,
          sideToMove,
          fen: parent.fen,
          playedSan: `${prefix} ${node.san}${node.nag ?? ""}`,
          playedUci: node.uci,
          bestSan: `${prefix} ${bestSanList.join(" / ")}`,
          acceptedUci,
          ...(solutionUci ? { solutionUci } : {}),
          coachExplanation:
            node.comment ?? `Play ${bestSanList[0]} instead of ${node.san}.`,
          evalBeforeAfter: evalShift,
          solved: solved.has(id),
          playedAt: chapterPlayedAt,
          hasClockData: clockRemainingSec !== null,
          clockRemainingSec,
        });
      }
    }
  }

  // 2. Also extract mistakes directly from synced Lichess games (when Lichess computer analysis annotations are present)
  for (const g of syncData?.recent_games ?? []) {
    if (!g.pgn) continue;
    try {
      const parsed = new Chess();
      parsed.loadPgn(g.pgn);
      const commentByFen = new Map<string, string>();
      for (const c of parsed.getComments()) {
        commentByFen.set(c.fen, c.comment);
      }
      if (commentByFen.size === 0) continue;

      const startFen = parsed.getHeaders().FEN || DEFAULT_POSITION;
      const replay = new Chess(startFen);
      const history = parsed.history({ verbose: true });

      let prevEval = "";
      for (let i = 0; i < history.length; i++) {
        const mv = history[i];
        const fenBefore = replay.fen();
        const sideToMove: "white" | "black" =
          replay.turn() === "w" ? "white" : "black";
        replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
        const fenAfter = replay.fen();
        const comment = commentByFen.get(fenAfter) ?? "";
        const evalMatch = comment.match(/\[%eval\s+(#?[+-]?\d+(?:\.\d+)?)\]/);
        const curEval = evalMatch ? evalMatch[1] : "";
        const clockRemainingSec = parseClkSecondsFromComment(comment);

        if (!onlyMine || sideToMove === g.user_color) {
          const lower = comment.toLowerCase();
          let severity: "blunder" | "mistake" | "inaccuracy" | null = null;
          if (lower.includes("blunder")) severity = "blunder";
          else if (lower.includes("mistake")) severity = "mistake";
          else if (lower.includes("inaccuracy")) severity = "inaccuracy";

          if (severity) {
            const bestMatch = comment.match(
              /([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|O-O(?:-O)?[+#]?)\s+was\s+best/i,
            );
            if (bestMatch) {
              const bestSanRaw = bestMatch[1];
              const probe = new Chess(fenBefore);
              try {
                const bestMove = probe.move(bestSanRaw);
                if (bestMove) {
                  const bestUci = `${bestMove.from}${bestMove.to}${bestMove.promotion ?? ""}`;
                  const playedUci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
                  if (bestUci !== playedUci) {
                    const ply = i + 1;
                    const moveNumber = Math.ceil(ply / 2);
                    const prefix =
                      ply % 2 === 1 ? `${moveNumber}.` : `${moveNumber}...`;
                    const nag =
                      severity === "blunder"
                        ? "??"
                        : severity === "mistake"
                          ? "?"
                          : "?!";
                    const id = `game-mistake-${g.id}-${ply}`;
                    const cleanNote = comment
                      .replace(/\[%(?:eval|clk|cal|csl)[^\]]*\]/g, "")
                      .replace(/\s+/g, " ")
                      .trim();
                    items.push({
                      id,
                      sourceGame: `Lichess ${g.speed} vs ${g.opponent_name}`,
                      sourceType: "online",
                      sourceDetail: g.speed,
                      opening: g.opening_name ?? "Lichess Game",
                      eco: g.eco ?? "STD",
                      severity,
                      sideToMove,
                      fen: fenBefore,
                      playedSan: `${prefix} ${mv.san}${nag}`,
                      playedUci,
                      bestSan: `${prefix} ${bestMove.san}`,
                      acceptedUci: [bestUci],
                      coachExplanation:
                        cleanNote ||
                        `Play ${bestMove.san} instead of ${mv.san}.`,
                      evalBeforeAfter:
                        prevEval && curEval
                          ? `${prevEval} → ${curEval}`
                          : curEval,
                      solved: solved.has(id),
                      playedAt: g.created_at || parsePgnDateMs(g.pgn),
                      hasClockData: clockRemainingSec !== null,
                      clockRemainingSec,
                    });
                  }
                }
              } catch {
                // ignore unparseable best move
              }
            }
          }
        }
        if (curEval) prevEval = curEval;
      }
    } catch {
      // ignore malformed PGN
    }
  }

  // 3. Route raw online & OTB game opening deviations against canonical repertoire nodes into Mistake Queue
  const otbGames = loadSavedWorkbenchGames();
  const canonicalEval = getCachedCanonicalEvaluation({
    studies,
    syncData,
    otbGames,
  });
  const existingPosKeys = new Set(
    items.map((m) => `${m.fen.split(" ").slice(0, 4).join(" ")}::${m.playedUci}`),
  );
  for (const dev of canonicalEval.deviations) {
    const posKey = `${dev.fen.split(" ").slice(0, 4).join(" ")}::${dev.playedUci}`;
    if (existingPosKeys.has(posKey)) continue;
    const cachedEval = evalCache[dev.id];
    if (impactGatedOnly && cachedEval && !cachedEval.flagged) {
      continue;
    }
    existingPosKeys.add(posKey);
    const cpLoss = cachedEval?.cpLoss ?? dev.cpLoss ?? null;
    const tacticalRefutation =
      cachedEval?.tacticalRefutation ?? dev.tacticalRefutation ?? false;
    const engineVerified = Boolean(cachedEval) || Boolean(dev.engineVerified);
    const severity = cachedEval?.severity ?? dev.severity;
    const evalLabel = tacticalRefutation
      ? "Tactical Refutation"
      : cpLoss !== null
        ? `-${cpLoss} cp`
        : "Pending Engine Check";
    items.push({
      id: dev.id,
      sourceGame: dev.sourceGame,
      sourceType: dev.sourceType === "otb" ? "study" : "online",
      sourceDetail: dev.sourceDetail ?? (dev.sourceType === "otb" ? "OTB" : "online"),
      opening: dev.opening,
      eco: dev.eco,
      severity,
      sideToMove: dev.sideToMove,
      fen: dev.fen,
      playedSan: dev.playedSan,
      playedUci: dev.playedUci,
      bestSan: dev.bestSan,
      acceptedUci: dev.acceptedUci,
      coachExplanation: dev.coachExplanation,
      evalBeforeAfter: evalLabel,
      solved: solved.has(dev.id),
      tacticalMotif: dev.tacticalMotif,
      cognitiveCause: dev.cognitiveCause,
      cpLoss,
      tacticalRefutation,
      engineVerified,
      impactReason: cachedEval?.reason ?? dev.impactReason,
      topLinesSan: cachedEval?.topLinesSan,
    });
  }

  // 4. Merge client-side Stockfish WASM batch-extracted mistakes
  for (const wm of loadWasmExtractedMistakes()) {
    const posKey = `${wm.fen.split(" ").slice(0, 4).join(" ")}::${wm.playedUci}`;
    if (existingPosKeys.has(posKey)) continue;
    existingPosKeys.add(posKey);
    items.push({
      ...wm,
      solved: solved.has(wm.id),
    });
  }

  // Sort blunders first, then mistakes, then inaccuracies
  const rank = { blunder: 0, mistake: 1, inaccuracy: 2 };
  items.sort((a, b) => rank[a.severity] - rank[b.severity]);
  if (canCache) {
    cachedMistakeQueues.set(optionKey, { key: cacheKey, value: items });
  }
  return items;
}

/** Dynamic error rate across Lichess + Study/OTB/local analyzed games (fallback: study plies). */
export function computeDynamicErrorRate(
  syncData: LichessSyncPayload | null,
  mistakes: MistakePuzzleItem[],
): string | null {
  const summary = computeBlunderRateSummary(syncData, mistakes);
  if (summary) {
    return summary.label;
  }
  const studies = loadStoredStudies();
  const totalPlies = studies.reduce(
    (acc, st) =>
      acc + st.chapters.reduce((s, ch) => s + ch.mainline_ply_count, 0),
    0,
  );
  if (totalPlies > 0 && mistakes.length > 0) {
    const per100 = ((mistakes.length / totalPlies) * 100).toFixed(1);
    return `${per100} / 100 plies`;
  }
  return null;
}

export type StoredOpeningProgress = Sm2State;

export function readOpeningProgressMap(): Record<string, StoredOpeningProgress> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(OPENING_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<Sm2State>>;
    const normalized: Record<string, StoredOpeningProgress> = {};
    for (const [key, val] of Object.entries(parsed)) {
      normalized[key] = normalizeSm2State(val);
    }
    return normalized;
  } catch {
    return {};
  }
}

export function writeOpeningProgressMap(
  map: Record<string, StoredOpeningProgress>,
  options?: { silent?: boolean },
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OPENING_PROGRESS_KEY, JSON.stringify(map));
    if (!options?.silent) {
      window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    }
  } catch {
    // ignore storage quota
  }
}

export function loadSavedWarmupLines(): SavedWarmupLine[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SAVED_WARMUP_LINES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as SavedWarmupLine[]) : [];
  } catch {
    return [];
  }
}

export function saveWarmupLineLocal(
  line: Omit<SavedWarmupLine, "savedAt">,
): SavedWarmupLine[] {
  if (typeof window === "undefined") return [];
  const existing = loadSavedWarmupLines().filter((item) => item.id !== line.id);
  const next: SavedWarmupLine[] = [
    { ...line, savedAt: new Date().toISOString() },
    ...existing,
  ].slice(0, 20);
  try {
    window.localStorage.setItem(SAVED_WARMUP_LINES_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
  } catch {
    // ignore
  }
  return next;
}

export function removeSavedWarmupLineLocal(id: string): SavedWarmupLine[] {
  if (typeof window === "undefined") return [];
  const next = loadSavedWarmupLines().filter((item) => item.id !== id);
  try {
    window.localStorage.setItem(SAVED_WARMUP_LINES_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
  } catch {
    // ignore
  }
  return next;
}

function collectRawGamesForRepertoireCheck(
  syncData: LichessSyncPayload | null,
  otbGames: ReturnType<typeof loadSavedWorkbenchGames>,
  studies: StoredStudy[],
  handleTokens: string[],
): RawGameForRepertoireCheck[] {
  const out: RawGameForRepertoireCheck[] = [];

  for (const g of syncData?.recent_games ?? []) {
    if (!g.pgn) continue;
    out.push({
      id: g.id,
      sourceType: "online",
      sourceLabel: `Lichess ${g.speed} vs ${g.opponent_name}`,
      sourceDetail: g.speed,
      playerColor: g.user_color,
      eco: g.eco,
      openingName: g.opening_name,
      pgn: g.pgn,
    });
  }

  for (const g of otbGames) {
    if (!g.pgn) continue;
    const detectedColor =
      detectUserSideInChapter(g.pgn, g.title, "white", handleTokens) ?? "white";
    out.push({
      id: g.id,
      sourceType: "otb",
      sourceLabel: `${g.title} (${g.white} vs ${g.black})`,
      sourceDetail: "OTB",
      playerColor: detectedColor,
      pgn: g.pgn,
    });
  }

  // Played-game Study chapters (e.g., OTB tournament archives with real player names or finished results)
  // are evaluated as played OTB games for opening deviations & Explorer seeding, NEVER drilled as theory.
  for (const st of studies) {
    for (const ch of st.chapters ?? []) {
      if (!ch.pgn || !isPlayedGameStudyChapter(st, ch)) continue;
      const detectedColor =
        detectUserSideInChapter(ch.pgn, ch.name, ch.orientation, handleTokens) ??
        ch.orientation;
      out.push({
        id: `study-game-${st.local_id}-${ch.index}`,
        sourceType: "otb",
        sourceLabel: `${st.name} · ${ch.name}`,
        sourceDetail: st.name,
        playerColor: detectedColor,
        eco: ch.eco,
        openingName: ch.opening,
        pgn: ch.pgn,
      });
    }
  }

  return out;
}

export function getMissingExplorerMainlineEcos(): Array<{
  eco: string;
  color: "white" | "black";
  openingName: string;
  gameCount: number;
  seedMovesUci: string[];
}> {
  const evaluation = getCachedCanonicalEvaluation();
  return evaluation.missingExplorerEcos;
}

/**
 * Dynamically builds Canonical Gated Opening Mastery nodes strictly from:
 *  1) Imported Lichess Studies & Coach-Pinned PGN chapters (preserving `{ ... }` comments & NAGs)
 *  2) Verified Master Mainlines (explorer.lichess.org/masters) for ECO codes where the player
 *     has >= 2 games and no imported Study yet
 *  3) Explicitly saved Pre-Round Warm-Up lines
 *
 * Raw synced Lichess, Chess.com, and OTB game moves are NEVER inserted into `opening_nodes`;
 * instead they are evaluated for opening deviations (routed to Mistake Queue) and clean
 * execution counts (`verifiedCleanGames`).
 */
export function loadOpeningMastery(options?: {
  includeUnconfigured?: boolean;
}): OpeningMasteryNode[] {
  const includeUnconfigured = options?.includeUnconfigured ?? false;
  const optionKey = includeUnconfigured ? "all" : "active";
  const canCache = typeof window !== "undefined";
  const nowMs = Date.now();
  const minuteBucket = Math.floor(nowMs / 60_000);
  const cacheKey = canCache
    ? [
        buildCanonicalCacheKey(),
        readRawStorage(SAVED_WARMUP_LINES_KEY) ?? "",
        readRawStorage(OPENING_PROGRESS_KEY) ?? "",
        readRawStorage(CONFIGURED_OPENINGS_KEY) ?? "",
        String(minuteBucket),
      ].join("\x1f")
    : "";
  if (canCache) {
    const hit = cachedOpeningMasteries.get(optionKey);
    if (hit && hit.key === cacheKey) {
      return hit.value;
    }
  }
  const syncData = loadCachedLichessSync();
  const studies = loadStoredStudies();
  const otbGames = loadSavedWorkbenchGames();
  const savedWarmups = loadSavedWarmupLines();
  const progressMap = readOpeningProgressMap();
  const configuredKeys = loadConfiguredOpeningKeys();
  const handleTokens = buildHandleTokens(syncData?.username);

  const evaluation = getCachedCanonicalEvaluation({
    studies,
    syncData,
    otbGames,
  });

  const selection = selectActiveRepertoireNodes(
    evaluation.candidates,
    configuredKeys,
    MAX_CONFIGURED_OPENINGS,
  );
  const activeKeySet = new Set(selection.activeKeys);
  const candidatePool = includeUnconfigured
    ? evaluation.candidates
    : selection.active;

  const nodes: OpeningMasteryNode[] = [];
  const seenIds = new Set<string>();

  candidatePool.forEach((item) => {
    const id = item.id;
    seenIds.add(id);
    const familyKey = getOpeningFamilyKey(item.eco, item.color);
    const isConfiguredFocus = activeKeySet.has(familyKey);

    const baseSm2 = normalizeSm2State(progressMap[id]);
    const rawG1 = progressMap[`${id}::g1`]
      ? normalizeSm2State(progressMap[`${id}::g1`])
      : null;
    const baseHasProgress = baseSm2.drilledCount > 0 || baseSm2.bestPct > 0;
    const g1HasProgress =
      rawG1 !== null && (rawG1.drilledCount > 0 || rawG1.bestPct > 0);
    const g1Sm2 =
      rawG1 && (g1HasProgress || !baseHasProgress) ? rawG1 : baseSm2;
    const g2Sm2 = normalizeSm2State(progressMap[`${id}::g2`]);
    const g3Sm2 = normalizeSm2State(progressMap[`${id}::g3`]);
    const totalPlies = item.movesSan.length;

    const gateProgress = computeProgressiveGateState(totalPlies, {
      gate1Pct: g1Sm2.bestPct,
      gate2Pct: g2Sm2.bestPct,
      gate3Pct: g3Sm2.bestPct,
    });

    const activeGate = gateProgress.activeGate;
    const sm2 =
      activeGate === 3 && progressMap[`${id}::g3`]
        ? g3Sm2
        : activeGate === 2 && progressMap[`${id}::g2`]
          ? g2Sm2
          : baseSm2;
    const masteryPct = sm2.bestPct;
    const verifiedText =
      item.verifiedCleanGames > 0
        ? `Verified in ${item.verifiedCleanGames} OTB/Online ${item.verifiedCleanGames === 1 ? "game" : "games"}`
        : item.playedGamesInEco > 0
          ? `0 clean executions (${item.playedGamesInEco} ${item.playedGamesInEco === 1 ? "game" : "games"} played)`
          : "Verified in 0 OTB/Online games";

    nodes.push({
      id,
      eco: item.eco,
      name: item.name,
      color: item.color,
      gate: activeGate,
      gateTitle: verifiedText,
      masteryPct,
      drilledCount: baseSm2.drilledCount,
      correctCount: baseSm2.correctCount,
      easeFactor: baseSm2.easeFactor,
      intervalDays: baseSm2.intervalDays,
      repetitions: baseSm2.repetitions,
      dueAt: baseSm2.dueAt,
      lastDrilledAt: baseSm2.lastDrilledAt,
      lastAccuracyPct: baseSm2.lastAccuracyPct,
      lastResponseMs: baseSm2.lastResponseMs,
      updatedAt: baseSm2.updatedAt,
      isDue: isNodeDue(baseSm2, nowMs),
      sourceGames: item.playedGamesInEco || 1,
      locked: false,
      unlockRequirement: gateProgress.nextUnlockRequirement,
      keyLinePgn: slicePgnToGatePlies(item.pgnLine, activeGate),
      fullLinePgn: item.pgnLine,
      totalPlies,
      gateProgress,
      familyKey,
      isConfiguredFocus,
      studyId: item.studyId,
      sourceKind: item.canonicalSource,
      sourceKinds: [item.canonicalSource],
      canonicalSource: item.canonicalSource,
      verifiedCleanGames: item.verifiedCleanGames,
      verifiedOtbGames: item.verifiedOtbGames,
      verifiedOnlineGames: item.verifiedOnlineGames,
      stepComments: item.stepComments,
      stepNags: item.stepNags,
      deviationWarnings: item.deviationWarnings,
    });
  });

  // Append user-saved Warm-Up branches (always unlocked Gate 1 for tournament readiness)
  for (const w of savedWarmups) {
    if (seenIds.has(w.id)) continue;
    seenIds.add(w.id);
    const sm2 = normalizeSm2State(progressMap[w.id]);
    nodes.push({
      id: w.id,
      eco: w.eco,
      name: w.name,
      color: w.color,
      gate: 1,
      gateTitle: "Verified in 0 OTB/Online games · Pre-Round Warm-Up",
      masteryPct: sm2.bestPct,
      drilledCount: sm2.drilledCount,
      correctCount: sm2.correctCount,
      easeFactor: sm2.easeFactor,
      intervalDays: sm2.intervalDays,
      repetitions: sm2.repetitions,
      dueAt: sm2.dueAt,
      lastDrilledAt: sm2.lastDrilledAt,
      lastAccuracyPct: sm2.lastAccuracyPct,
      lastResponseMs: sm2.lastResponseMs,
      updatedAt: sm2.updatedAt,
      isDue: isNodeDue(sm2, nowMs),
      sourceGames: 1,
      locked: false,
      keyLinePgn: w.keyLinePgn,
      fullLinePgn: w.keyLinePgn,
      familyKey: getOpeningFamilyKey(w.eco, w.color),
      isConfiguredFocus: true,
      isWarmupSaved: true,
      sourceKind: "warmup",
      sourceKinds: ["warmup"],
      canonicalSource: "warmup",
      verifiedCleanGames: 0,
    });
  }

  if (canCache) {
    cachedOpeningMasteries.set(optionKey, { key: cacheKey, value: nodes });
  }
  return nodes;
}

export function bumpOpeningMastery(
  nodeId: string,
  accuracyPct: number,
  avgResponseMs?: number | null,
): OpeningMasteryNode[] {
  if (typeof window === "undefined") return [];
  try {
    const map = readOpeningProgressMap();
    const outcome = computeSm2Review(map[nodeId], accuracyPct, {
      avgResponseMs,
    });
    map[nodeId] = outcome.next;
    writeOpeningProgressMap(map);
  } catch {
    // ignore
  }
  return loadOpeningMastery();
}

export const STUDIO_HANDOFF_EVENT = "vyuham:studio-handoff";

export type StudioSourceKind =
  | "scratchpad"
  | "otb"
  | "lichess"
  | "study"
  | "opening";

export interface StudioHandoffPayload {
  handoffId?: string;
  pgn: string;
  fallbackPgn?: string;
  title?: string;
  white?: string;
  black?: string;
  result?: string;
  date?: string;
  eco?: string;
  openingName?: string;
  orientation?: "white" | "black";
  source?: StudioSourceKind;
  sourceGameId?: string;
  studyId?: string;
  chapterIndex?: number;
  photoBlobId?: string;
  photoFileName?: string;
  botSessionSummary?: BotSessionSummary;
}

export function setStudioHandoff(payload: StudioHandoffPayload): string {
  const handoffId =
    payload.handoffId?.trim() ||
    `h-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (typeof window === "undefined") return handoffId;
  try {
    const record: StudioHandoffPayload = { ...payload, handoffId };
    window.sessionStorage.setItem(STUDIO_HANDOFF_KEY, JSON.stringify(record));
    window.dispatchEvent(new CustomEvent(STUDIO_HANDOFF_EVENT));
  } catch {
    // ignore
  }
  return handoffId;
}

export function peekStudioHandoff(): StudioHandoffPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STUDIO_HANDOFF_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StudioHandoffPayload;
  } catch {
    return null;
  }
}

export function clearStudioHandoff(expectedHandoffId?: string): void {
  if (typeof window === "undefined") return;
  try {
    if (expectedHandoffId) {
      const raw = window.sessionStorage.getItem(STUDIO_HANDOFF_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<StudioHandoffPayload>;
      if (parsed?.handoffId && parsed.handoffId !== expectedHandoffId) {
        return;
      }
    }
    window.sessionStorage.removeItem(STUDIO_HANDOFF_KEY);
  } catch {
    // ignore
  }
}

export function consumeStudioHandoff(): StudioHandoffPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STUDIO_HANDOFF_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(STUDIO_HANDOFF_KEY);
    return JSON.parse(raw) as StudioHandoffPayload;
  } catch {
    return null;
  }
}

export function loadWasmExtractedMistakes(): MistakePuzzleItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(WASM_EXTRACTED_MISTAKES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MistakePuzzleItem[]) : [];
  } catch {
    return [];
  }
}

export function saveWasmExtractedMistakes(
  incoming: MistakePuzzleItem[],
): MistakePuzzleItem[] {
  if (typeof window === "undefined") return incoming;
  const existing = loadWasmExtractedMistakes();
  const seen = new Set<string>();
  const merged: MistakePuzzleItem[] = [];
  for (const item of [...incoming, ...existing]) {
    const key = `${item.fen.split(" ").slice(0, 4).join(" ")}::${item.playedUci}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
    if (merged.length >= 120) break;
  }
  try {
    window.localStorage.setItem(
      WASM_EXTRACTED_MISTAKES_KEY,
      JSON.stringify(merged),
    );
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
  } catch {
    // ignore storage quota failures
  }
  return merged;
}

export function clearWasmExtractedMistakes(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(WASM_EXTRACTED_MISTAKES_KEY);
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
  } catch {
    // ignore
  }
}

export const MISTAKE_SOLVE_META_KEY = "vyuham_mistake_solve_meta_v1";
export const RECENT_TRANSFER_SOLVED_KEY = "vyuham_recent_transfer_ids_v1";

export interface MistakeSolveMeta {
  attempts: number;
  usedHint: boolean;
  revealedSolution: boolean;
  flagged: boolean;
  solvedAt?: string | null;
}

export function loadMistakeSolveMeta(): Record<string, MistakeSolveMeta> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(MISTAKE_SOLVE_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, MistakeSolveMeta>)
      : {};
  } catch {
    return {};
  }
}

export function recordMistakeSolveMeta(
  id: string,
  patch: Partial<MistakeSolveMeta> & { incrementAttempts?: boolean },
): Record<string, MistakeSolveMeta> {
  const current = loadMistakeSolveMeta();
  const prev: MistakeSolveMeta = current[id] ?? {
    attempts: 0,
    usedHint: false,
    revealedSolution: false,
    flagged: false,
    solvedAt: null,
  };
  const nextEntry: MistakeSolveMeta = {
    attempts: patch.incrementAttempts
      ? prev.attempts + 1
      : (patch.attempts ?? prev.attempts),
    usedHint: patch.usedHint ?? prev.usedHint,
    revealedSolution: patch.revealedSolution ?? prev.revealedSolution,
    flagged: patch.flagged ?? prev.flagged,
    solvedAt: patch.solvedAt !== undefined ? patch.solvedAt : prev.solvedAt,
  };
  const next = { ...current, [id]: nextEntry };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(MISTAKE_SOLVE_META_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export function isLowConfidenceMistake(
  id: string,
  metaMap: Readonly<Record<string, MistakeSolveMeta>>,
): boolean {
  const meta = metaMap[id];
  if (!meta) return false;
  return Boolean(
    meta.flagged ||
      meta.usedHint ||
      meta.revealedSolution ||
      meta.attempts > 1,
  );
}

export function loadRecentTransferSolvedIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_TRANSFER_SOLVED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

export function recordRecentTransferSolvedId(id: string): string[] {
  const prev = loadRecentTransferSolvedIds();
  const next = [id, ...prev.filter((x) => x !== id)].slice(0, 60);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        RECENT_TRANSFER_SOLVED_KEY,
        JSON.stringify(next),
      );
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export const USER_SESSION_LOCAL_KEYS = [
  SYNC_KEY,
  OTB_KEY,
  SOLVED_MISTAKES_KEY,
  OPENING_PROGRESS_KEY,
  SAVED_WARMUP_LINES_KEY,
  CONFIGURED_OPENINGS_KEY,
  DEVIATION_EVAL_CACHE_KEY,
  SYNC_STATUS_KEY,
  LICHESS_COOLDOWN_KEY,
  WASM_EXTRACTED_MISTAKES_KEY,
  MISTAKE_SOLVE_META_KEY,
  RECENT_TRANSFER_SOLVED_KEY,
  "vyuham_react_coach_v1",
  "vyuham_motif_elo_v1",
  "vyuham_personal_trap_vault_v1",
  "vyuham_endurance_metrics_v1",
  "vyuham_gate0_curriculum_v1",
  "vyuham_endgame_lab_v1",
  "vyuham_vision_lab_v1",
  "vyuham_studio_game_analysis_v1",
  "vyuham.shellProfile.v1",
  "vyuham.accountSettings.v1",
  "vyuham.activeViewMode.v1",
  "vyuham.aow.byok.v1",
  "vyuham_coach_roster_v1",
  "vyuham_coach_assignments_v1",
  "vyuham_sync_health_v1",
  "vyuham_sync_status_v1",
  "chess_coach_studies_v1",
  "vyuham_study_chapter_results_v1",
  "chess_coach_study_drill_v1",
  "chess_coach_workbench_games_v1",
  "vyuham_threat_lab_log_v1",
  "vyuham_scout_watchlist_v1",
  "vyuham_mutation_queue_v1",
  "vyuham_mutation_seq_v1",
  "aichess_mistake_queue_v2",
  "aichess_solved_mistakes_v1",
  "aichess_opening_mastery_v1",
  "aichess_otb_ratings_v1",
] as const;

const VAULT_EXCLUDED_KEYS = new Set<string>([
  "vyuham.shellProfile.v1",
  "vyuham.accountSettings.v1",
  "vyuham.activeViewMode.v1",
  "vyuham.aow.byok.v1",
  SYNC_KEY,
  LICHESS_COOLDOWN_KEY,
  SYNC_STATUS_KEY,
  "vyuham_sync_health_v1",
  "vyuham_sync_status_v1",
]);

const DURABLE_VAULT_KEYS = USER_SESSION_LOCAL_KEYS.filter(
  (k) => !VAULT_EXCLUDED_KEYS.has(k),
);

export function resetHubMemoryCaches(): void {
  cachedCanonicalEval = null;
  cachedMistakeQueues.clear();
  cachedOpeningMasteries.clear();
  inFlightLichessSync = null;
}

export function snapshotUserLocalState(
  userId?: string | null,
  storageOverride?: Storage,
  options?: { overwriteAll?: boolean },
): boolean {
  return snapshotUserLocalStateWithKeys(
    DURABLE_VAULT_KEYS,
    userId,
    storageOverride,
    options,
  );
}

export function restoreUserLocalState(
  userId: string,
  storageOverride?: Storage,
): { restoredKeys: string[]; studiesRestored: number } {
  const result = restoreUserLocalStateFromVault(userId, storageOverride);
  if (
    !storageOverride &&
    typeof window !== "undefined" &&
    result.restoredKeys.length > 0
  ) {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
  }
  return result;
}

/**
 * Ensures active browser storage, memory caches, and IndexedDB belong exclusively to `userId`.
 * Wipes cross-account data whenever the authenticated user changes or was unowned.
 */
export async function switchActiveSessionUser(
  userId: string,
): Promise<{ switched: boolean; previousUserId: string | null }> {
  if (typeof window === "undefined") {
    return { switched: false, previousUserId: null };
  }
  const res = switchSessionOwnerWithKeys(
    userId,
    USER_SESSION_LOCAL_KEYS,
    DURABLE_VAULT_KEYS,
  );
  if (res.switched) {
    try {
      window.sessionStorage.removeItem(STUDIO_HANDOFF_KEY);
    } catch {
      // ignore sessionStorage errors
    }
    resetHubMemoryCaches();
    await clearAllOfflineDbStores();
    window.dispatchEvent(
      new CustomEvent(SESSION_USER_CHANGED_EVENT, {
        detail: { userId, previousUserId: res.previousUserId },
      }),
    );
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: null }));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
  }
  return res;
}

/**
 * Clear active session browser keys on sign-out or when launching Guest Demo.
 * Snapshots the outgoing user's durable vault only when `preserveForUserId` is explicitly provided.
 */
export function clearUserSessionLocalCache(options?: {
  preserveForUserId?: string | null;
  skipSnapshot?: boolean;
  clearOwner?: boolean;
}): void {
  if (typeof window === "undefined") return;
  try {
    const preserveId = options?.preserveForUserId || getLastActiveUserId();
    if (!options?.skipSnapshot && preserveId) {
      snapshotUserLocalState(preserveId);
    }
    for (const key of USER_SESSION_LOCAL_KEYS) {
      window.localStorage.removeItem(key);
    }
    purgeLegacyUserVaults();
    if (options?.clearOwner !== false) {
      setLastActiveUserId(null);
    }
    window.sessionStorage.removeItem(STUDIO_HANDOFF_KEY);
    resetHubMemoryCaches();
    clearCachedLichessSync();
    void clearAllOfflineDbStores();
    window.dispatchEvent(
      new CustomEvent(SESSION_USER_CHANGED_EVENT, {
        detail: { userId: null, previousUserId: options?.preserveForUserId ?? null },
      }),
    );
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: null }));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
  } catch {
    // ignore storage access errors
  }
}
