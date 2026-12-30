"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { apiFetch } from "@/lib/api/client";
import { useIsClient } from "@/lib/clientHydration";
import { BoardStage } from "@/components/board/BoardContainer";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import {
  buildCanonicalGameKey,
  computeMoveAccuracy,
  loadPersistedGameAnalysis,
  resolveStudioAnalysisView,
  savePersistedGameAnalysis,
  type PersistedGameAnalysis,
  type StudioAnalysisStatus,
} from "@/lib/chess/gameAccuracy";
import { BoardDock } from "@/components/board/BoardDock";
import {
  EvalBar,
  formatEvalLabel,
  type EvalScore,
} from "@/components/board/EvalBar";
import { AppShell } from "@/components/shell/AppShell";
import {
  StockfishWorkerEngine,
  buildLichessCloudEvalUrl,
  type StockfishEvalResult,
} from "@/lib/chess/stockfishWorker";
import {
  buildChapterMainlinePgn,
  buildStudyChapterFromMoves,
  loadStoredStudies,
  persistStoredStudies,
  type StoredStudy,
} from "@/lib/chess/studies";
import {
  formatFigurineSan,
  getMaterialDiff,
  isPromotionMove,
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  toDests,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import {
  isRedundantEngineComment,
} from "@/lib/chess/coachExplanation";
import {
  COACH_ENGINE_VERSION,
  COACH_PROMPT_VERSION,
  buildCoachCacheKey,
  buildDeterministicStudioCoaching,
  clearCachedCoachEntry,
  generateByokStudioCoachExplanation,
  type CoachExplanationSource,
} from "@/lib/chess/studioCoachLlm";
import { resolveOpeningInfo } from "@/lib/chess/openingResolver";
import { MiddlegamePlanCard } from "@/components/training/MiddlegamePlanCard";
import { resolveMiddlegamePlan } from "@/lib/chess/middlegamePlans";
import {
  MAIA_ELO_TIERS,
  MaiaSparringClient,
  evaluateBotPracticeSession,
  getMaiaBotPersona,
  type BotSessionSummary,
  type MaiaEloTier,
  type MaiaMoveResult,
  type MaiaStatus,
} from "@/lib/chess/maiaSparring";
import {
  classifyMoveQuality,
  parseDirectFenOrPgnInput,
} from "@/lib/chess/moveClassifier";
import { loadByokSettings } from "@/lib/aow/byokStorage";
import {
  applyOcrCandidateFix,
  dropOcrTokenAt,
  extractScoresheetMovesWithFallback,
  fileToCompressedDataUrl,
  type OcrReviewState,
} from "@/lib/chess/scoresheetOcr";
import { getOtbPhotoBlob } from "@/lib/storage/offlineDb";
import { removeOfflineMutationByPhotoBlobId } from "@/lib/storage/offlineSync";
import { persistStudyToCloud } from "@/lib/training/cloudSync";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  STUDIO_HANDOFF_EVENT,
  SYNC_EVENT,
  clearStudioHandoff,
  consumeStudioHandoff,
  loadCachedLichessSync,
  peekStudioHandoff,
  type StudioHandoffPayload,
  type StudioSourceKind,
} from "@/lib/training/hub";

type MoveQuality = "brilliant" | "great" | "inaccuracy" | "mistake" | "blunder";

interface PlySnapshot {
  fen: string;
  san?: string;
  from?: Key;
  to?: Key;
  evalScore?: EvalScore;
  comment?: string;
  quality?: MoveQuality;
  cpLoss?: number;
}

const cloudEvalCache = new Map<string, EvalScore | null>();
const stockfishEvalCache = new Map<string, StockfishEvalResult>();

