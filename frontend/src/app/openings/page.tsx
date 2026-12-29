"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { BoardContainer, BoardStage } from "@/components/board/BoardContainer";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import { useIsClient } from "@/lib/clientHydration";
import { AppShell } from "@/components/shell/AppShell";
import { resolveNavBreadcrumb } from "@/lib/navigation/navConfig";
import {
  formatFigurineSan,
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  toDests,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import {
  buildWarmupUrl,
  parseWarmupQuery,
  type WarmupSpec,
} from "@/lib/chess/warmupParser";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SMART_MEMORY_REVIEW_TOOLTIP,
  SYNC_EVENT,
  getMistakeQueue,
  getOpeningStageMeta,
  loadConfiguredOpeningKeys,
  loadOpeningMastery,
  readOpeningProgressMap,
  removeSavedWarmupLineLocal,
  saveConfiguredOpeningKeys,
  saveWarmupLineLocal,
  setStudioHandoff,
  writeOpeningProgressMap,
  type OpeningMasteryNode,
} from "@/lib/training/hub";
import {
  buildOpeningSelectionUrl,
  filterDueSm2Nodes,
  filterEligibleSm2Nodes,
  findNextScheduledDueAt,
  getOpeningDrillStatus,
  type OpeningsViewMode,
} from "@/lib/training/openingsDrill";
import { TrapVaultPanel } from "@/components/training/TrapVaultPanel";
import {
  TRAP_ARCHETYPE_META,
  TRAP_VAULT_EVENT,
  buildStarterOpeningTraps,
  createEmptyTrapVaultStore,
  extractPersonalTrapsFromMistakes,
  getStructureLinkedModelGames,
  loadPersonalTrapVault,
  recordTrapSm2Drill,
  savePersonalTrapVault,
  selectWeeklyTrapDrill,
  type ModelGameRecord,
  type PersonalTrapRecord,
  type PersonalTrapVaultStore,
} from "@/lib/chess/trapVault";
import { MiddlegamePlanCard } from "@/components/training/MiddlegamePlanCard";
import { resolveMiddlegamePlan } from "@/lib/chess/middlegamePlans";
import {
  MAIA_ELO_TIERS,
  MaiaSparringClient,
  evaluateBotPracticeSession,
  getMaiaBotPersona,
  getMaiaEngineDisplayMeta,
  type BotSessionSummary,
  type MaiaEloTier,
  type MaiaMoveResult,
  type MaiaStatus,
} from "@/lib/chess/maiaSparring";
import {
  StockfishWorkerEngine,
  type StockfishEvalResult,
} from "@/lib/chess/stockfishWorker";
import { formatEvalLabel } from "@/components/board/EvalBar";
import {
  flushPendingOpeningSync,
  hydrateOpeningsFromOfflineAndCloud,
  recordOpeningDrillReview,
} from "@/lib/training/openingsStore";
import {
  GOLD_MASTERY_THRESHOLD,
  MAX_CONFIGURED_OPENINGS,
  getOpeningFamilyKey,
  slicePgnToGatePlies,
  deriveGateState,
  type ProgressiveGateState,
} from "@/lib/training/repertoireGate";
import {
  computeSm2Review,
  formatDueLabel,
  type Sm2ReviewOutcome,
} from "@/lib/training/sm2";

interface DrillStep {
  fenBefore: string;
  fenAfter: string;
  san: string;
  uci: string;
  ply: number;
}

interface ActiveDrillTarget {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  keyLinePgn: string;
  fullLinePgn?: string;
  gate?: 1 | 2 | 3;
  gateProgress?: ProgressiveGateState;
  sourceGames?: number;
  studyId?: string;
  isWarmupMode: boolean;
  isWarmupSaved?: boolean;
  opponent?: string;
  matchedNodeId?: string;
  canonicalSource?: "study" | "master_mainline" | "warmup";
  verifiedCleanGames?: number;
  stepComments?: Record<number, string>;
  stepNags?: Record<number, string>;
  deviationWarnings?: Record<number, Record<string, string>>;
}

