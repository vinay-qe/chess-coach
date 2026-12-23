import { Chess, DEFAULT_POSITION } from "chess.js";
import { apiFetch } from "@/lib/api/client";
import {
  isBlankStudyChapter,
  loadStoredStudies,
  persistStoredStudies,
  type ImportedStudyData,
  type LichessUserStudiesResponse,
  type StoredStudy,
} from "@/lib/chess/studies";
import { loadSavedWorkbenchGames } from "@/lib/chess/workbench";
import {
  computeSm2Review,
  isNodeDue,
  normalizeSm2State,
  type Sm2State,
} from "@/lib/training/sm2";
import {
  buildCanonicalRepertoireAndEvaluateGames,
  isPlayedGameStudyChapter,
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

export const SYNC_EVENT = "aichess:sync-updated";
export const SYNC_STATUS_EVENT = "aichess:sync-status-updated";
export const MISTAKES_EVENT = "aichess:mistakes-updated";
export const OPENINGS_EVENT = "aichess:openings-updated";

export interface SyncHealthState {
  status: "ok" | "error" | "offline";
  message?: string | null;
  updatedAt: string;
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

/**
 * Syncs a user's live Lichess profile & recent games, and also auto-imports up to 3
 * of their public Lichess studies if not yet imported so mistakes & openings derive dynamically.
 */
export async function runLiveLichessSync(
  username: string,
): Promise<LichessSyncPayload> {
  const clean = username.trim();
  if (!clean) {
    throw new Error("Configure your Lichess username first.");
  }

  const res = await apiFetch<Omit<LichessSyncPayload, "synced_at">>(
    `/lichess/sync/${encodeURIComponent(clean)}?max_games=15`,
  );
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

  // Also sync public studies for this handle so annotated mistakes & repertoire lines populate dynamically.
  try {
    const studyList = await apiFetch<LichessUserStudiesResponse>(
      `/studies/lichess/user/${encodeURIComponent(clean)}`,
    );
    const existing = loadStoredStudies();
    const existingIds = new Set(
      existing.map((s) => s.lichess_study_id).filter(Boolean),
    );
    const toFetch = studyList.studies
      .filter((st) => !existingIds.has(st.id))
      .slice(0, 3);

    if (toFetch.length > 0) {
      const newlyImported: StoredStudy[] = [];
      for (const summary of toFetch) {
        try {
          const imported = await apiFetch<ImportedStudyData>(
            "/studies/lichess/fetch",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                study_id_or_url: summary.id,
                relation: "own",
              }),
            },
          );
          const nonBlankChapters = imported.chapters.filter(
            (ch) => !isBlankStudyChapter(ch),
          );
          if (nonBlankChapters.length === 0) continue;
          newlyImported.push({
            ...imported,
            chapters: nonBlankChapters,
            local_id: imported.lichess_study_id || summary.id,
            imported_at: new Date().toISOString(),
          });
        } catch {
          // Skip individual study if private or empty
        }
      }
      if (newlyImported.length > 0) {
        persistStoredStudies([...newlyImported, ...existing]);
      }
    }
  } catch {
    // Study auto-fetch is best-effort
  }

  if (typeof window !== "undefined") {
    saveSyncHealth({ status: "ok", updatedAt: payload.synced_at });
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: payload }));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
  }
  return payload;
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
export function getMistakeQueue(options?: {
  onlyMine?: boolean;
  impactGatedOnly?: boolean;
}): MistakePuzzleItem[] {
  const onlyMine = options?.onlyMine ?? true;
  const impactGatedOnly = options?.impactGatedOnly ?? true;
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
        for (const sibId of parent.children.slice(1)) {
          const sib = ch.nodes[sibId];
          if (sib?.uci && sib.san && sib.uci !== node.uci) {
            if (!acceptedUci.includes(sib.uci)) {
              acceptedUci.push(sib.uci);
              bestSanList.push(sib.san);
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
  const rawGamesForEval = collectRawGamesForRepertoireCheck(
    syncData,
    otbGames,
    studies,
    handleTokens,
  );
  const canonicalEval = buildCanonicalRepertoireAndEvaluateGames({
    studies,
    rawGames: rawGamesForEval,
    explorerCache: loadExplorerMainlinesCache(),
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
        : "Pending Top Lines check";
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

  // Sort blunders first, then mistakes, then inaccuracies
  const rank = { blunder: 0, mistake: 1, inaccuracy: 2 };
  items.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return items;
}

/** Dynamic error rate across imported study plies when Lichess game evals aren't present. */
export function computeDynamicErrorRate(
  syncData: LichessSyncPayload | null,
  mistakes: MistakePuzzleItem[],
): string | null {
  if (
    syncData?.blunder_rate_per_game !== null &&
    syncData?.blunder_rate_per_game !== undefined
  ) {
    return `${syncData.blunder_rate_per_game.toFixed(1)} / game`;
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
  const syncData = loadCachedLichessSync();
  const studies = loadStoredStudies();
  const otbGames = loadSavedWorkbenchGames();
  const handleTokens = buildHandleTokens(syncData?.username);
  const rawGames = collectRawGamesForRepertoireCheck(
    syncData,
    otbGames,
    studies,
    handleTokens,
  );
  const evaluation = buildCanonicalRepertoireAndEvaluateGames({
    studies,
    rawGames,
    explorerCache: loadExplorerMainlinesCache(),
  });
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
  const syncData = loadCachedLichessSync();
  const studies = loadStoredStudies();
  const otbGames = loadSavedWorkbenchGames();
  const savedWarmups = loadSavedWarmupLines();
  const progressMap = readOpeningProgressMap();
  const configuredKeys = loadConfiguredOpeningKeys();
  const handleTokens = buildHandleTokens(syncData?.username);
  const nowMs = Date.now();

  const rawGames = collectRawGamesForRepertoireCheck(
    syncData,
    otbGames,
    studies,
    handleTokens,
  );
  const evaluation = buildCanonicalRepertoireAndEvaluateGames({
    studies,
    rawGames,
    explorerCache: loadExplorerMainlinesCache(),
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
    const g1Sm2 = progressMap[`${id}::g1`]
      ? normalizeSm2State(progressMap[`${id}::g1`])
      : baseSm2;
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
  pgn: string;
  title?: string;
  white?: string;
  black?: string;
  result?: string;
  date?: string;
  orientation?: "white" | "black";
  source?: StudioSourceKind;
  sourceGameId?: string;
}

export function setStudioHandoff(payload: StudioHandoffPayload): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STUDIO_HANDOFF_KEY, JSON.stringify(payload));
    window.dispatchEvent(new CustomEvent(STUDIO_HANDOFF_EVENT));
  } catch {
    // ignore
  }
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

export function clearStudioHandoff(): void {
  if (typeof window === "undefined") return;
  try {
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