function parsePgnEvalComment(comment?: string): EvalScore | undefined {
  if (!comment) return undefined;
  const m = comment.match(/\[%eval\s+(#?[+-]?\d+(?:\.\d+)?)\]/);
  if (!m) return undefined;
  const raw = m[1];
  if (raw.startsWith("#")) {
    const mate = Number.parseInt(raw.slice(1), 10);
    if (Number.isFinite(mate) && mate !== 0) {
      return { mate, source: "pgn" };
    }
    return undefined;
  }
  const pawns = Number.parseFloat(raw);
  if (!Number.isFinite(pawns)) return undefined;
  return { cp: Math.round(pawns * 100), source: "pgn" };
}

function cleanPgnComment(comment?: string): string | undefined {
  if (!comment) return undefined;
  const stripped = comment
    .replace(/\[%(?:eval|clk|cal|csl)[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || undefined;
}

function evalToCappedCp(score: EvalScore): number {
  if (typeof score.mate === "number") {
    return score.mate > 0 ? 1000 : -1000;
  }
  return Math.max(-1000, Math.min(1000, score.cp ?? 0));
}

function classifyMoveFromCommentsAndEval(
  before: EvalScore | undefined,
  after: EvalScore | undefined,
  moverIsWhite: boolean,
  comment?: string,
  bestMoveMatched?: boolean,
): { quality?: MoveQuality; cpLoss?: number } {
  const lower = (comment ?? "").toLowerCase();
  let cpLoss: number | undefined;
  let quality: MoveQuality | undefined;

  if (before && after) {
    const bCp = evalToCappedCp(before);
    const aCp = evalToCappedCp(after);
    const loss = moverIsWhite ? bCp - aCp : aCp - bCp;
    cpLoss = Math.max(0, Math.round(loss));
    const gain = moverIsWhite ? aCp - bCp : bCp - aCp;
    if (cpLoss >= 200) quality = "blunder";
    else if (cpLoss >= 100) quality = "mistake";
    else if (cpLoss >= 50) quality = "inaccuracy";
    else if (bestMoveMatched && gain >= 120) quality = "brilliant";
    else if (bestMoveMatched && cpLoss <= 10 && Math.abs(bCp) >= 80) quality = "great";
  }

  if (!quality) {
    if (lower.includes("blunder")) quality = "blunder";
    else if (lower.includes("mistake")) quality = "mistake";
    else if (lower.includes("inaccuracy")) quality = "inaccuracy";
    else if (lower.includes("brilliant")) quality = "brilliant";
  }

  return { quality, cpLoss };
}

function estimateFenEval(fen: string): EvalScore {
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) {
      return { mate: chess.turn() === "w" ? -1 : 1, source: "estimate" };
    }
    if (chess.isDraw()) {
      return { cp: 0, source: "estimate" };
    }
    const matCp = getMaterialDiff(fen) * 100;
    const tempo = chess.turn() === "w" ? 12 : -12;
    return { cp: matCp + tempo, source: "estimate" };
  } catch {
    return { cp: 0, source: "estimate" };
  }
}

interface GameMeta {
  title: string;
  white: string;
  black: string;
  result: string;
  date: string;
  eco: string;
  openingName: string;
}

interface ValidateApiResponse {
  kind: "pgn" | "fen";
  valid: boolean;
  ply_count: number;
}

const DEFAULT_META: GameMeta = {
  title: "Analysis Scratchpad",
  white: "White",
  black: "Black",
  result: "*",
  date: "",
  eco: "",
  openingName: "",
};

const PROMOTION_CHOICES: { piece: "q" | "r" | "b" | "n"; label: string; glyph: string }[] = [
  { piece: "q", label: "Queen", glyph: "♕" },
  { piece: "r", label: "Rook", glyph: "♖" },
  { piece: "b", label: "Bishop", glyph: "♗" },
  { piece: "n", label: "Knight", glyph: "♘" },
];

function buildPgnFromTimeline(timeline: PlySnapshot[], meta: GameMeta): string {
  const initialFen = timeline[0]?.fen ?? DEFAULT_POSITION;
  const chess = new Chess(initialFen);
  chess.setHeader("Event", meta.title || "Analysis Scratchpad");
  chess.setHeader("White", meta.white || "White");
  chess.setHeader("Black", meta.black || "Black");
  if (meta.result) chess.setHeader("Result", meta.result);
  if (meta.date) chess.setHeader("Date", meta.date);
  if (meta.eco) chess.setHeader("ECO", meta.eco);
  if (meta.openingName) chess.setHeader("Opening", meta.openingName);
  if (initialFen !== DEFAULT_POSITION) {
    chess.setHeader("SetUp", "1");
    chess.setHeader("FEN", initialFen);
  }
  for (let i = 1; i < timeline.length; i++) {
    const snap = timeline[i];
    if (snap.san) chess.move(snap.san);
  }
  return chess.pgn();
}

function extractRawPgnHeaders(rawText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /^\s*\[([A-Za-z0-9_]+)\s+"([^"]*)"\]\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawText)) !== null) {
    out[match[1]] = match[2].trim();
  }
  return out;
}

function isPlaceholderName(name?: string | null): boolean {
  if (!name) return true;
  const clean = name.trim().toLowerCase();
  return !clean || clean === "?" || clean === "white" || clean === "black";
}

function parseTextToTimeline(rawText: string): {
  timeline: PlySnapshot[];
  meta: GameMeta;
} {
  const trimmed = rawText.trim();
  if (!trimmed) throw new Error("Paste a PGN game or a FEN position first.");

  if (!trimmed.includes("\n") && trimmed.split("/").length === 8) {
    const chess = new Chess(trimmed);
    return {
      timeline: [{ fen: chess.fen() }],
      meta: { ...DEFAULT_META, title: "Custom FEN Position" },
    };
  }

  const rawHeaders = extractRawPgnHeaders(trimmed);
  const parsed = new Chess();
  try {
    parsed.loadPgn(trimmed);
  } catch {
    // Fallback for loosely formatted OTB scoresheets or nested RAV variations
    const normalized = trimmed.replace(/\r\n/g, "\n");
    const lines = normalized.split("\n");
    const moveLines = lines.filter((l) => !l.trim().startsWith("["));
    let stripped = moveLines.join(" ").replace(/\{[^}]*\}/g, " ");
    let prev = "";
    while (stripped !== prev) {
      prev = stripped;
      stripped = stripped.replace(/\([^()]*\)/g, " ");
    }
    const tokens = stripped
      .replace(/\$\d+/g, " ")
      .replace(/\d+\.+/g, " ")
      .split(/\s+/)
      .filter((t) => t && !["1-0", "0-1", "1/2-1/2", "*"].includes(t));
    if (rawHeaders.FEN) {
      try {
        parsed.load(rawHeaders.FEN);
      } catch {
        // fallback to default starting position
      }
    }
    for (const tok of tokens) {
      try {
        parsed.move(tok);
      } catch {
        break;
      }
    }
  }
  const headers: Record<string, string | undefined> = {
    ...rawHeaders,
    ...parsed.getHeaders(),
  };
  const commentByFen = new Map<string, string>();
  for (const entry of parsed.getComments()) {
    commentByFen.set(entry.fen, entry.comment);
  }
  const startFen = headers.FEN || DEFAULT_POSITION;
  const replay = new Chess(startFen);
  const verboseMoves = parsed.history({ verbose: true });

  const rootComment = commentByFen.get(replay.fen());
  const timeline: PlySnapshot[] = [
    {
      fen: replay.fen(),
      evalScore: parsePgnEvalComment(rootComment),
      comment: cleanPgnComment(rootComment),
    },
  ];
  for (const m of verboseMoves) {
    const prevEval = timeline[timeline.length - 1]?.evalScore;
    const moverIsWhite = replay.turn() === "w";
    replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    const afterFen = replay.fen();
    const rawComment = commentByFen.get(afterFen);
    const evalScore = parsePgnEvalComment(rawComment);
    const { quality, cpLoss } = classifyMoveFromCommentsAndEval(
      prevEval,
      evalScore,
      moverIsWhite,
      rawComment,
    );
    timeline.push({
      fen: afterFen,
      san: m.san,
      from: m.from as Key,
      to: m.to as Key,
      evalScore,
      comment: cleanPgnComment(rawComment),
      quality,
      cpLoss,
    });
  }

  const white =
    headers.White && !isPlaceholderName(headers.White)
      ? headers.White
      : "White";
  const black =
    headers.Black && !isPlaceholderName(headers.Black)
      ? headers.Black
      : "Black";
  const event = headers.Event && headers.Event !== "?" ? headers.Event : "";

  return {
    timeline,
    meta: {
      title: event || `${white} vs. ${black}`,
      white,
      black,
      result: headers.Result || "*",
      date: headers.Date && !headers.Date.includes("?") ? headers.Date : "",
      eco: headers.ECO || "",
      openingName: headers.Opening || "",
    },
  };
}

type StudioTab = "moves" | "import";
type MobileInspectorTab = "scoresheet" | "coach" | "lines" | "opening";

interface ScoresheetBackup {
  timeline: PlySnapshot[];
  meta: GameMeta;
  currentPly: number;
  sourceKind: StudioSourceKind;
}

const EMPTY_TIMELINE: PlySnapshot[] = [{ fen: DEFAULT_POSITION }];

function parseHandoffTimeline(
  pgn: string,
  fallbackPgn?: string,
): ReturnType<typeof parseTextToTimeline> {
  let primary: ReturnType<typeof parseTextToTimeline> | null = null;
  let primaryErr: unknown = null;
  if (pgn.trim()) {
    try {
      primary = parseTextToTimeline(pgn);
    } catch (err) {
      primaryErr = err;
    }
  }
  if (primary && primary.timeline.length > 1) {
    return primary;
  }
  if (fallbackPgn && fallbackPgn.trim()) {
    try {
      const fb = parseTextToTimeline(fallbackPgn);
      if (fb.timeline.length > 1 || !primary) {
        return fb;
      }
    } catch {
      // ignore fallback error if primary succeeded with 1 ply
    }
  }
  if (primary) return primary;
  throw primaryErr instanceof Error
    ? primaryErr
    : new Error("Could not parse PGN.");
}

interface ResolvedHandoffState {
  handoffId?: string;
  timeline: PlySnapshot[];
  meta: GameMeta;
  sourceKind: StudioSourceKind;
  orientation: Color | null;
  photoBlobId?: string;
  photoFileName?: string;
  botSessionSummary?: BotSessionSummary;
}

function resolveStudyChapterFromParams(
  studyId: string | null,
  chapterParam: string | null,
): ResolvedHandoffState | null {
  if (!studyId) return null;
  const studies = loadStoredStudies();
  const study = studies.find(
    (s) => s.local_id === studyId || s.lichess_study_id === studyId,
  );
  if (!study || study.chapters.length === 0) return null;

  let chapter = study.chapters[0];
  if (chapterParam !== null && chapterParam !== "") {
    const asNum = Number(chapterParam);
    if (
      Number.isInteger(asNum) &&
      asNum >= 0 &&
      asNum < study.chapters.length
    ) {
      chapter = study.chapters[asNum];
    } else {
      const byIndex = study.chapters.find(
        (c) => String(c.index) === chapterParam,
      );
      if (byIndex) chapter = byIndex;
    }
  }

  const rawPgn = chapter.pgn?.trim() || "";
  const fallbackPgn = buildChapterMainlinePgn(study.name, chapter);
  const parsed = parseHandoffTimeline(rawPgn || fallbackPgn, fallbackPgn);
  const rawHeaders = extractRawPgnHeaders(rawPgn);
  const resolvedWhite = !isPlaceholderName(parsed.meta.white)
    ? parsed.meta.white
    : !isPlaceholderName(rawHeaders.White)
      ? rawHeaders.White.trim()
      : "White";
  const resolvedBlack = !isPlaceholderName(parsed.meta.black)
    ? parsed.meta.black
    : !isPlaceholderName(rawHeaders.Black)
      ? rawHeaders.Black.trim()
      : "Black";
  const resolvedResult =
    parsed.meta.result && parsed.meta.result !== "*"
      ? parsed.meta.result
      : rawHeaders.Result || "*";
  const resolvedDate =
    parsed.meta.date ||
    (rawHeaders.Date && !rawHeaders.Date.includes("?") ? rawHeaders.Date : "");

  return {
    timeline: parsed.timeline,
    meta: {
      ...parsed.meta,
      title: `${study.name} · ${chapter.name}`,
      white: resolvedWhite,
      black: resolvedBlack,
      result: resolvedResult,
      date: resolvedDate,
      eco: parsed.meta.eco || chapter.eco || "",
      openingName: parsed.meta.openingName || chapter.opening || "",
    },
    sourceKind: "study",
    orientation: chapter.orientation === "black" ? "black" : "white",
  };
}

function resolveGameByIdFromParams(
  gameId: string | null,
): ResolvedHandoffState | null {
  if (!gameId) return null;
  // 1) Saved workbench / OTB / Bot sparring games
  const wbGame = loadSavedWorkbenchGames().find((g) => g.id === gameId);
  if (wbGame && wbGame.pgn?.trim()) {
    try {
      const parsed = parseHandoffTimeline(wbGame.pgn);
      return {
        timeline: parsed.timeline,
        meta: {
          ...parsed.meta,
          title: wbGame.title || parsed.meta.title,
          white: wbGame.white || parsed.meta.white,
          black: wbGame.black || parsed.meta.black,
          result: wbGame.result || parsed.meta.result,
          date: wbGame.date || parsed.meta.date,
        },
        sourceKind: "otb",
        orientation: null,
      };
    } catch {
      // fall through
    }
  }
  // 2) Synced Lichess games
  const synced = loadCachedLichessSync()?.recent_games?.find(
    (g) => g.id === gameId,
  );
  if (synced && synced.pgn?.trim()) {
    try {
      const parsed = parseHandoffTimeline(synced.pgn);
      return {
        timeline: parsed.timeline,
        meta: {
          ...parsed.meta,
          title: `${synced.opening_name ?? "Lichess Game"} vs ${synced.opponent_name}`,
          eco: parsed.meta.eco || synced.eco || "",
          openingName: parsed.meta.openingName || synced.opening_name || "",
        },
        sourceKind: "lichess",
        orientation: synced.user_color === "black" ? "black" : "white",
      };
    } catch {
      // fall through
    }
  }
  // 3) Stored study chapters
  for (const study of loadStoredStudies()) {
    for (const ch of study.chapters) {
      if (
        `${study.local_id}:${ch.index}` === gameId ||
        ch.lichess_chapter_id === gameId
      ) {
        return resolveStudyChapterFromParams(study.local_id, String(ch.index));
      }
    }
  }
  return null;
}

function StudioContent({
  handoffParam = null,
  studyParam,
  chapterParam,
  gameParam = null,
  plyParam = null,
  sparParam: _sparParam = null,
  eloParam = null,
}: {
  handoffParam?: string | null;
  studyParam: string | null;
  chapterParam: string | null;
  gameParam?: string | null;
  plyParam?: string | null;
  sparParam?: string | null;
  eloParam?: string | null;
}) {
  void _sparParam;
  const isClient = useIsClient();
  const [tab, setTab] = useState<StudioTab>("moves");
  const [mobileInspectorTab, setMobileInspectorTab] =
    useState<MobileInspectorTab>("scoresheet");
  const [mobileControlsExpanded, setMobileControlsExpanded] = useState(false);
  const initialMaiaElo: MaiaEloTier = (() => {
    const parsed = Number(eloParam);
    return (MAIA_ELO_TIERS as readonly number[]).includes(parsed)
      ? (parsed as MaiaEloTier)
      : 1500;
  })();
  // Never auto-initialize Maia on study/game load; start only after explicit user click.
  const [studioMaiaStatus, setStudioMaiaStatus] = useState<MaiaStatus>("idle");
  const [studioMaiaElo, setStudioMaiaElo] = useState<MaiaEloTier>(initialMaiaElo);
  const [studioMaiaThinking, setStudioMaiaThinking] = useState(false);
  const [studioMaiaLastInfo, setStudioMaiaLastInfo] = useState<MaiaMoveResult | null>(null);
  const [studioBotSummaryOverride, setStudioBotSummary] = useState<
    BotSessionSummary | null | undefined
  >(undefined);
  const [studioPlanModalOpen, setStudioPlanModalOpen] = useState(false);
  const studioMaiaRef = useRef<MaiaSparringClient | null>(null);
  const maiaSessionGenRef = useRef(0);
  const maiaInitInFlightRef = useRef(false);
  const activeSfLinesRef = useRef<StockfishEvalResult["lines"]>([]);
  const studioBotStartPlyRef = useRef(0);
  const studioBotTargetMovesRef = useRef<string[]>([]);
  const studioTimelineRef = useRef<PlySnapshot[]>([]);
  const studioCurrentPlyRef = useRef(0);

  const resetStudioMaia = useCallback(() => {
    maiaSessionGenRef.current += 1;
    maiaInitInFlightRef.current = false;
    studioMaiaRef.current?.dispose();
    studioMaiaRef.current = null;
    setStudioMaiaStatus("idle");
    setStudioMaiaThinking(false);
    setStudioMaiaLastInfo(null);
  }, []);

  const startStudioMaia = useCallback(async (targetElo: MaiaEloTier) => {
    if (maiaInitInFlightRef.current) return;
    maiaInitInFlightRef.current = true;
    const gen = ++maiaSessionGenRef.current;
    studioBotStartPlyRef.current = studioCurrentPlyRef.current;
    studioBotTargetMovesRef.current = studioTimelineRef.current
      .slice(1, studioCurrentPlyRef.current + 1)
      .map((snap) => snap.san ?? "")
      .filter(Boolean);
    setStudioBotSummary(null);
    setStudioMaiaStatus("loading");
    setStudioMaiaThinking(false);
    setStudioMaiaLastInfo(null);
    try {
      if (!studioMaiaRef.current) {
        studioMaiaRef.current = new MaiaSparringClient(targetElo);
      }
      const result = await studioMaiaRef.current.initWithStatus(targetElo, 4500);
      if (maiaSessionGenRef.current !== gen) return;
      if (result.status === "ready") {
        setStudioMaiaStatus("ready");
      } else {
        studioMaiaRef.current?.dispose();
        studioMaiaRef.current = null;
        setStudioMaiaStatus("unavailable");
      }
    } catch {
      if (maiaSessionGenRef.current !== gen) return;
      studioMaiaRef.current?.dispose();
      studioMaiaRef.current = null;
      setStudioMaiaStatus("unavailable");
    } finally {
      if (maiaSessionGenRef.current === gen) {
        maiaInitInFlightRef.current = false;
      }
    }
  }, []);
  const [directLoadInput, setDirectLoadInput] = useState("");
  const [directLoadError, setDirectLoadError] = useState<string | null>(null);
  const [directLoadDrawerOpen, setDirectLoadDrawerOpen] = useState(false);
  const [savedScoresheetBackup, setSavedScoresheetBackup] =
    useState<ScoresheetBackup | null>(null);
  const [timelineOverride, setTimelineRaw] = useState<PlySnapshot[] | null>(null);
  const [currentPly, setCurrentPly] = useState(0);
  const [metaOverride, setMeta] = useState<GameMeta | null>(null);
  const [sourceKindOverride, setSourceKind] = useState<StudioSourceKind | null>(null);
  const [orientationOverride, setOrientationRaw] = useState<Color | null>(null);
  const [boardTheme, setBoardTheme] = useBoardTheme();
  const [clearShapesToken, setClearShapesToken] = useState(0);
  const [otbPhotoIdOverride, setOtbPhotoIdOverride] = useState<string | null>(null);
  const [otbPhotoNameOverride, setOtbPhotoNameOverride] = useState<string | null>(null);
  const [otbPhotoEntry, setOtbPhotoEntry] = useState<{ blobId: string; url: string } | null>(null);
  const [otbPhotoOpen, setOtbPhotoOpen] = useState(true);
  const [pendingPromotion, setPendingPromotion] = useState<{
    orig: Key;
    dest: Key;
  } | null>(null);

  const initialHandoff = useMemo<ResolvedHandoffState | null>(() => {
    if (!isClient) return null;
    const handoff = peekStudioHandoff();
    const hasFreshExplicitHandoff =
      Boolean(handoff?.pgn || handoff?.fallbackPgn || handoff?.photoBlobId) &&
      (Boolean(handoffParam) || handoff?.source !== "study");

    if (gameParam && !handoffParam) {
      const resolvedGame = resolveGameByIdFromParams(gameParam);
      if (resolvedGame) return resolvedGame;
    }

    if (studyParam && !hasFreshExplicitHandoff) {
      const handoffMatchesRoute =
        Boolean(handoff?.pgn || handoff?.fallbackPgn) &&
        handoff?.studyId === studyParam &&
        (chapterParam === null ||
          chapterParam === "" ||
          String(handoff?.chapterIndex ?? "") === chapterParam);
      if (handoffMatchesRoute && handoff) {
        try {
          const parsed = parseHandoffTimeline(
            handoff.pgn || handoff.fallbackPgn || "",
            handoff.fallbackPgn,
          );
          const resolvedWhite = !isPlaceholderName(parsed.meta.white)
            ? parsed.meta.white
            : !isPlaceholderName(handoff.white)
              ? handoff.white!.trim()
              : "White";
          const resolvedBlack = !isPlaceholderName(parsed.meta.black)
            ? parsed.meta.black
            : !isPlaceholderName(handoff.black)
              ? handoff.black!.trim()
              : "Black";
          const resolvedResult =
            parsed.meta.result && parsed.meta.result !== "*"
              ? parsed.meta.result
              : handoff.result || "*";
          const resolvedDate = parsed.meta.date || handoff.date || "";
          return {
            handoffId: handoff.handoffId,
            timeline: parsed.timeline,
            meta: {
              ...parsed.meta,
              title: handoff.title || parsed.meta.title,
              white: resolvedWhite,
              black: resolvedBlack,
              result: resolvedResult,
              date: resolvedDate,
              eco: parsed.meta.eco || handoff.eco || "",
              openingName: parsed.meta.openingName || handoff.openingName || "",
            },
            sourceKind: (handoff.source ?? "study") as StudioSourceKind,
            orientation: handoff.orientation ?? null,
            photoBlobId: handoff.photoBlobId,
            photoFileName: handoff.photoFileName,
          };
        } catch {
          // fall through to stored study lookup
        }
      }
      try {
        const resolved = resolveStudyChapterFromParams(studyParam, chapterParam);
        if (resolved) return resolved;
      } catch {
        // fall through to generic handoff if present
      }
    }

    if (!handoff?.pgn && !handoff?.fallbackPgn && !handoff?.photoBlobId) {
      return gameParam ? resolveGameByIdFromParams(gameParam) : null;
    }
    try {
      const parsed =
        handoff.pgn || handoff.fallbackPgn
          ? parseHandoffTimeline(
              handoff.pgn || handoff.fallbackPgn || "",
              handoff.fallbackPgn,
            )
          : { timeline: EMPTY_TIMELINE, meta: DEFAULT_META };
      const isOtbHandoff = handoff.source === "otb" || Boolean(handoff.photoBlobId);
      const rawWhiteCandidate = !isPlaceholderName(parsed.meta.white)
        ? parsed.meta.white
        : !isPlaceholderName(handoff.white)
          ? handoff.white!.trim()
          : null;
      const rawBlackCandidate = !isPlaceholderName(parsed.meta.black)
        ? parsed.meta.black
        : !isPlaceholderName(handoff.black)
          ? handoff.black!.trim()
          : null;
      const resolvedWhite =
        rawWhiteCandidate ??
        (isOtbHandoff && rawBlackCandidate ? "Opponent" : "White");
      const resolvedBlack =
        rawBlackCandidate ??
        (isOtbHandoff && rawWhiteCandidate ? "Opponent" : "Black");
      const resolvedResult =
        parsed.meta.result && parsed.meta.result !== "*"
          ? parsed.meta.result
          : handoff.result || "*";
      const resolvedDate = parsed.meta.date || handoff.date || "";
      return {
        handoffId: handoff.handoffId,
        timeline: parsed.timeline,
        meta: {
          ...parsed.meta,
          title: handoff.title || parsed.meta.title,
          white: resolvedWhite,
          black: resolvedBlack,
          result: resolvedResult,
          date: resolvedDate,
          eco: parsed.meta.eco || handoff.eco || "",
          openingName: parsed.meta.openingName || handoff.openingName || "",
        },
        sourceKind: (handoff.source ?? "scratchpad") as StudioSourceKind,
        orientation: handoff.orientation ?? null,
        photoBlobId: handoff.photoBlobId,
        photoFileName: handoff.photoFileName,
        botSessionSummary: handoff.botSessionSummary,
      };
    } catch {
      if (handoff.photoBlobId) {
        const rawWhite = !isPlaceholderName(handoff.white)
          ? handoff.white!.trim()
          : null;
        const rawBlack = !isPlaceholderName(handoff.black)
          ? handoff.black!.trim()
          : null;
        return {
          handoffId: handoff.handoffId,
          timeline: EMPTY_TIMELINE,
          meta: {
            ...DEFAULT_META,
            title: handoff.title || "OTB Scoresheet",
            white: rawWhite ?? (rawBlack ? "Opponent" : "White"),
            black: rawBlack ?? (rawWhite ? "Opponent" : "Black"),
            result: handoff.result || "*",
            date: handoff.date || "",
            eco: handoff.eco || "",
            openingName: handoff.openingName || "",
          },
          sourceKind: (handoff.source ?? "otb") as StudioSourceKind,
          orientation: handoff.orientation ?? null,
          photoBlobId: handoff.photoBlobId,
          photoFileName: handoff.photoFileName,
          botSessionSummary: handoff.botSessionSummary,
        };
      }
      return null;
    }
  }, [isClient, handoffParam, studyParam, chapterParam, gameParam]);

  const timeline = timelineOverride ?? initialHandoff?.timeline ?? EMPTY_TIMELINE;
  const meta = metaOverride ?? initialHandoff?.meta ?? DEFAULT_META;
  const sourceKind = sourceKindOverride ?? initialHandoff?.sourceKind ?? "scratchpad";
  const orientation: Color =
    orientationOverride ?? initialHandoff?.orientation ?? "white";
  const studioBotSummary =
    studioBotSummaryOverride === undefined
      ? (initialHandoff?.botSessionSummary ?? null)
      : studioBotSummaryOverride;

  // Hydrate initial ply from ?ply=<n> cleanly once without remounting on move navigation
  const urlPlyAppliedRef = useRef(false);
  useEffect(() => {
    if (!isClient || urlPlyAppliedRef.current || !plyParam) return;
    if (timeline.length <= 1) return;
    const parsed = Number.parseInt(plyParam, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(0, Math.min(timeline.length - 1, parsed));
    urlPlyAppliedRef.current = true;
    const t = window.setTimeout(() => setCurrentPly(clamped), 0);
    return () => window.clearTimeout(t);
  }, [isClient, plyParam, timeline.length]);

  // Keep ?ply=<currentPly> synced when reviewing a deep-linked game or study
  useEffect(() => {
    if (!isClient || (!gameParam && !studyParam)) return;
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (String(currentPly) === sp.get("ply")) return;
    sp.set("ply", String(currentPly));
    window.history.replaceState(null, "", `${window.location.pathname}?${sp.toString()}`);
  }, [currentPly, gameParam, isClient, studyParam]);

  const resolvedOpening = useMemo(
    () =>
      resolveOpeningInfo({
        openingName: meta.openingName,
        eco: meta.eco,
        movesSan: timeline
          .slice(1)
          .map((s) => s.san ?? "")
          .filter(Boolean),
        customStartFen: (timeline[0]?.fen ?? DEFAULT_POSITION) !== DEFAULT_POSITION,
      }),
    [meta.eco, meta.openingName, timeline],
  );

  const activeMiddlegamePlan = useMemo(
    () =>
      resolveMiddlegamePlan({
        eco: resolvedOpening.eco || meta.eco,
        openingName: resolvedOpening.name || meta.openingName,
      }),
    [meta.eco, meta.openingName, resolvedOpening.eco, resolvedOpening.name],
  );

  useEffect(() => {
    return () => {
      maiaSessionGenRef.current += 1;
      studioMaiaRef.current?.dispose();
      studioMaiaRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!studioPlanModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStudioPlanModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [studioPlanModalOpen]);

  const setTimeline = useCallback(
    (next: PlySnapshot[] | ((prev: PlySnapshot[]) => PlySnapshot[])) => {
      setTimelineRaw((prev) => {
        const current = prev ?? initialHandoff?.timeline ?? EMPTY_TIMELINE;
        return typeof next === "function" ? next(current) : next;
      });
    },
    [initialHandoff],
  );

  const setOrientation = useCallback(
    (next: Color | ((prev: Color) => Color)) => {
      setOrientationRaw((prev) => {
        const current = prev ?? initialHandoff?.orientation ?? "white";
        return typeof next === "function" ? next(current) : next;
      });
    },
    [initialHandoff],
  );

  const [importInput, setImportInput] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importNotice, setImportNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const activeMoveBtnRef = useRef<HTMLButtonElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const scoresheetScrollRef = useRef<HTMLDivElement | null>(null);
  const [otbPhotoDismissed, setOtbPhotoDismissed] = useState(false);

  const activePhotoBlobId = otbPhotoDismissed
    ? null
    : (otbPhotoIdOverride ?? initialHandoff?.photoBlobId ?? null);
  const activePhotoName =
    otbPhotoNameOverride ?? initialHandoff?.photoFileName ?? "OTB Scoresheet";
  const otbPhotoUrl =
    activePhotoBlobId && otbPhotoEntry?.blobId === activePhotoBlobId
      ? otbPhotoEntry.url
      : null;

  useEffect(() => {
    if (!activePhotoBlobId) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void (async () => {
      const record = await getOtbPhotoBlob(activePhotoBlobId);
      if (cancelled) return;
      if (record?.blob) {
        objectUrl = URL.createObjectURL(record.blob);
        setOtbPhotoEntry({ blobId: activePhotoBlobId, url: objectUrl });
      } else {
        setOtbPhotoEntry(null);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activePhotoBlobId]);

  const [studioOcrBusy, setStudioOcrBusy] = useState(false);
  const [studioOcrProgress, setStudioOcrProgress] = useState<string | null>(null);
  const [studioOcrReview, setStudioOcrReview] = useState<OcrReviewState | null>(null);
  const [selectedStudioOcrPly, setSelectedStudioOcrPly] = useState<number | null>(null);
  const [studioOcrInlineDraft, setStudioOcrInlineDraft] = useState<{
    plyIndex: number;
    value: string;
  } | null>(null);
  const [studioPhotoLightboxOpen, setStudioPhotoLightboxOpen] = useState(false);
  const [studioPhotoZoom, setStudioPhotoZoom] = useState<1 | 1.5 | 2>(1);
  const [studioOcrNotice, setStudioOcrNotice] = useState<{
    tone: "ok" | "info" | "warn";
    text: string;
    needsByokKey?: boolean;
    byokTipLabel?: string;
  } | null>(null);

  const focusNextStudioIssue = useCallback((review: OcrReviewState) => {
    const firstRed = review.plies.find((p) => p.status === "red");
    const firstSuspect = review.plies.find((p) => p.status === "suspect");
    const firstAmbigAmber = review.plies.find(
      (p) => p.status === "amber" && p.candidates.length > 1,
    );
    const firstAmber = review.plies.find((p) => p.status === "amber");
    setSelectedStudioOcrPly(
      firstRed?.plyIndex ??
        firstSuspect?.plyIndex ??
        firstAmbigAmber?.plyIndex ??
        firstAmber?.plyIndex ??
        null,
    );
  }, []);

  const handleStudioNextAmbiguous = useCallback(() => {
    if (!studioOcrReview) return;
    const issues = studioOcrReview.plies.filter(
      (p) => p.status === "red" || p.status === "suspect" || p.status === "amber",
    );
    if (issues.length === 0) return;
    const curIdx = issues.findIndex((p) => p.plyIndex === selectedStudioOcrPly);
    setSelectedStudioOcrPly(issues[(curIdx + 1) % issues.length].plyIndex);
  }, [selectedStudioOcrPly, studioOcrReview]);

  const syncStudioOcrReviewToBoard = useCallback(
    (
      review: OcrReviewState,
      headerMeta: { title: string; white: string; black: string; result: string },
    ) => {
      if (!review.validPgn) return;
      const headerParts = [
        `[Event "${headerMeta.title}"]`,
        `[White "${headerMeta.white}"]`,
        `[Black "${headerMeta.black}"]`,
        `[Result "${headerMeta.result}"]`,
      ].join("\n");
      const parsed = parseTextToTimeline(`${headerParts}\n\n${review.validPgn}`);
      setTimeline(parsed.timeline);
      setMeta({
        ...parsed.meta,
        title: headerMeta.title,
        white: headerMeta.white,
        black: headerMeta.black,
        result: headerMeta.result,
        date: parsed.meta.date || meta.date,
      });
      setCurrentPly(Math.max(0, parsed.timeline.length - 1));
    },
    [meta.date, setMeta, setTimeline],
  );

  const handleStudioPickCandidate = useCallback(
    (plyIndex: number, chosenSan: string) => {
      if (!studioOcrReview) return;
      const cleaned = chosenSan.trim();
      if (!cleaned) return;
      const next = applyOcrCandidateFix(studioOcrReview, plyIndex, cleaned);
      setStudioOcrReview(next);
      focusNextStudioIssue(next);
      const headerMeta = {
        title: meta.title || "OTB Scoresheet",
        white: meta.white || "White",
        black: meta.black || "Opponent",
        result: meta.result || "*",
      };
      syncStudioOcrReviewToBoard(next, headerMeta);
      const firstRed = next.plies.find((p) => p.status === "red");
      const issueCount = next.redCount + next.suspectCount;
      setStudioOcrNotice({
        tone: issueCount > 0 ? "warn" : "ok",
        text: firstRed
          ? `Read ${next.rawTokens.length} moves (${next.greenCount} verified · ${next.ambiguousCount} ambiguous) — next error "${firstRed.rawToken}".`
          : `✓ All ${next.validSanMoves.length} moves verified legal and loaded on board.`,
      });
    },
    [
      focusNextStudioIssue,
      meta.black,
      meta.result,
      meta.title,
      meta.white,
      studioOcrReview,
      syncStudioOcrReviewToBoard,
    ],
  );

  const handleStudioDropToken = useCallback(
    (plyIndex: number) => {
      if (!studioOcrReview) return;
      const next = dropOcrTokenAt(studioOcrReview, plyIndex);
      setStudioOcrReview(next.plies.length > 0 ? next : null);
      focusNextStudioIssue(next);
      if (next.plies.length === 0) {
        setStudioOcrNotice({
          tone: "info",
          text: "Dropped the last OCR token. Run Auto-Read again or play moves directly on the board.",
        });
        return;
      }
      const headerMeta = {
        title: meta.title || "OTB Scoresheet",
        white: meta.white || "White",
        black: meta.black || "Opponent",
        result: meta.result || "*",
      };
      syncStudioOcrReviewToBoard(next, headerMeta);
      const firstRed = next.plies.find((p) => p.status === "red");
      setStudioOcrNotice({
        tone: next.redCount > 0 ? "warn" : "ok",
        text: firstRed
          ? `Dropped stray token — ${next.validSanMoves.length} legal moves loaded; next illegal token "${firstRed.rawToken}".`
          : `✓ Dropped stray token — ${next.validSanMoves.length} legal moves verified on board.`,
      });
    },
    [
      focusNextStudioIssue,
      meta.black,
      meta.result,
      meta.title,
      meta.white,
      studioOcrReview,
      syncStudioOcrReviewToBoard,
    ],
  );

  const handleStudioPhotoOcr = useCallback(async () => {
    if (!activePhotoBlobId || studioOcrBusy) return;
    const byok = loadByokSettings();
    setStudioOcrBusy(true);
    setStudioOcrProgress("Preparing image…");
    setStudioOcrNotice(null);
    try {
      const record = await getOtbPhotoBlob(activePhotoBlobId);
      if (!record?.blob) {
        setStudioOcrNotice({
          tone: "warn",
          text: "Scoresheet photo blob is not available locally on this device.",
        });
        return;
      }
      const dataUrl = await fileToCompressedDataUrl(record.blob);
      const res = await extractScoresheetMovesWithFallback({
        imageDataUrl: dataUrl,
        byok,
        onProgress: setStudioOcrProgress,
      });
      const nextWhite = res.white || meta.white || "White";
      const nextBlack = res.black || meta.black || "Opponent";
      const nextResult = res.result && res.result !== "*" ? res.result : meta.result || "*";
      const nextTitle = res.event || meta.title || "OTB Scoresheet";
      const headerParts = [
        `[Event "${nextTitle}"]`,
        `[White "${nextWhite}"]`,
        `[Black "${nextBlack}"]`,
        `[Result "${nextResult}"]`,
      ].join("\n");
      const enginePrefix = `[${res.engineLabel}] `;
      const isLocal = res.engine === "local";

      if (res.review.plies.length > 0) {
        setStudioOcrReview(res.review);
        focusNextStudioIssue(res.review);
      } else {
        setStudioOcrReview(null);
        setSelectedStudioOcrPly(null);
      }

      if (res.validPgn) {
        const parsed = parseTextToTimeline(`${headerParts}\n\n${res.validPgn}`);
        setTimeline(parsed.timeline);
        setMeta({
          ...parsed.meta,
          title: nextTitle,
          white: nextWhite,
          black: nextBlack,
          result: nextResult,
          date: parsed.meta.date || meta.date,
        });
        setCurrentPly(0);
        if (res.review.redCount === 0) {
          removeOfflineMutationByPhotoBlobId(activePhotoBlobId);
        }
        setStudioOcrNotice({
          tone: res.flaggedToken ? "warn" : "ok",
          text: res.flaggedToken
            ? `${enginePrefix}Read ${res.review.rawTokens.length} moves (${res.review.greenCount} verified · ${res.review.ambiguousCount} ambiguous · first error "${res.flaggedToken}"). Tap any highlighted move to fix.`
            : `${enginePrefix}✓ Loaded ${res.validSanMoves.length} legal moves (${nextWhite} vs. ${nextBlack}).`,
          needsByokKey: isLocal && !byok.apiKey.trim(),
          byokTipLabel: "Add Vision/BYOK key for handwritten sheets →",
        });
      } else if (res.review.redCount > 0) {
        setMeta({
          ...meta,
          title: nextTitle,
          white: nextWhite,
          black: nextBlack,
          result: nextResult,
        });
        setStudioOcrNotice({
          tone: "warn",
          text: `${enginePrefix}First move "${res.flaggedToken}" needs review — tap a legal suggestion chip below to cascade-check remaining moves.`,
          needsByokKey: isLocal && !byok.apiKey.trim(),
          byokTipLabel: "Add Vision/BYOK key →",
        });
      } else if (res.white || res.black || res.event || (res.result && res.result !== "*")) {
        setMeta({
          ...meta,
          title: nextTitle,
          white: nextWhite,
          black: nextBlack,
          result: nextResult,
        });
        setStudioOcrNotice({
          tone: "warn",
          text: `${enginePrefix}Header details updated, but no readable SAN moves were verified. Play moves directly on the board.`,
          needsByokKey: isLocal && !byok.apiKey.trim(),
          byokTipLabel: "Add Vision/BYOK key →",
        });
      } else {
        setStudioOcrNotice({
          tone: "warn",
          text: isLocal
            ? `${enginePrefix}Offline Browser OCR could not read handwritten moves clearly. Add a Vision/BYOK key (or server GEMINI_API_KEY) for handwritten sheets, or play moves directly on the board.`
            : `${enginePrefix}No readable SAN moves detected in the photo. Enter moves directly on the board.`,
          needsByokKey: isLocal && !byok.apiKey.trim(),
          byokTipLabel: "Set Vision/BYOK key →",
        });
      }
    } catch (err) {
      setStudioOcrNotice({
        tone: "warn",
        text: err instanceof Error ? err.message : "OCR request failed.",
      });
    } finally {
      setStudioOcrBusy(false);
      setStudioOcrProgress(null);
    }
  }, [activePhotoBlobId, focusNextStudioIssue, meta, setMeta, setTimeline, studioOcrBusy]);

  const appliedHandoffIdRef = useRef<string | null>(initialHandoff?.handoffId ?? null);

  useEffect(() => {
    function applyPendingHandoff(handoff: StudioHandoffPayload) {
      resetStudioMaia();
      if (handoff.photoBlobId) {
        setOtbPhotoDismissed(false);
        setOtbPhotoIdOverride(handoff.photoBlobId);
        setOtbPhotoNameOverride(handoff.photoFileName ?? "OTB Scoresheet");
        setOtbPhotoOpen(true);
      } else {
        setOtbPhotoDismissed(true);
        setOtbPhotoIdOverride(null);
        setOtbPhotoNameOverride(null);
        setOtbPhotoOpen(false);
      }
      if (handoff.pgn || handoff.fallbackPgn || handoff.photoBlobId) {
        try {
          const parsed =
            handoff.pgn || handoff.fallbackPgn
              ? parseHandoffTimeline(
                  handoff.pgn || handoff.fallbackPgn || "",
                  handoff.fallbackPgn,
                )
              : { timeline: EMPTY_TIMELINE, meta: DEFAULT_META };
          const resolvedWhite = !isPlaceholderName(parsed.meta.white)
            ? parsed.meta.white
            : !isPlaceholderName(handoff.white)
              ? handoff.white!.trim()
              : "White";
          const resolvedBlack = !isPlaceholderName(parsed.meta.black)
            ? parsed.meta.black
            : !isPlaceholderName(handoff.black)
              ? handoff.black!.trim()
              : "Black";
          const resolvedResult =
            parsed.meta.result && parsed.meta.result !== "*"
              ? parsed.meta.result
              : handoff.result || "*";
          const resolvedDate = parsed.meta.date || handoff.date || "";
          setTimelineRaw(parsed.timeline);
          setMeta({
            ...parsed.meta,
            title: handoff.title || parsed.meta.title,
            white: resolvedWhite,
            black: resolvedBlack,
            result: resolvedResult,
            date: resolvedDate,
            eco: parsed.meta.eco || handoff.eco || "",
            openingName: parsed.meta.openingName || handoff.openingName || "",
          });
          setSourceKind(handoff.source ?? "scratchpad");
          setCurrentPly(0);
          setTab("moves");
          setStudioBotSummary(handoff.botSessionSummary ?? null);
          if (handoff.orientation) setOrientationRaw(handoff.orientation);
        } catch (err) {
          if (handoff.photoBlobId) {
            setTimelineRaw(EMPTY_TIMELINE);
            setMeta({
              ...DEFAULT_META,
              title: handoff.title || "OTB Scoresheet",
              white: handoff.white?.trim() || "White",
              black: handoff.black?.trim() || "Black",
              result: handoff.result || "*",
              date: handoff.date || "",
            });
            setSourceKind(handoff.source ?? "otb");
            setCurrentPly(0);
            setTab("moves");
          } else {
            showToast(
              err instanceof Error ? err.message : "Could not load scoresheet PGN",
            );
          }
        }
      }
      if (
        handoff.source !== "study" &&
        typeof window !== "undefined" &&
        window.location.search.includes("study=")
      ) {
        window.history.replaceState(null, "", "/studio");
      }
      appliedHandoffIdRef.current = handoff.handoffId ?? null;
      clearStudioHandoff(handoff.handoffId);
    }

    // Handle router cache / Activity restorations where a newer handoff arrived without re-running useMemo.
    const pending = peekStudioHandoff();
    let clearTimer: number | null = null;
    if (
      pending &&
      (pending.pgn || pending.fallbackPgn || pending.photoBlobId) &&
      pending.handoffId !== appliedHandoffIdRef.current
    ) {
      window.setTimeout(() => applyPendingHandoff(pending), 0);
    } else if (initialHandoff?.handoffId) {
      const idToClear = initialHandoff.handoffId;
      clearTimer = window.setTimeout(() => {
        clearStudioHandoff(idToClear);
      }, 150);
    }

    function loadHandoffIfPresent() {
      const handoff = consumeStudioHandoff();
      if (handoff) {
        applyPendingHandoff(handoff);
      }
    }

    window.addEventListener(STUDIO_HANDOFF_EVENT, loadHandoffIfPresent);
    return () => {
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      window.removeEventListener(STUDIO_HANDOFF_EVENT, loadHandoffIfPresent);
    };
  }, [initialHandoff, resetStudioMaia, showToast]);

  useEffect(() => {
    const container = scoresheetScrollRef.current;
    const btn = activeMoveBtnRef.current;
    if (!container || !btn) return;
    const stickyOffset = 34;
    const btnTop = btn.offsetTop;
    const btnBottom = btnTop + btn.offsetHeight;
    const viewTop = container.scrollTop + stickyOffset;
    const viewBottom = container.scrollTop + container.clientHeight;
    if (btnTop < viewTop) {
      container.scrollTo({ top: Math.max(0, btnTop - stickyOffset - 4), behavior: "smooth" });
    } else if (btnBottom > viewBottom) {
      container.scrollTo({
        top: btnBottom - container.clientHeight + 8,
        behavior: "smooth",
      });
    }
  }, [currentPly]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPendingPromotion(null);
        setCurrentPly((p) => Math.max(0, p - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPendingPromotion(null);
        setCurrentPly((p) => Math.min(timeline.length - 1, p + 1));
      } else if (e.key === "Home") {
        e.preventDefault();
        setCurrentPly(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setCurrentPly(timeline.length - 1);
      } else if (e.key === "f" || e.key === "F") {
        if (!e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          setOrientation((o) => (o === "white" ? "black" : "white"));
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOrientation, timeline.length]);

  const currentSnap = timeline[currentPly] ?? timeline[0];
  const [cloudEvalMap, setCloudEvalMap] = useState<
    Record<string, EvalScore | null>
  >({});
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [showBestArrow, setShowBestArrow] = useState(true);
  const [sfEvalMap, setSfEvalMap] = useState<Record<string, StockfishEvalResult>>(
    {},
  );
  const [llmCoachByKey, setLlmCoachByKey] = useState<
    Record<
      string,
      {
        explanation: string;
        source: CoachExplanationSource;
        errorCode?: string;
      }
    >
  >({});
  const [llmCoachLoadingKey, setLlmCoachLoadingKey] = useState<string | null>(null);
  const [sfError, setSfError] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [analysisByKey, setAnalysisByKey] = useState<
    Record<
      string,
      {
        status: StudioAnalysisStatus;
        isCached: boolean;
        record: PersistedGameAnalysis | null;
      }
    >
  >({});
  const batchAbortRef = useRef(false);
  const engineRef = useRef<StockfishWorkerEngine | null>(null);

  const canonicalGameKey = useMemo(
    () =>
      buildCanonicalGameKey({
        gameId: gameParam,
        studyId: studyParam,
        chapterIndex: chapterParam,
        startFen: timeline[0]?.fen ?? DEFAULT_POSITION,
        movesSan: timeline
          .slice(1)
          .map((snap) => snap.san ?? "")
          .filter(Boolean),
      }),
    [chapterParam, gameParam, studyParam, timeline],
  );

  const activeGameAnalysis = useMemo<{
    status: StudioAnalysisStatus;
    isCached: boolean;
    record: PersistedGameAnalysis | null;
  }>(() => {
    const inMemory = analysisByKey[canonicalGameKey];
    if (inMemory) return inMemory;
    if (isClient && timeline.length > 1) {
      const persisted = loadPersistedGameAnalysis(canonicalGameKey);
      if (persisted && persisted.plyCount === timeline.length - 1) {
        return { status: "analyzed", isCached: true, record: persisted };
      }
    }
    return { status: "unanalyzed", isCached: false, record: null };
  }, [analysisByKey, canonicalGameKey, isClient, timeline.length]);

  useEffect(() => {
    return () => {
      batchAbortRef.current = true;
      engineRef.current?.terminate();
      engineRef.current = null;
    };
  }, []);

  async function runFullGameAnalysis() {
    if (timeline.length <= 1) return;
    const targetKey = canonicalGameKey;
    const targetTimeline = timeline;
    if (batchProgress) {
      batchAbortRef.current = true;
      setBatchProgress(null);
      const persisted = loadPersistedGameAnalysis(targetKey);
      setAnalysisByKey((prev) => ({
        ...prev,
        [targetKey]:
          persisted && persisted.plyCount === targetTimeline.length - 1
            ? { status: "analyzed", isCached: true, record: persisted }
            : { status: "unanalyzed", isCached: false, record: null },
      }));
      return;
    }
    batchAbortRef.current = false;
    setEngineEnabled(true);
    setSfError(null);
    setAnalysisByKey((prev) => ({
      ...prev,
      [targetKey]: { status: "analyzing", isCached: false, record: null },
    }));
    if (!engineRef.current) {
      engineRef.current = new StockfishWorkerEngine({
        topLines: 3,
        onError: (msg) => setSfError(msg),
      });
    }
    const total = targetTimeline.length;
    const evalsByFen: Record<string, EvalScore> = {};
    const bestMoveByFen: Record<string, string> = {};
    setBatchProgress({ done: 0, total });
    let wasAborted = false;
    try {
      for (let i = 0; i < total; i++) {
        if (batchAbortRef.current) break;
        const fen = targetTimeline[i].fen;
        let res = stockfishEvalCache.get(fen);
        if (!res || (!res.isComplete && res.depth < 12)) {
          try {
            res = await engineRef.current.evaluateOnce(fen, 12);
          } catch {
            res = {
              fen,
              depth: 0,
              score: { cp: 0, source: "stockfish", depth: 0 },
              lines: [],
              isComplete: true,
            };
          }
          if (batchAbortRef.current) break;
          stockfishEvalCache.set(fen, res);
          setSfEvalMap((prev) => ({ ...prev, [fen]: res! }));
        }
        evalsByFen[fen] = res.score;
        if (res.bestMoveUci) {
          bestMoveByFen[fen] = res.bestMoveUci;
        }
        setBatchProgress({ done: i + 1, total });
      }
      wasAborted = batchAbortRef.current;
    } finally {
      setBatchProgress(null);
    }
    if (wasAborted) {
      const persisted = loadPersistedGameAnalysis(targetKey);
      setAnalysisByKey((prev) => ({
        ...prev,
        [targetKey]:
          persisted && persisted.plyCount === targetTimeline.length - 1
            ? { status: "analyzed", isCached: true, record: persisted }
            : { status: "unanalyzed", isCached: false, record: null },
      }));
      return;
    }
    const record: PersistedGameAnalysis = {
      gameKey: targetKey,
      analyzedAt: new Date().toISOString(),
      plyCount: targetTimeline.length - 1,
      evalsByFen,
      bestMoveByFen,
    };
    savePersistedGameAnalysis(record);
    setAnalysisByKey((prev) => ({
      ...prev,
      [targetKey]: { status: "analyzed", isCached: false, record },
    }));
  }

  useEffect(() => {
    if (!engineEnabled || batchProgress) {
      if (!engineEnabled) engineRef.current?.stop();
      return;
    }
    const fen = currentSnap.fen;
    const cached = stockfishEvalCache.get(fen);
    if (cached?.isComplete) return;

    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      if (!engineRef.current) {
        engineRef.current = new StockfishWorkerEngine({
          topLines: 3,
          onError: (msg) => {
            if (active) setSfError(msg);
          },
        });
      }
      engineRef.current.evaluate(fen, {
        depth: 16,
        onUpdate: (res) => {
          stockfishEvalCache.set(res.fen, res);
          if (!active) return;
          setSfError(null);
          setSfEvalMap((prev) => ({ ...prev, [res.fen]: res }));
        },
      });
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [engineEnabled, batchProgress, currentSnap.fen]);

  useEffect(() => {
    if (currentSnap.evalScore) return;
    const fen = currentSnap.fen;
    if (cloudEvalCache.has(fen)) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(buildLichessCloudEvalUrl(fen, 1), {
          signal: controller.signal,
        });
        if (!res.ok) {
          cloudEvalCache.set(fen, null);
          return;
        }
        const data = (await res.json()) as {
          pvs?: { cp?: number; mate?: number }[];
        };
        const pv = data.pvs?.[0];
        const parsed: EvalScore | null =
          pv && typeof pv.mate === "number"
            ? { mate: pv.mate, source: "cloud" }
            : pv && typeof pv.cp === "number"
              ? { cp: pv.cp, source: "cloud" }
              : null;
        cloudEvalCache.set(fen, parsed);
        if (parsed) {
          setCloudEvalMap((prev) => ({ ...prev, [fen]: parsed }));
        }
      } catch {
        // aborted or offline — fallback estimate remains active
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [currentSnap.evalScore, currentSnap.fen]);

  const activeSfResult: StockfishEvalResult | undefined = useMemo(() => {
    return sfEvalMap[currentSnap.fen] ?? stockfishEvalCache.get(currentSnap.fen);
  }, [sfEvalMap, currentSnap.fen]);

  const sfAnalyzing =
    engineEnabled && !sfError && !(activeSfResult?.isComplete ?? false);

  const activeEval: EvalScore = useMemo(() => {
    if (engineEnabled && activeSfResult?.score) return activeSfResult.score;
    if (currentSnap.evalScore) return currentSnap.evalScore;
    const cached =
      cloudEvalMap[currentSnap.fen] ?? cloudEvalCache.get(currentSnap.fen);
    if (cached) return cached;
    return estimateFenEval(currentSnap.fen);
  }, [
    engineEnabled,
    activeSfResult,
    cloudEvalMap,
    currentSnap.evalScore,
    currentSnap.fen,
  ]);

  const engineAutoShapes: DrawShape[] = useMemo(() => {
    if (!engineEnabled || !showBestArrow || !activeSfResult?.bestMoveUci) {
      return [];
    }
    const uci = activeSfResult.bestMoveUci;
    if (uci.length < 4) return [];
    return [
      {
        orig: uci.slice(0, 2) as Key,
        dest: uci.slice(2, 4) as Key,
        brush: "green",
      },
    ];
  }, [engineEnabled, showBestArrow, activeSfResult]);

  const boardDerived = useMemo(() => {
    const chess = new Chess(currentSnap.fen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    const inCheck = chess.inCheck();
    const dests = toDests(chess);
    const materialDiff = getMaterialDiff(currentSnap.fen);

    let statusText = turnColor === "white" ? "White to move" : "Black to move";
    if (chess.isCheckmate()) {
      statusText =
        turnColor === "white"
          ? "Checkmate · Black wins"
          : "Checkmate · White wins";
    } else if (chess.isStalemate()) {
      statusText = "Stalemate · Draw";
    } else if (chess.isDraw()) {
      statusText = "Draw";
    } else if (inCheck) {
      statusText = `${statusText} · Check`;
    }

    return { chess, turnColor, inCheck, dests, materialDiff, statusText };
  }, [currentSnap.fen]);

  const applyMove = useCallback(
    (orig: Key, dest: Key, promotion?: "q" | "r" | "b" | "n") => {
      const chess = new Chess(currentSnap.fen);
      try {
        const result = chess.move({ from: orig, to: dest, promotion });
        if (!result) return;
        const nextSnap: PlySnapshot = {
          fen: chess.fen(),
          san: result.san,
          from: result.from as Key,
          to: result.to as Key,
        };
        setTimeline((prev) => [...prev.slice(0, currentPly + 1), nextSnap]);
        setCurrentPly(currentPly + 1);
        setPendingPromotion(null);
      } catch {
        setPendingPromotion(null);
      }
    },
    [currentPly, currentSnap.fen, setTimeline],
  );

  const handleBoardMove = useCallback(
    (orig: Key, dest: Key) => {
      const chess = new Chess(currentSnap.fen);
      if (isPromotionMove(chess, orig, dest)) {
        setPendingPromotion({ orig, dest });
        return;
      }
      applyMove(orig, dest);
    },
    [applyMove, currentSnap.fen],
  );

  useEffect(() => {
    studioTimelineRef.current = timeline;
    studioCurrentPlyRef.current = currentPly;
  }, [currentPly, timeline]);

  const finalizeStudioBotSession = useCallback(
    (options?: { updateUrl?: boolean }) => {
      const persona = getMaiaBotPersona(studioMaiaElo);
      const moves = timeline
        .slice(1)
        .map((snap) => snap.san ?? "")
        .filter(Boolean);
      const startFen = timeline[0]?.fen ?? DEFAULT_POSITION;
      const isStd = startFen === DEFAULT_POSITION;
      let result = "*";
      try {
        const lastFen = timeline[timeline.length - 1]?.fen ?? startFen;
        const probe = new Chess(lastFen);
        result = probe.isCheckmate()
          ? probe.turn() === "w"
            ? "0-1"
            : "1-0"
          : probe.isDraw() || probe.isStalemate()
            ? "1/2-1/2"
            : "*";
      } catch {
        result = "*";
      }
      const today = new Date().toISOString().slice(0, 10);
      const headers = [
        `[Event "Vyuham Player vs. Bot"]`,
        `[Date "${today.replaceAll("-", ".")}"]`,
        `[White "${orientation === "white" ? "You" : persona.label}"]`,
        `[Black "${orientation === "black" ? "You" : persona.label}"]`,
        `[Result "${result}"]`,
        ...(isStd ? [] : [`[SetUp "1"]`, `[FEN "${startFen}"]`]),
      ];
      const tokens: string[] = [];
      for (let i = 0; i < moves.length; i++) {
        if (i % 2 === 0) tokens.push(`${Math.floor(i / 2) + 1}. ${moves[i]}`);
        else tokens.push(moves[i]);
      }
      const pgn = `${headers.join("\n")}\n\n${tokens.length > 0 ? `${tokens.join(" ")} ` : ""}${result}`;
      const gameId = `studio-practice-${Date.now()}`;
      const saved: SavedWorkbenchGame = {
        id: gameId,
        title: `Player vs. ${persona.label}`,
        white: orientation === "white" ? "You" : persona.label,
        black: orientation === "black" ? "You" : persona.label,
        result,
        date: today,
        pgn,
        plyCount: moves.length,
        savedAt: new Date().toISOString(),
      };
      persistSavedWorkbenchGames(
        [saved, ...loadSavedWorkbenchGames()].slice(0, 80),
      );

      const startPly = Math.min(studioBotStartPlyRef.current, moves.length);
      const evalDeviationPlies: number[] = [];
      for (let i = startPly + 1; i < timeline.length; i++) {
        const isUserPly = orientation === "white" ? i % 2 === 1 : i % 2 === 0;
        if (!isUserPly) continue;
        const beforeCp = sfEvalMap[timeline[i - 1]?.fen ?? ""]?.score?.cp;
        const afterCp = sfEvalMap[timeline[i]?.fen ?? ""]?.score?.cp;
        if (typeof beforeCp === "number" && typeof afterCp === "number") {
          const loss =
            orientation === "white" ? beforeCp - afterCp : afterCp - beforeCp;
          if (loss >= 100) {
            evalDeviationPlies.push(i);
          }
        }
      }

      const summary = evaluateBotPracticeSession({
        personaLabel: persona.label,
        prefixMovesSan: moves.slice(0, startPly),
        sessionMovesSan: moves.slice(startPly),
        userColor: orientation,
        targetOpeningMovesSan:
          studioBotTargetMovesRef.current.length > 0
            ? studioBotTargetMovesRef.current
            : undefined,
        customStartFen: !isStd,
        evalDeviationPlies,
        eco: resolvedOpening.eco || meta.eco || undefined,
        openingName: resolvedOpening.name || meta.openingName || undefined,
        result,
        gameId,
      });

      resetStudioMaia();
      setStudioBotSummary(summary);
      if (options?.updateUrl && typeof window !== "undefined") {
        setCurrentPly(Math.min(summary.reviewPly, Math.max(0, timeline.length - 1)));
        window.history.replaceState(
          null,
          "",
          `/studio?game=${encodeURIComponent(gameId)}&ply=${summary.reviewPly}`,
        );
      }
      return { saved, summary };
    },
    [
      meta.eco,
      meta.openingName,
      orientation,
      resetStudioMaia,
      resolvedOpening.eco,
      resolvedOpening.name,
      sfEvalMap,
      studioMaiaElo,
      timeline,
    ],
  );

  useEffect(() => {
    activeSfLinesRef.current = activeSfResult?.lines ?? [];
  }, [activeSfResult?.lines]);

  useEffect(() => {
    if (studioMaiaStatus !== "ready" || !studioMaiaRef.current) return;
    let cancelled = false;
    const gen = maiaSessionGenRef.current;
    try {
      const board = new Chess(currentSnap.fen);
      const turnColor: Color = board.turn() === "w" ? "white" : "black";
      if (board.isGameOver()) {
        if (timeline.length - 1 > studioBotStartPlyRef.current) {
          const endTimer = window.setTimeout(() => {
            if (!cancelled && maiaSessionGenRef.current === gen) {
              finalizeStudioBotSession();
            }
          }, 0);
          return () => {
            cancelled = true;
            window.clearTimeout(endTimer);
          };
        }
        return;
      }
      // Maia plays the opposite side from the board orientation
      if (turnColor === orientation) return;

      const timer = window.setTimeout(async () => {
        if (cancelled || maiaSessionGenRef.current !== gen || !studioMaiaRef.current) {
          return;
        }
        setStudioMaiaThinking(true);
        try {
          const topLines = activeSfLinesRef.current
            .filter((l) => Boolean(l.bestMoveUci) && typeof l.score.cp === "number")
            .map((l) => ({
              uci: l.bestMoveUci!,
              cp: l.score.cp ?? 0,
            }));
          const reply = await studioMaiaRef.current.chooseMove(
            currentSnap.fen,
            topLines,
          );
          if (cancelled || maiaSessionGenRef.current !== gen || !reply) return;
          setStudioMaiaLastInfo(reply);
          applyMove(
            reply.from as Key,
            reply.to as Key,
            reply.promotion as "q" | "r" | "b" | "n" | undefined,
          );
        } catch {
          if (!cancelled && maiaSessionGenRef.current === gen) {
            studioMaiaRef.current?.dispose();
            studioMaiaRef.current = null;
            setStudioMaiaStatus("unavailable");
          }
        } finally {
          if (!cancelled && maiaSessionGenRef.current === gen) {
            setStudioMaiaThinking(false);
          }
        }
      }, 360);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    } catch {
      return;
    }
  }, [applyMove, currentSnap.fen, finalizeStudioBotSession, orientation, studioMaiaStatus, timeline.length]);

  function handleDirectLoad(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setDirectLoadError(null);
    const parsed = parseDirectFenOrPgnInput(directLoadInput);
    if (parsed.kind === "error") {
      setDirectLoadError(parsed.message);
      return;
    }

    if (timeline.length > 1) {
      setSavedScoresheetBackup({
        timeline,
        meta,
        currentPly,
        sourceKind,
      });
    }

    try {
      const next = parseTextToTimeline(
        parsed.kind === "fen" ? parsed.initialFen : directLoadInput.trim(),
      );
      resetStudioMaia();
      setTimeline(next.timeline);
      setMeta(next.meta);
      setSourceKind("scratchpad");
      setCurrentPly(0);
      setPendingPromotion(null);
      setClearShapesToken((t) => t + 1);
      setDirectLoadInput("");
      setDirectLoadDrawerOpen(false);
      setTab("moves");
      showToast(
        parsed.kind === "fen"
          ? "Loaded FEN position"
          : `Loaded ${parsed.movesSan.length} moves from PGN`,
      );
    } catch (err) {
      setDirectLoadError(
        err instanceof Error ? err.message : "Could not load FEN/PGN.",
      );
    }
  }

  function restorePreviousScoresheet() {
    if (!savedScoresheetBackup) return;
    setTimeline(savedScoresheetBackup.timeline);
    setMeta(savedScoresheetBackup.meta);
    setCurrentPly(savedScoresheetBackup.currentPly);
    setSourceKind(savedScoresheetBackup.sourceKind);
    setSavedScoresheetBackup(null);
    setDirectLoadError(null);
    setPendingPromotion(null);
    setTab("moves");
    showToast("Previous scoresheet restored");
  }

  async function handleImportText(rawText: string) {
    setImportNotice(null);
    let parsed: ReturnType<typeof parseTextToTimeline>;
    try {
      parsed = parseTextToTimeline(rawText);
    } catch (err) {
      setImportNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Invalid PGN or FEN.",
      });
      return;
    }

    if (timeline.length > 1) {
      setSavedScoresheetBackup({
        timeline,
        meta,
        currentPly,
        sourceKind,
      });
    }

    resetStudioMaia();
    setTimeline(parsed.timeline);
    setMeta(parsed.meta);
    setSourceKind("scratchpad");
    setCurrentPly(0);
    setPendingPromotion(null);
    setClearShapesToken((t) => t + 1);

    setImportBusy(true);
    try {
      const verified = await apiFetch<ValidateApiResponse>("/games/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: rawText }),
      });
      setImportBusy(false);
      setImportNotice({
        kind: "ok",
        text:
          verified.kind === "fen"
            ? "Position verified."
            : `Loaded ${verified.ply_count} plies.`,
      });
      setTab("moves");
    } catch {
      setImportBusy(false);
      setTab("moves");
    }
  }

  const hasMoves = timeline.length > 1;
  const canSaveToStudy = hasMoves && sourceKind !== "study";

  const [storedStudies, setStoredStudies] = useState<StoredStudy[]>([]);
  const [studyModalOpen, setStudyModalOpen] = useState(false);
  const [studyDraft, setStudyDraft] = useState<{
    targetMode: "existing" | "new";
    existingStudyId: string;
    newStudyName: string;
    relation: "own" | "coach";
    chapterName: string;
    white: string;
    black: string;
    result: string;
    orientation: "white" | "black";
  }>({
    targetMode: "new",
    existingStudyId: "",
    newStudyName: "",
    relation: "own",
    chapterName: "",
    white: "",
    black: "",
    result: "*",
    orientation: "white",
  });

  useEffect(() => {
    const refresh = () => setStoredStudies(loadStoredStudies());
    const timer = window.setTimeout(refresh, 0);
    window.addEventListener(OPENINGS_EVENT, refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(OPENINGS_EVENT, refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  function openStudyModal() {
    if (!canSaveToStudy) return;
    const latestStudies = loadStoredStudies();
    setStoredStudies(latestStudies);
    const white = meta.white === "White" ? "" : meta.white || "";
    const black = meta.black === "Black" ? "" : meta.black || "";
    const defaultChapter =
      meta.title && meta.title !== "Analysis Scratchpad"
        ? meta.title
        : white || black
          ? `${white || "White"} vs ${black || "Black"}`
          : `Chapter ${latestStudies[0] ? latestStudies[0].chapters.length + 1 : 1}`;
    setStudyDraft({
      targetMode: latestStudies.length > 0 ? "existing" : "new",
      existingStudyId: latestStudies[0]?.local_id ?? "",
      newStudyName: "",
      relation: "own",
      chapterName: defaultChapter,
      white,
      black,
      result:
        meta.result && ["1-0", "0-1", "1/2-1/2", "*"].includes(meta.result)
          ? meta.result
          : "*",
      orientation,
    });
    setStudyModalOpen(true);
  }

  function saveCurrentToStudy(e: React.FormEvent) {
    e.preventDefault();
    if (!canSaveToStudy) return;

    const latestStudies = loadStoredStudies();
    const isExisting =
      studyDraft.targetMode === "existing" &&
      latestStudies.some((s) => s.local_id === studyDraft.existingStudyId);
    const targetExisting = isExisting
      ? latestStudies.find((s) => s.local_id === studyDraft.existingStudyId)!
      : null;

    const resolvedStudyName = targetExisting
      ? targetExisting.name
      : studyDraft.newStudyName.trim() || "OTB Tournament Study";
    const resolvedWhite = studyDraft.white.trim() || "White";
    const resolvedBlack = studyDraft.black.trim() || "Black";
    const resolvedResult = studyDraft.result || "*";
    const resolvedDate = meta.date || new Date().toISOString().slice(0, 10);
    const nextChapterIndex = targetExisting
      ? targetExisting.chapters.reduce((max, c) => Math.max(max, c.index), -1) + 1
      : 0;
    const resolvedChapterName =
      studyDraft.chapterName.trim() ||
      `${resolvedWhite} vs ${resolvedBlack}`;

    const nextMeta: GameMeta = {
      ...meta,
      title: `${resolvedStudyName}: ${resolvedChapterName}`,
      white: resolvedWhite,
      black: resolvedBlack,
      result: resolvedResult,
      date: resolvedDate,
    };
    setMeta(nextMeta);

    const rawPgn = buildPgnFromTimeline(timeline, nextMeta);
    const studyPgn = `[StudyName "${resolvedStudyName}"]\n[ChapterName "${resolvedChapterName}"]\n${rawPgn}`;

    const rootSnap = timeline[0];
    const chapterMoves = timeline.slice(1).map((snap) => ({
      fen: snap.fen,
      san: snap.san || "",
      uci: snap.from && snap.to ? `${snap.from}${snap.to}` : undefined,
      comment: snap.comment,
      evalText: snap.evalScore ? formatEvalLabel(snap.evalScore) : undefined,
    }));

    const newChapter = buildStudyChapterFromMoves({
      index: nextChapterIndex,
      name: resolvedChapterName,
      orientation: studyDraft.orientation,
      initialFen: rootSnap?.fen ?? DEFAULT_POSITION,
      rootComment: rootSnap?.comment,
      rootEvalText: rootSnap?.evalScore
        ? formatEvalLabel(rootSnap.evalScore)
        : undefined,
      moves: chapterMoves,
      pgn: studyPgn,
      eco: resolvedOpening.eco || meta.eco || null,
      opening: resolvedOpening.isDetected ? resolvedOpening.name : null,
    });

    let savedStudy: StoredStudy;
    let nextStudies: StoredStudy[];
    if (targetExisting) {
      savedStudy = {
        ...targetExisting,
        chapters: [...targetExisting.chapters, newChapter],
        imported_at: new Date().toISOString(),
      };
      nextStudies = latestStudies.map((s) =>
        s.local_id === targetExisting.local_id ? savedStudy : s,
      );
    } else {
      const localId = `study-${Date.now()}`;
      savedStudy = {
        source: "pgn",
        lichess_study_id: null,
        name: resolvedStudyName,
        author_username: null,
        relation: studyDraft.relation,
        source_url: null,
        chapters: [newChapter],
        warnings: [],
        local_id: localId,
        imported_at: new Date().toISOString(),
      };
      nextStudies = [savedStudy, ...latestStudies];
    }

    setStoredStudies(nextStudies);
    persistStoredStudies(nextStudies);
    void persistStudyToCloud(savedStudy);
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    setSourceKind("study");
    setStudyModalOpen(false);
    showToast(
      targetExisting
        ? `Added "${resolvedChapterName}" to Study "${resolvedStudyName}"`
        : `Created Study "${resolvedStudyName}" with chapter "${resolvedChapterName}"`,
    );
  }

  async function copyToClipboard(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`);
    } catch {
      showToast(`Could not copy ${label}`);
    }
  }

  const enrichedTimeline = useMemo(() => {
    const isAnalyzed =
      activeGameAnalysis.status === "analyzed" &&
      activeGameAnalysis.record !== null;
    if (!isAnalyzed) {
      return timeline.map((snap) => ({
        ...snap,
        evalScore: undefined,
        quality: undefined,
        cpLoss: undefined,
      }));
    }
    const record = activeGameAnalysis.record!;
    const startTurnIsBlack = (timeline[0]?.fen.split(" ")[1] ?? "w") === "b";
    return timeline.map((snap, idx) => {
      const savedEval =
        record.evalsByFen[snap.fen] ??
        sfEvalMap[snap.fen]?.score ??
        stockfishEvalCache.get(snap.fen)?.score ??
        snap.evalScore;
      if (idx === 0) return { ...snap, evalScore: savedEval };
      const prev = timeline[idx - 1];
      const prevEval =
        record.evalsByFen[prev.fen] ??
        sfEvalMap[prev.fen]?.score ??
        stockfishEvalCache.get(prev.fen)?.score ??
        prev.evalScore;
      const prevBestUci =
        record.bestMoveByFen?.[prev.fen] ??
        sfEvalMap[prev.fen]?.bestMoveUci ??
        stockfishEvalCache.get(prev.fen)?.bestMoveUci;
      const isWhite = startTurnIsBlack ? idx % 2 === 0 : idx % 2 === 1;
      const playedUci =
        snap.from && snap.to ? `${snap.from}${snap.to}` : undefined;
      const bestMoveMatched = Boolean(
        playedUci && prevBestUci && prevBestUci.startsWith(playedUci),
      );
      const classified = classifyMoveFromCommentsAndEval(
        prevEval,
        savedEval,
        isWhite,
        snap.comment,
        bestMoveMatched,
      );
      return {
        ...snap,
        evalScore: savedEval,
        quality: classified.quality ?? snap.quality,
        cpLoss: classified.cpLoss ?? snap.cpLoss,
      };
    });
  }, [activeGameAnalysis.record, activeGameAnalysis.status, timeline, sfEvalMap]);

  const movePairs = useMemo(() => {
    const pairs: {
      moveNumber: number;
      white?: { ply: number; san: string; quality?: MoveQuality };
      black?: { ply: number; san: string; quality?: MoveQuality };
    }[] = [];
    const startTurnIsBlack =
      (enrichedTimeline[0]?.fen.split(" ")[1] ?? "w") === "b";

    let rowIdx = 0;
    for (let ply = 1; ply < enrichedTimeline.length; ply++) {
      const snap = enrichedTimeline[ply];
      const san = snap.san ?? "";
      const isWhiteMove = startTurnIsBlack ? ply % 2 === 0 : ply % 2 === 1;
      if (ply === 1 && startTurnIsBlack) {
        pairs.push({
          moveNumber: 1,
          black: { ply, san, quality: snap.quality },
        });
        rowIdx = 0;
      } else if (isWhiteMove) {
        pairs.push({
          moveNumber: pairs.length + 1,
          white: { ply, san, quality: snap.quality },
        });
        rowIdx = pairs.length - 1;
      } else if (!pairs[rowIdx]) {
        pairs.push({
          moveNumber: 1,
          black: { ply, san, quality: snap.quality },
        });
      } else {
        pairs[rowIdx].black = { ply, san, quality: snap.quality };
      }
    }
    return pairs;
  }, [enrichedTimeline]);

  const gameSummary = useMemo(() => {
    const startTurnIsBlack =
      (enrichedTimeline[0]?.fen.split(" ")[1] ?? "w") === "b";
    const stats = {
      white: {
        accSum: 0,
        accCount: 0,
        totalMoves: 0,
        blunders: 0,
        mistakes: 0,
        inaccuracies: 0,
        brilliants: 0,
      },
      black: {
        accSum: 0,
        accCount: 0,
        totalMoves: 0,
        blunders: 0,
        mistakes: 0,
        inaccuracies: 0,
        brilliants: 0,
      },
      errorPlies: [] as number[],
    };

    for (let ply = 1; ply < enrichedTimeline.length; ply++) {
      const snap = enrichedTimeline[ply];
      const prev = enrichedTimeline[ply - 1];
      const isWhite = startTurnIsBlack ? ply % 2 === 0 : ply % 2 === 1;
      const bucket = isWhite ? stats.white : stats.black;
      bucket.totalMoves += 1;

      if (snap.quality === "blunder") {
        bucket.blunders += 1;
        stats.errorPlies.push(ply);
      } else if (snap.quality === "mistake") {
        bucket.mistakes += 1;
        stats.errorPlies.push(ply);
      } else if (snap.quality === "inaccuracy") {
        bucket.inaccuracies += 1;
        stats.errorPlies.push(ply);
      } else if (snap.quality === "brilliant") {
        bucket.brilliants += 1;
      }

      const moveAcc = computeMoveAccuracy(prev?.evalScore, snap.evalScore, isWhite);
      if (moveAcc !== null) {
        bucket.accSum += moveAcc;
        bucket.accCount += 1;
      }
    }

    return {
      whiteAcc:
        stats.white.accCount > 0
          ? Math.round(stats.white.accSum / stats.white.accCount)
          : null,
      blackAcc:
        stats.black.accCount > 0
          ? Math.round(stats.black.accSum / stats.black.accCount)
          : null,
      white: stats.white,
      black: stats.black,
      errorPlies: stats.errorPlies,
      hasEvals: stats.white.accCount + stats.black.accCount > 0,
    };
  }, [enrichedTimeline]);

  const analysisView = useMemo(
    () =>
      resolveStudioAnalysisView({
        status: activeGameAnalysis.status,
        isCached: activeGameAnalysis.isCached,
        progress: batchProgress,
        summary: {
          whiteAcc: gameSummary.whiteAcc,
          blackAcc: gameSummary.blackAcc,
          white: {
            acc: gameSummary.whiteAcc,
            accCount: gameSummary.white.accCount,
            totalMoves: gameSummary.white.totalMoves,
            blunders: gameSummary.white.blunders,
            mistakes: gameSummary.white.mistakes,
            inaccuracies: gameSummary.white.inaccuracies,
            brilliants: gameSummary.white.brilliants,
          },
          black: {
            acc: gameSummary.blackAcc,
            accCount: gameSummary.black.accCount,
            totalMoves: gameSummary.black.totalMoves,
            blunders: gameSummary.black.blunders,
            mistakes: gameSummary.black.mistakes,
            inaccuracies: gameSummary.black.inaccuracies,
            brilliants: gameSummary.black.brilliants,
          },
          errorPlies: gameSummary.errorPlies,
        },
      }),
    [activeGameAnalysis.isCached, activeGameAnalysis.status, batchProgress, gameSummary],
  );

  const lastMove: [Key, Key] | undefined =
    currentSnap.from && currentSnap.to
      ? [currentSnap.from, currentSnap.to]
      : undefined;

  const activeCoachClassification = useMemo(() => {
    const startFenParts = (enrichedTimeline[0]?.fen ?? "").split(" ");
    const startTurnIsBlack = (startFenParts[1] ?? "w") === "b";
    const parsedStartFullMove = Number.parseInt(startFenParts[5] ?? "1", 10);
    const startFullMove =
      Number.isFinite(parsedStartFullMove) && parsedStartFullMove > 0
        ? parsedStartFullMove
        : 1;
    const totalPlies = Math.max(0, enrichedTimeline.length - 1);

    if (currentPly <= 0) {
      return {
        badgeLabel: totalPlies > 0 ? `Start · 0/${totalPlies}` : "Start Position",
        plyTag: null as string | null,
        badgeClass: "bg-[#334155]/70 text-[#CBD5E1] ring-1 ring-[#475569]/60",
        glyph: "•",
        cpLoss: null as number | null,
        explanation:
          totalPlies > 0
            ? `Game loaded (${totalPlies} plies). Step forward with → or click any move in the scoresheet for move-by-move coaching.`
            : "Play a move, load a game from Ledger, or paste a FEN/PGN below to receive engine-backed coaching.",
        bestLine: null as string | null,
        source: "fallback" as CoachExplanationSource,
        cacheKey: "",
        errorCode: undefined as string | undefined,
        evalBeforeAfter: undefined as string | undefined,
        prevFen: undefined as string | undefined,
        afterFen: enrichedTimeline[0]?.fen ?? "",
        playedSan: "",
        sideToMove: "white" as "white" | "black",
        quality: undefined as MoveQuality | undefined,
        bestMoveSan: undefined as string | undefined,
        bestLineSan: [] as string[],
        refutationLineSan: [] as string[],
        targetSquares: [] as string[],
        motifLabel: undefined as string | undefined,
        deterministicExplanation: "",
      };
    }
    const activeSnap = enrichedTimeline[currentPly] ?? currentSnap;
    const prevSnap = enrichedTimeline[currentPly - 1];
    const isWhite = startTurnIsBlack ? currentPly % 2 === 0 : currentPly % 2 === 1;
    const sideToMove: "white" | "black" = isWhite ? "white" : "black";
    const moveOffset = startTurnIsBlack ? currentPly : currentPly - 1;
    const moveNum = startFullMove + Math.floor(moveOffset / 2);
    const plyTag = `${moveNum}${isWhite ? "." : "…"} ${activeSnap.san ?? ""}`.trim();
    const prevSf = prevSnap
      ? sfEvalMap[prevSnap.fen] ?? stockfishEvalCache.get(prevSnap.fen)
      : undefined;
    const afterSf =
      sfEvalMap[activeSnap.fen] ?? stockfishEvalCache.get(activeSnap.fen);
    const evalBeforeScore = prevSf?.score ?? prevSnap?.evalScore ?? null;
    const evalAfterScore = afterSf?.score ?? activeSnap.evalScore ?? null;
    const evalBeforeAfter =
      evalBeforeScore && evalAfterScore
        ? `${formatEvalLabel(evalBeforeScore)} → ${formatEvalLabel(evalAfterScore)}`
        : undefined;
    const classified = classifyMoveQuality({
      san: activeSnap.san ?? "",
      side: sideToMove,
      ply: currentPly,
      evalBefore: evalBeforeScore,
      evalAfter: evalAfterScore,
      bestSan: prevSf?.lines[0]?.pvSan[0] ?? null,
      bestLineSan: prevSf?.lines[0]?.pvSan ?? null,
      nag:
        activeSnap.quality === "blunder"
          ? "??"
          : activeSnap.quality === "mistake"
            ? "?"
            : activeSnap.quality === "inaccuracy"
              ? "?!"
              : activeSnap.quality === "brilliant"
                ? "!!"
                : activeSnap.quality === "great"
                  ? "!"
                  : null,
      comment: activeSnap.comment ?? null,
    });
    const bestMove = prevSf?.lines[0]?.pvSan[0];
    const pv = prevSf?.lines[0]?.pvSan.slice(0, 4) ?? [];
    const refutationLineSan = afterSf?.lines[0]?.pvSan.slice(0, 4) ?? [];
    const cpLoss = activeSnap.cpLoss ?? classified.cpLoss;
    const effectiveQuality = activeSnap.quality ?? classified.quality;
    const usableComment =
      activeSnap.comment && !isRedundantEngineComment(activeSnap.comment, bestMove)
        ? activeSnap.comment
        : undefined;
    const cacheKey = buildCoachCacheKey({
      fen: activeSnap.fen,
      moveSan: activeSnap.san ?? "",
      engineVersion: COACH_ENGINE_VERSION,
      promptVersion: COACH_PROMPT_VERSION,
    });
    const deterministic = buildDeterministicStudioCoaching({
      prevFen: prevSnap?.fen,
      afterFen: activeSnap.fen,
      playedSan: activeSnap.san ?? "",
      sideToMove,
      quality: effectiveQuality,
      cpLoss,
      bestMoveSan: bestMove,
      bestLineSan: pv,
      refutationLineSan,
      afterEval: evalAfterScore ?? undefined,
      usableComment,
    });
    const llmOverride = llmCoachByKey[cacheKey];
    const resolvedSource: CoachExplanationSource =
      llmOverride?.source === "llm" ? "llm" : deterministic.source;
    const resolvedExplanation =
      llmOverride?.source === "llm" ? llmOverride.explanation : deterministic.explanation;
    return {
      badgeLabel: deterministic.badgeLabel,
      plyTag,
      badgeClass: classified.badgeClass,
      glyph: classified.glyph,
      cpLoss,
      explanation: resolvedExplanation,
      bestLine: deterministic.bestLine,
      source: resolvedSource,
      cacheKey,
      errorCode: llmOverride?.errorCode,
      evalBeforeAfter,
      prevFen: prevSnap?.fen,
      afterFen: activeSnap.fen,
      playedSan: activeSnap.san ?? "",
      sideToMove,
      quality: effectiveQuality,
      bestMoveSan: bestMove,
      bestLineSan: pv,
      refutationLineSan,
      targetSquares: deterministic.targetSquares,
      motifLabel: deterministic.motifLabel,
      deterministicExplanation: deterministic.explanation,
    };
  }, [currentPly, currentSnap, enrichedTimeline, llmCoachByKey, sfEvalMap]);

  useEffect(() => {
    if (currentPly <= 0 || !activeCoachClassification.cacheKey) return;
    console.debug("[Vyuham Coach]", {
      explanation_source: activeCoachClassification.source,
      error_code: activeCoachClassification.errorCode ?? null,
      cache_key: activeCoachClassification.cacheKey,
      ply: currentPly,
    });
  }, [
    activeCoachClassification.cacheKey,
    activeCoachClassification.errorCode,
    activeCoachClassification.source,
    currentPly,
  ]);

  const handleRegenerateCoachExplanation = useCallback(async () => {
    if (currentPly <= 0 || !activeCoachClassification.cacheKey) return;
    const key = activeCoachClassification.cacheKey;
    clearCachedCoachEntry(key);
    setLlmCoachByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

    // Re-evaluate prev & after positions with Stockfish when engine is available
    if (engineRef.current) {
      const targets = [
        activeCoachClassification.prevFen,
        activeCoachClassification.afterFen,
      ].filter((f): f is string => Boolean(f));
      for (const fen of targets) {
        try {
          const res = await engineRef.current.evaluateOnce(fen, 12);
          stockfishEvalCache.set(fen, res);
          setSfEvalMap((prev) => ({ ...prev, [fen]: res }));
        } catch {
          // non-fatal
        }
      }
    }

    const byok = loadByokSettings();
    if (!byok.apiKey.trim()) {
      showToast("Refreshed engine coaching (add BYOK key in Agent Drawer for LLM notes).");
      return;
    }

    setLlmCoachLoadingKey(key);
    try {
      const llmRes = await generateByokStudioCoachExplanation({
        cacheKey: key,
        fen: activeCoachClassification.afterFen,
        prevFen: activeCoachClassification.prevFen,
        playedSan: activeCoachClassification.playedSan,
        sideToMove: activeCoachClassification.sideToMove,
        quality: activeCoachClassification.quality,
        evalBeforeAfter: activeCoachClassification.evalBeforeAfter,
        bestMoveSan: activeCoachClassification.bestMoveSan,
        bestLineSan: activeCoachClassification.bestLineSan,
        refutationLineSan: activeCoachClassification.refutationLineSan,
        motifLabel: activeCoachClassification.motifLabel,
        targetSquares: activeCoachClassification.targetSquares,
        deterministicFallback: activeCoachClassification.deterministicExplanation,
        forceRegenerate: true,
      });
      setLlmCoachByKey((prev) => ({
        ...prev,
        [key]: {
          explanation: llmRes.explanation,
          source: llmRes.source,
          errorCode: llmRes.errorCode,
        },
      }));
      if (!llmRes.ok && llmRes.errorCode) {
        showToast(`LLM fallback (${llmRes.errorCode}) — showing engine coaching.`);
      }
    } finally {
      setLlmCoachLoadingKey((prev) => (prev === key ? null : prev));
    }
  }, [activeCoachClassification, currentPly, showToast]);

  return (
    <AppShell
      section="studio"
      breadcrumb="Analysis Studio"
      subBreadcrumb={meta.title !== "Analysis Scratchpad" ? meta.title : undefined}
    >
      <main className="mx-auto max-w-7xl xl:max-w-[1760px] px-2 py-2 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 xl:py-2">
        <div
          data-testid="studio-standalone-toolbar"
          className="hidden"
        >
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#F8FAFC] sm:text-2xl">
              Analysis Studio
            </h1>
            <p className="mt-0.5 hidden text-sm text-[#94A3B8] sm:block">
              Interactive 8×8 Chessground board with legal move validation, arrow sketching, and PGN inspection.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                resetStudioMaia();
                setTimeline([{ fen: DEFAULT_POSITION }]);
                setCurrentPly(0);
                setMeta(DEFAULT_META);
                setSourceKind("scratchpad");
                setClearShapesToken((t) => t + 1);
              }}
              className="rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#E2E8F0] hover:bg-[#334155]/60"
            >
              Reset Board
            </button>

            {sourceKind === "study" && (
              <span className="inline-flex items-center gap-1 rounded-xl bg-violet-500/15 px-3 py-2 text-xs font-semibold text-violet-300 ring-1 ring-violet-400/35">
                ✓ Study Chapter
              </span>
            )}
            {sourceKind === "lichess" && (
              <span className="inline-flex items-center gap-1 rounded-xl bg-[#F59E0B]/12 px-3 py-2 text-xs font-semibold text-[#FBBF24] ring-1 ring-[#F59E0B]/35">
                ✓ Online Game (Lichess)
              </span>
            )}
            {sourceKind === "otb" && (
              <span className="inline-flex items-center gap-1 rounded-xl bg-[#F59E0B]/12 px-3 py-2 text-xs font-semibold text-[#FBBF24] ring-1 ring-[#F59E0B]/40">
                ✓ OTB Scoresheet
              </span>
            )}

            <button
              type="button"
              disabled={!canSaveToStudy}
              onClick={openStudyModal}
              title={
                sourceKind === "study"
                  ? "Already saved in a Study"
                  : hasMoves
                    ? "Create a new Study or add this analysis as a chapter in an existing Study"
                    : "Play at least one move or load a game before saving to a Study"
              }
              className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:bg-[#334155] disabled:text-[#94A3B8]"
            >
              Save to Study
            </button>
          </div>
        </div>

        {studyModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Save to Study"
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F1A]/60 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={saveCurrentToStudy}
              className="w-full max-w-md rounded-2xl border border-[#334155] bg-[#1E293B] p-5 shadow-2xl sm:p-6"
            >
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#F8FAFC]">
                    Save to Study Notebook
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Add this analyzed game ({Math.max(0, timeline.length - 1)} plies) to an existing Study or create a new one.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStudyModalOpen(false)}
                  aria-label="Close"
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3">
                {storedStudies.length > 0 && (
                  <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#0F172A] p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() =>
                        setStudyDraft((d) => ({ ...d, targetMode: "existing" }))
                      }
                      className={`rounded-lg py-1.5 transition-all ${
                        studyDraft.targetMode === "existing"
                          ? "bg-[#1E293B] text-[#F8FAFC] shadow-2xs"
                          : "text-[#94A3B8] hover:text-[#F8FAFC]"
                      }`}
                    >
                      Existing Study
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setStudyDraft((d) => ({ ...d, targetMode: "new" }))
                      }
                      className={`rounded-lg py-1.5 transition-all ${
                        studyDraft.targetMode === "new"
                          ? "bg-[#1E293B] text-[#F8FAFC] shadow-2xs"
                          : "text-[#94A3B8] hover:text-[#F8FAFC]"
                      }`}
                    >
                      New Study
                    </button>
                  </div>
                )}

                {studyDraft.targetMode === "existing" && storedStudies.length > 0 ? (
                  <div>
                    <label
                      htmlFor="studio-target-study"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Choose Study
                    </label>
                    <select
                      id="studio-target-study"
                      value={studyDraft.existingStudyId}
                      onChange={(e) =>
                        setStudyDraft((d) => ({
                          ...d,
                          existingStudyId: e.target.value,
                        }))
                      }
                      className="w-full rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                    >
                      {storedStudies.map((st) => (
                        <option key={st.local_id} value={st.local_id}>
                          {st.name} ({st.chapters.length}{" "}
                          {st.chapters.length === 1 ? "ch" : "ch"})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label
                        htmlFor="studio-new-study-name"
                        className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                      >
                        New Study Name
                      </label>
                      <input
                        id="studio-new-study-name"
                        type="text"
                        required
                        value={studyDraft.newStudyName}
                        onChange={(e) =>
                          setStudyDraft((d) => ({
                            ...d,
                            newStudyName: e.target.value,
                          }))
                        }
                        placeholder="e.g. SCC Spring Open 2026"
                        className="w-full rounded-xl border border-[#475569] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="studio-study-relation"
                        className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                      >
                        Collection
                      </label>
                      <select
                        id="studio-study-relation"
                        value={studyDraft.relation}
                        onChange={(e) =>
                          setStudyDraft((d) => ({
                            ...d,
                            relation: e.target.value as "own" | "coach",
                          }))
                        }
                        className="w-full rounded-xl border border-[#475569] bg-[#1E293B] px-2.5 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                      >
                        <option value="own">My Study</option>
                        <option value="coach">Coach</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="studio-chapter-name"
                    className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                  >
                    Chapter Name
                  </label>
                  <input
                    id="studio-chapter-name"
                    type="text"
                    required
                    value={studyDraft.chapterName}
                    onChange={(e) =>
                      setStudyDraft((d) => ({ ...d, chapterName: e.target.value }))
                    }
                    placeholder="e.g. Round 1 — vs. Opponent"
                    className="w-full rounded-xl border border-[#475569] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="studio-study-white"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      White Player
                    </label>
                    <input
                      id="studio-study-white"
                      type="text"
                      value={studyDraft.white}
                      onChange={(e) =>
                        setStudyDraft((d) => ({ ...d, white: e.target.value }))
                      }
                      placeholder="White player"
                      className="w-full rounded-xl border border-[#475569] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="studio-study-black"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Black Player
                    </label>
                    <input
                      id="studio-study-black"
                      type="text"
                      value={studyDraft.black}
                      onChange={(e) =>
                        setStudyDraft((d) => ({ ...d, black: e.target.value }))
                      }
                      placeholder="Black player"
                      className="w-full rounded-xl border border-[#475569] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="studio-study-result"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Result
                    </label>
                    <select
                      id="studio-study-result"
                      value={studyDraft.result}
                      onChange={(e) =>
                        setStudyDraft((d) => ({ ...d, result: e.target.value }))
                      }
                      className="w-full rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                    >
                      <option value="1-0">1-0 (White won)</option>
                      <option value="0-1">0-1 (Black won)</option>
                      <option value="1/2-1/2">½-½ (Draw)</option>
                      <option value="*">* (Unknown)</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="studio-study-orient"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Drill / View Side
                    </label>
                    <select
                      id="studio-study-orient"
                      value={studyDraft.orientation}
                      onChange={(e) =>
                        setStudyDraft((d) => ({
                          ...d,
                          orientation: e.target.value as "white" | "black",
                        }))
                      }
                      className="w-full rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                    >
                      <option value="white">White</option>
                      <option value="black">Black</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStudyModalOpen(false)}
                  className="rounded-xl px-3.5 py-2 text-xs font-semibold text-[#94A3B8] hover:bg-[#334155]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-violet-700 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-800"
                >
                  {studyDraft.targetMode === "existing" && storedStudies.length > 0
                    ? "Add Chapter to Study"
                    : "Create Study"}
                </button>
              </div>
            </form>
          </div>
        )}

        <div
          data-testid="studio-workspace-grid"
          className="grid items-start gap-3 md:grid-cols-[minmax(0,1.25fr)_minmax(270px,1fr)] md:grid-rows-[auto_1fr] xl:h-[calc(100dvh-116px)] xl:grid-cols-[minmax(480px,1.35fr)_minmax(290px,0.95fr)_308px] xl:grid-rows-1 xl:items-stretch xl:gap-3.5 xl:overflow-hidden"
        >
          {/* Column 1: Interactive Chessground Stage */}
          <section
            data-testid="studio-board-section"
            className="flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-1.5 shadow-2xs sm:p-3 md:col-start-1 md:row-span-2 xl:col-span-1 xl:row-span-1 xl:h-full xl:overflow-hidden xl:p-2.5"
          >
            {/* Mobile (<640px): single compact collapsible Stockfish 19 + Player vs. Bot bar */}
            <div
              data-testid="studio-mobile-controls-bar"
              className="mb-1.5 flex items-center justify-between gap-1.5 rounded-xl border border-[#334155] bg-[#0F172A]/85 px-2.5 py-1.5 sm:hidden"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    !engineEnabled
                      ? "bg-[#475569]"
                      : sfError
                        ? "bg-rose-500"
                        : sfAnalyzing
                          ? "animate-pulse bg-[#F59E0B]"
                          : "bg-emerald-500"
                  }`}
                />
                <span className="truncate text-[11px] font-bold text-[#F8FAFC]">
                  SF19
                </span>
                <span className="rounded bg-[#1E293B] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#CBD5E1]">
                  {!engineEnabled
                    ? "Off"
                    : activeSfResult
                      ? `d${activeSfResult.depth}`
                      : "…"}
                </span>
                {engineEnabled && activeSfResult && (
                  <span className="rounded bg-[#0B0F1A] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]">
                    {formatEvalLabel(activeSfResult.score)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setEngineEnabled((v) => !v)}
                  className={`shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                    engineEnabled
                      ? "bg-[#F59E0B] text-[#0F172A]"
                      : "bg-[#1E293B] text-[#CBD5E1] ring-1 ring-[#475569]"
                  }`}
                >
                  {engineEnabled ? "On" : "Off"}
                </button>
              </div>
              <button
                type="button"
                data-testid="studio-mobile-controls-toggle"
                aria-expanded={mobileControlsExpanded}
                onClick={() => setMobileControlsExpanded((v) => !v)}
                className={`shrink-0 whitespace-nowrap rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${
                  studioMaiaStatus === "ready"
                    ? "border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FBBF24]"
                    : "border-[#334155] bg-[#1E293B] text-[#CBD5E1]"
                }`}
              >
                {mobileControlsExpanded
                  ? "Hide ▴"
                  : studioMaiaStatus === "ready"
                    ? `Bot · ${getMaiaBotPersona(studioMaiaElo).name}`
                    : "Player vs. Bot ▾"}
              </button>
            </div>

            {/* Tablet Compact Engine Header Strip (640–1279px) */}
            <div className="mb-2.5 hidden items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/85 px-3 py-2 sm:flex xl:hidden">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    !engineEnabled
                      ? "bg-[#475569]"
                      : sfError
                        ? "bg-rose-500"
                        : sfAnalyzing
                          ? "animate-pulse bg-[#F59E0B]"
                          : "bg-emerald-500"
                  }`}
                />
                <span className="truncate text-[11px] font-bold text-[#F8FAFC]">
                  Stockfish 19
                </span>
                <span className="rounded bg-[#1E293B] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#CBD5E1]">
                  {!engineEnabled
                    ? "Off"
                    : activeSfResult
                      ? `d${activeSfResult.depth}`
                      : "…"}
                </span>
                {engineEnabled && activeSfResult && (
                  <span className="rounded bg-[#0B0F1A] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]">
                    {formatEvalLabel(activeSfResult.score)}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEngineEnabled((v) => !v)}
                className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-bold ${
                  engineEnabled
                    ? "bg-[#F59E0B] text-[#0F172A]"
                    : "bg-[#1E293B] text-[#CBD5E1] ring-1 ring-[#475569]"
                }`}
              >
                {engineEnabled ? "On" : "Off"}
              </button>
            </div>

            {/* Compact Maia ONNX Sparring Bar */}
            <div
              data-testid="studio-maia-bar"
              data-maia-status={studioMaiaStatus}
              className={`mb-1.5 shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-xl border border-[#334155] bg-[#0F172A]/85 px-2.5 py-1 text-[10px] ${
                mobileControlsExpanded ? "flex" : "hidden sm:flex"
              }`}
            >
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="studio-spar-maia-btn"
                  aria-pressed={studioMaiaStatus === "ready"}
                  disabled={studioMaiaStatus === "loading"}
                  onClick={() => {
                    if (studioMaiaStatus === "ready") {
                      if (timeline.length - 1 > studioBotStartPlyRef.current) {
                        const { saved } = finalizeStudioBotSession();
                        showToast(`Saved "${saved.title}" — summary ready below`);
                      } else {
                        resetStudioMaia();
                      }
                    } else {
                      void startStudioMaia(studioMaiaElo);
                    }
                  }}
                  className={`rounded-md px-2 py-0.5 font-bold transition-colors disabled:opacity-60 ${
                    studioMaiaStatus === "ready"
                      ? "bg-[#F59E0B] text-[#0F172A]"
                      : "border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24] hover:bg-[#F59E0B]/20"
                  }`}
                >
                  {studioMaiaStatus === "ready"
                    ? `Playing vs. ${getMaiaBotPersona(studioMaiaElo).name}`
                    : studioMaiaStatus === "loading"
                      ? `Loading ${getMaiaBotPersona(studioMaiaElo).name}…`
                      : "Player vs. Bot"}
                </button>
                <div className="inline-flex rounded-md border border-[#334155] bg-[#1E293B] p-0.5 font-mono font-bold tabular-nums">
                  {MAIA_ELO_TIERS.map((tier) => {
                    const persona = getMaiaBotPersona(tier);
                    return (
                      <button
                        key={tier}
                        type="button"
                        title={persona.label}
                        disabled={studioMaiaStatus === "loading"}
                        onClick={() => {
                          setStudioMaiaElo(tier);
                          if (studioMaiaStatus === "ready" && tier !== studioMaiaElo) {
                            void startStudioMaia(tier);
                          }
                        }}
                        className={`rounded px-1.5 py-px transition-colors disabled:opacity-60 ${
                          studioMaiaElo === tier
                            ? "bg-[#F59E0B] text-[#0F172A]"
                            : "text-[#94A3B8] hover:text-[#F8FAFC]"
                        }`}
                      >
                        {tier}
                      </button>
                    );
                  })}
                </div>
                {studioMaiaStatus === "ready" && timeline.length > 2 && (
                  <button
                    type="button"
                    data-testid="studio-sparring-review-btn"
                    onClick={() => {
                      const { saved } = finalizeStudioBotSession({ updateUrl: true });
                      showToast(`Saved "${saved.title}" — ready for review`);
                    }}
                    className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 font-sans text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                  >
                    Review Full Game
                  </button>
                )}
              </div>
              <div
                data-testid="studio-maia-status"
                className="flex min-w-0 items-center gap-1.5 font-mono text-[#CBD5E1]"
              >
                {studioMaiaStatus === "unavailable" ? (
                  <>
                    <span className="truncate text-[#FBBF24]">
                      Bot unavailable — continuing with Top Lines
                    </span>
                    <button
                      type="button"
                      data-testid="studio-maia-retry-btn"
                      onClick={() => void startStudioMaia(studioMaiaElo)}
                      className="shrink-0 rounded border border-[#F59E0B]/50 bg-[#1E293B] px-1.5 py-px font-sans text-[10px] font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B] hover:text-[#0F172A]"
                    >
                      Retry
                    </button>
                  </>
                ) : (
                  <span className="truncate">
                    {studioMaiaStatus === "loading"
                      ? `Loading ${getMaiaBotPersona(studioMaiaElo).label}…`
                      : studioMaiaStatus === "ready"
                        ? studioMaiaThinking
                          ? `${getMaiaBotPersona(studioMaiaElo).label} thinking…`
                          : studioMaiaLastInfo
                            ? `${getMaiaBotPersona(studioMaiaElo).name}: ${studioMaiaLastInfo.san}`
                            : "Your move"
                        : "Top Lines assist ready"}
                  </span>
                )}
              </div>
            </div>

            {studioBotSummary && (() => {
              const targetGameId = studioBotSummary.gameId ?? gameParam ?? "";
              const reviewHref = `/studio?game=${encodeURIComponent(targetGameId)}&ply=${studioBotSummary.reviewPly}`;
              return (
                <div
                  data-testid="studio-bot-session-summary"
                  className="mb-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-[#E2E8F0]"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                      Player vs. Bot
                    </span>
                    <span className="truncate font-semibold text-[#F8FAFC]">
                      {studioBotSummary.personaLabel}
                    </span>
                    <span className="font-mono tabular-nums text-[#CBD5E1]">
                      Opening plies held: <strong className="text-[#F8FAFC]">{studioBotSummary.openingPliesHeld}</strong>
                    </span>
                    <span className="font-mono tabular-nums text-[#CBD5E1]">
                      Deviations: <strong className="text-[#F8FAFC]">{studioBotSummary.deviationCount}</strong>
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Link
                      href={reviewHref}
                      data-testid="studio-bot-summary-review-btn"
                      onClick={(e) => {
                        if (targetGameId && gameParam === targetGameId) {
                          e.preventDefault();
                          setCurrentPly(
                            Math.min(studioBotSummary.reviewPly, Math.max(0, timeline.length - 1)),
                          );
                          if (typeof window !== "undefined") {
                            window.history.replaceState(null, "", reviewHref);
                          }
                          setEngineEnabled(true);
                          if (!batchProgress) {
                            void runFullGameAnalysis();
                          }
                        }
                      }}
                      className="inline-flex items-center rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[10px] font-bold text-[#0F172A] hover:bg-[#D97706] max-lg:min-h-[44px]"
                    >
                      Review Full Game
                    </Link>
                    <button
                      type="button"
                      aria-label="Dismiss Player vs. Bot summary"
                      onClick={() => setStudioBotSummary(null)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-[#334155] bg-[#1E293B] text-[10px] font-bold text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FBBF24] max-lg:h-11 max-lg:w-11"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              );
            })()}

            <BoardStage breakpoint="xl">
              <div
                data-testid="studio-board-grid"
                style={{ "--board-chrome": "13rem" } as CSSProperties}
                className="mx-auto grid w-full min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 max-md:max-w-[min(100%,calc(56dvh+2rem),492px)] md:max-lg:max-w-[min(100%,calc(56dvh+2.25rem),556px)] sm:grid-cols-[1.75rem_minmax(0,1fr)] sm:gap-x-2.5 lg:max-xl:max-w-[min(100%,560px)] xl:max-w-[min(100%,calc(100cqh+2.375rem),calc(100dvh-var(--board-chrome,13rem)+2.375rem))]"
              >
                <EvalBar
                  score={activeEval}
                  orientation={orientation}
                  analyzing={sfAnalyzing}
                />
                <div
                  data-testid="studio-board-wrap"
                  className="relative aspect-square w-full min-w-0 overflow-hidden"
                >
                  <ChessgroundBoard
                    fen={currentSnap.fen}
                    orientation={orientation}
                    turnColor={boardDerived.turnColor}
                    dests={boardDerived.dests}
                    lastMove={lastMove}
                    inCheck={boardDerived.inCheck}
                    theme={boardTheme}
                    autoShapes={engineAutoShapes}
                    clearShapesToken={clearShapesToken}
                    onMove={handleBoardMove}
                  />

                  {pendingPromotion && (
                    <div
                      role="dialog"
                      aria-label="Choose promotion piece"
                      className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-[#0B0F1A]/60 p-4 backdrop-blur-xs"
                    >
                      <div className="w-full max-w-xs rounded-2xl bg-[#1E293B] p-5 shadow-2xl">
                        <p className="mb-3 text-center text-sm font-bold text-[#F8FAFC]">
                          Promote pawn
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {PROMOTION_CHOICES.map((choice) => (
                            <button
                              key={choice.piece}
                              type="button"
                              onClick={() =>
                                applyMove(
                                  pendingPromotion.orig,
                                  pendingPromotion.dest,
                                  choice.piece,
                                )
                              }
                              className="flex items-center justify-center gap-1.5 rounded-xl bg-[#0F172A]/80 px-3 py-2.5 text-sm font-semibold text-[#F8FAFC] ring-1 ring-[#334155] hover:bg-[#334155] hover:text-[#FBBF24] hover:ring-[#4338CA]"
                            >
                              <span>{choice.glyph}</span>
                              {choice.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </BoardStage>

            <div
              style={{ "--board-chrome": "13rem" } as CSSProperties}
              className="mx-auto mt-1.5 grid w-full shrink-0 max-w-full grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[1.75rem_minmax(0,1fr)] sm:gap-x-2.5 md:max-w-[min(100%,calc(100dvh-var(--board-chrome,13rem)+2.375rem))]"
            >
              <div aria-hidden="true" />
              <div className="min-w-0 w-full">
                <BoardDock
                  canBack={currentPly > 0}
                  canForward={currentPly < timeline.length - 1}
                  onFirst={() => setCurrentPly(0)}
                  onPrev={() => setCurrentPly((p) => Math.max(0, p - 1))}
                  onNext={() =>
                    setCurrentPly((p) => Math.min(timeline.length - 1, p + 1))
                  }
                  onLast={() => setCurrentPly(timeline.length - 1)}
                  onFlip={() =>
                    setOrientation((o) => (o === "white" ? "black" : "white"))
                  }
                  onClearArrows={() => setClearShapesToken((t) => t + 1)}
                  onCopyFen={() => copyToClipboard(currentSnap.fen, "FEN")}
                  theme={boardTheme}
                  onSelectTheme={setBoardTheme}
                />
              </div>
            </div>

              {/* Mobile Horizontal Scrollable Move Strip */}
              {enrichedTimeline.length > 1 && (
                <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
                  {enrichedTimeline.slice(1).map((snap, i) => {
                    const ply = i + 1;
                    const moveNum = Math.ceil(ply / 2);
                    const isWhite = ply % 2 === 1;
                    const active = currentPly === ply;
                    return (
                      <button
                        key={ply}
                        type="button"
                        onClick={() => setCurrentPly(ply)}
                        className={`shrink-0 rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                          active
                            ? "bg-[#F59E0B] text-[#0F172A]"
                            : "bg-[#0F172A] text-[#E2E8F0] ring-1 ring-[#334155]"
                        }`}
                      >
                        {isWhite ? `${moveNum}. ` : ""}
                        {formatFigurineSan(snap.san ?? "")}
                        {snap.quality === "blunder"
                          ? " ??"
                          : snap.quality === "mistake"
                            ? " ?"
                            : snap.quality === "inaccuracy"
                              ? " ?!"
                              : snap.quality === "brilliant"
                                ? " !!"
                                : ""}
                      </button>
                    );
                  })}
                </div>
              )}

            {/* Mobile Direct Load FEN/PGN Toggle */}
            <div className="mt-3 border-t border-[#334155] pt-3 lg:hidden">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setDirectLoadDrawerOpen((v) => !v)}
                  className="text-xs font-semibold text-[#FBBF24] hover:underline"
                >
                  {directLoadDrawerOpen ? "Hide Direct FEN/PGN Load" : "Direct FEN/PGN Load"}
                </button>
                {savedScoresheetBackup && (
                  <button
                    type="button"
                    onClick={restorePreviousScoresheet}
                    className="rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/40"
                  >
                    ← Restore Previous Scoresheet
                  </button>
                )}
              </div>
              {directLoadDrawerOpen && (
                <form onSubmit={handleDirectLoad} className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={directLoadInput}
                    onChange={(e) => {
                      setDirectLoadInput(e.target.value);
                      setDirectLoadError(null);
                    }}
                    placeholder="Paste FEN or PGN string…"
                    className="min-w-0 flex-1 rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-xl bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A]"
                  >
                    Load
                  </button>
                </form>
              )}
              {directLoadError && directLoadDrawerOpen && (
                <p className="mt-1.5 text-[11px] text-[#F87171]">{directLoadError}</p>
              )}
            </div>
          </section>

          {/* Column 2: Scoresheet & Direct Load FEN/PGN Footer */}
          <section
            data-testid="studio-scoresheet-section"
            className={`flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-3.5 shadow-2xs sm:p-4 max-xl:order-3 md:col-start-2 md:row-start-2 xl:col-start-auto xl:row-start-auto ${mobileInspectorTab === "scoresheet" ? "" : "max-xl:hidden"} lg:max-h-[calc(100dvh-160px)] lg:overflow-hidden xl:col-span-1 xl:h-full xl:max-h-none xl:overflow-hidden xl:p-3`}
          >
            <div className="mb-2 grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-[#0F172A] p-1">
              {(
                [
                  { id: "moves", label: "Scoresheet" },
                  { id: "import", label: "Load Library / PGN" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition-all ${
                    tab === item.id
                      ? "bg-[#1E293B] text-[#F8FAFC] shadow-2xs"
                      : "text-[#94A3B8] hover:text-[#F8FAFC]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {savedScoresheetBackup && (
              <div className="mb-2 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-200">
                <span className="truncate">Viewing custom load</span>
                <button
                  type="button"
                  onClick={restorePreviousScoresheet}
                  className="shrink-0 font-bold text-emerald-300 hover:underline"
                >
                  ← Restore Previous Scoresheet
                </button>
              </div>
            )}

            {tab === "moves" && (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <div
                  data-testid="studio-scoresheet-header"
                  className="flex shrink-0 flex-wrap items-center justify-between gap-1.5"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      data-testid="studio-source-pill"
                      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${
                        sourceKind === "study"
                          ? "bg-violet-500/15 text-violet-300 ring-violet-400/35"
                          : sourceKind === "lichess"
                            ? "bg-[#F59E0B]/12 text-[#FBBF24] ring-[#F59E0B]/35"
                            : sourceKind === "otb"
                              ? "bg-[#F59E0B]/12 text-[#FBBF24] ring-[#F59E0B]/40"
                              : "bg-[#0F172A] text-[#CBD5E1] ring-[#334155]"
                      }`}
                    >
                      {sourceKind === "study"
                        ? "Study"
                        : sourceKind === "lichess"
                          ? "Lichess"
                          : sourceKind === "otb"
                            ? "OTB"
                            : sourceKind === "opening"
                              ? "Opening"
                              : "Game"}
                    </span>
                    <span
                      data-testid="studio-turn-badge"
                      className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        boardDerived.inCheck
                          ? "bg-rose-500/15 text-[#F87171]"
                          : "bg-[#F59E0B]/12 text-[#FBBF24]"
                      }`}
                    >
                      {boardDerived.statusText}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      id="studio-reset-btn"
                      type="button"
                      onClick={() => {
                        resetStudioMaia();
                        setTimeline([{ fen: DEFAULT_POSITION }]);
                        setCurrentPly(0);
                        setMeta(DEFAULT_META);
                        setSourceKind("scratchpad");
                        setClearShapesToken((t) => t + 1);
                      }}
                      className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#E2E8F0] hover:bg-[#334155]"
                    >
                      Reset
                    </button>
                    <span
                      className="inline-flex shrink-0"
                      title={
                        sourceKind === "study"
                          ? "Already saved in a Study"
                          : hasMoves
                            ? "Create a new Study or add this analysis as a chapter in an existing Study"
                            : "Play at least one move or load a PGN before saving to a Study"
                      }
                    >
                      <button
                        id="studio-save-study-btn"
                        type="button"
                        disabled={!canSaveToStudy}
                        onClick={openStudyModal}
                        className="shrink-0 whitespace-nowrap rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:bg-[#334155] disabled:text-[#94A3B8]"
                      >
                        Save to Study
                      </button>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyToClipboard(
                          buildPgnFromTimeline(timeline, meta),
                          "PGN",
                        )
                      }
                      className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#E2E8F0] hover:bg-[#334155]"
                    >
                      Copy PGN
                    </button>
                  </div>
                </div>

                {otbPhotoUrl && (
                  <div
                    data-testid="studio-otb-photo-panel"
                    className="shrink-0 overflow-hidden rounded-xl border border-[#F59E0B]/40 bg-[#1E293B]"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#334155]/70 bg-[#0F172A]/80 px-3 py-1.5 text-[11px]">
                      <span className="truncate font-semibold text-[#FBBF24]">
                        Scoresheet Photo ·{" "}
                        <span className="font-normal text-[#E2E8F0]">
                          {activePhotoName}
                        </span>
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="studio-otb-ocr-btn"
                          disabled={studioOcrBusy}
                          onClick={() => void handleStudioPhotoOcr()}
                          className="rounded border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25 disabled:opacity-60"
                        >
                          {studioOcrBusy ? (studioOcrProgress || "Reading…") : "✨ Auto-Read (OCR)"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setOtbPhotoOpen((v) => !v)}
                          className="rounded border border-[#334155] bg-[#1E293B] px-2 py-0.5 text-[10px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                        >
                          {otbPhotoOpen ? "Hide" : "Show"}
                        </button>
                        <button
                          type="button"
                          aria-label="Dismiss scoresheet photo"
                          onClick={() => setOtbPhotoDismissed(true)}
                          className="rounded px-1.5 py-0.5 text-xs font-bold text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    {otbPhotoOpen && (
                      <div className="space-y-1.5 p-2">
                        <button
                          type="button"
                          title="Click to zoom full scoresheet photo"
                          data-testid="studio-otb-photo-zoom-btn"
                          onClick={() => {
                            setStudioPhotoZoom(1);
                            setStudioPhotoLightboxOpen(true);
                          }}
                          className="group relative block w-full overflow-hidden rounded-lg bg-[#0F172A]"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={otbPhotoUrl}
                            alt="Uploaded OTB scoresheet reference"
                            className={`w-full cursor-zoom-in rounded-lg bg-[#0F172A] object-contain ${
                              movePairs.length === 0 ? "max-h-40" : "max-h-44"
                            }`}
                          />
                          <span className="absolute right-2 bottom-1.5 rounded bg-[#0F172A]/85 px-1.5 py-0.5 text-[9px] font-semibold text-[#FBBF24] opacity-90 ring-1 ring-[#F59E0B]/40 group-hover:opacity-100">
                            Zoom
                          </span>
                        </button>
                        {studioOcrNotice && (
                          <p
                            data-testid="studio-otb-ocr-notice"
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug ${
                              studioOcrNotice.tone === "ok"
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                                : studioOcrNotice.tone === "warn"
                                  ? "border-amber-500/40 bg-amber-950/35 text-amber-200"
                                  : "border-[#F59E0B]/35 bg-[#0F172A] text-[#CBD5E1]"
                            }`}
                          >
                            {studioOcrNotice.text}
                            {studioOcrNotice.needsByokKey && (
                              <>
                                {" "}
                                <Link
                                  href="/settings?tab=agent"
                                  data-testid="studio-otb-ocr-byok-link"
                                  className="font-semibold text-[#FBBF24] underline hover:text-[#FCD34D]"
                                >
                                  {studioOcrNotice.byokTipLabel || "Set Vision/BYOK key →"}
                                </Link>
                              </>
                            )}
                          </p>
                        )}
                        {studioOcrReview && studioOcrReview.plies.length > 0 && (
                          <div
                            data-testid="studio-otb-review-strip"
                            className="space-y-1.5 rounded-lg border border-[#334155] bg-[#0F172A]/90 p-2"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums">
                              <span className="rounded-full border border-[#475569] bg-[#1E293B] px-2 py-0.5 text-[#E2E8F0]">
                                {studioOcrReview.rawTokens.length} Read
                              </span>
                              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                                ✓ {studioOcrReview.greenCount} Verified
                              </span>
                              <span className="rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2 py-0.5 text-[#FBBF24]">
                                ~ {studioOcrReview.amberCount} Repaired
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 ${
                                  studioOcrReview.redCount + studioOcrReview.suspectCount > 0
                                    ? "border-rose-500/50 bg-rose-500/20 text-rose-300"
                                    : "border-[#334155] bg-[#1E293B] text-[#64748B]"
                                }`}
                              >
                                ! {studioOcrReview.redCount + studioOcrReview.suspectCount} Ambiguous
                              </span>
                            </div>
                            <div className="flex max-h-32 flex-wrap items-center gap-1 overflow-y-auto pr-1">
                              {studioOcrReview.plies.map((ply) => {
                                const isSelected = selectedStudioOcrPly === ply.plyIndex;
                                const displayToken = ply.san ?? ply.rawToken;
                                const prefix =
                                  ply.status === "red"
                                    ? "! "
                                    : ply.status === "suspect"
                                      ? "? "
                                      : "";
                                const label = `${ply.color === "w" ? `${ply.moveNumber}. ` : ""}${prefix}${displayToken}`;
                                const chipClass =
                                  ply.status === "green"
                                    ? isSelected
                                      ? "border-emerald-400 bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400"
                                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                                    : ply.status === "amber"
                                      ? isSelected
                                        ? "border-[#F59E0B] bg-[#F59E0B]/25 text-[#FDE68A] ring-1 ring-[#F59E0B]"
                                        : "border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FBBF24] hover:bg-[#F59E0B]/25"
                                      : ply.status === "red"
                                        ? isSelected
                                          ? "border-rose-400 bg-rose-500/35 text-rose-100 ring-1 ring-rose-400"
                                          : "border-rose-500/70 bg-rose-500/25 text-rose-200 hover:bg-rose-500/35"
                                        : ply.status === "suspect"
                                          ? isSelected
                                            ? "border-dashed border-amber-300 bg-amber-500/30 text-amber-100 ring-1 ring-amber-300"
                                            : "border-dashed border-amber-400/80 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                                          : isSelected
                                            ? "border-slate-300 bg-slate-700/80 text-white ring-1 ring-slate-300"
                                            : "border-[#334155] bg-[#1E293B]/60 text-[#CBD5E1] hover:border-[#64748B]";
                                return (
                                  <button
                                    key={ply.plyIndex}
                                    type="button"
                                    data-testid={`studio-otb-ply-chip-${ply.plyIndex}`}
                                    data-status={ply.status}
                                    title={ply.repairReason ?? `Verified legal (${ply.rawToken}) — click to edit`}
                                    onClick={() =>
                                      setSelectedStudioOcrPly(
                                        isSelected ? null : ply.plyIndex,
                                      )
                                    }
                                    className={`cursor-pointer rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${chipClass}`}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                            {(() => {
                              const activePly =
                                selectedStudioOcrPly !== null
                                  ? studioOcrReview.plies.find(
                                      (p) => p.plyIndex === selectedStudioOcrPly,
                                    )
                                  : null;
                              if (!activePly) return null;
                              const totalIssues = studioOcrReview.plies.filter(
                                (p) => p.status === "red" || p.status === "suspect" || p.status === "amber",
                              ).length;
                              const studioOcrInlineSan =
                                studioOcrInlineDraft?.plyIndex === activePly.plyIndex
                                  ? studioOcrInlineDraft.value
                                  : (activePly.san ?? activePly.rawToken);
                              return (
                                <div
                                  data-testid="studio-otb-fix-panel"
                                  className={`space-y-1.5 rounded-lg border p-2 ${
                                    activePly.status === "red"
                                      ? "border-rose-500/45 bg-rose-950/30"
                                      : activePly.status === "suspect" || activePly.status === "amber"
                                        ? "border-[#F59E0B]/45 bg-amber-950/25"
                                        : "border-[#334155] bg-[#1E293B]/70"
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                                    <p className="font-semibold text-[#F8FAFC]">
                                      {activePly.moveNumber}
                                      {activePly.color === "w" ? "." : "..."}{" "}
                                      <span className="font-mono text-[#FBBF24]">
                                        {activePly.rawToken}
                                      </span>
                                      <span className="ml-1 font-normal text-[#CBD5E1]">
                                        — {activePly.repairReason ?? "Verified legal — edit if OCR read a different move"}
                                      </span>
                                    </p>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {totalIssues > 1 && (
                                        <button
                                          type="button"
                                          data-testid="studio-otb-next-ambiguous-btn"
                                          onClick={handleStudioNextAmbiguous}
                                          className="rounded border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                                        >
                                          Next ambiguous →
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setSelectedStudioOcrPly(null)}
                                        className="shrink-0 font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
                                      >
                                        Dismiss
                                      </button>
                                    </div>
                                  </div>
                                  {activePly.candidates.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1">
                                      {activePly.candidates.map((cand, idx) => (
                                        <button
                                          key={cand}
                                          type="button"
                                          data-testid={`studio-otb-candidate-chip-${cand}`}
                                          onClick={() => {
                                            setStudioOcrInlineDraft(null);
                                            handleStudioPickCandidate(
                                              activePly.plyIndex,
                                              cand,
                                            );
                                          }}
                                          className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold transition-colors ${
                                            idx === 0
                                              ? "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                                              : "border border-[#475569] bg-[#1E293B] text-[#F8FAFC] hover:border-[#F59E0B]/70 hover:text-[#FBBF24]"
                                          }`}
                                        >
                                          {cand}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-1">
                                    <input
                                      type="text"
                                      data-testid="studio-otb-inline-edit-input"
                                      value={studioOcrInlineSan}
                                      onChange={(e) =>
                                        setStudioOcrInlineDraft({
                                          plyIndex: activePly.plyIndex,
                                          value: e.target.value,
                                        })
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          setStudioOcrInlineDraft(null);
                                          handleStudioPickCandidate(
                                            activePly.plyIndex,
                                            studioOcrInlineSan,
                                          );
                                        }
                                      }}
                                      placeholder="Type SAN"
                                      className="w-24 rounded-md border border-[#475569] bg-[#0F172A] px-1.5 py-0.5 font-mono text-[11px] text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      data-testid="studio-otb-inline-edit-apply"
                                      onClick={() => {
                                        setStudioOcrInlineDraft(null);
                                        handleStudioPickCandidate(
                                          activePly.plyIndex,
                                          studioOcrInlineSan,
                                        );
                                      }}
                                      className="rounded-md border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                                    >
                                      Apply
                                    </button>
                                    <button
                                      type="button"
                                      data-testid="studio-otb-drop-token-btn"
                                      onClick={() =>
                                        handleStudioDropToken(activePly.plyIndex)
                                      }
                                      className="rounded-md border border-rose-500/40 bg-rose-950/40 px-2 py-0.5 text-[10px] font-semibold text-rose-200 transition-colors hover:border-rose-400 hover:bg-rose-900/50"
                                    >
                                      Drop stray token
                                    </button>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        )}
                        <p className="text-[10px] text-[#94A3B8]">
                          Play moves directly on the board to transcribe or extend your scoresheet.
                        </p>
                      </div>
                    )}
                    {studioPhotoLightboxOpen && otbPhotoUrl && (
                      <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Full scoresheet photo viewer"
                        data-testid="studio-otb-photo-lightbox"
                        onClick={(e) => {
                          if (e.target === e.currentTarget) setStudioPhotoLightboxOpen(false);
                        }}
                        className="fixed inset-0 z-[70] flex flex-col bg-[#0B0F1A]/90 p-4 backdrop-blur-xs"
                      >
                        <div className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2">
                          <span className="truncate text-xs font-bold text-[#F8FAFC]">
                            Scoresheet Photo · {activePhotoName}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {([1, 1.5, 2] as const).map((level) => (
                              <button
                                key={level}
                                type="button"
                                data-testid={`studio-otb-lightbox-zoom-${level}`}
                                onClick={() => setStudioPhotoZoom(level)}
                                className={`rounded-lg px-2 py-1 text-[11px] font-bold transition-colors ${
                                  studioPhotoZoom === level
                                    ? "bg-[#F59E0B] text-[#0F172A]"
                                    : "border border-[#475569] bg-[#0F172A] text-[#CBD5E1] hover:text-[#F8FAFC]"
                                }`}
                              >
                                {level}×
                              </button>
                            ))}
                            <button
                              type="button"
                              data-testid="studio-otb-lightbox-close-btn"
                              onClick={() => setStudioPhotoLightboxOpen(false)}
                              className="ml-1 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                            >
                              Close
                            </button>
                          </div>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-[#334155] bg-[#0F172A] p-3">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={otbPhotoUrl}
                            alt="Full OTB scoresheet zoomed view"
                            style={{ width: `${studioPhotoZoom * 100}%`, maxWidth: "none" }}
                            className="mx-auto block rounded-lg"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {movePairs.length === 0 ? (
                  <div
                    data-testid="studio-empty-analysis-card"
                    className="mt-2 hidden min-h-[96px] flex-1 flex-col overflow-y-auto rounded-2xl bg-[#0F172A]/80 px-4 py-4 text-center ring-1 ring-[#334155] sm:flex"
                  >
                    <div className="my-auto space-y-1.5">
                      <p
                        data-testid="studio-board-ready-heading"
                        className="text-sm font-semibold text-[#F8FAFC]"
                      >
                        Board ready for analysis
                      </p>
                      <p className="mx-auto max-w-xs text-xs text-[#94A3B8]">
                        Drag pieces to test lines, right-drag to draw arrows, or paste a FEN/PGN below.
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Per-Game Accuracy & Move-Error Summary (unanalyzed | analyzing | analyzed) */}
                    <div
                      data-testid="studio-accuracy-summary"
                      data-analysis-status={analysisView.status}
                      className="shrink-0 rounded-xl border border-[#334155] bg-[#0F172A]/75 p-2.5 text-xs"
                    >
                      <div className="grid grid-cols-2 gap-3">
                        <div className="min-w-0">
                          <div className="flex items-baseline justify-between gap-1">
                            <span className="truncate font-semibold text-[#E2E8F0]">
                              ♔ {meta.white}
                            </span>
                            <span
                              data-testid="studio-white-accuracy"
                              title={
                                analysisView.status === "analyzed" && analysisView.white.acc !== null
                                  ? `${meta.white} accuracy: ${analysisView.white.acc}% (${analysisView.white.accCount}/${analysisView.white.totalMoves} evaluated moves)`
                                  : `${meta.white}: run Analyze Game for move accuracy`
                              }
                              className="inline-flex shrink-0 items-baseline gap-1 font-mono text-sm font-bold text-[#F8FAFC]"
                            >
                              {analysisView.whiteAccLabel}
                              {analysisView.status === "analyzed" &&
                                analysisView.white.accCount > 0 &&
                                analysisView.white.accCount < analysisView.white.totalMoves && (
                                  <span className="text-[9px] font-medium text-[#94A3B8]">
                                    {analysisView.white.accCount}/{analysisView.white.totalMoves}
                                  </span>
                                )}
                            </span>
                          </div>
                          {analysisView.showBreakdownCounts && (
                            <div
                              data-testid="studio-white-errors"
                              className="mt-1 flex items-center gap-2 font-mono text-[10px]"
                            >
                              <span className="text-[#F87171]">
                                {analysisView.white.blunders} ??
                              </span>
                              <span className="text-orange-300">
                                {analysisView.white.mistakes} ?
                              </span>
                              <span className="text-[#FBBF24]">
                                {analysisView.white.inaccuracies} ?!
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 border-l border-[#334155] pl-3">
                          <div className="flex items-baseline justify-between gap-1">
                            <span className="truncate font-semibold text-[#E2E8F0]">
                              ♚ {meta.black}
                            </span>
                            <span
                              data-testid="studio-black-accuracy"
                              title={
                                analysisView.status === "analyzed" && analysisView.black.acc !== null
                                  ? `${meta.black} accuracy: ${analysisView.black.acc}% (${analysisView.black.accCount}/${analysisView.black.totalMoves} evaluated moves)`
                                  : `${meta.black}: run Analyze Game for move accuracy`
                              }
                              className="inline-flex shrink-0 items-baseline gap-1 font-mono text-sm font-bold text-[#F8FAFC]"
                            >
                              {analysisView.blackAccLabel}
                              {analysisView.status === "analyzed" &&
                                analysisView.black.accCount > 0 &&
                                analysisView.black.accCount < analysisView.black.totalMoves && (
                                  <span className="text-[9px] font-medium text-[#94A3B8]">
                                    {analysisView.black.accCount}/{analysisView.black.totalMoves}
                                  </span>
                                )}
                            </span>
                          </div>
                          {analysisView.showBreakdownCounts && (
                            <div
                              data-testid="studio-black-errors"
                              className="mt-1 flex items-center gap-2 font-mono text-[10px]"
                            >
                              <span className="text-[#F87171]">
                                {analysisView.black.blunders} ??
                              </span>
                              <span className="text-orange-300">
                                {analysisView.black.mistakes} ?
                              </span>
                              <span className="text-[#FBBF24]">
                                {analysisView.black.inaccuracies} ?!
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {analysisView.showAnalyzePrimaryCta && (
                        <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#334155]/70 pt-2">
                          <span className="text-[11px] text-[#94A3B8]">
                            Not yet analyzed
                          </span>
                          <button
                            type="button"
                            data-testid="studio-analyze-game-primary-btn"
                            onClick={() => void runFullGameAnalysis()}
                            className="shrink-0 rounded-lg bg-[#F59E0B] px-3 py-1.5 text-[11px] font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] max-lg:min-h-[44px]"
                          >
                            Analyze Game
                          </button>
                        </div>
                      )}

                      {analysisView.status === "analyzing" && (
                        <div
                          data-testid="studio-analysis-progress"
                          className="mt-2 space-y-1.5 border-t border-[#334155]/70 pt-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono text-[#FBBF24]">
                              {analysisView.progressLabel ?? "Analyzing game…"}
                            </span>
                            <button
                              type="button"
                              onClick={() => void runFullGameAnalysis()}
                              className="shrink-0 rounded border border-[#475569] bg-[#1E293B] px-2 py-0.5 text-[10px] font-semibold text-[#CBD5E1] hover:text-[#F8FAFC]"
                            >
                              Stop
                            </button>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                            <div
                              className="h-full rounded-full bg-[#F59E0B] transition-all"
                              style={{ width: `${analysisView.progressPct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {analysisView.status === "analyzed" &&
                        (analysisView.isCached || analysisView.showJumpToNextError) && (
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#334155] pt-1.5">
                            <div className="flex items-center gap-2">
                              {analysisView.isCached && (
                                <span
                                  data-testid="studio-cached-analysis-badge"
                                  className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300"
                                >
                                  Cached analysis
                                </span>
                              )}
                              {analysisView.showJumpToNextError && (
                                <span className="text-[11px] text-[#94A3B8]">
                                  {analysisView.errorPlies.length} flagged{" "}
                                  {analysisView.errorPlies.length === 1
                                    ? "move"
                                    : "moves"}
                                </span>
                              )}
                            </div>
                            {analysisView.showJumpToNextError && (
                              <button
                                type="button"
                                data-testid="studio-jump-next-error-btn"
                                onClick={() => {
                                  const nextErr =
                                    analysisView.errorPlies.find(
                                      (p) => p > currentPly,
                                    ) ?? analysisView.errorPlies[0];
                                  if (nextErr !== undefined) {
                                    setCurrentPly(nextErr);
                                  }
                                }}
                                className="font-semibold text-[#FBBF24] hover:underline"
                              >
                                Jump to next error →
                              </button>
                            )}
                          </div>
                        )}
                    </div>

                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#334155] bg-[#1E293B]">
                      <div className="grid shrink-0 grid-cols-[2.5rem_1fr_1fr] border-b border-[#334155] bg-[#0F172A] px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                        <span className="pr-2 text-right">#</span>
                        <span className="px-2">White</span>
                        <span className="px-2">Black</span>
                      </div>
                      <div
                        ref={scoresheetScrollRef}
                        className="min-h-0 flex-1 divide-y divide-[#334155]/70 overflow-y-auto"
                      >
                        {movePairs.map((pair) => {
                          const badge = (q?: MoveQuality) =>
                            q === "blunder" ? (
                              <span className="ml-1 rounded bg-rose-500/20 px-1 py-0.5 text-[9px] font-bold text-[#F87171] ring-1 ring-rose-500/35">
                                ??
                              </span>
                            ) : q === "mistake" ? (
                              <span className="ml-1 rounded bg-orange-500/20 px-1 py-0.5 text-[9px] font-bold text-orange-300 ring-1 ring-orange-400/35">
                                ?
                              </span>
                            ) : q === "inaccuracy" ? (
                              <span className="ml-1 rounded bg-[#F59E0B]/20 px-1 py-0.5 text-[9px] font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/35">
                                ?!
                              </span>
                            ) : q === "brilliant" ? (
                              <span className="ml-1 rounded bg-cyan-500/20 px-1 py-0.5 text-[9px] font-bold text-cyan-300 ring-1 ring-cyan-400/35">
                                !!
                              </span>
                            ) : q === "great" ? (
                              <span className="ml-1 rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-bold text-emerald-300 ring-1 ring-emerald-400/35">
                                ★
                              </span>
                            ) : null;
                          return (
                            <div
                              key={pair.moveNumber}
                              className="grid grid-cols-[2.5rem_1fr_1fr] items-center px-2 py-0.5 odd:bg-[#1E293B] even:bg-[#0F172A]/60"
                            >
                              <span className="pr-2 text-right font-mono text-[11px] font-medium text-[#94A3B8]">
                                {pair.moveNumber}.
                              </span>
                              <div>
                                {pair.white ? (
                                  <button
                                    ref={
                                      currentPly === pair.white.ply
                                        ? activeMoveBtnRef
                                        : null
                                    }
                                    type="button"
                                    onClick={() =>
                                      setCurrentPly(pair.white!.ply)
                                    }
                                    className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[12px] font-semibold transition-colors ${
                                      currentPly === pair.white.ply
                                        ? "bg-[#F59E0B] text-[#0F172A]"
                                        : "text-[#F8FAFC] hover:bg-[#334155] hover:text-[#FBBF24]"
                                    }`}
                                  >
                                    <span>
                                      {formatFigurineSan(pair.white.san)}
                                    </span>
                                    {badge(pair.white.quality)}
                                  </button>
                                ) : (
                                  <span className="block px-2 py-1 font-mono text-xs text-slate-300">
                                    …
                                  </span>
                                )}
                              </div>
                              <div>
                                {pair.black && (
                                  <button
                                    ref={
                                      currentPly === pair.black.ply
                                        ? activeMoveBtnRef
                                        : null
                                    }
                                    type="button"
                                    onClick={() =>
                                      setCurrentPly(pair.black!.ply)
                                    }
                                    className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[12px] font-semibold transition-colors ${
                                      currentPly === pair.black.ply
                                        ? "bg-[#F59E0B] text-[#0F172A]"
                                        : "text-[#F8FAFC] hover:bg-[#334155] hover:text-[#FBBF24]"
                                    }`}
                                  >
                                    <span>
                                      {formatFigurineSan(pair.black.san)}
                                    </span>
                                    {badge(pair.black.quality)}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                {/* Direct Load: Paste FEN or PGN Footer (Desktop) */}
                <div
                  data-testid="studio-direct-load-footer"
                  className="hidden shrink-0 border-t border-[#334155] pt-2 lg:block"
                >
                  <form onSubmit={handleDirectLoad} className="space-y-1.5">
                    <label
                      htmlFor="studio-direct-load"
                      className="block text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]"
                    >
                      Direct Load: Paste FEN or PGN String
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="studio-direct-load"
                        type="text"
                        value={directLoadInput}
                        onChange={(e) => {
                          setDirectLoadInput(e.target.value);
                          setDirectLoadError(null);
                        }}
                        placeholder="Paste FEN or PGN string…"
                        className="min-w-0 flex-1 rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 font-mono text-[11px] text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="shrink-0 rounded-xl bg-[#F59E0B] px-3.5 py-1.5 text-[11px] font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                      >
                        LOAD
                      </button>
                    </div>
                    {directLoadError && (
                      <p className="text-[11px] text-[#F87171]">{directLoadError}</p>
                    )}
                  </form>
                </div>
              </div>
            )}

            {tab === "import" && (
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
                <textarea
                  rows={6}
                  value={importInput}
                  onChange={(e) => setImportInput(e.target.value)}
                  placeholder="Paste PGN or single-line FEN..."
                  className="w-full rounded-xl border border-[#475569] bg-[#0F172A]/80 p-3 font-mono text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:bg-[#0F172A] focus:outline-none"
                />
                {importNotice && (
                  <p
                    className={`rounded-xl px-3 py-2 text-xs font-medium ${
                      importNotice.kind === "error"
                        ? "bg-rose-500/15 text-[#F87171]"
                        : "bg-[#F59E0B]/12 text-[#FBBF24]"
                    }`}
                  >
                    {importNotice.text}
                  </p>
                )}
                <button
                  type="button"
                  disabled={importBusy}
                  onClick={() => handleImportText(importInput)}
                  className="w-full rounded-xl bg-[#F59E0B] py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#D97706] disabled:opacity-60"
                >
                  {importBusy ? "Validating…" : "Load onto Board"}
                </button>

                <div className="space-y-2 pt-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Open From Your Library
                  </p>
                  <Link
                    href="/games"
                    className="flex w-full items-center justify-between rounded-xl border border-[#334155] bg-[#0F172A]/75 px-3 py-2.5 text-left hover:border-[#F59E0B]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[#F8FAFC]">
                        Games Ledger
                      </p>
                      <p className="truncate text-[11px] text-[#94A3B8]">
                        Load any synced online or OTB game
                      </p>
                    </div>
                    <span className="ml-2 shrink-0 text-xs font-semibold text-[#FBBF24]">
                      Open →
                    </span>
                  </Link>
                  <Link
                    href="/studies"
                    className="flex w-full items-center justify-between rounded-xl border border-[#334155] bg-[#0F172A]/75 px-3 py-2.5 text-left hover:border-[#F59E0B]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[#F8FAFC]">
                        Studies &amp; Notebooks
                      </p>
                      <p className="truncate text-[11px] text-[#94A3B8]">
                        Open any imported study chapter
                      </p>
                    </div>
                    <span className="ml-2 shrink-0 text-xs font-semibold text-[#FBBF24]">
                      Open →
                    </span>
                  </Link>
                </div>
              </div>
            )}
          </section>

          {/* Column 3: AI Coach Explanation + Stockfish 19 Top Lines + Opening */}
          <aside
            data-testid="studio-inspector-column"
            className="flex min-h-0 min-w-0 flex-col gap-1.5 max-xl:order-2 md:col-start-2 md:row-start-1 xl:col-start-auto xl:row-start-auto xl:col-span-1 xl:h-full xl:overflow-y-auto xl:pb-2"
          >
            {/* Mobile/Tablet 3-Tab Inspector Switcher */}
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-[#334155] bg-[#0F172A] p-1 xl:hidden">
              {(
                [
                  { id: "scoresheet", label: "Moves" },
                  { id: "coach", label: "AI Coach" },
                  { id: "lines", label: "Top Lines" },
                  { id: "opening", label: "Opening" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMobileInspectorTab(t.id)}
                  className={`rounded-lg py-2 text-xs font-semibold transition-colors max-lg:min-h-[44px] ${
                    mobileInspectorTab === t.id
                      ? "bg-[#F59E0B] text-[#0F172A]"
                      : "text-[#94A3B8] hover:text-[#F8FAFC]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Card 1: AI Coach Explanation */}
            <div
              data-testid="studio-coach-card"
              data-explanation-source={activeCoachClassification.source}
              className={`shrink-0 rounded-2xl border border-[#334155] bg-[#1E293B] p-2.5 shadow-2xs ${
                mobileInspectorTab === "coach" ? "block" : "hidden xl:block"
              }`}
            >
              <div className="mb-1 flex min-w-0 items-center justify-between gap-2">
                <h2
                  title="AI Coach Explanation"
                  className="min-w-0 flex-1 truncate text-sm font-bold text-[#F8FAFC]"
                >
                  AI Coach
                </h2>
                <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                  {activeCoachClassification.plyTag && (
                    <span
                      data-testid="studio-coach-ply-badge"
                      title={`Ply ${currentPly} of ${Math.max(0, enrichedTimeline.length - 1)}`}
                      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#0F172A] px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#CBD5E1] ring-1 ring-[#334155]"
                    >
                      {activeCoachClassification.plyTag}
                    </span>
                  )}
                  <span
                    data-testid="studio-coach-badge"
                    className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${activeCoachClassification.badgeClass}`}
                  >
                    {activeCoachClassification.badgeLabel}
                  </span>
                </div>
              </div>

              <p
                data-testid="studio-coach-explanation"
                className={`max-h-[4.25rem] overflow-y-auto text-[11.5px] leading-snug text-[#E2E8F0] ${
                  currentPly <= 0 ? "hidden sm:block" : ""
                }`}
              >
                {activeCoachClassification.explanation}
              </p>
              {currentPly <= 0 && (
                <p className="truncate text-[11.5px] leading-snug text-[#E2E8F0] sm:hidden">
                  {movePairs.length > 0
                    ? "Tap a move in Moves for coaching."
                    : "Play a move or load PGN for coaching."}
                </p>
              )}

              {currentPly > 0 && (
                <div className="mt-1 flex min-w-0 items-center justify-between gap-2 text-[10px]">
                  <span
                    data-testid="studio-coach-source-badge"
                    title={`Key: ${activeCoachClassification.cacheKey}${activeCoachClassification.errorCode ? ` · Error: ${activeCoachClassification.errorCode}` : ""}`}
                    className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-[#334155] bg-[#0F172A]/80 px-2 py-0.5 font-semibold text-[#94A3B8]"
                  >
                    {activeCoachClassification.source === "llm"
                      ? "AI · LLM"
                      : activeCoachClassification.source === "engine_pv"
                        ? "Engine PV"
                        : activeCoachClassification.source === "tactical_scan"
                          ? "Tactical Scan"
                          : "Fallback"}
                    {activeCoachClassification.errorCode
                      ? ` · ${activeCoachClassification.errorCode}`
                      : ""}
                  </span>
                  <button
                    type="button"
                    data-testid="studio-coach-regenerate-btn"
                    disabled={llmCoachLoadingKey === activeCoachClassification.cacheKey}
                    onClick={() => void handleRegenerateCoachExplanation()}
                    className="shrink-0 whitespace-nowrap font-semibold text-[#FBBF24] transition-colors hover:text-[#F59E0B] disabled:opacity-50"
                  >
                    {llmCoachLoadingKey === activeCoachClassification.cacheKey
                      ? "Regenerating…"
                      : "Regenerate"}
                  </button>
                </div>
              )}

              {activeCoachClassification.bestLine && (
                <div
                  data-testid="studio-coach-best-line"
                  className="mt-1 flex items-center gap-2 rounded-lg border border-[#334155] bg-[#0F172A]/85 px-2 py-1 text-[11px]"
                >
                  <span className="shrink-0 font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Best Line
                  </span>
                  <span className="min-w-0 truncate font-mono font-semibold text-[#FBBF24]">
                    {activeCoachClassification.bestLine}
                  </span>
                </div>
              )}

              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={currentPly <= 0}
                  onClick={() => setCurrentPly((p) => Math.max(0, p - 1))}
                  className="rounded-xl bg-[#F59E0B] px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Retry Position
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEngineEnabled(true);
                    setShowBestArrow((v) => !v);
                  }}
                  className={`rounded-xl border px-2 py-1 text-[11px] font-semibold transition-colors ${
                    showBestArrow && engineEnabled
                      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                      : "border-[#475569] bg-[#0F172A] text-[#E2E8F0] hover:border-[#F59E0B]"
                  }`}
                >
                  Show Threat Line
                </button>
              </div>
            </div>

            {/* Card 2: Stockfish 19 — Top Lines */}
            <div
              data-testid="stockfish-engine-panel"
              className={`shrink-0 rounded-2xl border border-[#334155] bg-[#1E293B] p-2.5 shadow-2xs ${
                mobileInspectorTab === "lines" ? "block" : "hidden xl:block"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      !engineEnabled
                        ? "bg-[#475569]"
                        : sfError
                          ? "bg-rose-500"
                          : sfAnalyzing
                            ? "animate-pulse bg-[#F59E0B]"
                            : "bg-emerald-500"
                    }`}
                  />
                  <h2 className="truncate text-xs font-bold text-[#F8FAFC]">
                    Stockfish 19 — Top Lines
                  </h2>
                </div>
                <span className="rounded-md bg-[#0F172A] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#CBD5E1] ring-1 ring-[#334155]">
                  {!engineEnabled
                    ? "Paused"
                    : activeSfResult
                      ? `d${activeSfResult.depth}`
                      : "…"}
                </span>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-1">
                {timeline.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void runFullGameAnalysis()}
                    title="Analyze every move in this game with Stockfish 19"
                    className={`rounded-lg px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                      batchProgress
                        ? "bg-[#F59E0B]/20 text-[#FBBF24] ring-1 ring-amber-300"
                        : "bg-[#F59E0B]/12 text-[#FBBF24] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B]/25"
                    }`}
                  >
                    {batchProgress
                      ? `Stop (${batchProgress.done}/${batchProgress.total})`
                      : "Analyze Game"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowBestArrow((v) => !v)}
                  disabled={!engineEnabled}
                  title="Toggle best-move arrow on board"
                  className={`rounded-lg px-2 py-0.5 text-[10.5px] font-semibold transition-colors disabled:opacity-40 ${
                    showBestArrow && engineEnabled
                      ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                      : "bg-[#0F172A] text-[#94A3B8] ring-1 ring-[#334155] hover:text-[#F8FAFC]"
                  }`}
                >
                  Arrow
                </button>
                <button
                  type="button"
                  onClick={() => setEngineEnabled((v) => !v)}
                  className={`rounded-lg px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                    engineEnabled
                      ? "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                      : "bg-[#0F172A] text-[#E2E8F0] ring-1 ring-[#475569] hover:bg-[#334155]"
                  }`}
                >
                  {engineEnabled ? "On" : "Off"}
                </button>
              </div>

              {sfError ? (
                <p className="mt-1.5 text-[11px] text-[#F87171]">{sfError}</p>
              ) : engineEnabled && activeSfResult && activeSfResult.lines.length > 0 ? (
                <div
                  data-testid="studio-top-lines-scroll"
                  className="mt-1.5 max-h-[92px] space-y-1 overflow-y-auto pr-0.5"
                >
                  {activeSfResult.lines.map((line) => (
                    <button
                      key={line.rank}
                      type="button"
                      onClick={() => {
                        const first = line.pvUci[0];
                        if (!first || first.length < 4) return;
                        applyMove(
                          first.slice(0, 2) as Key,
                          first.slice(2, 4) as Key,
                          first.length >= 5
                            ? (first[4] as "q" | "r" | "b" | "n")
                            : undefined,
                        );
                      }}
                      title="Click to play this Top Line move"
                      className="flex w-full items-center gap-2 rounded-lg bg-[#0F172A] px-2 py-1 text-left text-[11px] ring-1 ring-[#334155] transition-colors hover:bg-[#F59E0B]/10 hover:ring-[#F59E0B]/50"
                    >
                      <span className="w-11 shrink-0 font-mono text-[11px] font-bold text-[#FBBF24]">
                        {formatEvalLabel(line.score)}
                      </span>
                      <span className="min-w-0 truncate font-mono text-[11px] text-[#E2E8F0]">
                        {line.pvSan.join(" ")}
                      </span>
                    </button>
                  ))}
                </div>
              ) : engineEnabled ? (
                <p className="mt-1.5 text-[11px] text-[#94A3B8]">
                  Analyzing locally on your device (works offline)…
                </p>
              ) : (
                <p className="mt-1.5 text-[11px] text-[#94A3B8]">
                  Engine paused. Toggle On to inspect Top Lines.
                </p>
              )}
            </div>

            {/* Card 3: Opening Context */}
            <div
              className={`shrink-0 rounded-2xl border border-[#334155] bg-[#1E293B] p-2.5 shadow-2xs ${
                mobileInspectorTab === "opening" ? "block" : "hidden xl:block"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-[#F8FAFC]">Opening</h2>
                {resolvedOpening.eco ? (
                  <span
                    data-testid="studio-opening-eco"
                    className="rounded bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]"
                  >
                    {resolvedOpening.eco}
                  </span>
                ) : (
                  <span
                    data-testid="studio-opening-eco"
                    className="rounded bg-[#334155] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#CBD5E1]"
                  >
                    Theory
                  </span>
                )}
              </div>
              <p
                data-testid="studio-opening-name"
                title={resolvedOpening.name}
                className="mt-0.5 truncate text-xs font-semibold text-[#E2E8F0]"
              >
                {resolvedOpening.name}
              </p>
              <p className="mt-0.5 truncate text-[10.5px] text-[#94A3B8]">
                Compare against your Study &amp; Master tree.
              </p>
              <div className="mt-1.5 flex flex-col gap-1">
                <Link
                  href={
                    resolvedOpening.eco
                      ? `/openings?eco=${encodeURIComponent(resolvedOpening.eco)}`
                      : "/openings"
                  }
                  className="inline-flex items-center justify-between rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B]"
                >
                  <span>Explore Opening →</span>
                </Link>
                <button
                  type="button"
                  data-testid="studio-middlegame-plan-btn"
                  onClick={() => setStudioPlanModalOpen(true)}
                  className="inline-flex items-center justify-between rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
                >
                  <span>Middlegame Plan &amp; 3 Drills →</span>
                </button>
                {sourceKind === "study" ? (
                  <Link
                    data-testid="studio-open-studies-link"
                    href="/studies"
                    className="mt-0.5 inline-flex items-center px-1 py-0.5 text-[11px] font-medium text-[#94A3B8] transition-colors hover:text-[#FBBF24]"
                  >
                    Return to Study →
                  </Link>
                ) : (
                  <button
                    type="button"
                    data-testid="studio-open-studies-link"
                    disabled={!canSaveToStudy}
                    title={
                      canSaveToStudy
                        ? "Save this position/line as a Study chapter"
                        : "Play at least one move or load a PGN to save to a Study"
                    }
                    onClick={openStudyModal}
                    className="mt-0.5 inline-flex items-center px-1 py-0.5 text-left text-[11px] font-medium text-[#94A3B8] transition-colors hover:text-[#FBBF24] disabled:cursor-not-allowed disabled:text-[#64748B] disabled:hover:text-[#64748B]"
                  >
                    Save Position to Study →
                  </button>
                )}
              </div>
            </div>
          </aside>
        </div>

        {studioPlanModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#020617]/75 p-4 backdrop-blur-xs"
            onClick={() => setStudioPlanModalOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Structure-Linked Middlegame Plan"
              onClick={(e) => e.stopPropagation()}
              className="max-h-[88dvh] w-full max-w-3xl overflow-y-auto"
            >
              <MiddlegamePlanCard
                plan={activeMiddlegamePlan}
                onClose={() => setStudioPlanModalOpen(false)}
                onLoadDrillFen={(fen, title, side) => {
                  try {
                    const next = parseTextToTimeline(fen);
                    resetStudioMaia();
                    setTimeline(next.timeline);
                    setMeta({ ...next.meta, title });
                    setOrientation(side);
                    setCurrentPly(0);
                    setSourceKind("scratchpad");
                    setStudioPlanModalOpen(false);
                    showToast(`Loaded "${title}" on board`);
                  } catch {
                    showToast("Could not load drill position");
                  }
                }}
              />
            </div>
          </div>
        )}

        {toast && (
          <div
            role="status"
            className="fixed bottom-20 right-4 z-40 rounded-xl bg-[#0B0F1A] px-4 py-2.5 text-xs font-medium text-white shadow-xl lg:bottom-6 lg:right-6"
          >
            {toast}
          </div>
        )}
      </main>
    </AppShell>
  );
}

function StudioRouteShell() {
  const searchParams = useSearchParams();
  const handoffParam = searchParams.get("handoff");
  const studyParam = searchParams.get("study");
  const chapterParam = searchParams.get("chapter");
  const gameParam = searchParams.get("game");
  const plyParam = searchParams.get("ply");
  const sparParam = searchParams.get("spar");
  const eloParam = searchParams.get("elo");
  const routeKey = `${handoffParam ?? ""}:${studyParam ?? ""}:${chapterParam ?? ""}:${gameParam ?? ""}:${sparParam ?? ""}:${eloParam ?? ""}`;
  return (
    <StudioContent
      key={routeKey}
      handoffParam={handoffParam}
      studyParam={studyParam}
      chapterParam={chapterParam}
      gameParam={gameParam}
      plyParam={plyParam}
      sparParam={sparParam}
      eloParam={eloParam}
    />
  );
}

export default function StudioPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0F172A]" aria-busy="true" />}>
      <StudioRouteShell />
    </Suspense>
  );
}