function parseOpeningSteps(pgn: string): DrillStep[] {
  const parsed = new Chess();
  try {
    parsed.loadPgn(pgn);
  } catch {
    return [];
  }
  const history = parsed.history({ verbose: true });
  const replay = new Chess(DEFAULT_POSITION);
  const steps: DrillStep[] = [];
  history.forEach((m, idx) => {
    const before = replay.fen();
    replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    steps.push({
      fenBefore: before,
      fenAfter: replay.fen(),
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ""}`,
      ply: idx + 1,
    });
  });
  return steps;
}

function formatMoveNumberPrefix(ply: number): string {
  const moveNum = Math.ceil(ply / 2);
  return ply % 2 === 1 ? `${moveNum}. ` : "";
}

function formatLatencySeconds(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  return `${(ms / 1000).toFixed(1)}s/move`;
}

function OpeningsQuerySync({
  onQueryChange,
}: {
  onQueryChange: (next: {
    viewMode: OpeningsViewMode;
    searchQuery: string;
    elo: MaiaEloTier | null;
    fen: string | null;
    title: string | null;
  }) => void;
}) {
  const sp = useSearchParams();
  const tab = sp.get("tab");
  const mode = sp.get("mode");
  const eloRaw = sp.get("elo");
  const parsedElo = eloRaw ? Number(eloRaw) : Number.NaN;
  const elo: MaiaEloTier | null = (MAIA_ELO_TIERS as readonly number[]).includes(
    parsedElo,
  )
    ? (parsedElo as MaiaEloTier)
    : null;
  const fen = sp.get("fen");
  const title = sp.get("title");
  const searchQuery = sp.toString();
  const viewMode: OpeningsViewMode =
    mode === "spar"
      ? "spar"
      : mode === "drill"
        ? "drill"
        : tab === "pinned"
          ? "pinned"
          : "tree";
  useEffect(() => {
    onQueryChange({ viewMode, searchQuery, elo, fen, title });
  }, [elo, fen, onQueryChange, searchQuery, title, viewMode]);
  return null;
}

export default function OpeningTreePage() {
  const isClient = useIsClient();
  const [boardTheme] = useBoardTheme();
  const router = useRouter();
  const [openingsViewMode, setOpeningsViewMode] = useState<OpeningsViewMode>("tree");
  const [openingsSearchQuery, setOpeningsSearchQuery] = useState("");
  const pinnedForcedRef = useRef(false);
  const [hydrationDone, setHydrationDone] = useState(false);

  const [nodesOverride, setNodes] = useState<OpeningMasteryNode[] | null>(null);
  const [allCanonicalOptionsOverride, setAllCanonicalOptions] = useState<
    OpeningMasteryNode[] | null
  >(null);
  const [configuredKeysOverride, setConfiguredKeys] = useState<string[] | null>(
    null,
  );
  const [focusDrawerOpen, setFocusDrawerOpen] = useState(false);
  const [selectedGate, setSelectedGate] = useState<1 | 2 | 3 | null>(null);
  const [selectedIdOverride, setSelectedId] = useState<string | null | undefined>(
    undefined,
  );
  const [sortMode, setSortMode] = useState<"due" | "gate">("due");
  const [sourceFilter, setSourceFilter] = useState<
    "all" | "study" | "master_mainline" | "warmup"
  >("all");
  const [colorFilter, setColorFilter] = useState<"all" | "white" | "black">("all");
  const [treeSearch, setTreeSearch] = useState("");
  const [leftTab, setLeftTab] = useState<"gates" | "traps">("gates");
  // <lg: ECO Gates sidebar lives in a slide-over drawer so the board stays above the fold
  const [gatesDrawerOpen, setGatesDrawerOpen] = useState(false);
  const [openingsStatusDetailsOpen, setOpeningsStatusDetailsOpen] = useState(false);
  const [trapVaultStoreOverride, setTrapVaultStore] =
    useState<PersonalTrapVaultStore | null>(null);
  const [mistakesTick, setMistakesTick] = useState(0);
  const [activeTrap, setActiveTrap] = useState<PersonalTrapRecord | null>(null);
  const [trapDrillStatus, setTrapDrillStatus] = useState<
    "idle" | "wrong" | "passed"
  >("idle");
  const [trapHintVisible, setTrapHintVisible] = useState(false);
  const [trapMissedOnce, setTrapMissedOnce] = useState(false);
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [maiaElo, setMaiaElo] = useState<MaiaEloTier>(1500);
  const [maiaStatus, setMaiaStatus] = useState<MaiaStatus>("idle");
  const [maiaEngineMode, setMaiaEngineMode] = useState<"onnx" | "fallback">("fallback");
  const [sparringActive, setSparringActive] = useState(false);
  const [activeSparElo, setActiveSparElo] = useState<MaiaEloTier | null>(null);
  const [customSparStart, setCustomSparStart] = useState<{
    fen: string;
    title: string;
  } | null>(null);
  const [sparringStartFen, setSparringStartFen] = useState<string>(DEFAULT_POSITION);
  const [sparringPrefixMovesSan, setSparringPrefixMovesSan] = useState<string[]>([]);
  const [sparringMovesSan, setSparringMovesSan] = useState<string[]>([]);
  const [endedBotSession, setEndedBotSession] = useState<{
    summary: BotSessionSummary;
    pgn: string;
    saved: SavedWorkbenchGame;
    title: string;
    white: string;
    black: string;
    result: string;
    date: string;
    eco?: string;
    openingName?: string;
  } | null>(null);
  const [sparringFen, setSparringFen] = useState<string>(DEFAULT_POSITION);
  const [sparringLastMove, setSparringLastMove] = useState<[Key, Key] | undefined>(undefined);
  const [sparringThinking, setSparringThinking] = useState(false);
  const [sparringLastMoveInfo, setSparringLastMoveInfo] = useState<MaiaMoveResult | null>(null);
  const [sparringTopLinesVisible, setSparringTopLinesVisible] = useState(false);
  const [sparringSfHint, setSparringSfHint] = useState<{
    fen: string;
    result: StockfishEvalResult | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [sparringMovesPlayed, setSparringMovesPlayed] = useState(0);
  const [sparringStatusText, setSparringStatusText] = useState("");
  const maiaClientRef = useRef<MaiaSparringClient | null>(null);
  const maiaSessionGenRef = useRef(0);
  const sfHintEngineRef = useRef<StockfishWorkerEngine | null>(null);

  // URL-targeted `?eco=&moves=` Warm-Up Mode state
  const [warmupSpecOverride, setWarmupSpec] = useState<WarmupSpec | null | undefined>(
    undefined,
  );
  const [warmupErrorOverride, setWarmupError] = useState<string | null | undefined>(
    undefined,
  );
  const [quickWarmupOpen, setQuickWarmupOpen] = useState(false);
  const [draftEco, setDraftEco] = useState("");
  const [draftName, setDraftName] = useState("");
  const [draftMoves, setDraftMoves] = useState("");
  const [draftColor, setDraftColor] = useState<"white" | "black">("white");
  const [draftOpponent, setDraftOpponent] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);

  // Offline / IndexedDB / Cloud sync telemetry
  const [isOnlineOverride, setIsOnline] = useState<boolean | undefined>(undefined);
  const [cachedCount, setCachedCount] = useState(0);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);

  const initialClientSnapshot = useMemo(() => {
    if (!isClient) {
      return {
        nodes: [] as OpeningMasteryNode[],
        allCanonicalOptions: [] as OpeningMasteryNode[],
        configuredKeys: [] as string[],
        selectedId: null as string | null,
        warmupSpec: null as WarmupSpec | null,
        warmupError: null as string | null,
        isOnline: true,
      };
    }
    const list = loadOpeningMastery();
    const allOpts = loadOpeningMastery({ includeUnconfigured: true }).filter(
      (n) => n.canonicalSource !== "warmup",
    );
    const params = new URLSearchParams(window.location.search);
    const parsedWarmup = parseWarmupQuery(params, list);
    const reqId = params.get("node");
    const defaultTarget =
      list.find((n) => n.id === reqId && !n.locked) ??
      list.find((n) => !n.locked && n.isDue) ??
      list.find((n) => !n.locked) ??
      list[0] ??
      null;
    return {
      nodes: list,
      allCanonicalOptions: allOpts,
      configuredKeys: loadConfiguredOpeningKeys(),
      selectedId:
        parsedWarmup.kind === "ok" && parsedWarmup.spec.matchedNodeId
          ? parsedWarmup.spec.matchedNodeId
          : defaultTarget?.id ?? null,
      warmupSpec: parsedWarmup.kind === "ok" ? parsedWarmup.spec : null,
      warmupError: parsedWarmup.kind === "error" ? parsedWarmup.message : null,
      isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
    };
  }, [isClient]);

  const nodes = nodesOverride ?? initialClientSnapshot.nodes;
  const allCanonicalOptions =
    allCanonicalOptionsOverride ?? initialClientSnapshot.allCanonicalOptions;
  const configuredKeys =
    configuredKeysOverride ?? initialClientSnapshot.configuredKeys;
  const selectedId =
    selectedIdOverride !== undefined
      ? selectedIdOverride
      : initialClientSnapshot.selectedId;
  const warmupSpec =
    warmupSpecOverride !== undefined
      ? warmupSpecOverride
      : initialClientSnapshot.warmupSpec;
  const warmupError =
    warmupErrorOverride !== undefined
      ? warmupErrorOverride
      : initialClientSnapshot.warmupError;
  const isOnline =
    isOnlineOverride !== undefined
      ? isOnlineOverride
      : initialClientSnapshot.isOnline;

  useEffect(() => {
    const genRef = maiaSessionGenRef;
    return () => {
      genRef.current += 1;
      maiaClientRef.current?.dispose();
      maiaClientRef.current = null;
      sfHintEngineRef.current?.terminate();
      sfHintEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!focusDrawerOpen && !quickWarmupOpen && !planModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFocusDrawerOpen(false);
        setQuickWarmupOpen(false);
        setPlanModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusDrawerOpen, planModalOpen, quickWarmupOpen]);

  // Interactive Drill Board state
  const [stepIdx, setStepIdx] = useState(0);
  const [firstTryHits, setFirstTryHits] = useState(0);
  const [stepMissed, setStepMissed] = useState(false);
  const [hintMove, setHintMove] = useState<{
    orig: Key;
    dest: Key;
    san: string;
  } | null>(null);
  const [feedbackState, setFeedbackState] = useState<{
    targetKey: string;
    text: string;
  } | null>(null);
  const [studyWarning, setStudyWarning] = useState<{
    kind: "warning" | "note";
    title: string;
    body: string;
  } | null>(null);
  const [lastOutcome, setLastOutcome] = useState<{
    outcome: Sm2ReviewOutcome;
    avgResponseMs: number | null;
    syncedToCloud: boolean;
    recallDelta: number;
  } | null>(null);
  const [autoSaveToast, setAutoSaveToast] = useState<string | null>(null);
  const [sessionAccurate, setSessionAccurate] = useState(0);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [sessionStreak, setSessionStreak] = useState(0);
  const toastTimerRef = useRef<number | null>(null);

  const showGreenToast = useCallback((msg: string) => {
    setAutoSaveToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setAutoSaveToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);
  const [syncToken, setSyncToken] = useState(0);
  const [drillSessionId, setDrillSessionId] = useState(0);

  // Latency & completion guards
  const turnStartedAtRef = useRef<number | null>(null);
  const responseTimesRef = useRef<number[]>([]);
  const completionRecordedRef = useRef(false);

  useEffect(() => {
    responseTimesRef.current = [];
    turnStartedAtRef.current = null;
    completionRecordedRef.current = false;
  }, [drillSessionId]);

  const resetDrillCounters = useCallback(
    (_label: string, _color: "white" | "black") => {
      setStepIdx(0);
      setFirstTryHits(0);
      setStepMissed(false);
      setHintMove(null);
      setLastOutcome(null);
      setStudyWarning(null);
      setFeedbackState(null);
      setDrillSessionId((s) => s + 1);
      setSyncToken((t) => t + 1);
    },
    [],
  );

  const selectOpeningNode = useCallback(
    (node: OpeningMasteryNode, options?: { clearWarmupUrl?: boolean }) => {
      if (node.locked) return;
      setGatesDrawerOpen(false);
      setSparringActive(false);
      setSparringThinking(false);
      setSparringTopLinesVisible(false);
      setEndedBotSession(null);
      setWarmupSpec(null);
      setWarmupError(null);
      setSelectedId(node.id);
      setSelectedGate(deriveGateState(node).activeGate);
      resetDrillCounters(`${node.eco} ${node.name}`, node.color);
      if (options?.clearWarmupUrl && typeof window !== "undefined") {
        const nextUrl = buildOpeningSelectionUrl(
          window.location.search,
          node.id,
          openingsViewMode,
        );
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [openingsViewMode, resetDrillCounters],
  );

  const activateWarmupSpec = useCallback(
    (spec: WarmupSpec, options?: { syncUrl?: boolean }) => {
      setSparringActive(false);
      setSparringThinking(false);
      setSparringTopLinesVisible(false);
      setWarmupError(null);
      setWarmupSpec(spec);
      if (spec.matchedNodeId) {
        setSelectedId(spec.matchedNodeId);
      }
      resetDrillCounters(`${spec.eco} ${spec.name}`, spec.color);
      if (options?.syncUrl && typeof window !== "undefined") {
        const nextUrl = buildWarmupUrl({
          eco: spec.eco,
          moves: spec.movesSan,
          color: spec.color,
          name: spec.name,
          opponent: spec.opponent,
        });
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [resetDrillCounters],
  );

  const applySearchParams = useCallback(
    (list: OpeningMasteryNode[], preserveSelection: boolean) => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      const parsedWarmup = parseWarmupQuery(params, list);

      if (parsedWarmup.kind === "ok") {
        if (!preserveSelection) {
          activateWarmupSpec(parsedWarmup.spec);
        }
        return;
      }
      if (parsedWarmup.kind === "error") {
        setWarmupSpec(null);
        setWarmupError(parsedWarmup.message);
        if (!preserveSelection) {
          const fallback = list.find((n) => !n.locked) ?? list[0];
          if (fallback) {
            setSelectedId(fallback.id);
            resetDrillCounters(`${fallback.eco} ${fallback.name}`, fallback.color);
          }
        }
        return;
      }

      setWarmupError(null);
      const reqId = params.get("node");
      if (preserveSelection) {
        setSelectedId((prev) => {
          if (prev && list.some((n) => n.id === prev && !n.locked)) {
            return prev;
          }
          const fallback =
            list.find((n) => !n.locked && n.isDue) ??
            list.find((n) => !n.locked) ??
            list[0];
          return fallback ? fallback.id : null;
        });
        return;
      }

      const target =
        list.find((n) => n.id === reqId && !n.locked) ??
        list.find((n) => !n.locked && n.isDue) ??
        list.find((n) => !n.locked) ??
        list[0];
      if (target) {
        selectOpeningNode(target);
      }
    },
    [activateWarmupSpec, resetDrillCounters, selectOpeningNode],
  );

  // Background hydration (IndexedDB offline cache + Supabase LWW sync)
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const initialCount = loadOpeningMastery().length;
      try {
        const hydrated = await hydrateOpeningsFromOfflineAndCloud();
        if (cancelled) return;
        setNodes(hydrated.nodes);
        setAllCanonicalOptions(
          loadOpeningMastery({ includeUnconfigured: true }).filter(
            (n) => n.canonicalSource !== "warmup",
          ),
        );
        setConfiguredKeys(loadConfiguredOpeningKeys());
        setCachedCount(hydrated.cachedCount);
        setPendingSyncCount(hydrated.pendingSyncCount);
        setCloudSynced(hydrated.cloudSynced);

        // If localStorage was empty on first tick (e.g., offline IndexedDB restore), pick target now
        if (initialCount === 0 && hydrated.nodes.length > 0) {
          applySearchParams(hydrated.nodes, false);
        }
      } finally {
        if (!cancelled) setHydrationDone(true);
      }
    }

    void bootstrap();

    const onExternalUpdate = () => {
      const fresh = loadOpeningMastery();
      setNodes(fresh);
      setAllCanonicalOptions(
        loadOpeningMastery({ includeUnconfigured: true }).filter(
          (n) => n.canonicalSource !== "warmup",
        ),
      );
      setConfiguredKeys(loadConfiguredOpeningKeys());
      setMistakesTick((t) => t + 1);
      setTrapVaultStore(loadPersonalTrapVault());
      applySearchParams(fresh, true);
    };

    const onMistakesUpdate = () => {
      setMistakesTick((t) => t + 1);
    };

    const onTrapVaultUpdate = () => {
      setTrapVaultStore(loadPersonalTrapVault());
    };

    const onOnline = () => {
      setIsOnline(true);
      void flushPendingOpeningSync().then((res) => {
        if (!cancelled) {
          setPendingSyncCount(res.pendingSyncCount);
          setCloudSynced(res.cloudSynced);
        }
      });
    };

    const onOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener(SYNC_EVENT, onExternalUpdate);
    window.addEventListener(OPENINGS_EVENT, onExternalUpdate);
    window.addEventListener(MISTAKES_EVENT, onMistakesUpdate);
    window.addEventListener(TRAP_VAULT_EVENT, onTrapVaultUpdate);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener(SYNC_EVENT, onExternalUpdate);
      window.removeEventListener(OPENINGS_EVENT, onExternalUpdate);
      window.removeEventListener(MISTAKES_EVENT, onMistakesUpdate);
      window.removeEventListener(TRAP_VAULT_EVENT, onTrapVaultUpdate);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [applySearchParams]);

  const toggleFocusOpening = useCallback(
    (familyKey: string) => {
      const current = loadConfiguredOpeningKeys();
      const baseKeys =
        current.length > 0
          ? current
          : nodes
              .filter((n) => n.canonicalSource !== "warmup")
              .map((n) => n.familyKey ?? getOpeningFamilyKey(n.eco, n.color));
      const exists = baseKeys.includes(familyKey);
      let next: string[];
      if (exists) {
        if (baseKeys.length <= 1) return;
        next = baseKeys.filter((k) => k !== familyKey);
      } else {
        if (baseKeys.length >= MAX_CONFIGURED_OPENINGS) {
          showGreenToast(`Focus repertoire holds up to ${MAX_CONFIGURED_OPENINGS} openings — uncheck one first.`);
          return;
        }
        next = [...baseKeys, familyKey];
      }
      const saved = saveConfiguredOpeningKeys(next);
      setConfiguredKeys(saved);
    },
    [nodes, showGreenToast],
  );

  const sortedNodes = useMemo(() => {
    const copy = [...nodes];
    if (sortMode === "due") {
      copy.sort((a, b) => {
        if (a.locked !== b.locked) return a.locked ? 1 : -1;
        if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
        const aDue = Date.parse(a.dueAt) || 0;
        const bDue = Date.parse(b.dueAt) || 0;
        if (aDue !== bDue) return aDue - bDue;
        return a.gate - b.gate;
      });
    } else {
      copy.sort((a, b) => a.gate - b.gate || b.sourceGames - a.sourceGames);
    }
    return copy;
  }, [nodes, sortMode]);

  const nodeMatchesSource = useCallback(
    (
      node: OpeningMasteryNode,
      kind: "study" | "master_mainline" | "warmup",
    ): boolean => {
      const resolved =
        node.canonicalSource ??
        (node.isWarmupSaved
          ? "warmup"
          : node.studyId || node.sourceKind === "study"
            ? "study"
            : "master_mainline");
      return resolved === kind;
    },
    [],
  );

  const sourceCounts = useMemo(
    () => ({
      study: nodes.filter((n) => nodeMatchesSource(n, "study")).length,
      master_mainline: nodes.filter((n) =>
        nodeMatchesSource(n, "master_mainline"),
      ).length,
      warmup: nodes.filter((n) => nodeMatchesSource(n, "warmup")).length,
    }),
    [nodeMatchesSource, nodes],
  );

  const filteredSortedNodes = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    return sortedNodes.filter((n) => {
      if (sourceFilter !== "all" && !nodeMatchesSource(n, sourceFilter)) {
        return false;
      }
      if (colorFilter !== "all" && n.color !== colorFilter) {
        return false;
      }
      if (q) {
        const hay = `${n.eco} ${n.name} ${n.color} ${n.keyLinePgn}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [colorFilter, nodeMatchesSource, sortedNodes, sourceFilter, treeSearch]);

  const eligibleSm2Nodes = useMemo(
    () => filterEligibleSm2Nodes(sortedNodes),
    [sortedNodes],
  );
  const dueDrillNodes = useMemo(
    () => filterDueSm2Nodes(sortedNodes),
    [sortedNodes],
  );
  const nextReviewDueAt = useMemo(
    () => findNextScheduledDueAt(sortedNodes),
    [sortedNodes],
  );

  const activeNode = useMemo(() => {
    if (openingsViewMode === "drill" && !warmupSpec) {
      return (
        (selectedId ? dueDrillNodes.find((n) => n.id === selectedId) : null) ??
        dueDrillNodes[0] ??
        null
      );
    }
    return (
      (selectedId ? nodes.find((n) => n.id === selectedId) : null) ??
      nodes.find((n) => !n.locked && n.isDue) ??
      nodes.find((n) => !n.locked) ??
      nodes[0] ??
      null
    );
  }, [dueDrillNodes, nodes, openingsViewMode, selectedId, warmupSpec]);

  const activeTarget: ActiveDrillTarget | null = useMemo(() => {
    if (warmupSpec) {
      const matched = warmupSpec.matchedNodeId
        ? nodes.find((n) => n.id === warmupSpec.matchedNodeId)
        : nodes.find((n) => n.id === warmupSpec.id);
      return {
        id: matched?.id ?? warmupSpec.id,
        eco: warmupSpec.eco,
        name: warmupSpec.name,
        color: warmupSpec.color,
        keyLinePgn: warmupSpec.pgn,
        gate: matched?.gate ?? 1,
        sourceGames: matched?.sourceGames ?? 1,
        studyId: matched?.studyId,
        isWarmupMode: true,
        isWarmupSaved: Boolean(matched),
        opponent: warmupSpec.opponent,
        matchedNodeId: matched?.id,
        canonicalSource: matched?.canonicalSource ?? "warmup",
        verifiedCleanGames: matched?.verifiedCleanGames ?? 0,
        stepComments: matched?.stepComments,
        stepNags: matched?.stepNags,
        deviationWarnings: matched?.deviationWarnings,
      };
    }
    if (!activeNode) return null;
    const gp = activeNode.gateProgress;
    const derivedGate = deriveGateState(activeNode);
    const effectiveGate: 1 | 2 | 3 =
      selectedGate !== null && derivedGate.unlockedGates.includes(selectedGate)
        ? selectedGate
        : derivedGate.activeGate;
    const fullPgn = activeNode.fullLinePgn ?? activeNode.keyLinePgn;
    const slicedPgn =
      activeNode.canonicalSource === "warmup"
        ? fullPgn
        : slicePgnToGatePlies(fullPgn, effectiveGate);
    return {
      id: activeNode.id,
      eco: activeNode.eco,
      name: activeNode.name,
      color: activeNode.color,
      keyLinePgn: slicedPgn,
      fullLinePgn: fullPgn,
      gate: effectiveGate,
      gateProgress: gp,
      sourceGames: activeNode.sourceGames,
      studyId: activeNode.studyId,
      isWarmupMode: false,
      isWarmupSaved: activeNode.isWarmupSaved,
      canonicalSource: activeNode.canonicalSource,
      verifiedCleanGames: activeNode.verifiedCleanGames ?? 0,
      stepComments: activeNode.stepComments,
      stepNags: activeNode.stepNags,
      deviationWarnings: activeNode.deviationWarnings,
    };
  }, [activeNode, nodes, selectedGate, warmupSpec]);

  const activeTargetKey = activeTarget
    ? `${activeTarget.id}:g${activeTarget.gate ?? 1}`
    : "";

  const displayedFeedback =
    feedbackState && feedbackState.targetKey === activeTargetKey
      ? feedbackState.text
      : activeTarget
        ? activeTarget.color === "white"
          ? `Drilling ${activeTarget.eco} ${activeTarget.name} as White — play move 1.`
          : `Drilling ${activeTarget.eco} ${activeTarget.name} as Black — opponent moves first…`
        : "Play your canonical repertoire moves on the board — the opponent replies automatically.";

  const activeTargetSm2Node = useMemo(
    () =>
      activeTarget ? nodes.find((n) => n.id === activeTarget.id) ?? null : null,
    [activeTarget, nodes],
  );

  const steps = useMemo(
    () => (activeTarget ? parseOpeningSteps(activeTarget.keyLinePgn) : []),
    [activeTarget],
  );

  const userColor: Color = activeTarget?.color ?? "white";

  const userStepCount = useMemo(() => {
    if (!steps.length) return 0;
    return steps.filter((_, i) =>
      userColor === "white" ? i % 2 === 0 : i % 2 === 1,
    ).length;
  }, [steps, userColor]);

  const isCompleted = steps.length > 0 && stepIdx >= steps.length;
  const currentFen = isCompleted
    ? steps[steps.length - 1].fenAfter
    : (steps[stepIdx]?.fenBefore ?? DEFAULT_POSITION);

  const lastMove: [Key, Key] | undefined = useMemo(() => {
    if (stepIdx <= 0) return undefined;
    const prev = steps[stepIdx - 1];
    if (!prev) return undefined;
    return [prev.uci.slice(0, 2) as Key, prev.uci.slice(2, 4) as Key];
  }, [stepIdx, steps]);

  const derived = useMemo(() => {
    const chess = new Chess(currentFen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    const isUsersTurn = !isCompleted && turnColor === userColor;
    return {
      turnColor,
      isUsersTurn,
      inCheck: chess.inCheck(),
      dests: isUsersTurn ? toDests(chess) : new Map<Key, Key[]>(),
    };
  }, [currentFen, isCompleted, userColor]);

  const trapVaultStore = useMemo<PersonalTrapVaultStore>(() => {
    if (trapVaultStoreOverride) return trapVaultStoreOverride;
    if (!isClient) return createEmptyTrapVaultStore();
    return loadPersonalTrapVault();
  }, [isClient, trapVaultStoreOverride]);

  const trapVaultData = useMemo(() => {
    if (!isClient) {
      return {
        personalTraps: [] as PersonalTrapRecord[],
        displayedTraps: [] as PersonalTrapRecord[],
      };
    }
    void mistakesTick;
    const queue = getMistakeQueue({ onlyMine: true, impactGatedOnly: false });
    const personal = extractPersonalTrapsFromMistakes(
      queue,
      allCanonicalOptions.length > 0 ? allCanonicalOptions : nodes,
      trapVaultStore,
    );
    const displayed =
      personal.length > 0
        ? personal
        : buildStarterOpeningTraps(nodes, trapVaultStore, undefined, 3);
    return {
      personalTraps: personal,
      displayedTraps: displayed,
    };
  }, [allCanonicalOptions, isClient, mistakesTick, nodes, trapVaultStore]);

  const weeklyTrapSelection = useMemo(() => {
    if (!isClient) {
      return {
        trap: null,
        completedThisWeek: false,
        nextEligibleAt: null,
        daysUntilNext: 0,
      };
    }
    return selectWeeklyTrapDrill(trapVaultData.displayedTraps, trapVaultStore);
  }, [isClient, trapVaultData.displayedTraps, trapVaultStore]);

  const structureModelGames = useMemo(
    () => getStructureLinkedModelGames(nodes, 3),
    [nodes],
  );

  const activeTrapDerived = useMemo(() => {
    if (!activeTrap) return null;
    try {
      const chess = new Chess(activeTrap.fen);
      let boardFen = activeTrap.fen;
      if (trapDrillStatus === "passed" && activeTrap.safeResponseUci.length >= 4) {
        const after = new Chess(activeTrap.fen);
        after.move({
          from: activeTrap.safeResponseUci.slice(0, 2),
          to: activeTrap.safeResponseUci.slice(2, 4),
          promotion: activeTrap.safeResponseUci[4] as "q" | "r" | "b" | "n" | undefined,
        });
        boardFen = after.fen();
      }
      const turnColor: Color = chess.turn() === "w" ? "white" : "black";
      return {
        fen: boardFen,
        turnColor,
        inCheck: chess.inCheck(),
        dests:
          trapDrillStatus === "passed"
            ? new Map<Key, Key[]>()
            : toDests(chess),
      };
    } catch {
      return null;
    }
  }, [activeTrap, trapDrillStatus]);

  const activeMiddlegamePlan = useMemo(
    () =>
      resolveMiddlegamePlan({
        eco: activeTarget?.eco,
        openingName: activeTarget?.name,
        pgn: activeTarget?.keyLinePgn,
      }),
    [activeTarget?.eco, activeTarget?.keyLinePgn, activeTarget?.name],
  );

  const maiaDisplay = useMemo(
    () => getMaiaEngineDisplayMeta(maiaStatus, maiaEngineMode),
    [maiaEngineMode, maiaStatus],
  );

  const sparringDerived = useMemo(() => {
    if (!sparringActive) return null;
    try {
      const chess = new Chess(sparringFen);
      const turnColor: Color = chess.turn() === "w" ? "white" : "black";
      const isUsersTurn = !chess.isGameOver() && turnColor === userColor;
      return {
        turnColor,
        isUsersTurn,
        isGameOver: chess.isGameOver(),
        inCheck: chess.inCheck(),
        dests: isUsersTurn && !sparringThinking ? toDests(chess) : new Map<Key, Key[]>(),
      };
    } catch {
      return null;
    }
  }, [sparringActive, sparringFen, sparringThinking, userColor]);

  const activeSfHintState =
    sparringSfHint && sparringSfHint.fen === sparringFen ? sparringSfHint : null;
  const activeSfHintLine = activeSfHintState?.result?.lines[0] ?? null;

  // Run real Stockfish 19 WASM analysis when the user toggles Top Lines Hint
  useEffect(() => {
    if (
      !sparringActive ||
      !sparringTopLinesVisible ||
      !sparringDerived?.isUsersTurn ||
      sparringDerived.isGameOver
    ) {
      sfHintEngineRef.current?.stop();
      return;
    }
    const targetFen = sparringFen;
    let cancelled = false;
    const kickTimer = window.setTimeout(() => {
      if (cancelled) return;
      setSparringSfHint((prev) =>
        prev && prev.fen === targetFen && prev.result
          ? prev
          : { fen: targetFen, result: null, loading: true, error: null },
      );
      try {
        if (!sfHintEngineRef.current) {
          sfHintEngineRef.current = new StockfishWorkerEngine({
            topLines: 2,
            onError: (msg) => {
              if (!cancelled) {
                setSparringSfHint({
                  fen: targetFen,
                  result: null,
                  loading: false,
                  error: msg || "Stockfish 19 worker unavailable",
                });
              }
            },
          });
        }
        sfHintEngineRef.current.evaluate(targetFen, {
          depth: 12,
          onUpdate: (res) => {
            if (cancelled || res.fen !== targetFen) return;
            setSparringSfHint({
              fen: targetFen,
              result: res,
              loading: !res.isComplete,
              error: null,
            });
          },
        });
      } catch (err) {
        if (!cancelled) {
          setSparringSfHint({
            fen: targetFen,
            result: null,
            loading: false,
            error:
              err instanceof Error
                ? err.message
                : "Stockfish 19 worker unavailable",
          });
        }
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(kickTimer);
      sfHintEngineRef.current?.stop();
    };
  }, [sparringActive, sparringDerived?.isGameOver, sparringDerived?.isUsersTurn, sparringFen, sparringTopLinesVisible]);

  // Trigger opponent reply automatically after initWithStatus finishes (ONNX or calibrated heuristic fallback)
  useEffect(() => {
    if (
      !sparringActive ||
      !sparringDerived ||
      sparringDerived.isGameOver ||
      sparringDerived.isUsersTurn ||
      maiaStatus === "idle" ||
      maiaStatus === "loading"
    ) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      setSparringThinking(true);
      try {
        if (!maiaClientRef.current) {
          maiaClientRef.current = new MaiaSparringClient(maiaElo);
        }
        const reply = await maiaClientRef.current.chooseMove(sparringFen);
        if (cancelled || !reply) return;
        const board = new Chess(sparringFen);
        const applied = board.move({
          from: reply.from,
          to: reply.to,
          promotion: reply.promotion as "q" | "r" | "b" | "n" | undefined,
        });
        if (!applied) return;
        setSparringFen(board.fen());
        setSparringLastMove([applied.from as Key, applied.to as Key]);
        setSparringLastMoveInfo(reply);
        setSparringMovesSan((prev) => [...prev, applied.san]);
        setSparringMovesPlayed((c) => c + 1);
        const persona = getMaiaBotPersona(maiaElo);
        setSparringStatusText(
          board.isGameOver()
            ? `Game over vs. ${persona.label} — click Review This Game.`
            : `${persona.label} played ${formatFigurineSan(applied.san)} — your move.`,
        );
        setSyncToken((t) => t + 1);
      } finally {
        if (!cancelled) setSparringThinking(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [maiaElo, maiaStatus, sparringActive, sparringDerived, sparringFen]);

  // Start response timer whenever it becomes the player's turn on a new ply
  useEffect(() => {
    if (!sparringActive && !activeTrap && derived.isUsersTurn && !isCompleted) {
      turnStartedAtRef.current = Date.now();
    }
  }, [activeTrap, derived.isUsersTurn, isCompleted, sparringActive, stepIdx, activeTarget?.id]);

  const finalizeDrill = useCallback(
    (hits: number, target: ActiveDrillTarget) => {
      if (completionRecordedRef.current) return;
      completionRecordedRef.current = true;

      const pct = Math.round((hits / Math.max(1, userStepCount)) * 100);
      const existingBefore = nodes.find((n) => n.id === target.id);
      const prevMastery = existingBefore?.masteryPct ?? 0;
      const recallDelta = pct - prevMastery;

      // Auto-save ad-hoc warm-up lines silently so the user is never prompted to click Save/Update.
      if (target.isWarmupMode && !target.isWarmupSaved) {
        saveWarmupLineLocal({
          id: target.id,
          eco: target.eco,
          name: target.name,
          color: target.color,
          keyLinePgn: target.keyLinePgn,
        });
      }

      const samples = responseTimesRef.current;
      const avgResponseMs =
        samples.length > 0
          ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
          : null;

      // Persist per-gate SM-2 mastery so >=85% on Gate 1 immediately unlocks Gate 2 (and Gate 2 -> Gate 3+).
      const targetGate = target.gate ?? 1;
      if (!target.isWarmupMode && target.canonicalSource !== "warmup") {
        const progressMap = readOpeningProgressMap();
        const gateKey = `${target.id}::g${targetGate}`;
        const gateOutcome = computeSm2Review(progressMap[gateKey], pct, {
          avgResponseMs,
        });
        progressMap[gateKey] = gateOutcome.next;
        writeOpeningProgressMap(progressMap, { silent: true });
      }

      void recordOpeningDrillReview({
        node: {
          id: target.id,
          eco: target.eco,
          name: target.name,
          color: target.color,
          gate: targetGate,
          sourceGames: target.sourceGames ?? 1,
          keyLinePgn: target.keyLinePgn,
          studyId: target.studyId,
          isWarmupSaved: target.isWarmupMode ? true : target.isWarmupSaved,
          canonicalSource: target.canonicalSource,
          verifiedCleanGames: target.verifiedCleanGames,
          stepComments: target.stepComments,
          stepNags: target.stepNags,
          deviationWarnings: target.deviationWarnings,
        },
        accuracyPct: pct,
        avgResponseMs,
      }).then((res) => {
        setNodes(res.nodes);
        setPendingSyncCount(res.pendingSyncCount);
        setCachedCount(res.cachedCount);
        setCloudSynced(res.syncedToCloud);
        setLastOutcome({
          outcome: res.outcome,
          avgResponseMs,
          syncedToCloud: res.syncedToCloud,
          recallDelta,
        });

        const nextDays = res.outcome.next.intervalDays;
        const dayText =
          nextDays === 1 ? "in 1 day" : `in ${nextDays} days`;
        const cleanGames = target.verifiedCleanGames ?? 0;
        const needsG1Accuracy = targetGate === 1 && pct < GOLD_MASTERY_THRESHOLD;
        showGreenToast(
          needsG1Accuracy
            ? `Saved (${pct}%) — needs ${GOLD_MASTERY_THRESHOLD}% to clear Gate 1`
            : `Line saved — next review ${dayText}`,
        );
        setFeedbackState({
          targetKey: `${target.id}:g${targetGate}`,
          text:
            pct >= GOLD_MASTERY_THRESHOLD
              ? cleanGames < 1
                ? `★ ${pct}% Gate ${targetGate} passed — play 1 clean game to verify (SM-2 ${dayText}).`
                : `★ ${pct}% Tournament Gold — next review ${dayText}.`
              : `Recorded ${pct}% accuracy — needs ${GOLD_MASTERY_THRESHOLD}% to clear G${targetGate} (stays in remediation queue).`,
        });
      });
    },
    [nodes, showGreenToast, userStepCount],
  );

  // Auto-play opponent's book replies
  useEffect(() => {
    if (sparringActive || activeTrap || !activeTarget || isCompleted || derived.isUsersTurn) return;
    const oppStep = steps[stepIdx];
    if (!oppStep) return;

    const timer = window.setTimeout(() => {
      const nextStep = stepIdx + 1;
      setStepIdx(nextStep);
      setHintMove(null);

      if (nextStep >= steps.length) {
        finalizeDrill(firstTryHits, activeTarget);
      } else {
        setFeedbackState({
          targetKey: `${activeTarget.id}:g${activeTarget.gate ?? 1}`,
          text: `Opponent played ${formatFigurineSan(oppStep.san)} — your move.`,
        });
      }
    }, 300);

    return () => window.clearTimeout(timer);
  }, [
    sparringActive,
    activeTrap,
    activeTarget,
    derived.isUsersTurn,
    finalizeDrill,
    firstTryHits,
    isCompleted,
    stepIdx,
    steps,
  ]);

  const autoShapes: DrawShape[] = useMemo(() => {
    if (sparringActive) {
      if (
        sparringTopLinesVisible &&
        activeSfHintLine?.bestMoveUci &&
        activeSfHintLine.bestMoveUci.length >= 4
      ) {
        return [
          {
            orig: activeSfHintLine.bestMoveUci.slice(0, 2) as Key,
            dest: activeSfHintLine.bestMoveUci.slice(2, 4) as Key,
            brush: "green",
          },
        ];
      }
      return [];
    }
    if (activeTrap) {
      const shapes: DrawShape[] = [];
      if (trapDrillStatus !== "passed" && activeTrap.playedUci.length >= 4) {
        shapes.push({
          orig: activeTrap.playedUci.slice(0, 2) as Key,
          dest: activeTrap.playedUci.slice(2, 4) as Key,
          brush: "red",
        });
      }
      if (
        (trapHintVisible || trapDrillStatus === "passed") &&
        activeTrap.safeResponseUci.length >= 4
      ) {
        shapes.push({
          orig: activeTrap.safeResponseUci.slice(0, 2) as Key,
          dest: activeTrap.safeResponseUci.slice(2, 4) as Key,
          brush: "green",
        });
      }
      return shapes;
    }
    if (!hintMove || isCompleted) return [];
    return [{ orig: hintMove.orig, dest: hintMove.dest, brush: "green" }];
  }, [
    activeSfHintLine,
    activeTrap,
    hintMove,
    isCompleted,
    sparringActive,
    sparringTopLinesVisible,
    trapDrillStatus,
    trapHintVisible,
  ]);

  const handleMove = useCallback(
    (orig: Key, dest: Key) => {
      if (sparringActive) {
        if (sparringThinking) return;
        try {
          const board = new Chess(sparringFen);
          const mv = board.move({ from: orig, to: dest, promotion: "q" });
          if (!mv) return;
          setSparringFen(board.fen());
          setSparringLastMove([orig, dest]);
          setSparringMovesSan((prev) => [...prev, mv.san]);
          setSparringMovesPlayed((c) => c + 1);
          const persona = getMaiaBotPersona(maiaElo);
          setSparringStatusText(
            board.isGameOver()
              ? `Game over vs. ${persona.label} — review your summary below.`
              : `You played ${formatFigurineSan(mv.san)} — ${persona.label} thinking…`,
          );
          setSyncToken((t) => t + 1);
        } catch {
          setSyncToken((t) => t + 1);
        }
        return;
      }

      if (activeTrap) {
        if (trapDrillStatus === "passed") return;
        const uci = `${orig}${dest}`;
        if (
          activeTrap.safeResponseUci &&
          activeTrap.safeResponseUci.startsWith(uci)
        ) {
          const accuracy = trapMissedOnce || trapHintVisible ? 75 : 100;
          const { nextStore, nextSm2 } = recordTrapSm2Drill(
            trapVaultStore,
            activeTrap,
            accuracy,
          );
          savePersonalTrapVault(nextStore);
          setTrapVaultStore(nextStore);
          setTrapDrillStatus("passed");
          setTrapHintVisible(true);
          showGreenToast(
            `Trap neutralized — next SM-2 check in ${nextSm2.intervalDays} ${
              nextSm2.intervalDays === 1 ? "day" : "days"
            }`,
          );
        } else {
          setTrapDrillStatus("wrong");
          setTrapMissedOnce(true);
          setSyncToken((t) => t + 1);
        }
        return;
      }

      if (!activeTarget || isCompleted || !derived.isUsersTurn) return;
      const expected = steps[stepIdx];
      if (!expected) return;

      const uci = `${orig}${dest}`;
      if (expected.uci.startsWith(uci)) {
        if (turnStartedAtRef.current !== null) {
          const elapsed = Math.max(0, Date.now() - turnStartedAtRef.current);
          responseTimesRef.current.push(Math.min(elapsed, 60_000));
          turnStartedAtRef.current = null;
        }
        const firstTry = !stepMissed;
        const nextHits = firstTry ? firstTryHits + 1 : firstTryHits;
        const nextStep = stepIdx + 1;
        setFirstTryHits(nextHits);
        setSessionTotal((t) => t + 1);
        if (firstTry) {
          setSessionAccurate((a) => a + 1);
          setSessionStreak((s) => s + 1);
        } else {
          setSessionStreak(0);
        }
        setStepMissed(false);
        setHintMove(null);
        setStepIdx(nextStep);

        const moveComment = activeTarget.stepComments?.[expected.ply];
        const moveNag = activeTarget.stepNags?.[expected.ply] ?? "";
        if (moveComment) {
          setStudyWarning({
            kind: "note",
            title: `Study Note · ${formatMoveNumberPrefix(expected.ply)}${formatFigurineSan(expected.san)}${moveNag}`,
            body: moveComment,
          });
        } else {
          setStudyWarning(null);
        }

        // Silently ensure ad-hoc warm-up lines are persisted in background on move 1.
        if (activeTarget.isWarmupMode && !activeTarget.isWarmupSaved && nextHits === 1) {
          saveWarmupLineLocal({
            id: activeTarget.id,
            eco: activeTarget.eco,
            name: activeTarget.name,
            color: activeTarget.color,
            keyLinePgn: activeTarget.keyLinePgn,
          });
        }

        if (nextStep >= steps.length) {
          finalizeDrill(nextHits, activeTarget);
        } else {
          setFeedbackState({
            targetKey: `${activeTarget.id}:g${activeTarget.gate ?? 1}`,
            text: `✓ ${formatFigurineSan(expected.san)}${moveNag} — opponent replying…`,
          });
        }
        return;
      }

      setStepMissed(true);
      setSessionStreak(0);
      setSyncToken((t) => t + 1);

      // Check for Study { ... } anti-pattern warning for this specific deviation or canonical move note
      let playedSanLabel = `${orig}→${dest}`;
      try {
        const probe = new Chess(expected.fenBefore);
        const attempted = probe.move({ from: orig, to: dest, promotion: "q" });
        if (attempted?.san) playedSanLabel = formatFigurineSan(attempted.san);
      } catch {
        // fallback to coordinate pair
      }

      const plyWarnings = activeTarget.deviationWarnings?.[expected.ply];
      const specificWarning =
        plyWarnings?.[uci] ??
        (plyWarnings
          ? Object.entries(plyWarnings).find(([k]) => k.startsWith(uci))?.[1]
          : undefined);
      const canonicalComment = activeTarget.stepComments?.[expected.ply];

      if (specificWarning) {
        setStudyWarning({
          kind: "warning",
          title: `Study Anti-Pattern Warning · Avoid ${playedSanLabel}`,
          body: specificWarning,
        });
        setFeedbackState({
          targetKey: `${activeTarget.id}:g${activeTarget.gate ?? 1}`,
          text: `Off-repertoire move (${playedSanLabel}) — review the Study warning below or click Hint.`,
        });
      } else if (canonicalComment) {
        setStudyWarning({
          kind: "warning",
          title: `Study Guidance · Stay on your ${activeTarget.eco} line`,
          body: canonicalComment,
        });
        setFeedbackState({
          targetKey: `${activeTarget.id}:g${activeTarget.gate ?? 1}`,
          text: `Off-repertoire move (${playedSanLabel}) — check the Study note below or click Hint.`,
        });
      } else {
        setStudyWarning(null);
        setFeedbackState({
          targetKey: `${activeTarget.id}:g${activeTarget.gate ?? 1}`,
          text: `Off-repertoire move (${playedSanLabel}) — play your canonical ${activeTarget.eco} move or click Hint.`,
        });
      }
    },
    [
      activeTrap,
      activeTarget,
      derived.isUsersTurn,
      finalizeDrill,
      firstTryHits,
      isCompleted,
      showGreenToast,
      stepIdx,
      stepMissed,
      steps,
      trapDrillStatus,
      trapHintVisible,
      trapMissedOnce,
      trapVaultStore,
      maiaElo,
      sparringActive,
      sparringFen,
      sparringThinking,
    ],
  );

  const handleLaunchQuickWarmup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftMoves.trim()) {
      const unlocked = sortedNodes.filter((n) => !n.locked);
      const dueNode =
        unlocked.find((n) => Date.parse(n.dueAt) <= Date.now()) ?? unlocked[0];
      if (dueNode) {
        setQuickWarmupOpen(false);
        selectOpeningNode(dueNode, { clearWarmupUrl: true });
        return;
      }
      setWarmupError(
        "Enter SAN or UCI moves (or import a Lichess Repertoire Study first).",
      );
      return;
    }

    const qs = new URLSearchParams();
    if (draftEco.trim()) qs.set("eco", draftEco.trim().toUpperCase());
    qs.set("moves", draftMoves.trim());
    qs.set("color", draftColor);
    if (draftName.trim()) qs.set("name", draftName.trim());
    if (draftOpponent.trim()) qs.set("opponent", draftOpponent.trim());

    const parsed = parseWarmupQuery(qs, nodes);
    if (parsed.kind === "error") {
      setWarmupError(parsed.message);
      return;
    }
    if (parsed.kind === "ok") {
      setQuickWarmupOpen(false);
      activateWarmupSpec(parsed.spec, { syncUrl: true });
    }
  };

  const handleFlipWarmupColor = () => {
    if (!warmupSpec) return;
    const flipped: "white" | "black" =
      warmupSpec.color === "white" ? "black" : "white";
    const nextSpec: WarmupSpec = {
      ...warmupSpec,
      color: flipped,
      colorExplicit: true,
    };
    activateWarmupSpec(nextSpec, { syncUrl: true });
  };

  const handleNextDueLine = () => {
    if (openingsViewMode === "drill") {
      if (dueDrillNodes.length === 0) return;
      const curIdx = dueDrillNodes.findIndex((n) => n.id === activeTarget?.id);
      const nextNode =
        dueDrillNodes[(curIdx + 1 + dueDrillNodes.length) % dueDrillNodes.length];
      if (nextNode) {
        selectOpeningNode(nextNode, { clearWarmupUrl: true });
      }
      return;
    }
    const unlocked = sortedNodes.filter((n) => !n.locked);
    if (unlocked.length === 0) return;
    const dueFirst = unlocked.filter(
      (n) => n.id !== activeTarget?.id && Date.parse(n.dueAt) <= Date.now(),
    );
    const curIdx = unlocked.findIndex((n) => n.id === activeTarget?.id);
    const nextNode =
      dueFirst[0] ?? unlocked[(curIdx + 1 + unlocked.length) % unlocked.length];
    if (nextNode) {
      selectOpeningNode(nextNode, { clearWarmupUrl: true });
    }
  };

  const handleExitWarmup = () => {
    setWarmupSpec(null);
    setWarmupError(null);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/openings");
    }
    const fallback =
      nodes.find((n) => !n.locked && n.isDue) ??
      nodes.find((n) => !n.locked) ??
      nodes[0];
    if (fallback) {
      selectOpeningNode(fallback);
    }
  };

  const handleCopyWarmupLink = async () => {
    if (!activeTarget || typeof window === "undefined") return;
    const movesSan = steps.map((s) => s.san);
    const rel = buildWarmupUrl({
      eco: activeTarget.eco,
      moves: movesSan,
      color: activeTarget.color,
      name: activeTarget.name,
      opponent: activeTarget.opponent,
    });
    const fullUrl = `${window.location.origin}${rel}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setFeedbackState({
        targetKey: `${activeTarget.id}:g${activeTarget.gate ?? 1}`,
        text: `Warm-Up URL: ${rel}`,
      });
    }
  };

  const handleAnalyzeInStudio = () => {
    if (!activeTarget) return;
    const hid = setStudioHandoff({
      pgn: activeTarget.keyLinePgn,
      title: `${activeTarget.eco} · ${activeTarget.name}`,
      eco: activeTarget.eco,
      openingName: activeTarget.name,
      orientation: activeTarget.color,
      source: "opening",
    });
    router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
  };

  const handleDrillTrap = useCallback((trap: PersonalTrapRecord) => {
    setSparringActive(false);
    setSparringThinking(false);
    setSparringTopLinesVisible(false);
    setWarmupSpec(null);
    setWarmupError(null);
    setActiveTrap(trap);
    setTrapDrillStatus("idle");
    setTrapHintVisible(false);
    setTrapMissedOnce(false);
    setLeftTab("traps");
    setSyncToken((t) => t + 1);
  }, []);

  const resetMaiaSparring = useCallback(() => {
    maiaSessionGenRef.current += 1;
    maiaClientRef.current?.dispose();
    maiaClientRef.current = null;
    sfHintEngineRef.current?.stop();
    setSparringActive(false);
    setActiveSparElo(null);
    setSparringThinking(false);
    setSparringTopLinesVisible(false);
    setSparringSfHint(null);
    setMaiaStatus("idle");
    setMaiaEngineMode("fallback");
    setSparringStatusText("");
  }, []);

  const handleStartMaiaSparring = useCallback(() => {
    let startFen =
      steps.length > 0 ? steps[steps.length - 1].fenAfter : DEFAULT_POSITION;
    if (customSparStart?.fen) {
      try {
        const probe = new Chess(customSparStart.fen);
        startFen = probe.fen();
      } catch {
        // fallback to active opening line end
      }
    }
    const targetElo = maiaElo;
    const persona = getMaiaBotPersona(targetElo);
    const gen = ++maiaSessionGenRef.current;

    sfHintEngineRef.current?.stop();
    setActiveTrap(null);
    setTrapDrillStatus("idle");
    setTrapHintVisible(false);
    setSparringStartFen(startFen);
    setSparringPrefixMovesSan(
      !customSparStart?.fen && steps.length > 0 ? steps.map((s) => s.san) : [],
    );
    setSparringMovesSan([]);
    setEndedBotSession(null);
    setSparringFen(startFen);
    setSparringLastMove(undefined);
    setSparringLastMoveInfo(null);
    setSparringTopLinesVisible(false);
    setSparringSfHint(null);
    setSparringMovesPlayed(0);
    setSparringThinking(false);
    setSparringActive(true);
    setActiveSparElo(targetElo);
    setMaiaStatus("loading");
    setMaiaEngineMode("fallback");
    setSparringStatusText(`Initializing ${persona.label}…`);
    setSyncToken((t) => t + 1);

    if (!maiaClientRef.current) {
      maiaClientRef.current = new MaiaSparringClient(targetElo);
    }
    void maiaClientRef.current
      .initWithStatus(targetElo, 4500)
      .then((res) => {
        if (maiaSessionGenRef.current !== gen) return;
        setMaiaStatus(res.status);
        setMaiaEngineMode(res.mode);
        if (res.status === "ready" && res.mode === "onnx") {
          setSparringStatusText(
            `${persona.label} ready from ${customSparStart?.title || activeTarget?.eco || "opening"}.`,
          );
        } else {
          setSparringStatusText(
            `${persona.label} ready (Local Bot Engine).`,
          );
        }
      })
      .catch(() => {
        if (maiaSessionGenRef.current !== gen) return;
        setMaiaStatus("unavailable");
        setMaiaEngineMode("fallback");
        setSparringStatusText(
          `${persona.label} ready (Local Bot Engine).`,
        );
      });
  }, [activeTarget?.eco, customSparStart, maiaElo, steps]);

  const buildPracticeSessionRecord = useCallback(() => {
    const targetElo = activeSparElo ?? maiaElo;
    const persona = getMaiaBotPersona(targetElo);
    const useFullPrefix = sparringPrefixMovesSan.length > 0;
    const replayStartFen = useFullPrefix
      ? DEFAULT_POSITION
      : sparringStartFen && sparringStartFen !== DEFAULT_POSITION
        ? sparringStartFen
        : DEFAULT_POSITION;
    const chess = new Chess(replayStartFen);
    const sanList: string[] = [];
    const replaySource = useFullPrefix
      ? [...sparringPrefixMovesSan, ...sparringMovesSan]
      : sparringMovesSan;
    for (const san of replaySource) {
      try {
        const mv = chess.move(san);
        if (mv) sanList.push(mv.san);
      } catch {
        break;
      }
    }
    const isStandardStart = replayStartFen === DEFAULT_POSITION;
    const result = chess.isCheckmate()
      ? chess.turn() === "w"
        ? "0-1"
        : "1-0"
      : chess.isDraw() || chess.isStalemate()
        ? "1/2-1/2"
        : "*";
    const today = new Date().toISOString().slice(0, 10);
    const white = userColor === "white" ? "You" : persona.label;
    const black = userColor === "black" ? "You" : persona.label;
    const title = customSparStart?.title
      ? `Practice vs. ${persona.label} · ${customSparStart.title}`
      : `Practice vs. ${persona.label} · ${activeTarget?.eco ?? "Open"}`;
    const pgnHeaders = [
      `[Event "Vyuham Practice vs. Bot"]`,
      `[Date "${today.replaceAll("-", ".")}"]`,
      `[White "${white}"]`,
      `[Black "${black}"]`,
      `[Result "${result}"]`,
      ...(isStandardStart ? [] : [`[SetUp "1"]`, `[FEN "${replayStartFen}"]`]),
    ];
    let movetext = "";
    if (sanList.length > 0) {
      const startParts = replayStartFen.split(/\s+/);
      let moveNum = Math.max(1, Number.parseInt(startParts[5] ?? "1", 10) || 1);
      let isWhite = (startParts[1] ?? "w") === "w";
      const tokens: string[] = [];
      sanList.forEach((san, i) => {
        if (isWhite) {
          tokens.push(`${moveNum}. ${san}`);
        } else if (i === 0) {
          tokens.push(`${moveNum}... ${san}`);
          moveNum += 1;
        } else {
          tokens.push(san);
          moveNum += 1;
        }
        isWhite = !isWhite;
      });
      movetext = `${tokens.join(" ")} ${result}`;
    } else {
      movetext = result;
    }
    const pgn = `${pgnHeaders.join("\n")}\n\n${movetext}`;
    const gameId = `practice-${Date.now()}`;
    const summary = evaluateBotPracticeSession({
      personaLabel: persona.label,
      prefixMovesSan: useFullPrefix ? sparringPrefixMovesSan : [],
      sessionMovesSan: sparringMovesSan,
      userColor,
      targetOpeningMovesSan:
        !customSparStart?.fen && steps.length > 0 ? steps.map((s) => s.san) : undefined,
      customStartFen: Boolean(customSparStart?.fen) || !isStandardStart,
      eco: activeTarget?.eco,
      openingName: activeTarget?.name,
      result,
      gameId,
    });
    const saved: SavedWorkbenchGame = {
      id: gameId,
      title,
      white,
      black,
      result,
      date: today,
      pgn,
      plyCount: sanList.length,
      savedAt: new Date().toISOString(),
    };
    return {
      summary,
      pgn,
      saved,
      title,
      white,
      black,
      result,
      date: today,
      eco: activeTarget?.eco,
      openingName: activeTarget?.name,
    };
  }, [
    activeSparElo,
    activeTarget?.eco,
    activeTarget?.name,
    customSparStart,
    maiaElo,
    sparringMovesSan,
    sparringPrefixMovesSan,
    sparringStartFen,
    steps,
    userColor,
  ]);

  const openBotSummaryInStudio = useCallback(
    (record: {
      summary: BotSessionSummary;
      pgn: string;
      saved: SavedWorkbenchGame;
      title: string;
      white: string;
      black: string;
      result: string;
      date: string;
      eco?: string;
      openingName?: string;
    }) => {
      const existing = loadSavedWorkbenchGames().filter(
        (g) => g.id !== record.saved.id,
      );
      persistSavedWorkbenchGames([record.saved, ...existing].slice(0, 80));
      const gameId = record.summary.gameId ?? record.saved.id;
      const hid = setStudioHandoff({
        pgn: record.pgn,
        title: record.title,
        white: record.white,
        black: record.black,
        result: record.result,
        date: record.date,
        eco: record.eco,
        openingName: record.openingName,
        orientation: userColor,
        source: "otb",
        sourceGameId: gameId,
        botSessionSummary: record.summary,
      });
      router.push(
        `/studio?game=${encodeURIComponent(gameId)}&ply=${record.summary.reviewPly}&handoff=${encodeURIComponent(hid)}`,
      );
    },
    [router, userColor],
  );

  const handleReviewSparringGame = useCallback(() => {
    const record = buildPracticeSessionRecord();
    openBotSummaryInStudio(record);
  }, [buildPracticeSessionRecord, openBotSummaryInStudio]);

  const handleEndBotSession = useCallback(() => {
    if (sparringMovesSan.length > 0) {
      const record = buildPracticeSessionRecord();
      const existing = loadSavedWorkbenchGames().filter(
        (g) => g.id !== record.saved.id,
      );
      persistSavedWorkbenchGames([record.saved, ...existing].slice(0, 80));
      setEndedBotSession(record);
    }
    resetMaiaSparring();
  }, [buildPracticeSessionRecord, resetMaiaSparring, sparringMovesSan.length]);

  const liveBotSummary = useMemo(() => {
    if (!sparringActive || !sparringDerived?.isGameOver) return null;
    const targetElo = activeSparElo ?? maiaElo;
    const persona = getMaiaBotPersona(targetElo);
    const useFullPrefix = sparringPrefixMovesSan.length > 0;
    const replayStartFen = useFullPrefix
      ? DEFAULT_POSITION
      : sparringStartFen && sparringStartFen !== DEFAULT_POSITION
        ? sparringStartFen
        : DEFAULT_POSITION;
    let result = "*";
    try {
      const chess = new Chess(sparringFen);
      result = chess.isCheckmate()
        ? chess.turn() === "w"
          ? "0-1"
          : "1-0"
        : chess.isDraw() || chess.isStalemate()
          ? "1/2-1/2"
          : "*";
    } catch {
      result = "*";
    }
    return evaluateBotPracticeSession({
      personaLabel: persona.label,
      prefixMovesSan: useFullPrefix ? sparringPrefixMovesSan : [],
      sessionMovesSan: sparringMovesSan,
      userColor,
      targetOpeningMovesSan:
        !customSparStart?.fen && steps.length > 0 ? steps.map((s) => s.san) : undefined,
      customStartFen: Boolean(customSparStart?.fen) || replayStartFen !== DEFAULT_POSITION,
      eco: activeTarget?.eco,
      openingName: activeTarget?.name,
      result,
    });
  }, [
    activeSparElo,
    activeTarget?.eco,
    activeTarget?.name,
    customSparStart?.fen,
    maiaElo,
    sparringActive,
    sparringDerived?.isGameOver,
    sparringFen,
    sparringMovesSan,
    sparringPrefixMovesSan,
    sparringStartFen,
    steps,
    userColor,
  ]);

  const handleOpeningsQueryChange = useCallback(
    (next: {
      viewMode: OpeningsViewMode;
      searchQuery: string;
      elo: MaiaEloTier | null;
      fen: string | null;
      title: string | null;
    }) => {
      setOpeningsViewMode(next.viewMode);
      setOpeningsSearchQuery(next.searchQuery);
      if (next.viewMode === "spar" && next.elo) {
        setMaiaElo(next.elo);
      }
      if (next.viewMode === "spar" && next.fen) {
        try {
          new Chess(next.fen);
          setCustomSparStart({
            fen: next.fen,
            title: next.title || "Blunder Position",
          });
        } catch {
          setCustomSparStart(null);
        }
      } else if (next.viewMode !== "spar") {
        setCustomSparStart(null);
      }
      if (next.viewMode === "pinned") {
        pinnedForcedRef.current = true;
        setSourceFilter("study");
      } else if (
        pinnedForcedRef.current ||
        next.viewMode === "drill" ||
        next.viewMode === "spar"
      ) {
        pinnedForcedRef.current = false;
        setSourceFilter("all");
      }
      if (next.viewMode !== "spar") {
        resetMaiaSparring();
      }
    },
    [resetMaiaSparring],
  );

  const handleSparInStudio = useCallback(() => {
    if (!activeTarget) return;
    const hid = setStudioHandoff({
      pgn: activeTarget.keyLinePgn,
      title: `${activeTarget.eco} · ${activeTarget.name}`,
      eco: activeTarget.eco,
      openingName: activeTarget.name,
      orientation: activeTarget.color,
      source: "opening",
    });
    router.push(`/studio?spar=1&elo=${maiaElo}&handoff=${encodeURIComponent(hid)}`);
  }, [activeTarget, maiaElo, router]);

  const handleAnalyzeTrapInStudio = useCallback(
    (trap: PersonalTrapRecord) => {
      const hid = setStudioHandoff({
        pgn: trap.pgnForStudio,
        title: `Trap · ${trap.eco} ${trap.openingName}`,
        eco: trap.eco,
        openingName: trap.openingName,
        orientation: trap.sideToMove,
        source: "opening",
      });
      router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
    },
    [router],
  );

  const handleAnalyzeModelGameInStudio = useCallback(
    (game: ModelGameRecord) => {
      const hid = setStudioHandoff({
        pgn: game.pgn,
        title: `${game.eco} · ${game.title}`,
        eco: game.eco,
        openingName: game.title,
        orientation: game.orientation,
        source: "opening",
      });
      router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
    },
    [router],
  );

  const handleManualSync = async () => {
    if (syncingNow) return;
    setSyncingNow(true);
    try {
      const res = await flushPendingOpeningSync();
      setPendingSyncCount(res.pendingSyncCount);
      setCloudSynced(res.cloudSynced);
    } finally {
      setSyncingNow(false);
    }
  };

  const dueCount = dueDrillNodes.length;
  const goldCount = useMemo(
    () => nodes.filter((n) => !n.locked && n.masteryPct >= 85).length,
    [nodes],
  );

  const progressPct =
    steps.length > 0 ? Math.round((stepIdx / steps.length) * 100) : 0;

  const isFocusedTwoCol =
    openingsViewMode === "drill" || openingsViewMode === "spar";
  const isDrillActiveOnBoard =
    !sparringActive && !activeTrap && !isCompleted && steps.length > 0;

  const openingsLeafLabel =
    openingsViewMode === "drill" && !warmupSpec && dueDrillNodes.length === 0
      ? undefined
      : activeTarget
        ? activeTarget.isWarmupMode
          ? `Warm-Up · ${activeTarget.eco}`
          : `${activeTarget.eco} · ${activeTarget.name}`
        : undefined;
  const openingsBreadcrumbs = useMemo(
    () =>
      resolveNavBreadcrumb(
        "openings",
        "/openings",
        openingsSearchQuery,
        openingsLeafLabel,
      ),
    [openingsLeafLabel, openingsSearchQuery],
  );

  return (
    <AppShell
      section="openings"
      breadcrumb="Openings"
      breadcrumbSegments={openingsBreadcrumbs}
    >
      <Suspense fallback={null}>
        <OpeningsQuerySync onQueryChange={handleOpeningsQueryChange} />
      </Suspense>
      <main
        data-testid="openings-workspace"
        data-layout={openingsViewMode}
        className={`mx-auto max-w-7xl xl:max-w-[1760px] px-2 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 ${
          openingsViewMode === "spar"
            ? "space-y-2 py-2 xl:space-y-1.5 xl:py-1.5"
            : "space-y-4 py-3 xl:space-y-2 xl:py-2"
        }`}
      >
        {openingsViewMode === "drill" && (
          <div
            data-testid="openings-drill-bar"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/35 bg-[#1E293B] px-3.5 py-2 text-xs text-[#E2E8F0]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[#F59E0B]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                Memory Drills · SM-2
              </span>
              <span
                data-testid="openings-drill-due-pill"
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                  dueDrillNodes.length > 0
                    ? "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24]"
                    : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                }`}
              >
                {dueDrillNodes.length} due
              </span>
              {dueDrillNodes.length > 0 ? (
                <select
                  aria-label="Choose due opening line to drill"
                  data-testid="openings-drill-select"
                  value={activeTarget?.id ?? ""}
                  onChange={(e) => {
                    const found = dueDrillNodes.find((n) => n.id === e.target.value);
                    if (found) {
                      selectOpeningNode(found, { clearWarmupUrl: true });
                    }
                  }}
                  className="max-w-[360px] rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                >
                  {dueDrillNodes.map((n) => {
                    const st = getOpeningDrillStatus(n);
                    const suffix =
                      st.status === "remediation_accuracy" ||
                      st.status === "remediation_clean_game"
                        ? ` · ${n.masteryPct}% · ${st.shortLabel}`
                        : "";
                    return (
                      <option key={n.id} value={n.id}>
                        {n.eco} · {n.name} ({n.color}){suffix}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <span className="text-[11px] font-medium text-emerald-300">
                  {eligibleSm2Nodes.length === 0
                    ? "No lines cleared for SM-2 yet"
                    : "All caught up · 0 due"}
                </span>
              )}
              {activeTargetSm2Node &&
                (() => {
                  const st = getOpeningDrillStatus(activeTargetSm2Node);
                  if (
                    st.status !== "remediation_accuracy" &&
                    st.status !== "remediation_clean_game"
                  ) {
                    return null;
                  }
                  return (
                    <span
                      data-testid="openings-drill-status-badge"
                      className="rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24]"
                    >
                      {st.badgeLabel}
                    </span>
                  );
                })()}
              <span className="text-[#CBD5E1]">
                Distraction-free spaced repetition
              </span>
            </div>
            <Link
              href="/openings"
              onClick={(e) => {
                if (
                  e.metaKey ||
                  e.ctrlKey ||
                  e.shiftKey ||
                  e.altKey ||
                  e.button !== 0
                ) {
                  return;
                }
                e.preventDefault();
                window.history.pushState(null, "", "/openings");
              }}
              className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              ← Opening Tree
            </Link>
          </div>
        )}

        {openingsViewMode === "spar" && (
          <div
            data-testid="openings-spar-bar"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/35 bg-[#1E293B] px-3.5 py-1.5 text-xs text-[#E2E8F0]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[#F59E0B]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                Practice vs. Bot
              </span>
              {nodes.filter((n) => !n.locked).length > 0 && (
                <select
                  aria-label="Choose opening line to practice"
                  data-testid="openings-spar-select"
                  value={activeTarget?.id ?? ""}
                  onChange={(e) => {
                    const found = nodes.find((n) => n.id === e.target.value);
                    if (found) {
                      if (sparringActive) resetMaiaSparring();
                      selectOpeningNode(found, { clearWarmupUrl: true });
                    }
                  }}
                  className="max-w-[320px] rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                >
                  {sortedNodes
                    .filter((n) => !n.locked)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.eco} · {n.name} ({n.color})
                      </option>
                    ))}
                </select>
              )}
            </div>
            <Link
              href="/openings"
              onClick={(e) => {
                if (
                  e.metaKey ||
                  e.ctrlKey ||
                  e.shiftKey ||
                  e.altKey ||
                  e.button !== 0
                ) {
                  return;
                }
                e.preventDefault();
                window.history.pushState(null, "", "/openings");
              }}
              className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              ← Opening Tree
            </Link>
          </div>
        )}

        {openingsViewMode === "pinned" && (
          <div
            data-testid="openings-pinned-indicator"
            className="flex items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/35 bg-[#1E293B] px-3 py-1.5 text-xs text-[#E2E8F0]"
          >
            <span>
              <strong className="text-[#FBBF24]">Pinned Repertoire</strong> — lines linked from your Lichess Studies ({sourceCounts.study}).
            </span>
            <Link
              href="/openings"
              onClick={(e) => {
                if (
                  e.metaKey ||
                  e.ctrlKey ||
                  e.shiftKey ||
                  e.altKey ||
                  e.button !== 0
                ) {
                  return;
                }
                e.preventDefault();
                window.history.pushState(null, "", "/openings");
              }}
              className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              ← Opening Tree
            </Link>
          </div>
        )}
        {openingsViewMode !== "spar" && openingsViewMode !== "drill" && (
        <>
        {/* Header & Primary Controls (mobile/tablet only — desktop actions live in right rail) */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between xl:hidden">
          <div>
            <h1
              title="Smart Memory Review for your opening repertoire, Tournament Gold mastery, pre-round warm-ups, and offline tournament-hall practice."
              className="text-xl font-bold tracking-tight text-[#F8FAFC] sm:text-2xl"
            >
              Opening Tree &amp; Warm-Up
            </h1>
            <p className="mt-0.5 hidden text-sm text-[#94A3B8] lg:block">
              Smart Memory Review for your opening repertoire, Tournament Gold
              mastery, pre-round warm-ups, and offline tournament-hall practice.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setQuickWarmupOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3.5 py-2 text-xs font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
            >
              {quickWarmupOpen ? "Close Warm-Up" : "⚡ Quick Warm-Up"}
            </button>
            <Link
              href="/studies"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0F172A] shadow-xs transition-colors hover:bg-[#D97706]"
            >
              Lichess Studies →
            </Link>
          </div>
        </div>

        {/* Spaced-Repetition & Offline Tournament Readiness Strip (compact toggle on <lg) */}
        <div className="rounded-2xl border border-[#334155] bg-[#1E293B] px-3 py-2 text-xs shadow-2xs lg:px-4 lg:py-3 xl:hidden">
          <div className="flex items-center justify-between gap-2 lg:hidden">
            <div className="flex min-w-0 items-center gap-2.5 truncate">
              <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#E2E8F0]">
                <span className="inline-block h-2 w-2 rounded-full bg-[#F59E0B]" />
                {dueCount} due
              </span>
              <span className="shrink-0 text-[#94A3B8]">
                {goldCount}/{nodes.length} Gold
              </span>
              <span className="shrink-0 text-[#94A3B8]">
                {cachedCount} offline
              </span>
            </div>
            <button
              type="button"
              aria-expanded={openingsStatusDetailsOpen}
              onClick={() => setOpeningsStatusDetailsOpen((v) => !v)}
              className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-0.5 text-[11px] font-semibold text-[#CBD5E1]"
            >
              {openingsStatusDetailsOpen ? "Hide ▴" : "Details ▾"}
            </button>
          </div>
          <div className={`${openingsStatusDetailsOpen ? "mt-2 flex border-t border-[#334155]/70 pt-2" : "hidden"} flex-wrap items-center justify-between gap-3 lg:flex`}>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full bg-[#F59E0B]" />
              <span className="font-semibold text-[#E2E8F0]">
                {dueCount} due for review
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full bg-[#F59E0B]" />
              <span className="font-semibold text-[#E2E8F0]">
                {goldCount} / {nodes.length} Tournament Gold
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[#94A3B8]">
              <span className="font-mono font-semibold text-[#E2E8F0]">
                {cachedCount}
              </span>
              <span>lines ready offline</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                isOnline
                  ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-200/70"
                  : "bg-[#F59E0B]/12 text-[#FBBF24] ring-1 ring-amber-300/70"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isOnline ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {isOnline
                ? cloudSynced
                  ? "Online · Cloud & Offline Ready"
                  : "Online · Offline Ready"
                : "Offline Hall Mode · Ready"}
            </span>
            {pendingSyncCount > 0 && (
              <button
                type="button"
                disabled={!isOnline || syncingNow}
                onClick={handleManualSync}
                className="rounded-full bg-[#F59E0B]/12 px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B]/25 disabled:opacity-50"
              >
                {syncingNow
                  ? "Syncing…"
                  : `Sync ${pendingSyncCount} pending`}
              </button>
            )}
          </div>
          </div>
        </div>

        {/* Merged Active Focus + ECO Gates & Traps slim bar (mobile/tablet; desktop uses Focus pill modal) */}
        <div
          data-testid="openings-active-focus-bar"
          className="rounded-2xl border border-[#334155] bg-[#1E293B] px-3 py-2 text-xs shadow-2xs lg:px-4 lg:py-2.5 xl:hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold uppercase tracking-wider text-[#FBBF24]">
                Active Focus (2–4 Openings)
              </span>
              <span className="hidden text-[#94A3B8] sm:inline">
                {nodes.filter((n) => n.canonicalSource !== "warmup").length} of{" "}
                {Math.max(
                  allCanonicalOptions.length,
                  nodes.filter((n) => n.canonicalSource !== "warmup").length,
                )}{" "}
                canonical lines active · Gate 1 Mainline → Gate 2 Variations → Gate 3+ Deep
              </span>
              <span className="text-[#94A3B8] sm:hidden">
                {nodes.filter((n) => n.canonicalSource !== "warmup").length}{" "}
                {nodes.filter((n) => n.canonicalSource !== "warmup").length === 1 ? "line" : "lines"} · Gate {activeTarget?.gate ?? 1}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {!isFocusedTwoCol && (
                <button
                  type="button"
                  data-testid="openings-gates-drawer-btn"
                  aria-expanded={gatesDrawerOpen}
                  onClick={() => setGatesDrawerOpen((v) => !v)}
                  className="inline-flex min-h-[36px] items-center rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 text-[11px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/20 lg:hidden"
                >
                  ECO Gates &amp; Traps
                </button>
              )}
              {configuredKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    saveConfiguredOpeningKeys([]);
                    setConfiguredKeys([]);
                  }}
                  className="hidden text-[11px] font-semibold text-[#94A3B8] hover:text-[#FBBF24] sm:inline"
                >
                  Reset to Top 4
                </button>
              )}
              <button
                type="button"
                onClick={() => setFocusDrawerOpen((v) => !v)}
                className="min-h-[36px] rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
              >
                {focusDrawerOpen ? "Done" : "Focus"}
              </button>
            </div>
          </div>
        </div>
        </>
        )}

        {/* Warm-Up Parse Error Banner */}
        {warmupError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/45 bg-[#F59E0B]/12 px-4 py-3 text-xs text-amber-100">
            <div>
              <span className="font-bold">Warm-Up URL notice:</span>{" "}
              {warmupError}
            </div>
            <button
              type="button"
              onClick={handleExitWarmup}
              className="rounded-lg border border-[#F59E0B]/45 bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/20"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Pre-Round Warm-Up Banner (when `?eco=&moves=` is active) */}
        {warmupSpec && (
          <section className="rounded-2xl border border-[#F59E0B]/55 bg-gradient-to-r from-amber-950/45 via-[#1E293B] to-[#1E293B] px-3.5 py-2.5 shadow-md">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#F59E0B] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0F172A]">
                    Pre-Round Warm-Up
                  </span>
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F172A]">
                    {warmupSpec.eco}
                  </span>
                  {warmupSpec.opponent && (
                    <span className="rounded-full bg-[#F59E0B]/20 px-2 py-0.5 text-[11px] font-semibold text-[#FBBF24]">
                      vs {warmupSpec.opponent}
                    </span>
                  )}
                  {warmupSpec.matchedNodeId && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35">
                      In Your Repertoire
                    </span>
                  )}
                </div>
                <h2 className="truncate text-sm font-bold text-[#F8FAFC]">
                  {warmupSpec.name}
                </h2>
                <p className="truncate font-mono text-[11px] text-[#CBD5E1]">
                  {steps
                    .map(
                      (s) =>
                        `${formatMoveNumberPrefix(s.ply)}${formatFigurineSan(s.san)}`,
                    )
                    .join(" ")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleFlipWarmupColor}
                  className="rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-1 text-xs font-semibold text-[#E2E8F0] hover:bg-[#334155]/60"
                >
                  Side: {warmupSpec.color === "white" ? "White ♔" : "Black ♚"} (Flip)
                </button>
                <button
                  type="button"
                  onClick={handleCopyWarmupLink}
                  className="rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-1 text-xs font-semibold text-[#E2E8F0] hover:bg-[#334155]/60"
                >
                  {copiedLink ? "✓ Link Copied" : "Copy Link"}
                </button>
                <button
                  type="button"
                  onClick={handleExitWarmup}
                  className="rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-1 text-xs font-semibold text-[#CBD5E1] hover:bg-[#334155]/60"
                >
                  Exit Warm-Up
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Main Workspace: Loading Skeleton, Empty State, OR Repertoire Tree + Interactive Board */}
        {!activeTarget && (!isClient || !hydrationDone) ? (
          <div
            data-testid="openings-loading-skeleton"
            className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6 xl:h-[calc(100dvh-110px)] xl:grid-cols-[344px_minmax(0,1fr)_336px] xl:items-stretch xl:gap-4"
            aria-busy="true"
          >
            <div className="space-y-2.5 rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-4 xl:h-full">
              <div className="h-9 animate-pulse rounded-xl bg-[#0F172A]/80" />
              {[0, 1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="h-20 animate-pulse rounded-xl border border-[#334155]/50 bg-[#0F172A]/60"
                />
              ))}
            </div>
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-5 xl:h-full">
              <div className="aspect-square w-full max-w-[500px] animate-pulse rounded-2xl bg-[#0F172A]/75" />
            </div>
            <div className="space-y-3 rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-4 xl:h-full">
              <div className="h-8 w-2/3 animate-pulse rounded-lg bg-[#0F172A]/80" />
              <div className="h-24 animate-pulse rounded-xl bg-[#0F172A]/65" />
              <div className="h-12 animate-pulse rounded-xl bg-[#0F172A]/65" />
              <div className="h-28 animate-pulse rounded-xl bg-[#0F172A]/60" />
            </div>
          </div>
        ) : openingsViewMode === "drill" &&
          !warmupSpec &&
          dueDrillNodes.length === 0 &&
          nodes.length > 0 ? (
          <section
            data-testid="openings-drill-empty"
            data-empty-reason={
              eligibleSm2Nodes.length === 0 ? "no-eligible-gates" : "all-caught-up"
            }
            className={`mx-auto max-w-2xl rounded-2xl border bg-[#1E293B] p-8 text-center shadow-sm ${
              eligibleSm2Nodes.length === 0
                ? "border-[#F59E0B]/40"
                : "border-emerald-500/35"
            }`}
          >
            {eligibleSm2Nodes.length === 0 ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3 py-1 text-[11px] font-bold text-[#FBBF24]">
                  Gate 1 Required for SM-2
                </span>
                <h2 className="mt-3 text-lg font-bold text-[#F8FAFC]">
                  No Openings Ready for SM-2 Yet
                </h2>
                <p className="mx-auto mt-1.5 hidden max-w-md text-xs leading-relaxed text-[#CBD5E1] sm:block">
                  Unstarted <span className="font-mono text-[#F8FAFC]">0%</span> lines stay in{" "}
                  <strong className="text-[#F8FAFC]">Opening Tree &amp; Gates</strong> until you complete your first Gate 1 drill.
                  Pass Gate 1 (≥85%) or begin remediation to enter spaced repetition.
                </p>
                <p className="mx-auto mt-1.5 text-xs text-[#CBD5E1] sm:hidden">
                  Pass Gate 1 (≥85%) to unlock SM-2 reviews.
                </p>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-300">
                  ✓ All SM-2 Drills Complete
                </span>
                <h2 className="mt-3 text-lg font-bold text-[#F8FAFC]">
                  0 Lines Due for Review Today
                </h2>
                <p className="mx-auto mt-1.5 hidden max-w-md text-xs leading-relaxed text-[#CBD5E1] sm:block">
                  Lines not yet due stay scheduled by SM-2 and remain available anytime for free study in{" "}
                  <strong className="text-[#F8FAFC]">Opening Tree &amp; Gates</strong>.
                </p>
                {nextReviewDueAt && (
                  <p className="mt-2 font-mono text-xs tabular-nums text-[#FBBF24]">
                    Next scheduled review:{" "}
                    {
                      formatDueLabel({
                        dueAt: nextReviewDueAt,
                        drilledCount: 1,
                        intervalDays: 1,
                      }).label
                    }
                  </p>
                )}
              </>
            )}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Link
                href="/openings"
                data-testid="openings-drill-empty-tree-cta"
                onClick={(e) => {
                  if (
                    e.metaKey ||
                    e.ctrlKey ||
                    e.shiftKey ||
                    e.altKey ||
                    e.button !== 0
                  ) {
                    return;
                  }
                  e.preventDefault();
                  window.history.pushState(null, "", "/openings");
                }}
                className="inline-flex min-h-[40px] items-center rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
              >
                {eligibleSm2Nodes.length === 0
                  ? "Go to Opening Tree & Gates →"
                  : "Open Opening Tree & Gates →"}
              </Link>
              <Link
                href="/openings?mode=spar"
                onClick={(e) => {
                  if (
                    e.metaKey ||
                    e.ctrlKey ||
                    e.shiftKey ||
                    e.altKey ||
                    e.button !== 0
                  ) {
                    return;
                  }
                  e.preventDefault();
                  window.history.pushState(null, "", "/openings?mode=spar");
                }}
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[#334155] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
              >
                Practice vs. Bot →
              </Link>
            </div>
          </section>
        ) : !activeTarget ? (
          <section className="rounded-2xl border border-[#334155] bg-[#1E293B] px-6 py-14 text-center shadow-2xs">
            <h2 className="text-lg font-bold text-[#F8FAFC]">
              No canonical opening repertoire lines yet
            </h2>
            <p className="mx-auto mt-1.5 max-w-lg text-sm leading-relaxed text-[#94A3B8]">
              Opening drills are seeded strictly from your imported{" "}
              <strong className="text-[#E2E8F0]">Lichess Studies</strong>, verified{" "}
              <strong className="text-[#E2E8F0]">Master Mainlines</strong> (for ECOs
              with 2+ games), or targeted{" "}
              <code className="rounded bg-[#0F172A] px-1 py-0.5 text-xs">
                ?eco=&amp;moves=
              </code>{" "}
              warm-ups — so raw game blunders never pollute your drills.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setQuickWarmupOpen(true)}
                className="rounded-xl bg-[#F59E0B] px-4 py-2.5 text-xs font-semibold text-[#0F172A] shadow-xs transition-colors hover:bg-[#D97706]"
              >
                ⚡ Launch Quick Warm-Up Line
              </button>
              <Link
                href="/studies"
                className="rounded-xl border border-[#334155] bg-[#1E293B] px-4 py-2.5 text-xs font-semibold text-[#E2E8F0] hover:bg-[#334155]/60"
              >
                Import Lichess Study →
              </Link>
              <Link
                href="/mistakes"
                className="rounded-xl border border-[#334155] bg-[#1E293B] px-4 py-2.5 text-xs font-semibold text-[#E2E8F0] hover:bg-[#334155]/60"
              >
                Review Mistake Queue
              </Link>
            </div>
          </section>
        ) : (
          <div
            className={`grid min-h-0 items-start gap-5 lg:grid-cols-12 lg:gap-6 xl:items-stretch xl:gap-3.5 ${
              openingsViewMode === "spar"
                ? "xl:grid-cols-[minmax(0,calc(100dvh-168px))_minmax(320px,368px)] xl:justify-center"
                : isFocusedTwoCol
                  ? "xl:grid-cols-[minmax(480px,1.18fr)_minmax(340px,410px)]"
                  : "xl:grid-cols-[312px_minmax(0,1fr)_316px]"
            } ${
              warmupSpec || warmupError
                ? "xl:h-[calc(100dvh-196px)]"
                : openingsViewMode === "spar"
                  ? "xl:h-[calc(100dvh-168px)]"
                  : isFocusedTwoCol || openingsViewMode === "pinned"
                    ? "xl:h-[calc(100dvh-164px)]"
                    : "xl:h-[calc(100dvh-116px)]"
            }`}
          >
            {/* <lg: ECO Gates drawer toggle (only in spar/drill where Active Focus bar is hidden) */}
            {!isFocusedTwoCol && (openingsViewMode === "spar" || openingsViewMode === "drill") && (
              <div className="order-0 flex justify-end lg:hidden">
                <button
                  type="button"
                  data-testid="openings-gates-drawer-btn"
                  aria-expanded={gatesDrawerOpen}
                  onClick={() => setGatesDrawerOpen((v) => !v)}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 text-xs font-bold text-[#FBBF24] hover:bg-[#F59E0B]/20"
                >
                  ECO Gates &amp; Traps
                </button>
              </div>
            )}
            {!isFocusedTwoCol && gatesDrawerOpen && (
              <div
                className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs lg:hidden"
                aria-hidden="true"
                onClick={() => setGatesDrawerOpen(false)}
              />
            )}

            {/* Left on desktop, slide-over drawer below lg: Gated Repertoire Tree List with SM-2 status */}
            {!isFocusedTwoCol && (
            <section
              data-testid="openings-gates-sidebar"
              className={`order-2 flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-3.5 shadow-2xs sm:p-4 max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-50 max-lg:w-[22rem] max-lg:max-w-[92vw] max-lg:overflow-y-auto max-lg:rounded-none max-lg:pb-[calc(1rem+env(safe-area-inset-bottom))] max-lg:shadow-2xl lg:order-1 lg:col-span-5 xl:col-span-1 xl:h-full xl:overflow-hidden ${
                gatesDrawerOpen ? "" : "max-lg:hidden"
              }`}
            >
              <div className="shrink-0 space-y-2 pb-2.5">
                <div className="flex items-center justify-between gap-1.5">
                  <div
                    role="tablist"
                    aria-label="Opening workspace views"
                    className="inline-flex min-w-0 items-center rounded-lg border border-[#334155] bg-[#0F172A]/85 p-0.5 text-[10px] font-bold"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={leftTab === "gates"}
                      data-testid="openings-tab-gates"
                      onClick={() => setLeftTab("gates")}
                      className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                        leftTab === "gates"
                          ? "bg-[#1E293B] text-[#F8FAFC] shadow-2xs"
                          : "text-[#94A3B8] hover:text-[#F8FAFC]"
                      }`}
                    >
                      Gates ({filteredSortedNodes.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={leftTab === "traps"}
                      data-testid="openings-tab-traps"
                      title="My Trap List"
                      onClick={() => setLeftTab("traps")}
                      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                        leftTab === "traps"
                          ? "bg-[#1E293B] text-[#FBBF24] shadow-2xs"
                          : "text-[#94A3B8] hover:text-[#F8FAFC]"
                      }`}
                    >
                      {!weeklyTrapSelection.completedThisWeek &&
                        trapVaultData.displayedTraps.length > 0 && (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]"
                            aria-hidden="true"
                          />
                        )}
                      <span>Traps ({trapVaultData.displayedTraps.length})</span>
                    </button>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {leftTab === "gates" && (
                      <>
                        <button
                          id="open-focus-modal-btn"
                          type="button"
                          data-testid="openings-focus-pill"
                          onClick={() => setFocusDrawerOpen(true)}
                          title="Configure your 2–4 Active Focus openings"
                          className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
                        >
                          Focus (
                          {openingsViewMode === "pinned"
                            ? sourceCounts.study
                            : nodes.filter((n) => n.canonicalSource !== "warmup").length}
                          )
                        </button>
                        {nodes.length > 1 && (
                          <div className="inline-flex rounded-lg border border-[#334155] bg-[#0F172A]/80 p-0.5 text-[10px] font-semibold">
                            <button
                              type="button"
                              onClick={() => setSortMode("due")}
                              className={`rounded-md px-1.5 py-0.5 transition-colors ${
                                sortMode === "due"
                                  ? "bg-[#1E293B] text-[#FBBF24] shadow-2xs"
                                  : "text-[#94A3B8] hover:text-[#F8FAFC]"
                              }`}
                            >
                              Due
                            </button>
                            <button
                              type="button"
                              onClick={() => setSortMode("gate")}
                              className={`rounded-md px-1.5 py-0.5 transition-colors ${
                                sortMode === "gate"
                                  ? "bg-[#1E293B] text-[#FBBF24] shadow-2xs"
                                  : "text-[#94A3B8] hover:text-[#F8FAFC]"
                              }`}
                            >
                              Stage
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {leftTab === "gates" && nodes.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={treeSearch}
                        onChange={(e) => setTreeSearch(e.target.value)}
                        placeholder="Search openings, ECO codes…"
                        aria-label="Search openings or ECO codes"
                        className="min-w-0 flex-1 rounded-xl border border-[#334155] bg-[#0F172A] px-2.5 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none"
                      />
                      <div className="hidden shrink-0 rounded-xl border border-[#334155] bg-[#0F172A] p-0.5 text-[10px] font-semibold sm:inline-flex">
                        {(["all", "white", "black"] as const).map((side) => (
                          <button
                            key={side}
                            type="button"
                            onClick={() => setColorFilter(side)}
                            className={`rounded-lg px-2 py-1 capitalize transition-colors ${
                              colorFilter === side
                                ? "bg-[#F59E0B] text-[#0F172A]"
                                : "text-[#94A3B8] hover:text-[#F8FAFC]"
                            }`}
                          >
                            {side === "all" ? "All" : side}
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* Mobile (<640px): single horizontally scrollable chip bar for color + source */}
                    <div
                      data-testid="openings-mobile-filter-chips"
                      className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:hidden"
                    >
                      {(["all", "white", "black"] as const).map((side) => (
                        <button
                          key={`m-side-${side}`}
                          type="button"
                          onClick={() => setColorFilter(side)}
                          className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize transition-colors ${
                            colorFilter === side
                              ? "bg-[#F59E0B] text-[#0F172A]"
                              : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1]"
                          }`}
                        >
                          {side === "all" ? "All Sides" : side}
                        </button>
                      ))}
                      {openingsViewMode !== "pinned" && (
                        <>
                          <span className="h-4 w-px shrink-0 bg-[#334155]" aria-hidden="true" />
                          {(
                            [
                              { id: "all", label: `All (${nodes.length})` },
                              { id: "study", label: `Lichess Study (${sourceCounts.study})` },
                              {
                                id: "master_mainline",
                                label: `Master Mainline (${sourceCounts.master_mainline})`,
                              },
                              ...(sourceCounts.warmup > 0
                                ? [
                                    {
                                      id: "warmup" as const,
                                      label: `Warm-Up (${sourceCounts.warmup})`,
                                    },
                                  ]
                                : []),
                            ] as const
                          ).map((chip) => (
                            <button
                              key={`m-src-${chip.id}`}
                              type="button"
                              onClick={() => setSourceFilter(chip.id)}
                              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                                sourceFilter === chip.id
                                  ? "bg-[#F59E0B] text-[#0F172A]"
                                  : "bg-[#0F172A] text-[#CBD5E1] ring-1 ring-[#334155]"
                              }`}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                    {openingsViewMode !== "pinned" && (
                    <div
                      data-testid="openings-source-filter-pills"
                      className="hidden flex-wrap items-center gap-1 sm:flex"
                    >
                      {(
                        [
                          { id: "all", label: `All (${nodes.length})` },
                          { id: "study", label: `Lichess Study (${sourceCounts.study})` },
                          {
                            id: "master_mainline",
                            label: `Master Mainline (${sourceCounts.master_mainline})`,
                          },
                          ...(sourceCounts.warmup > 0
                            ? [
                                {
                                  id: "warmup" as const,
                                  label: `Warm-Up (${sourceCounts.warmup})`,
                                },
                              ]
                            : []),
                        ] as const
                      ).map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setSourceFilter(chip.id)}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                            sourceFilter === chip.id
                              ? "bg-[#F59E0B] text-[#0F172A]"
                              : "bg-[#0F172A] text-[#CBD5E1] hover:bg-[#334155]"
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                    )}
                  </div>
                )}
              </div>

              {leftTab === "traps" ? (
                <TrapVaultPanel
                  traps={trapVaultData.displayedTraps}
                  personalTrapCount={trapVaultData.personalTraps.length}
                  weeklySelection={weeklyTrapSelection}
                  modelGames={structureModelGames}
                  activeTrapKey={activeTrap?.trapKey ?? null}
                  onDrillTrap={handleDrillTrap}
                  onAnalyzeTrapInStudio={handleAnalyzeTrapInStudio}
                  onAnalyzeModelGameInStudio={handleAnalyzeModelGameInStudio}
                />
              ) : (
                <div
                  data-testid="repertoire-gates-scroll"
                  className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1.5"
                >
                {filteredSortedNodes.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#334155] p-4 text-center text-xs text-[#94A3B8]">
                    <p>
                      {treeSearch.trim() || colorFilter !== "all"
                        ? "No openings match your current search or color filter."
                        : sourceFilter !== "all"
                          ? `No canonical lines from ${sourceFilter === "study" ? "Lichess Studies" : sourceFilter === "master_mainline" ? "Master Mainlines" : "Saved Warm-Ups"} yet.`
                          : "Your warm-up line is automatically saved as you practice."}
                    </p>
                    {(sourceFilter !== "all" || colorFilter !== "all" || treeSearch.trim()) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSourceFilter("all");
                          setColorFilter("all");
                          setTreeSearch("");
                        }}
                        className="mt-2.5 rounded-lg border border-[#475569] bg-[#0F172A] px-3 py-1 text-[11px] font-semibold text-[#FBBF24] hover:border-[#F59E0B]"
                      >
                        Clear filters
                      </button>
                    )}
                  </div>
                ) : (
                  filteredSortedNodes.map((node) => {
                    const active =
                      !warmupSpec
                        ? activeTarget.id === node.id
                        : warmupSpec.matchedNodeId === node.id ||
                          warmupSpec.id === node.id;
                    const isGold = !node.locked && node.masteryPct >= 85;
                    const dueMeta = getOpeningDrillStatus(node);
                    const isStudySource = nodeMatchesSource(node, "study");
                    const isMasterSource = nodeMatchesSource(node, "master_mainline");
                    const isWarmupSource =
                      nodeMatchesSource(node, "warmup") || Boolean(node.isWarmupSaved);
                    const verifiedCount = node.verifiedCleanGames ?? 0;
                    const ds = deriveGateState(node);
                    return (
                      <div
                        key={node.id}
                        className={`rounded-xl border px-2.5 py-2 transition-all ${
                          node.locked
                            ? "border-[#334155] bg-[#0F172A]/80 opacity-65"
                            : active
                              ? "border-[#F59E0B] bg-[#F59E0B]/10 shadow-2xs"
                              : "border-[#334155] hover:border-[#F59E0B]/50"
                        }`}
                      >
                        <button
                          type="button"
                          disabled={node.locked}
                          onClick={() => {
                            selectOpeningNode(node, { clearWarmupUrl: true });
                            if (window.innerWidth < 1024) {
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }
                          }}
                          className={`w-full text-left ${
                            node.locked ? "cursor-not-allowed" : "cursor-pointer"
                          }`}
                        >
                          {/* Line 1: Slim meta row */}
                          <div className="flex items-center justify-between gap-1.5 text-[10px]">
                            <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                              <span className="shrink-0 rounded bg-[#0F172A] px-1.5 py-px font-mono font-bold text-[#CBD5E1]">
                                {node.eco} · {node.color}
                              </span>
                              {isStudySource && (
                                <span className="truncate rounded bg-emerald-500/15 px-1.5 py-px font-bold text-emerald-300 ring-1 ring-emerald-400/35">
                                  Lichess Study
                                </span>
                              )}
                              {isMasterSource && (
                                <span className="truncate rounded bg-sky-500/15 px-1.5 py-px font-bold text-sky-300 ring-1 ring-sky-400/35">
                                  Master Mainline
                                </span>
                              )}
                              {isWarmupSource && (
                                <span className="truncate rounded bg-[#F59E0B]/20 px-1.5 py-px font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/35">
                                  Warm-Up
                                </span>
                              )}
                              {!node.locked && (
                                <span
                                  title={dueMeta.badgeLabel}
                                  className={`shrink-0 rounded-full px-1.5 py-px font-semibold ${
                                    dueMeta.inDueQueue
                                      ? "bg-[#F59E0B]/20 text-[#FBBF24]"
                                      : "bg-[#0F172A] text-[#94A3B8]"
                                  }`}
                                >
                                  {dueMeta.shortLabel}
                                </span>
                              )}
                            </div>

                            {node.locked ? (
                              <span
                                title={getOpeningStageMeta(node.gate).tooltip}
                                className="shrink-0 rounded-full bg-[#334155] px-1.5 py-px font-bold text-[#CBD5E1]"
                              >
                                🔒
                              </span>
                            ) : isGold ? (
                              <span
                                title={`${node.masteryPct}% Tournament Gold`}
                                className="shrink-0 font-mono font-bold tabular-nums text-[#FBBF24]"
                              >
                                ★ {node.masteryPct}%
                              </span>
                            ) : (
                              <span
                                title={getOpeningStageMeta(node.gate).tooltip}
                                className="shrink-0 font-mono font-bold tabular-nums text-[#FBBF24]"
                              >
                                {node.masteryPct}%
                              </span>
                            )}
                          </div>

                          {/* Line 2: Title */}
                          <p className="mt-0.5 truncate text-xs font-bold text-[#F8FAFC]">
                            {node.name}
                          </p>

                          {/* Line 3: Gate pills + compact clean count */}
                          <div className="mt-1 flex items-center justify-between gap-1">
                            <div className="flex min-w-0 flex-wrap items-center gap-1">
                              {node.gateProgress &&
                                ds.tabs.map((tab) => (
                                  <span
                                    key={tab.gate}
                                    title={
                                      tab.status === "locked"
                                        ? tab.lockReason
                                        : `${tab.longLabel} — best ${tab.pct}%`
                                    }
                                    className={`rounded-full px-1.5 py-px font-mono text-[9px] font-bold ${
                                      tab.status !== "locked"
                                        ? "bg-[#F59E0B]/20 text-[#FBBF24] ring-1 ring-[#F59E0B]/45"
                                        : "bg-[#0F172A] text-[#64748B] ring-1 ring-[#334155]"
                                    }`}
                                  >
                                    {tab.status === "locked" ? "🔒 " : tab.status === "mastered" ? "★ " : ""}
                                    {tab.label}
                                  </span>
                                ))}
                              {node.gateProgress && ds.isGold && (
                                <span className="rounded-full bg-[#F59E0B] px-1.5 py-px font-mono text-[9px] font-bold text-[#0F172A]">
                                  Tournament Gold
                                </span>
                              )}
                            </div>
                            <span
                              title={`Verified in ${verifiedCount} OTB/Online ${verifiedCount === 1 ? "game" : "games"}`}
                              className="shrink-0 text-[10px] tabular-nums text-[#94A3B8]"
                            >
                              {verifiedCount} clean
                            </span>
                          </div>

                          {/* Line 4: Slim progress bar + SM-2 footer */}
                          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#0F172A]">
                            <div
                              className={`h-full rounded-full ${
                                node.locked ? "bg-[#475569]" : "bg-[#F59E0B]"
                              }`}
                              style={{ width: `${node.masteryPct}%` }}
                            />
                          </div>

                          {!node.locked && (
                            <div className="mt-1 flex items-center justify-between text-[10px] tabular-nums text-[#94A3B8]">
                              <span className="font-mono">
                                EF {node.easeFactor.toFixed(2)} ·{" "}
                                {node.intervalDays > 0
                                  ? `Int ${node.intervalDays}d`
                                  : "New"}
                              </span>
                              <span>
                                {node.drilledCount}{" "}
                                {node.drilledCount === 1 ? "drill" : "drills"}
                                {node.drilledCount > 0
                                  ? ` · ${node.correctCount} passed`
                                  : ""}
                              </span>
                            </div>
                          )}
                        </button>

                        {node.isWarmupSaved && (
                          <div className="mt-1.5 flex justify-end border-t border-[#334155]/60 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                removeSavedWarmupLineLocal(node.id);
                                setNodes(loadOpeningMastery());
                              }}
                              className="text-[10px] font-medium text-[#94A3B8] hover:text-[#F87171]"
                            >
                              Remove saved warm-up
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
              )}
            </section>
            )}

            {/* Right on desktop, FIRST on mobile: Interactive Chessground Opening Gate Driller */}
            <section
              data-testid="openings-center-column"
              className={`order-1 flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] shadow-2xs lg:order-2 xl:col-span-1 xl:h-full xl:overflow-hidden ${
                openingsViewMode === "spar"
                  ? "p-1.5 sm:p-2.5 xl:p-2"
                  : "p-1.5 sm:p-3 xl:p-2.5"
              } ${
                isFocusedTwoCol ? "lg:col-span-12" : "lg:col-span-7"
              }`}
            >
              {/* Mobile 1-tap opening switcher so users don't have to scroll */}
              {!warmupSpec &&
                (openingsViewMode === "drill"
                  ? dueDrillNodes.length > 1
                  : nodes.filter((n) => !n.locked).length > 1) && (
                <div className="mx-auto mb-2 w-full shrink-0 lg:hidden">
                  <label htmlFor="mobile-opening-select" className="sr-only">
                    Select opening line
                  </label>
                  <select
                    id="mobile-opening-select"
                    value={activeTarget.id}
                    onChange={(e) => {
                      const pool = openingsViewMode === "drill" ? dueDrillNodes : nodes;
                      const found = pool.find((n) => n.id === e.target.value);
                      if (found) selectOpeningNode(found, { clearWarmupUrl: true });
                    }}
                    className="w-full rounded-xl border border-[#334155] bg-[#0F172A]/80 px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:bg-[#0F172A] focus:outline-none"
                  >
                    {(openingsViewMode === "drill" ? dueDrillNodes : sortedNodes).map((n) => {
                      const st = getOpeningDrillStatus(n);
                      const suffix =
                        openingsViewMode === "drill" &&
                        (st.status === "remediation_accuracy" ||
                          st.status === "remediation_clean_game")
                          ? ` · ${st.shortLabel}`
                          : "";
                      return (
                        <option key={n.id} value={n.id} disabled={n.locked}>
                          {n.locked ? "🔒 " : st.inDueQueue ? "● " : ""}
                          {n.eco} · {n.name} ({n.color}) — {n.masteryPct}%{suffix}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <div
                data-testid={
                  sparringActive && sparringDerived
                    ? "openings-spar-board-shell"
                    : undefined
                }
                className={
                  sparringActive && sparringDerived
                    ? "flex min-h-0 flex-1 w-full min-w-0 flex-col"
                    : "flex min-h-0 flex-1 w-full min-w-0 flex-col"
                }
              >
              {!activeTarget.isWarmupMode && !sparringActive && !activeTrap && (
                <div
                  data-testid="openings-gold-compact-strip"
                  className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/85 px-2.5 py-1.5 text-[11px] sm:hidden"
                >
                  <span className="shrink-0 font-bold uppercase tracking-wider text-[#FBBF24]">
                    Gate {activeTarget.gate ?? 1}
                    {(activeTarget.gate ?? 1) >= 3 ? "+" : ""}
                  </span>
                  <span className="truncate font-mono tabular-nums text-[#E2E8F0]">
                    {activeTargetSm2Node?.masteryPct ?? 0}% / ≥{GOLD_MASTERY_THRESHOLD}% · {activeTarget.verifiedCleanGames ?? 0} clean {(activeTarget.verifiedCleanGames ?? 0) === 1 ? "game" : "games"}
                  </span>
                </div>
              )}

              {sparringActive && sparringDerived ? (
                <BoardContainer
                  asTrack
                  chromeOffset={openingsViewMode === "spar" ? "10rem" : "14rem"}
                  testId="openings-maia-header"
                  className="mb-1 shrink-0"
                >
                  <div className="mb-0.5 flex items-center justify-between gap-2 text-xs font-semibold">
                    <span className="min-w-0 truncate text-[#F8FAFC]">
                      Play vs. {getMaiaBotPersona(maiaElo).label} · {activeTarget.eco}
                    </span>
                    <span className="shrink-0 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#FBBF24]">
                      {sparringMovesPlayed} moves
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                    <span>
                      {sparringDerived.isGameOver
                        ? "Game over"
                        : sparringThinking
                          ? `${getMaiaBotPersona(maiaElo).name} (${maiaElo}) thinking…`
                          : sparringDerived.isUsersTurn
                            ? `Your turn (${userColor})`
                            : `${getMaiaBotPersona(maiaElo).name} (${maiaElo}) to move`}
                    </span>
                    <span className="truncate font-mono text-[#CBD5E1]">
                      {sparringLastMoveInfo
                        ? `Last: ${sparringLastMoveInfo.san}`
                        : activeMiddlegamePlan.structureName}
                    </span>
                  </div>
                </BoardContainer>
              ) : activeTrap && activeTrapDerived ? (
                <BoardContainer
                  asTrack
                  chromeOffset={openingsViewMode === "spar" ? "10rem" : "14rem"}
                  testId="trap-drill-header"
                  className="mb-1.5 shrink-0"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold">
                    <span className="min-w-0 truncate text-[#F8FAFC]">
                      Trap Drill · {activeTrap.eco} {activeTrap.openingName}
                    </span>
                    <span className="shrink-0 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24]">
                      {TRAP_ARCHETYPE_META[activeTrap.archetype].shortLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                    <span>
                      Move {activeTrap.moveNumber} ·{" "}
                      {activeTrap.sideToMove === "white" ? "White" : "Black"} to move
                    </span>
                    <span className="font-mono text-rose-300">
                      Red arrow = avoid {activeTrap.playedSan}
                    </span>
                  </div>
                </BoardContainer>
              ) : (
                <BoardContainer
                  asTrack
                  chromeOffset={openingsViewMode === "spar" ? "10rem" : "14rem"}
                  className="mb-1.5 shrink-0"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold">
                    <span className="min-w-0 truncate text-[#E2E8F0]">
                      {activeTarget.eco} · {activeTarget.name}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-[#FBBF24]">
                      {stepIdx} / {steps.length} plies ({progressPct}%)
                    </span>
                  </div>
                  {!activeTarget.isWarmupMode && activeTarget.gateProgress && (() => {
                    const ds = deriveGateState(activeTarget);
                    return (
                      <>
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          {ds.tabs.map((tab) => {
                            const unlocked = tab.status !== "locked";
                            const isCurrent = (activeTarget.gate ?? 1) === tab.gate;
                            return (
                              <button
                                key={tab.gate}
                                type="button"
                                aria-disabled={!unlocked}
                                title={unlocked ? `Drill ${tab.longLabel}` : tab.lockReason}
                                onClick={() => {
                                  if (!unlocked || isCurrent) return;
                                  setSelectedGate(tab.gate);
                                  resetDrillCounters(
                                    `${activeTarget.eco} ${activeTarget.name}`,
                                    activeTarget.color,
                                  );
                                }}
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition-colors ${
                                  isCurrent
                                    ? "bg-[#F59E0B] text-[#0F172A] shadow-2xs"
                                    : unlocked
                                      ? "border border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FBBF24] hover:bg-[#F59E0B]/25"
                                      : "cursor-not-allowed border border-[#334155] bg-[#0F172A] text-[#64748B]"
                                }`}
                              >
                                {unlocked ? "" : "🔒 "}
                                {tab.longLabel}
                              </button>
                            );
                          })}
                          {ds.isGold && (
                            <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                              ★ Tournament Gold
                            </span>
                          )}
                        </div>
                        {ds.nextLockReason && (
                          <p className="mb-1 truncate text-[11px] text-[#94A3B8]" title={ds.nextLockReason} data-testid="gate-lock-reason">
                            🔒 {ds.nextLockReason}
                          </p>
                        )}
                      </>
                    );
                  })()}
                  <div className="h-1 w-full overflow-hidden rounded-full bg-[#0F172A]">
                    <div
                      className="h-full rounded-full bg-[#F59E0B] transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </BoardContainer>
              )}

              <BoardStage breakpoint="xl">
                <BoardContainer
                  chromeOffset={openingsViewMode === "spar" ? "10rem" : "14rem"}
                  fitBreakpoint="xl"
                  testId="openings-board-wrap"
                >
                  <ChessgroundBoard
                    key={
                      sparringActive
                        ? `spar:${activeTarget.id}:${maiaElo}`
                        : activeTrap
                          ? `trap:${activeTrap.trapKey}`
                          : `${activeTarget.id}:g${activeTarget.gate ?? 1}`
                    }
                    fen={
                      sparringActive
                        ? sparringFen
                        : activeTrap && activeTrapDerived
                          ? activeTrapDerived.fen
                          : currentFen
                    }
                    orientation={activeTrap ? activeTrap.sideToMove : activeTarget.color}
                    turnColor={
                      sparringActive && sparringDerived
                        ? sparringDerived.turnColor
                        : activeTrap && activeTrapDerived
                          ? activeTrapDerived.turnColor
                          : derived.turnColor
                    }
                    dests={
                      sparringActive && sparringDerived
                        ? sparringDerived.dests
                        : activeTrap && activeTrapDerived
                          ? activeTrapDerived.dests
                          : derived.dests
                    }
                    lastMove={
                      sparringActive
                        ? sparringLastMove
                        : activeTrap
                          ? undefined
                          : lastMove
                    }
                    inCheck={
                      sparringActive && sparringDerived
                        ? sparringDerived.inCheck
                        : activeTrap && activeTrapDerived
                          ? activeTrapDerived.inCheck
                          : derived.inCheck
                    }
                    theme={boardTheme}
                    autoShapes={autoShapes}
                    syncToken={syncToken}
                    onMove={handleMove}
                  />
                </BoardContainer>
              </BoardStage>

              {(sparringActive || openingsViewMode !== "spar" || activeTrap || Boolean(endedBotSession)) && (
              <BoardContainer
                asTrack
                chromeOffset={openingsViewMode === "spar" ? "10rem" : "14rem"}
                className={
                  sparringActive && sparringDerived
                    ? "mt-1.5 shrink-0"
                    : "mt-1.5 shrink-0 space-y-1.5"
                }
              >
                {sparringActive ? (
                  <div
                    data-testid="openings-maia-controls"
                    className="w-full rounded-xl border border-[#F59E0B]/40 bg-[#0F172A]/90 px-2.5 py-1.5 text-xs"
                  >
                    <p className="truncate text-[11px] font-semibold text-[#F8FAFC]">
                      {sparringStatusText || maiaDisplay.statusLabel}
                    </p>
                    {sparringTopLinesVisible && (
                      <p
                        data-testid="openings-maia-hint-line"
                        className="mt-0.5 truncate font-mono text-[10px] text-emerald-300"
                      >
                        {activeSfHintState?.error
                          ? `Stockfish 19 unavailable: ${activeSfHintState.error}`
                          : activeSfHintLine
                            ? `SF19 d${activeSfHintLine.depth}: ${formatEvalLabel(activeSfHintLine.score)} ${activeSfHintLine.pvSan.slice(0, 4).join(" ")}`
                            : "Analyzing with Stockfish 19…"}
                      </p>
                    )}
                    <div className="mt-1.5 flex w-full flex-nowrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="openings-maia-hint-btn"
                        aria-pressed={sparringTopLinesVisible}
                        onClick={() => setSparringTopLinesVisible((v) => !v)}
                        className="shrink-0 whitespace-nowrap rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[10px] font-bold text-[#0F172A] hover:bg-[#D97706]"
                      >
                        {sparringTopLinesVisible ? "Hide Top Lines Hint" : "Top Lines Hint"}
                      </button>
                      <button
                        type="button"
                        onClick={handleStartMaiaSparring}
                        className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[10px] font-semibold text-[#CBD5E1] hover:text-[#F8FAFC]"
                      >
                        Reset
                      </button>
                      {(sparringDerived?.isGameOver || sparringMovesPlayed >= 2) && (
                        <button
                          type="button"
                          data-testid="sparring-review-game-btn"
                          onClick={handleReviewSparringGame}
                          className="shrink-0 whitespace-nowrap rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                        >
                          Review Full Game →
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="exit-maia-spar-btn"
                        onClick={handleEndBotSession}
                        className="ml-auto shrink-0 whitespace-nowrap text-[10px] font-semibold text-[#CBD5E1] hover:text-[#FBBF24] hover:underline"
                      >
                        End Session
                      </button>
                    </div>
                    {liveBotSummary && (
                      <div
                        data-testid="bot-session-summary"
                        className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-[#E2E8F0]"
                      >
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span className="font-bold text-emerald-300">
                            Practice vs. Bot Summary · {liveBotSummary.personaLabel}
                          </span>
                          <span className="font-mono tabular-nums text-[#F8FAFC]">
                            Opening plies held: <strong>{liveBotSummary.openingPliesHeld}</strong>
                          </span>
                          <span className="font-mono tabular-nums text-[#F8FAFC]">
                            Deviations: <strong>{liveBotSummary.deviationCount}</strong>
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid="bot-summary-review-btn"
                          onClick={handleReviewSparringGame}
                          className="shrink-0 rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[10px] font-bold text-[#0F172A] hover:bg-[#D97706] max-lg:min-h-[44px]"
                        >
                          Review Full Game →
                        </button>
                      </div>
                    )}
                  </div>
                ) : endedBotSession ? (
                  <div
                    data-testid="bot-session-summary"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-[#0F172A]/90 px-3 py-2 text-xs text-[#E2E8F0]"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className="font-bold text-emerald-300">
                        Practice vs. Bot Summary · {endedBotSession.summary.personaLabel}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[#F8FAFC]">
                        Opening plies held: <strong>{endedBotSession.summary.openingPliesHeld}</strong>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[#F8FAFC]">
                        Deviations: <strong>{endedBotSession.summary.deviationCount}</strong>
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="bot-summary-review-btn"
                        onClick={() => openBotSummaryInStudio(endedBotSession)}
                        className="rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[11px] font-bold text-[#0F172A] hover:bg-[#D97706] max-lg:min-h-[44px]"
                      >
                        Review Full Game →
                      </button>
                      <button
                        type="button"
                        aria-label="Dismiss Practice vs. Bot summary"
                        onClick={() => setEndedBotSession(null)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#334155] bg-[#1E293B] text-[10px] font-bold text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FBBF24] max-lg:h-11 max-lg:w-11"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ) : activeTrap ? (
                  <div
                    data-testid="trap-drill-controls"
                    className={`rounded-xl border p-3 text-xs ${
                      trapDrillStatus === "passed"
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-100"
                        : trapDrillStatus === "wrong"
                          ? "border-rose-500/45 bg-rose-950/35 text-rose-100"
                          : "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F8FAFC]"
                    }`}
                  >
                    <p className="font-bold">
                      {trapDrillStatus === "passed"
                        ? `✓ Trap neutralized! ${activeTrap.safeCanonicalResponse} is the safe reply.`
                        : trapDrillStatus === "wrong"
                          ? `Not the safest reply — run the 10-Second Scan or click Hint.`
                          : `Find the safe reply instead of ${activeTrap.playedSan}.`}
                    </p>
                    <p className="mt-1 text-[11px] leading-snug text-[#CBD5E1]">
                      {activeTrap.dangerSignalMissed}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {trapDrillStatus !== "passed" && (
                        <button
                          type="button"
                          data-testid="trap-hint-btn"
                          onClick={() => setTrapHintVisible(true)}
                          className="rounded-lg border border-[#334155] bg-[#1E293B] px-3 py-1.5 text-[11px] font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                        >
                          {trapHintVisible
                            ? `Hint: ${activeTrap.safeCanonicalResponse}`
                            : "Show Safe Move Hint"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAnalyzeTrapInStudio(activeTrap)}
                        className="rounded-lg bg-[#F59E0B] px-3 py-1.5 text-[11px] font-bold text-[#0F172A] hover:bg-[#D97706]"
                      >
                        Analyze in Studio →
                      </button>
                      <button
                        type="button"
                        data-testid="exit-trap-drill-btn"
                        onClick={() => {
                          setActiveTrap(null);
                          setTrapDrillStatus("idle");
                          setTrapHintVisible(false);
                          setLeftTab("gates");
                        }}
                        className="ml-auto text-[11px] font-semibold text-[#CBD5E1] hover:text-[#FBBF24] hover:underline"
                      >
                        Back to Repertoire Gates
                      </button>
                    </div>
                  </div>
                ) : isCompleted ? (
                  <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/15 p-4 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-[#F8FAFC]">
                          {firstTryHits} / {userStepCount} Moves Accurate
                          {lastOutcome && (
                            <>
                              {" "}
                              •{" "}
                              <span className="text-emerald-300">
                                {lastOutcome.recallDelta > 0
                                  ? `+${lastOutcome.recallDelta}% Recall`
                                  : `${Math.round((firstTryHits / Math.max(1, userStepCount)) * 100)}% Recall`}
                              </span>
                            </>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-[#CBD5E1]">
                          {sessionTotal > userStepCount
                            ? `Session total: ${sessionAccurate} / ${sessionTotal} accurate`
                            : "Progress auto-saved"}
                          {sessionStreak >= 2 ? ` · 🔥 ${sessionStreak} streak` : ""}
                          {lastOutcome
                            ? (activeTarget.gate ?? 1) === 1 &&
                              Math.round((firstTryHits / Math.max(1, userStepCount)) * 100) <
                                GOLD_MASTERY_THRESHOLD
                              ? ` · Needs ${GOLD_MASTERY_THRESHOLD}% to clear G1`
                              : ` · Next review in ${lastOutcome.outcome.next.intervalDays} ${
                                  lastOutcome.outcome.next.intervalDays === 1
                                    ? "day"
                                    : "days"
                                }`
                            : ""}
                        </p>
                      </div>
                      {lastOutcome &&
                        formatLatencySeconds(lastOutcome.avgResponseMs) && (
                          <span className="rounded-lg bg-[#1E293B] px-2 py-1 font-mono text-[11px] font-semibold text-[#E2E8F0] ring-1 ring-emerald-200/80">
                            {formatLatencySeconds(lastOutcome.avgResponseMs)}
                          </span>
                        )}
                    </div>

                    <div className="mt-3.5 flex flex-wrap items-center gap-2">
                      {sortedNodes.some((n) => !n.locked) && (
                        <button
                          type="button"
                          onClick={handleNextDueLine}
                          className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0F172A] shadow-xs transition-colors hover:bg-[#D97706]"
                        >
                          Next Due Line →
                        </button>
                      )}
                      <Link
                        href="/dashboard"
                        className="rounded-xl border border-[#334155] bg-[#1E293B] px-4 py-2 text-xs font-semibold text-[#E2E8F0] transition-colors hover:bg-[#334155]/60"
                      >
                        Back to Dashboard
                      </Link>
                      <button
                        type="button"
                        onClick={() =>
                          resetDrillCounters(
                            `${activeTarget.eco} ${activeTarget.name}`,
                            activeTarget.color,
                          )
                        }
                        className="ml-auto text-xs font-semibold text-[#94A3B8] hover:text-[#FBBF24]"
                      >
                        Repeat Line
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-[#F59E0B]/10 px-3 py-2 text-xs font-medium text-[#F8FAFC] ring-1 ring-[#F59E0B]/35">
                      <p>{displayedFeedback}</p>
                    </div>

                    {studyWarning && (
                      <div
                        role="alert"
                        className={`rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                          studyWarning.kind === "warning"
                            ? "border-rose-500/45 bg-rose-950/35 text-rose-100"
                            : "border-emerald-500/40 bg-emerald-950/30 text-emerald-100"
                        }`}
                      >
                        <p className="font-bold text-[#F8FAFC]">
                          {studyWarning.kind === "warning" ? "⚠ " : "💡 "}
                          {studyWarning.title}
                        </p>
                        <p className="mt-0.5 text-[#E2E8F0]">
                          {studyWarning.body}
                        </p>
                      </div>
                    )}

                    {/* Compact review schedule line when drilling an existing node (mobile/tablet only — desktop shows in right rail) */}
                    {activeTargetSm2Node && (
                      <div
                        title={SMART_MEMORY_REVIEW_TOOLTIP}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#334155]/60 bg-[#0F172A]/75 px-3 py-2 text-[11px] text-[#CBD5E1] xl:hidden"
                      >
                        <span>
                          Next Review:{" "}
                          <strong className="text-[#F8FAFC]">
                            {getOpeningDrillStatus(activeTargetSm2Node).badgeLabel}
                          </strong>
                        </span>
                        <span className="font-mono tabular-nums">
                          Sessions {activeTargetSm2Node.repetitions} · Best{" "}
                          {activeTargetSm2Node.masteryPct}%
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!derived.isUsersTurn}
                          onClick={() => {
                            const exp = steps[stepIdx];
                            if (exp) {
                              const orig = exp.uci.slice(0, 2) as Key;
                              const dest = exp.uci.slice(2, 4) as Key;
                              setHintMove({ orig, dest, san: exp.san });
                              setStepMissed(true);
                              setSessionStreak(0);
                              setFeedbackState({
                                targetKey: `${activeTarget.id}:g${activeTarget.gate ?? 1}`,
                                text: `Hint: play ${formatFigurineSan(exp.san)} (${orig} → ${dest}).`,
                              });
                            }
                          }}
                          className="rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#E2E8F0] hover:bg-[#334155]/60 disabled:opacity-40"
                        >
                          Hint
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            resetDrillCounters(
                              `${activeTarget.eco} ${activeTarget.name}`,
                              activeTarget.color,
                            )
                          }
                          className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                        >
                          {activeTarget.isWarmupMode
                            ? "Restart Warm-Up"
                            : "Restart Drill"}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={handleAnalyzeInStudio}
                          className="text-xs font-semibold text-[#CBD5E1] hover:text-[#FBBF24] hover:underline"
                        >
                          Analyze in Studio →
                        </button>
                        {!activeTarget.isWarmupMode && (
                          <button
                            type="button"
                            onClick={handleCopyWarmupLink}
                            className="text-xs font-semibold text-[#94A3B8] hover:text-[#FBBF24] hover:underline"
                          >
                            {copiedLink ? "✓ Warm-Up Copied" : "Share Warm-Up Link"}
                          </button>
                        )}
                        {activeTarget.studyId && openingsViewMode !== "drill" && (
                          <Link
                            href={`/studies?study=${encodeURIComponent(activeTarget.studyId)}`}
                            data-testid="openings-source-study-link"
                            className="text-xs font-semibold text-[#FBBF24] hover:underline"
                          >
                            Open Source Study →
                          </Link>
                        )}
                      </div>
                    </div>

                    {/* Tournament Gold Verification Gate Status */}
                    {!activeTarget.isWarmupMode && (
                      <div className="mt-4 hidden rounded-xl border border-[#334155] bg-[#0F172A]/80 p-3 text-xs sm:block xl:hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold uppercase tracking-wider text-[#FBBF24]">
                            Tournament Gold Verification Gate
                          </span>
                          <span className="rounded bg-[#1E293B] px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#E2E8F0]">
                            Gate {activeTarget.gate ?? 1}
                            {(activeTarget.gate ?? 1) >= 3 ? "+" : ""}
                          </span>
                        </div>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <div className="rounded-lg border border-[#334155]/80 bg-[#1E293B]/65 px-2.5 py-2">
                            <p className="text-[10px] font-semibold uppercase text-[#94A3B8]">
                              Drill Accuracy Target
                            </p>
                            <p className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[#F8FAFC]">
                              {activeTargetSm2Node?.masteryPct ?? 0}% / ≥ {GOLD_MASTERY_THRESHOLD}%
                            </p>
                          </div>
                          <div className="rounded-lg border border-[#334155]/80 bg-[#1E293B]/65 px-2.5 py-2">
                            <p className="text-[10px] font-semibold uppercase text-[#94A3B8]">
                              Verified Clean Games
                            </p>
                            <p className="mt-0.5 font-mono text-xs font-bold tabular-nums text-emerald-300">
                              {activeTarget.verifiedCleanGames ?? 0} OTB / Online
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </BoardContainer>
              )}
              </div>
            </section>

            {/* Desktop right rail (>=1280px): Memory Review, Spar, Tournament Gold Gate — per wireframe */}
            <aside
              data-testid="openings-right-rail"
              className="order-3 hidden min-h-0 min-w-0 flex-col gap-1.5 min-[712px]:flex lg:col-span-12 xl:col-span-1 xl:h-full xl:overflow-y-auto"
            >
              {openingsViewMode !== "spar" && (
              <section
                data-testid="openings-memory-review-card"
                className="rounded-2xl border max-xl:hidden border-[#334155] bg-[#1E293B] p-2.5 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="min-w-0 truncate text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                    Memory Review &amp; Drill Status
                  </h2>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {pendingSyncCount > 0 && (
                      <button
                        type="button"
                        disabled={!isOnline || syncingNow}
                        onClick={handleManualSync}
                        className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[#FBBF24] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B]/25 disabled:opacity-50"
                      >
                        {syncingNow ? "Sync…" : `Sync ${pendingSyncCount}`}
                      </button>
                    )}
                    <span
                      title={
                        isOnline
                          ? cloudSynced
                            ? `Online · Cloud & Offline Ready · ${cachedCount} lines cached`
                            : `Online · Offline Ready · ${cachedCount} lines cached`
                          : `Offline Hall Mode · ${cachedCount} lines ready`
                      }
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        isOnline
                          ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                          : "bg-[#F59E0B]/15 text-[#FBBF24] ring-1 ring-[#F59E0B]/35"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isOnline ? "bg-emerald-400" : "bg-[#F59E0B]"
                        }`}
                      />
                      {isOnline ? "Ready" : "Offline"}
                    </span>
                  </div>
                </div>
                <ul className="mt-1.5 space-y-0.5 border-t border-[#334155] pt-1.5 text-[11px] leading-snug tabular-nums text-[#E2E8F0]">
                  <li className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />Spaced Repetition Review (SM-2)</li>
                  <li className="text-[#CBD5E1]">{dueCount} {dueCount === 1 ? "line" : "lines"} due for review today</li>
                  <li className="text-[#CBD5E1]">{goldCount} / {nodes.length} Tournament Gold lines verified</li>
                  <li className="text-[#94A3B8]">{cachedCount} lines ready offline</li>
                  {activeTargetSm2Node && (
                    <li className="text-[#CBD5E1]">Next review: {getOpeningDrillStatus(activeTargetSm2Node).badgeLabel}</li>
                  )}
                </ul>
                <button
                  type="button"
                  data-testid="openings-memory-drill-cta"
                  onClick={handleNextDueLine}
                  className="mt-1.5 w-full rounded-xl bg-[#F59E0B] px-3 py-1.5 text-xs font-bold uppercase tracking-wide tabular-nums text-[#0F172A] hover:bg-[#D97706]"
                >
                  {isDrillActiveOnBoard
                    ? dueCount > 1
                      ? "Next Due Line →"
                      : "Skip Line →"
                    : `Start Memory Drill (${dueCount} due)`}
                </button>
                <div className="mt-1.5 grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => setQuickWarmupOpen(true)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-1.5 py-1 text-[10px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
                  >
                    ⚡ Warm-Up
                  </button>
                  <Link
                    href="/studies"
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#334155] bg-[#0F172A] px-1.5 py-1 text-[10px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                  >
                    Studies →
                  </Link>
                  <Link
                    href="/learn?tab=endgame"
                    data-testid="openings-endgame-lab-link"
                    title="Open Endgame Conversion Lab"
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#334155] bg-[#0F172A] px-1.5 py-1 text-[10px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                  >
                    Endgame →
                  </Link>
                </div>
              </section>
              )}

              {(openingsViewMode === "tree" || openingsViewMode === "spar") && !activeTarget.isWarmupMode && (
                <section
                  data-testid="openings-maia-card"
                  className="rounded-2xl border border-[#334155] bg-[#1E293B] p-2.5 shadow-2xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                      Practice vs. Bot
                    </h2>
                    <span
                      data-testid="openings-maia-badge"
                      className={`rounded px-1.5 py-px font-mono text-[9px] font-bold ${
                        maiaDisplay.badgeLabel === "Local Bot Engine · Ready" || !maiaDisplay.isFallback
                          ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                          : "border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24]"
                      }`}
                    >
                      {maiaDisplay.badgeLabel}
                    </span>
                  </div>
                  <div
                    data-testid="openings-maia-status"
                    data-maia-status={maiaStatus}
                    className="mt-1 flex items-center justify-between gap-2 text-[10px] text-[#94A3B8]"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          maiaStatus === "ready"
                            ? "bg-emerald-400"
                            : maiaStatus === "loading"
                              ? "animate-pulse bg-[#F59E0B]"
                              : maiaStatus === "unavailable"
                                ? "bg-amber-400"
                                : "bg-[#64748B]"
                        }`}
                      />
                      <span className="truncate">{maiaDisplay.statusLabel}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider text-[#64748B]">
                      {maiaStatus}
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1">
                    {MAIA_ELO_TIERS.map((tier) => {
                      const persona = getMaiaBotPersona(tier);
                      return (
                        <button
                          key={tier}
                          type="button"
                          title={persona.style}
                          data-testid={`openings-maia-elo-${tier}`}
                          aria-pressed={maiaElo === tier}
                          onClick={() => setMaiaElo(tier)}
                          className={`rounded-md px-1.5 py-1 text-[10px] font-bold transition-colors max-lg:min-h-[44px] ${
                            maiaElo === tier
                              ? "bg-[#F59E0B] text-[#0F172A]"
                              : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50"
                          }`}
                        >
                          {persona.name} · <span className="font-mono tabular-nums">{tier}</span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    data-testid="openings-spar-maia-btn"
                    onClick={handleStartMaiaSparring}
                    className={`mt-1.5 w-full rounded-xl px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-colors max-lg:min-h-[44px] ${
                      sparringActive && (activeSparElo === null || maiaElo === activeSparElo)
                        ? "border border-[#F59E0B]/45 bg-[#0F172A] text-[#FBBF24] hover:bg-[#F59E0B]/15"
                        : "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                    }`}
                  >
                    {sparringActive && activeSparElo !== null && maiaElo !== activeSparElo
                      ? `Switch to ${getMaiaBotPersona(maiaElo).label}`
                      : sparringActive
                        ? `New Game (${getMaiaBotPersona(maiaElo).label})`
                        : `Play vs. ${getMaiaBotPersona(maiaElo).label}`}
                  </button>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="openings-middlegame-plan-btn"
                      onClick={() => setPlanModalOpen(true)}
                      className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-1 text-[10px] font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/20"
                    >
                      Middlegame Plan
                    </button>
                    <button
                      type="button"
                      onClick={handleSparInStudio}
                      className="rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-[10px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      Practice in Studio →
                    </button>
                  </div>
                </section>
              )}

              {openingsViewMode === "tree" && !activeTarget.isWarmupMode && (
                <section
                  data-testid="openings-gold-gate-card"
                  className="rounded-2xl border max-xl:hidden border-[#334155] bg-[#1E293B] p-2.5 shadow-2xs"
                >
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">Tournament Gold Verification Gate</h2>
                  <ul className="mt-1.5 space-y-0.5 border-t border-[#334155] pt-1.5 text-[11px] leading-snug tabular-nums text-[#E2E8F0]">
                    <li>Lock Level: Gate {activeTarget.gate ?? 1}{(activeTarget.gate ?? 1) >= 3 ? "+" : ""}</li>
                    <li className={(activeTargetSm2Node?.masteryPct ?? 0) >= GOLD_MASTERY_THRESHOLD ? "text-emerald-300" : "text-[#FBBF24]"}>
                      {(activeTargetSm2Node?.masteryPct ?? 0) >= GOLD_MASTERY_THRESHOLD ? "✓" : "○"} Drill accuracy ≥ {GOLD_MASTERY_THRESHOLD}% (Current: {activeTargetSm2Node?.masteryPct ?? 0}%)
                    </li>
                    <li className={(activeTarget.verifiedCleanGames ?? 0) >= 1 ? "text-emerald-300" : "text-[#FBBF24]"}>
                      {(activeTarget.verifiedCleanGames ?? 0) >= 1 ? "✓" : "○"} Verified clean game ≥ 1 ({activeTarget.verifiedCleanGames ?? 0} played clean)
                    </li>
                  </ul>
                  <p className="mt-1 text-[10.5px] leading-snug text-[#94A3B8]">
                    Play a game in this line without opening blunders to unlock the next gate.
                  </p>
                </section>
              )}
            </aside>
          </div>
        )}

        {/* Active Focus Configuration Modal */}
        {focusDrawerOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#020617]/75 p-4 backdrop-blur-xs"
            onClick={() => setFocusDrawerOpen(false)}
          >
            <div
              id="focus-config-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Configure Active Focus Openings"
              onClick={(e) => e.stopPropagation()}
              className="max-h-[85dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#334155] bg-[#1E293B] p-5 shadow-2xl"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#334155] pb-3">
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-[#FBBF24]">
                    Active Focus (2–4 Openings)
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    {nodes.filter((n) => n.canonicalSource !== "warmup").length} of{" "}
                    {Math.max(
                      allCanonicalOptions.length,
                      nodes.filter((n) => n.canonicalSource !== "warmup").length,
                    )}{" "}
                    canonical lines active · Gate 1 Mainline → Gate 2 Variations → Gate 3+ Deep
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {configuredKeys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        saveConfiguredOpeningKeys([]);
                        setConfiguredKeys([]);
                      }}
                      className="rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FBBF24]"
                    >
                      Reset to Top 4
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFocusDrawerOpen(false)}
                    className="rounded-lg bg-[#F59E0B] px-3 py-1 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                  >
                    Done
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {allCanonicalOptions.length === 0 ? (
                  <p className="col-span-full text-xs text-[#94A3B8]">
                    Import a Repertoire Study or sync 2+ games in an ECO to configure your 2–4 focus openings.
                  </p>
                ) : (
                  allCanonicalOptions.map((opt) => {
                    const fk = opt.familyKey ?? getOpeningFamilyKey(opt.eco, opt.color);
                    const activeKeys =
                      configuredKeys.length > 0
                        ? configuredKeys
                        : nodes
                            .filter((n) => n.canonicalSource !== "warmup")
                            .map((n) => n.familyKey ?? getOpeningFamilyKey(n.eco, n.color));
                    const checked = activeKeys.includes(fk);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleFocusOpening(fk)}
                        className={`flex items-start gap-2 rounded-xl border p-2.5 text-left transition-colors ${
                          checked
                            ? "border-[#F59E0B] bg-[#F59E0B]/10 text-[#F8FAFC]"
                            : "border-[#334155] bg-[#0F172A]/75 text-[#CBD5E1] hover:border-[#475569]"
                        }`}
                      >
                        <span
                          className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold ${
                            checked
                              ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                              : "border-[#475569]"
                          }`}
                        >
                          {checked ? "✓" : ""}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-[11px] font-bold">
                            {opt.eco} · {opt.name}
                          </span>
                          <span className="block text-[10px] capitalize text-[#94A3B8]">
                            {opt.color} · {opt.totalPlies ?? 0} plies
                          </span>
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* Quick Pre-Round Warm-Up Modal */}
        {quickWarmupOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#020617]/75 p-4 backdrop-blur-xs"
            onClick={() => setQuickWarmupOpen(false)}
          >
            <section
              id="quick-warmup-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Quick Pre-Round Warm-Up"
              onClick={(e) => e.stopPropagation()}
              className="max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#F59E0B]/40 bg-[#1E293B] p-5 shadow-2xl"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#334155] pb-3">
                <div>
                  <h2 className="text-sm font-bold text-[#F8FAFC]">
                    ⚡ Quick Pre-Round Warm-Up
                  </h2>
                  <p className="mt-0.5 text-xs text-[#CBD5E1]">
                    Tap any opening below to start drilling immediately (works offline), or leave moves blank to drill your next due line.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickWarmupOpen(false)}
                  aria-label="Close Quick Warm-Up"
                  className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FBBF24]"
                >
                  Close
                </button>
              </div>

              {nodes.some((n) => !n.locked) && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {nodes
                    .filter((n) => !n.locked)
                    .slice(0, 4)
                    .map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          setQuickWarmupOpen(false);
                          selectOpeningNode(n, { clearWarmupUrl: true });
                        }}
                        className="rounded-lg border border-[#F59E0B]/35 bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#E2E8F0] hover:border-[#F59E0B] hover:bg-[#334155] hover:text-[#FBBF24]"
                      >
                        ⚡ {n.eco} · {n.name}
                      </button>
                    ))}
                </div>
              )}

              <form
                onSubmit={handleLaunchQuickWarmup}
                className="mt-3 grid gap-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-3">
                  <label
                    htmlFor="warmup-eco"
                    className="block text-[11px] font-semibold text-[#CBD5E1]"
                  >
                    Opening Code
                  </label>
                  <input
                    id="warmup-eco"
                    type="text"
                    value={draftEco}
                    onChange={(e) => setDraftEco(e.target.value)}
                    placeholder="ECO code"
                    maxLength={6}
                    className="mt-1 w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 font-mono text-xs uppercase text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-5">
                  <label
                    htmlFor="warmup-name"
                    className="block text-[11px] font-semibold text-[#CBD5E1]"
                  >
                    Line Name (optional)
                  </label>
                  <input
                    id="warmup-name"
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Opening or variation name"
                    className="mt-1 w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label
                    htmlFor="warmup-color"
                    className="block text-[11px] font-semibold text-[#CBD5E1]"
                  >
                    Drill As
                  </label>
                  <select
                    id="warmup-color"
                    value={draftColor}
                    onChange={(e) =>
                      setDraftColor(e.target.value as "white" | "black")
                    }
                    className="mt-1 w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  >
                    <option value="white">White</option>
                    <option value="black">Black</option>
                  </select>
                </div>

                <div className="sm:col-span-5">
                  <label
                    htmlFor="warmup-opponent"
                    className="block text-[11px] font-semibold text-[#CBD5E1]"
                  >
                    Opponent (optional)
                  </label>
                  <input
                    id="warmup-opponent"
                    type="text"
                    value={draftOpponent}
                    onChange={(e) => setDraftOpponent(e.target.value)}
                    placeholder="Round 3 opponent"
                    className="mt-1 w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-7">
                  <label
                    htmlFor="warmup-moves"
                    className="block text-[11px] font-semibold text-[#CBD5E1]"
                  >
                    Custom Moves (optional)
                  </label>
                  <input
                    id="warmup-moves"
                    type="text"
                    value={draftMoves}
                    onChange={(e) => setDraftMoves(e.target.value)}
                    placeholder="Paste SAN or UCI moves…"
                    className="mt-1 w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 sm:col-span-12">
                  <button
                    type="button"
                    onClick={() => setQuickWarmupOpen(false)}
                    className="rounded-xl border border-[#334155] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-[#CBD5E1] hover:bg-[#334155]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0F172A] shadow-xs transition-colors hover:bg-[#D97706]"
                  >
                    Start Warm-Up Drill →
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}

        {planModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#020617]/75 p-4 backdrop-blur-xs"
            onClick={() => setPlanModalOpen(false)}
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
                onClose={() => setPlanModalOpen(false)}
                onLoadDrillFen={(fen, title) => {
                  setPlanModalOpen(false);
                  setActiveTrap(null);
                  setSparringStartFen(fen);
                  setSparringPrefixMovesSan([]);
                  setSparringMovesSan([]);
                  setEndedBotSession(null);
                  setSparringFen(fen);
                  setSparringLastMove(undefined);
                  setSparringLastMoveInfo(null);
                  setSparringMovesPlayed(0);
                  setSparringStatusText(`Playing "${title}" vs. ${getMaiaBotPersona(maiaElo).label}.`);
                  setSparringActive(true);
                  setSyncToken((t) => t + 1);
                }}
              />
            </div>
          </div>
        )}

        {autoSaveToast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-20 right-4 z-50 flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg lg:bottom-6"
          >
            <span aria-hidden="true">✓</span>
            <span>{autoSaveToast}</span>
          </div>
        )}
      </main>
    </AppShell>
  );
}
