"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Chess } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { BoardContainer, BoardStage } from "@/components/board/BoardContainer";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import { useIsClient } from "@/lib/clientHydration";
import { AppShell } from "@/components/shell/AppShell";
import { resolveNavBreadcrumb } from "@/lib/navigation/navConfig";
import { BlunderDnaMatrixView } from "@/components/training/BlunderDnaMatrixView";
import {
  GoldButton,
  PaginationBar,
  SegmentedControl,
  SlateButton,
  StatusPill,
  VyuhamCard,
} from "@/components/ui/vyuham/VyuhamPrimitives";
import { StockfishWorkerEngine } from "@/lib/chess/stockfishWorker";
import { formatMistakeDiagnosis } from "@/lib/chess/coachExplanation";
import {
  HOPE_CHESS_LABELS,
  MISTAKE_FAMILY_LABELS,
  SEVERITY_TIER_META,
  buildBlunderDnaReport,
  classifyMistakeItem,
  type BlunderClassificationResult,
  type HopeChessSubtype,
  type MistakeFamily,
  type SeverityTier,
} from "@/lib/chess/blunderTaxonomy";
import {
  AttackersDefendersOverlay,
  buildVisionAutoShapes,
} from "@/components/board/AttackersDefendersOverlay";
import {
  ThreatLabDrill,
  type ThreatLabStep,
} from "@/components/training/ThreatLabDrill";
import { AdaptiveMotifProgressCard } from "@/components/training/AdaptiveMotifProgressCard";
import { BatchMistakeExtractorModal } from "@/components/training/BatchMistakeExtractorModal";
import {
  loadMotifEloMap,
  saveMotifEloUpdate,
  selectAdaptiveMotifDrills,
  type AdaptiveMotifSlot,
  type LichessPuzzleEntry,
  type MotifEloState,
} from "@/lib/chess/adaptiveMotifRamp";
import {
  COGNITIVE_FAILURE_TAG_META,
  isCognitiveFailureTag,
} from "@/lib/chess/wasmMistakeExtractor";
import {
  analyzeBoardVision,
  computeBlunderPrevented,
  recordThreatLabSession,
} from "@/lib/chess/threatLab";
import { DeepCalculationEnduranceCard } from "@/components/training/DeepCalculationEnduranceCard";
import {
  ENDURANCE_CLOCK_SECONDS,
  ENDURANCE_MIN_PLIES,
  buildEndurancePuzzleSet,
  detectCalculationCutoff,
  evaluateCctSelection,
  formatCountdownClock,
  loadEnduranceRuns,
  recordEnduranceRun,
  summarizeEnduranceMetrics,
  type EnduranceRunRecord,
} from "@/lib/chess/enduranceMode";
import { loadTransferBankPuzzles } from "@/lib/chess/lichessPuzzleBank";
import {
  isAcceptedMistakeStepMove,
  resolveBestMove,
  resolveSolutionSequence,
} from "@/lib/chess/mistakeMove";
import { formatFigurineSan, toDests } from "@/lib/chess/workbench";
import { createClient } from "@/lib/supabase/client";
import { syncUserCloudState } from "@/lib/training/cloudSync";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SYNC_EVENT,
  getMistakeQueue,
  loadCachedLichessSync,
  loadOtbConfig,
  markMistakeSolved,
  resetSolvedMistakes,
  saveDeviationEvalVerdict,
  type MistakePuzzleItem,
} from "@/lib/training/hub";
import { resolvePlayerEstimatedRating } from "@/lib/training/learnGating";
import {
  isPendingEngineVerificationDeviation,
  partitionMistakeQueue,
} from "@/lib/training/mistakeQueueGating";

type MistakeSourceFilter = "all" | "online" | "study";
type QueueTab = "due" | "all" | "solved";

const PAGE_SIZE = 8;

function getMistakeTag(item: MistakePuzzleItem): string | null {
  return item.cognitiveCause ?? null;
}

function formatMistakeTag(tag: string): string {
  return tag.replaceAll("_", " ");
}

function formatSourceBadge(item: MistakePuzzleItem): {
  label: string;
  tone: "gold" | "slate" | "success";
} {
  if (item.sourceType === "study") {
    return { label: "Study / OTB", tone: "gold" };
  }
  const speed = item.sourceDetail
    ? item.sourceDetail.charAt(0).toUpperCase() + item.sourceDetail.slice(1)
    : "Online";
  return { label: `Online · ${speed}`, tone: "slate" };
}

export default function MistakeQueuePage() {
  return (
    <Suspense fallback={null}>
      <MistakeQueueContent />
    </Suspense>
  );
}

function MistakeQueueContent() {
  const isClient = useIsClient();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [onlyMine, setOnlyMine] = useState(true);
  const [impactGatedOnly, setImpactGatedOnly] = useState(true);
  const [verifyingDeviations, setVerifyingDeviations] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<string | null>(null);
  const [sourceFilterOverride, setSourceFilter] = useState<MistakeSourceFilter | undefined>(undefined);
  const [familyFilterOverride, setFamilyFilter] = useState<MistakeFamily | null | undefined>(undefined);
  const [severityTierFilterOverride, setSeverityTierFilter] = useState<SeverityTier | null | undefined>(undefined);
  const [hopeFilterOverride, setHopeFilter] = useState<HopeChessSubtype | null | undefined>(undefined);
  const [sideFilterOverride, setSideFilter] = useState<"white" | "black" | null | undefined>(undefined);
  const [cognitiveTag, setCognitiveTag] = useState<string | null>(null);
  const [queueTabOverride, setQueueTab] = useState<QueueTab | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [hydrating, setHydrating] = useState(true);
  const [isOnlineOverride, setIsOnlineOverride] = useState<boolean | undefined>(
    undefined,
  );
  const [refreshTick, setRefreshTick] = useState(0);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [interaction, setInteraction] = useState<{
    itemId: string;
    boardFen: string;
    status: "prompt" | "in_progress" | "miss" | "solved";
    plyIndex?: number;
    solutionLastMove?: [Key, Key];
  } | null>(null);
  const [hintStep, setHintStep] = useState<0 | 1 | 2>(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [deficitOpenOverride, setDeficitOpenOverride] = useState<boolean | null>(null);
  const setDeficitOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setDeficitOpenOverride((prev) => {
      const currentVal = prev ?? false;
      return typeof next === "function" ? next(currentVal) : next;
    });
  }, []);
  const [batchOpen, setBatchOpen] = useState(false);
  const [avdOverlayOn, setAvdOverlayOn] = useState(false);
  const [focusQueueDrawerOpen, setFocusQueueDrawerOpen] = useState(false);
  const [threatLabStep, setThreatLabStep] = useState<ThreatLabStep>(1);
  const [firstInstinct, setFirstInstinct] = useState<{ uci: string; san: string } | null>(null);
  const [highlightedThreatSqs, setHighlightedThreatSqs] = useState<Key[]>([]);
  const [lastComparison, setLastComparison] = useState<{
    itemId: string;
    firstInstinctSan: string;
    finalSan: string;
    blunderPrevented: boolean;
  } | null>(null);
  const [enduranceTransferBank, setEnduranceTransferBank] = useState<
    LichessPuzzleEntry[]
  >([]);
  const [enduranceIdx, setEnduranceIdx] = useState(0);
  const [endurancePlyIdx, setEndurancePlyIdx] = useState(0);
  const [enduranceSecondsLeft, setEnduranceSecondsLeft] = useState(
    ENDURANCE_CLOCK_SECONDS,
  );
  const [enduranceStatus, setEnduranceStatus] = useState<
    "running" | "wrong" | "solved" | "timeout"
  >("running");
  const [enduranceCctChecks, setEnduranceCctChecks] = useState<string[]>([]);
  const [enduranceCctCaptures, setEnduranceCctCaptures] = useState<string[]>([]);
  const [enduranceThreatScanned, setEnduranceThreatScanned] = useState(false);
  const [enduranceManualUnlock, setEnduranceManualUnlock] = useState(false);
  const [inspectSourceBlunder, setInspectSourceBlunder] = useState(false);
  const [enduranceCctUnlockedSec, setEnduranceCctUnlockedSec] = useState<
    number | null
  >(null);
  const [enduranceRunsOverride, setEnduranceRunsOverride] = useState<
    EnduranceRunRecord[] | null
  >(null);
  const enduranceTimeoutLoggedRef = useRef(false);
  const [syncToken, setSyncToken] = useState(0);
  const [rampDrillOverride, setRampDrillOverride] = useState<{
    anchorId: string;
    slotNumber: 1 | 2 | 3 | 4;
    source: AdaptiveMotifSlot["source"];
    item: MistakePuzzleItem;
  } | null>(null);
  const [solvedRampKeys, setSolvedRampKeys] = useState<string[]>([]);
  const [motifEloMapOverride, setMotifEloMapOverride] = useState<
    Record<string, MotifEloState> | null
  >(null);
  const [penalizedMissKeys, setPenalizedMissKeys] = useState<string[]>([]);
  const [lichessMotifPuzzles, setLichessMotifPuzzles] = useState<
    Record<string, LichessPuzzleEntry[]>
  >({});
  const [theme] = useBoardTheme();

  const isOnline =
    isOnlineOverride !== undefined
      ? isOnlineOverride
      : isClient && typeof navigator !== "undefined"
        ? navigator.onLine
        : true;

  const allItems = useMemo(() => {
    void refreshTick;
    if (!isClient) return [];
    return getMistakeQueue({ onlyMine, impactGatedOnly });
  }, [isClient, onlyMine, impactGatedOnly, refreshTick]);

  const urlParams = useMemo(() => {
    const rawSrc = searchParams.get("source");
    const source: MistakeSourceFilter =
      rawSrc === "study" || rawSrc === "online" ? rawSrc : "all";
    const rawFam = searchParams.get("family");
    const family: MistakeFamily | null =
      rawFam && rawFam in MISTAKE_FAMILY_LABELS
        ? (rawFam as MistakeFamily)
        : null;
    const rawSev = searchParams.get("severityTier");
    const severityTier: SeverityTier | null =
      rawSev && rawSev in SEVERITY_TIER_META
        ? (rawSev as SeverityTier)
        : null;
    const rawHope = searchParams.get("hope");
    const hope: HopeChessSubtype | null =
      rawHope === "hope_chess_trap_based" ||
      rawHope === "hope_chess_overpressing"
        ? rawHope
        : null;
    const rawSide = searchParams.get("side");
    const side: "white" | "black" | null =
      rawSide === "white" || rawSide === "black" ? rawSide : null;
    const rawMode = searchParams.get("mode");
    const mode: "quick" | "adaptive" | "threat-lab" | "endurance" =
      rawMode === "adaptive"
        ? "adaptive"
        : rawMode === "threat-lab"
          ? "threat-lab"
          : rawMode === "endurance"
            ? "endurance"
            : "quick";
    const rawView = searchParams.get("view");
    const view: "dna" | null = rawView === "dna" ? "dna" : null;
    return {
      id: searchParams.get("id"),
      source,
      family,
      severityTier,
      hope,
      side,
      mode,
      view,
    };
  }, [searchParams]);

  const isDnaMatrix = urlParams.view === "dna";
  const labMode = urlParams.mode;
  const activeLayout: "matrix" | "endurance" | "focus" | "adaptive" | "queue" = isDnaMatrix
    ? "matrix"
    : labMode === "endurance"
      ? "endurance"
      : labMode === "threat-lab"
        ? "focus"
        : labMode === "adaptive"
          ? "adaptive"
          : "queue";
  const deficitOpen = deficitOpenOverride ?? false;

  const navigateMistakesMode = useCallback(
    (next: {
      mode?: "quick" | "adaptive" | "threat-lab" | "endurance";
      view?: "dna" | null;
      family?: MistakeFamily | null;
      severityTier?: SeverityTier | null;
    }) => {
      const sp = new URLSearchParams(searchParams.toString());
      if (next.view === "dna") {
        sp.set("view", "dna");
        sp.delete("mode");
      } else if (next.view === null) {
        sp.delete("view");
      }
      if (next.mode === "quick") {
        sp.delete("mode");
        sp.delete("view");
      } else if (
        next.mode === "adaptive" ||
        next.mode === "threat-lab" ||
        next.mode === "endurance"
      ) {
        sp.set("mode", next.mode);
        sp.delete("view");
      }
      if (next.family !== undefined) {
        if (next.family) {
          sp.set("family", next.family);
          setFamilyFilter(next.family);
        } else {
          sp.delete("family");
          setFamilyFilter(null);
        }
      }
      if (next.severityTier !== undefined) {
        if (next.severityTier) {
          sp.set("severityTier", next.severityTier);
          setSeverityTierFilter(next.severityTier);
        } else {
          sp.delete("severityTier");
          setSeverityTierFilter(null);
        }
      }
      setFocusQueueDrawerOpen(false);
      const qs = sp.toString();
      const nextUrl = qs ? `${pathname}?${qs}` : pathname;
      if (typeof window !== "undefined") {
        window.history.replaceState(null, "", nextUrl);
      } else {
        router.replace(nextUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const requestedId = urlParams.id;
  const sourceFilter = sourceFilterOverride ?? urlParams.source;
  const familyFilter =
    familyFilterOverride !== undefined ? familyFilterOverride : urlParams.family;
  const severityTierFilter =
    severityTierFilterOverride !== undefined
      ? severityTierFilterOverride
      : urlParams.severityTier;
  const hopeFilter =
    hopeFilterOverride !== undefined ? hopeFilterOverride : urlParams.hope;
  const sideFilter =
    sideFilterOverride !== undefined ? sideFilterOverride : urlParams.side;

  const hasDrillSlice = Boolean(
    familyFilter || severityTierFilter || hopeFilter || sideFilter,
  );

  const classificationsById = useMemo(() => {
    const map = new Map<string, BlunderClassificationResult>();
    for (const item of allItems) {
      map.set(item.id, classifyMistakeItem(item));
    }
    return map;
  }, [allItems]);

  const selectItem = useCallback((item: MistakePuzzleItem) => {
    setActiveId(item.id);
    setRampDrillOverride(null);
    setHintStep(0);
    setThreatLabStep(1);
    setFirstInstinct(null);
    setHighlightedThreatSqs([]);
    setInspectSourceBlunder(false);
    if (item.solved) {
      const best = resolveBestMove(item);
      setInteraction({
        itemId: item.id,
        boardFen: best ? best.afterFen : item.fen,
        status: "solved",
        plyIndex: 0,
        solutionLastMove: best ? [best.from, best.to] : undefined,
      });
    } else {
      setInteraction({
        itemId: item.id,
        boardFen: item.fen,
        status: "prompt",
        plyIndex: 0,
        solutionLastMove: undefined,
      });
    }
    setSyncToken((t) => t + 1);
  }, []);

  const sourceScoped = useMemo(
    () =>
      allItems.filter((m) => {
        if (sourceFilter !== "all" && m.sourceType !== sourceFilter) return false;
        if (sideFilter && m.sideToMove !== sideFilter) return false;
        if (familyFilter || severityTierFilter || hopeFilter) {
          const cls = classificationsById.get(m.id);
          if (!cls) return false;
          if (familyFilter && cls.mistakeFamily !== familyFilter) return false;
          if (severityTierFilter && cls.severityTier !== severityTierFilter) return false;
          if (hopeFilter && cls.hopeChessSubtype !== hopeFilter) return false;
        }
        return true;
      }),
    [
      allItems,
      classificationsById,
      familyFilter,
      hopeFilter,
      severityTierFilter,
      sideFilter,
      sourceFilter,
    ],
  );

  const tagOptions = useMemo(
    () =>
      Array.from(
        new Set(
          allItems
            .map(getMistakeTag)
            .filter((tag): tag is string => tag !== null),
        ),
      ).sort((a, b) => a.localeCompare(b)),
    [allItems],
  );

  const taggedItems = useMemo(
    () =>
      cognitiveTag
        ? sourceScoped.filter((item) => getMistakeTag(item) === cognitiveTag)
        : sourceScoped,
    [cognitiveTag, sourceScoped],
  );
  const { dueItems, solvedItems } = useMemo(
    () => partitionMistakeQueue(taggedItems),
    [taggedItems],
  );
  const queueTab: QueueTab =
    queueTabOverride ??
    (hasDrillSlice && dueItems.length === 0 && taggedItems.length > 0
      ? "all"
      : "due");
  const items =
    queueTab === "due"
      ? dueItems
      : queueTab === "solved"
        ? solvedItems
        : taggedItems;

  const tacticalProfile = useMemo(() => {
    const countTags = (getTag: (item: MistakePuzzleItem) => string | null) => {
      const counts = new Map<string, number>();
      for (const item of allItems) {
        const tag = getTag(item);
        if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 2);
    };

    return {
      motifs: countTags((item) => item.tacticalMotif ?? null),
      cognitiveCauses: countTags((item) => item.cognitiveCause ?? null),
      blunders: allItems.filter((item) => item.severity === "blunder").length,
    };
  }, [allItems]);

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return items.slice(start, start + PAGE_SIZE);
  }, [items, safePage]);

  const onlineCount = useMemo(
    () => allItems.filter((m) => m.sourceType === "online").length,
    [allItems],
  );
  const studyCount = useMemo(
    () => allItems.filter((m) => m.sourceType === "study").length,
    [allItems],
  );

  const unverifiedDeviations = useMemo(
    () =>
      allItems.filter(
        (m) => m.tacticalMotif === "opening_deviation" && !m.engineVerified,
      ),
    [allItems],
  );

  const handleVerifyDeviations = useCallback(async () => {
    if (verifyingDeviations || unverifiedDeviations.length === 0) return;
    setVerifyingDeviations(true);
    let engine: StockfishWorkerEngine | null = null;
    try {
      engine = new StockfishWorkerEngine({ topLines: 2 });
      let kept = 0;
      let filtered = 0;
      const batch = unverifiedDeviations.slice(0, 6);
      for (let i = 0; i < batch.length; i++) {
        const item = batch[i];
        setVerifyStatus(`Checking ${i + 1} / ${batch.length} via Top Lines…`);
        const verdict = await engine.evaluateDeviationImpact(
          item.fen,
          item.playedUci,
          item.sideToMove,
          12,
        );
        saveDeviationEvalVerdict(item.id, {
          cpLoss: verdict.cpLoss,
          tacticalRefutation: verdict.tacticalRefutation,
          flagged: verdict.flagged,
          reason: verdict.reason,
          severity: verdict.severity,
          bestMoveUci: verdict.bestMoveUci,
          topLinesSan: verdict.topLinesSan,
        });
        if (verdict.flagged) kept += 1;
        else filtered += 1;
      }
      setRefreshTick((t) => t + 1);
      setVerifyStatus(
        `Verified ${batch.length}: ${kept} flagged (≥100 cp), ${filtered} sound creative plans ignored.`,
      );
    } catch {
      setVerifyStatus("Top Lines verification unavailable offline — try again once engine loads.");
    } finally {
      engine?.terminate();
      setVerifyingDeviations(false);
    }
  }, [unverifiedDeviations, verifyingDeviations]);

  useEffect(() => {
    let active = true;

    function onExternalUpdate() {
      if (active) setRefreshTick((t) => t + 1);
    }

    async function hydrateCloudAndReload() {
      const onlineNow =
        typeof navigator === "undefined" ? true : navigator.onLine;
      if (onlineNow) {
        try {
          const {
            data: { user },
          } = await createClient().auth.getUser();
          if (user && active) {
            await syncUserCloudState(user);
            if (active) setRefreshTick((t) => t + 1);
          }
        } catch {
          // keep local cache on network/auth failure
        }
      }
      if (active) setHydrating(false);
    }

    void hydrateCloudAndReload();
    const onOnline = () => setIsOnlineOverride(true);
    const onOffline = () => setIsOnlineOverride(false);

    window.addEventListener(SYNC_EVENT, onExternalUpdate);
    window.addEventListener(MISTAKES_EVENT, onExternalUpdate);
    window.addEventListener(OPENINGS_EVENT, onExternalUpdate);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.removeEventListener(SYNC_EVENT, onExternalUpdate);
      window.removeEventListener(MISTAKES_EVENT, onExternalUpdate);
      window.removeEventListener(OPENINGS_EVENT, onExternalUpdate);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!deficitOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDeficitOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deficitOpen]);

  const current = useMemo(
    () =>
      (activeId ? sourceScoped.find((m) => m.id === activeId) : null) ??
      (requestedId ? sourceScoped.find((m) => m.id === requestedId) : null) ??
      items.find((m) => !m.solved) ??
      items[0] ??
      sourceScoped.find((m) => !m.solved) ??
      sourceScoped[0] ??
      null,
    [activeId, items, requestedId, sourceScoped],
  );

  const motifEloMap = useMemo(() => {
    if (motifEloMapOverride) return motifEloMapOverride;
    if (!isClient) return {};
    return loadMotifEloMap();
  }, [isClient, motifEloMapOverride]);

  const motifRamp = useMemo(() => {
    if (!current) return null;
    const basePlan = selectAdaptiveMotifDrills(current, allItems, {
      classificationsById,
    });
    const eloState = motifEloMap[basePlan.motifKey];
    const lichessList = lichessMotifPuzzles[basePlan.motifKey];
    if (!eloState && !lichessList?.length) return basePlan;
    return selectAdaptiveMotifDrills(current, allItems, {
      classificationsById,
      eloState,
      lichessPuzzles: lichessList,
    });
  }, [allItems, classificationsById, current, lichessMotifPuzzles, motifEloMap]);

  const activeMotifKey = motifRamp?.motifKey ?? null;
  const activeMotifTargetElo = motifRamp?.targetElo ?? 1500;
  const activeMotifTargetPlies = motifRamp?.targetPlies ?? 2;

  const playerEstimatedRating = useMemo(() => {
    void refreshTick;
    if (!isClient) return 1500;
    return resolvePlayerEstimatedRating(loadCachedLichessSync(), loadOtbConfig()) ?? 1500;
  }, [isClient, refreshTick]);

  const endurancePuzzles = useMemo(
    () =>
      buildEndurancePuzzleSet({
        personalMistakes: allItems,
        transferBank: enduranceTransferBank,
        targetRating: playerEstimatedRating,
        count: 5,
      }),
    [allItems, enduranceTransferBank, playerEstimatedRating],
  );

  useEffect(() => {
    if (!isClient || !activeMotifKey) return;
    if (activeMotifKey in lichessMotifPuzzles) return;
    let cancelled = false;

    loadTransferBankPuzzles({
      motif: activeMotifKey,
      targetRating: activeMotifTargetElo,
      minPlies: Math.max(1, activeMotifTargetPlies - 1),
      limit: 6,
      isOnline,
    })
      .then((mapped) => {
        if (cancelled) return;
        setLichessMotifPuzzles((prev) => ({
          ...prev,
          [activeMotifKey]: mapped,
        }));
      })
      .catch(() => {
        if (!cancelled) {
          setLichessMotifPuzzles((prev) => ({
            ...prev,
            [activeMotifKey]: [],
          }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeMotifKey,
    activeMotifTargetElo,
    activeMotifTargetPlies,
    isClient,
    isOnline,
    lichessMotifPuzzles,
  ]);

  useEffect(() => {
    if (!isClient || labMode !== "endurance") return;
    let cancelled = false;
    loadTransferBankPuzzles({
      motif: null,
      targetRating: playerEstimatedRating,
      minPlies: ENDURANCE_MIN_PLIES,
      limit: 12,
      isOnline,
    })
      .then((rows) => {
        if (!cancelled) setEnduranceTransferBank(rows);
      })
      .catch(() => {
        // leave empty on failure
      });
    return () => {
      cancelled = true;
    };
  }, [isClient, isOnline, labMode, playerEstimatedRating]);

  const activeRampOverride =
    current && rampDrillOverride && rampDrillOverride.anchorId === current.id
      ? rampDrillOverride
      : null;

  const activeRampSlotNumber: 1 | 2 | 3 | 4 =
    activeLayout === "adaptive" && activeRampOverride
      ? activeRampOverride.slotNumber
      : 1;
  const activeRampSource: AdaptiveMotifSlot["source"] =
    activeLayout === "adaptive" && activeRampOverride
      ? activeRampOverride.source
      : "exact";
  const activeBoardItem: MistakePuzzleItem | null =
    activeLayout === "adaptive" && activeRampOverride
      ? activeRampOverride.item
      : current;

  const solvedRampSlotNumbers = useMemo(() => {
    const set = new Set<number>();
    if (!current || !motifRamp) return set;
    for (const slot of motifRamp.slots) {
      if (!slot.available || !slot.item) continue;
      if (
        solvedRampKeys.includes(`${current.id}:slot:${slot.slotNumber}`) ||
        solvedRampKeys.includes(`${current.id}:${slot.item.id}`) ||
        (slot.source !== "transfer_bank" && slot.item.solved)
      ) {
        set.add(slot.slotNumber);
      }
    }
    if (
      activeRampOverride &&
      interaction?.itemId === activeRampOverride.item.id &&
      interaction.status === "solved"
    ) {
      set.add(activeRampOverride.slotNumber);
    }
    return set;
  }, [activeRampOverride, current, interaction, motifRamp, solvedRampKeys]);

  const resolvedBest = useMemo(
    () => (activeBoardItem ? resolveBestMove(activeBoardItem) : null),
    [activeBoardItem],
  );

  const activeSolutionSequence = useMemo(
    () => (activeBoardItem ? resolveSolutionSequence(activeBoardItem) : []),
    [activeBoardItem],
  );

  const activeClassification = useMemo(
    () => (activeBoardItem ? classifyMistakeItem(activeBoardItem) : null),
    [activeBoardItem],
  );

  const blunderDna = useMemo(
    () => buildBlunderDnaReport(allItems),
    [allItems],
  );

  const activeInteraction =
    activeBoardItem && interaction && interaction.itemId === activeBoardItem.id
      ? interaction
      : null;

  const activePlyIndex = activeInteraction?.plyIndex ?? 0;

  const boardFen = activeInteraction
    ? activeInteraction.boardFen
    : activeBoardItem
      ? activeBoardItem.solved &&
        activeRampSource !== "transfer_bank" &&
        resolvedBest
        ? resolvedBest.afterFen
        : activeBoardItem.fen
      : null;

  const status: "prompt" | "in_progress" | "miss" | "solved" = activeInteraction
    ? activeInteraction.status
    : activeBoardItem?.solved && activeRampSource !== "transfer_bank"
      ? "solved"
      : "prompt";

  const solutionLastMove: [Key, Key] | undefined = activeInteraction
    ? activeInteraction.solutionLastMove
    : activeBoardItem?.solved &&
        activeRampSource !== "transfer_bank" &&
        resolvedBest
      ? [resolvedBest.from, resolvedBest.to]
      : undefined;

  const boardVision = useMemo(
    () => (boardFen ? analyzeBoardVision(boardFen) : null),
    [boardFen],
  );

  const activeEndurancePuzzle =
    endurancePuzzles.length > 0
      ? endurancePuzzles[enduranceIdx % endurancePuzzles.length]
      : null;

  const enduranceCctEval = useMemo(
    () =>
      activeEndurancePuzzle
        ? evaluateCctSelection(
            activeEndurancePuzzle.cct,
            enduranceCctChecks,
            enduranceCctCaptures,
            enduranceThreatScanned,
          )
        : {
            unlocked: false,
            missingChecks: 0,
            wrongChecks: 0,
            missingCaptures: 0,
            wrongCaptures: 0,
            statusMessage: "Loading Endurance puzzles…",
          },
    [
      activeEndurancePuzzle,
      enduranceCctCaptures,
      enduranceCctChecks,
      enduranceThreatScanned,
    ],
  );

  const enduranceBoardUnlocked = enduranceCctEval.unlocked || enduranceManualUnlock;

  const enduranceRuns = useMemo(() => {
    if (enduranceRunsOverride) return enduranceRunsOverride;
    if (!isClient) return [];
    return loadEnduranceRuns();
  }, [enduranceRunsOverride, isClient]);

  const enduranceMetrics = useMemo(
    () => summarizeEnduranceMetrics(enduranceRuns),
    [enduranceRuns],
  );

  const resetEndurancePuzzle = useCallback((nextIdx?: number) => {
    enduranceTimeoutLoggedRef.current = false;
    if (typeof nextIdx === "number") {
      setEnduranceIdx(nextIdx);
    }
    setEndurancePlyIdx(0);
    setEnduranceSecondsLeft(ENDURANCE_CLOCK_SECONDS);
    setEnduranceStatus("running");
    setEnduranceCctChecks([]);
    setEnduranceCctCaptures([]);
    setEnduranceThreatScanned(false);
    setEnduranceManualUnlock(false);
    setEnduranceCctUnlockedSec(null);
    setSyncToken((t) => t + 1);
  }, []);

  const enduranceBoardFen = useMemo(() => {
    if (!activeEndurancePuzzle) return new Chess().fen();
    if (endurancePlyIdx >= activeEndurancePuzzle.steps.length) {
      return (
        activeEndurancePuzzle.steps[activeEndurancePuzzle.steps.length - 1]
          ?.fenAfter ?? activeEndurancePuzzle.startFen
      );
    }
    return (
      activeEndurancePuzzle.steps[endurancePlyIdx]?.fenBefore ??
      activeEndurancePuzzle.startFen
    );
  }, [activeEndurancePuzzle, endurancePlyIdx]);

  const enduranceLastMove: [Key, Key] | undefined = useMemo(() => {
    if (!activeEndurancePuzzle || endurancePlyIdx <= 0) return undefined;
    const prev = activeEndurancePuzzle.steps[endurancePlyIdx - 1];
    if (!prev || prev.uci.length < 4) return undefined;
    return [prev.uci.slice(0, 2) as Key, prev.uci.slice(2, 4) as Key];
  }, [activeEndurancePuzzle, endurancePlyIdx]);

  // 90s Endurance Countdown Clock (pure updater — side-effects run in timeout effect below)
  useEffect(() => {
    if (labMode !== "endurance" || enduranceStatus !== "running" || !activeEndurancePuzzle) return;
    const timer = window.setInterval(() => {
      setEnduranceSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeEndurancePuzzle, enduranceStatus, labMode]);

  // Record Endurance timeout exactly once when the clock hits 0 (StrictMode-safe)
  useEffect(() => {
    if (
      labMode !== "endurance" ||
      enduranceStatus !== "running" ||
      enduranceSecondsLeft !== 0 ||
      !activeEndurancePuzzle
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (enduranceTimeoutLoggedRef.current) return;
      enduranceTimeoutLoggedRef.current = true;
      setEnduranceStatus("timeout");
      const saved = recordEnduranceRun({
        id: `end-${Date.now()}`,
        puzzleId: activeEndurancePuzzle.id,
        moveNumber: activeEndurancePuzzle.moveNumber,
        isPostMove22: activeEndurancePuzzle.isPostMove22,
        totalPlies: activeEndurancePuzzle.totalPlies,
        pliesReached: endurancePlyIdx,
        solved: false,
        timedOut: true,
        calculationCutoff: detectCalculationCutoff({
          solved: false,
          pliesReached: endurancePlyIdx,
          timedOut: true,
        }),
        elapsedSec: ENDURANCE_CLOCK_SECONDS,
        cctUnlockedSec: enduranceCctUnlockedSec,
        recordedAt: new Date().toISOString(),
      });
      setEnduranceRunsOverride(saved);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    activeEndurancePuzzle,
    enduranceCctUnlockedSec,
    endurancePlyIdx,
    enduranceSecondsLeft,
    enduranceStatus,
    labMode,
  ]);

  // Auto-play opponent's forced reply inside Endurance sequences once CCT/board is unlocked
  useEffect(() => {
    if (
      labMode !== "endurance" ||
      enduranceStatus !== "running" ||
      !enduranceBoardUnlocked ||
      !activeEndurancePuzzle
    ) {
      return;
    }
    const step = activeEndurancePuzzle.steps[endurancePlyIdx];
    if (!step || step.side === activeEndurancePuzzle.orientation) return;

    const timer = window.setTimeout(() => {
      setEndurancePlyIdx((prev) => prev + 1);
      setSyncToken((t) => t + 1);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [
    activeEndurancePuzzle,
    enduranceBoardUnlocked,
    endurancePlyIdx,
    enduranceStatus,
    labMode,
  ]);

  // Auto-play opponent's forced reply inside multi-ply Due Queue / Adaptive Ramp PVs
  useEffect(() => {
    if (labMode === "endurance" || !activeBoardItem || !activeInteraction) return;
    if (activeInteraction.status !== "in_progress") return;
    const plyIdx = activeInteraction.plyIndex ?? 0;
    if (plyIdx % 2 !== 1) return;
    const reply = activeSolutionSequence[plyIdx];
    if (!reply) return;

    const timer = window.setTimeout(() => {
      const nextPly = plyIdx + 1;
      setInteraction({
        itemId: activeBoardItem.id,
        boardFen: reply.afterFen,
        status: nextPly >= activeSolutionSequence.length ? "solved" : "in_progress",
        plyIndex: nextPly,
        solutionLastMove: [reply.from, reply.to],
      });
      setSyncToken((t) => t + 1);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [activeBoardItem, activeInteraction, activeSolutionSequence, labMode]);

  const threatLabLocked =
    labMode === "threat-lab" && threatLabStep < 6 && status !== "solved";

  const derived = useMemo(() => {
    if (labMode === "endurance") {
      if (!activeEndurancePuzzle) {
        return {
          turnColor: "white" as Color,
          inCheck: false,
          dests: new Map<Key, Key[]>(),
        };
      }
      const chess = new Chess(enduranceBoardFen);
      const turnColor: Color = chess.turn() === "w" ? "white" : "black";
      const unlockedAndMyTurn =
        enduranceBoardUnlocked &&
        enduranceStatus === "running" &&
        turnColor === activeEndurancePuzzle.orientation;
      return {
        turnColor,
        inCheck: chess.inCheck(),
        dests: unlockedAndMyTurn ? toDests(chess) : new Map<Key, Key[]>(),
      };
    }
    if (!boardFen) {
      return {
        turnColor: "white" as Color,
        inCheck: false,
        dests: new Map<Key, Key[]>(),
      };
    }
    const chess = new Chess(boardFen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    const waitingForReply =
      status === "in_progress" && activePlyIndex % 2 === 1;
    return {
      turnColor,
      inCheck: chess.inCheck(),
      dests:
        status === "solved" || threatLabLocked || waitingForReply
          ? new Map<Key, Key[]>()
          : toDests(chess),
    };
  }, [
    activeEndurancePuzzle,
    activePlyIndex,
    boardFen,
    enduranceBoardFen,
    enduranceBoardUnlocked,
    enduranceStatus,
    labMode,
    status,
    threatLabLocked,
  ]);

  const autoShapes: DrawShape[] = useMemo(() => {
    if (labMode === "endurance") return [];
    if (!activeBoardItem) return [];
    const shapes: DrawShape[] = [];
    if (avdOverlayOn && boardVision) {
      shapes.push(...buildVisionAutoShapes(boardVision));
    }
    const currentTarget = activeSolutionSequence[activePlyIndex] ?? resolvedBest;
    if (status === "solved") {
      if (resolvedBest) {
        shapes.push({
          orig: resolvedBest.from,
          dest: resolvedBest.to,
          brush: "green",
        });
      }
      return shapes;
    }
    if (hintStep === 1 && currentTarget) {
      shapes.push({
        orig: currentTarget.from,
        brush: "yellow",
      });
      return shapes;
    }
    if (hintStep === 2 && currentTarget) {
      shapes.push({
        orig: currentTarget.from,
        dest: currentTarget.to,
        brush: "blue",
      });
      return shapes;
    }
    if (labMode === "threat-lab") {
      if (highlightedThreatSqs.length >= 2) {
        shapes.push({
          orig: highlightedThreatSqs[0],
          dest: highlightedThreatSqs[1],
          brush: "red",
        });
        shapes.push({
          orig: highlightedThreatSqs[1],
          brush: "yellow",
        });
      } else if (highlightedThreatSqs.length === 1) {
        shapes.push({ orig: highlightedThreatSqs[0], brush: "yellow" });
      }
      return shapes;
    }
    for (const sq of highlightedThreatSqs) {
      shapes.push({ orig: sq, brush: "yellow" });
    }
    if (status !== "in_progress" && activeBoardItem.playedUci.length >= 4) {
      shapes.push({
        orig: activeBoardItem.playedUci.slice(0, 2) as Key,
        dest: activeBoardItem.playedUci.slice(2, 4) as Key,
        brush: "red",
      });
    }
    return shapes;
  }, [
    activeBoardItem,
    activePlyIndex,
    activeSolutionSequence,
    avdOverlayOn,
    boardVision,
    highlightedThreatSqs,
    hintStep,
    labMode,
    resolvedBest,
    status,
  ]);

  const handleSelectRampSlot = useCallback(
    (slot: AdaptiveMotifSlot) => {
      if (!current || !slot.available || !slot.item) return;
      if (slot.slotNumber === 1) {
        setRampDrillOverride(null);
      } else {
        setRampDrillOverride({
          anchorId: current.id,
          slotNumber: slot.slotNumber,
          source: slot.source,
          item: slot.item,
        });
      }
      setHintStep(0);
      setThreatLabStep(1);
      setFirstInstinct(null);
      setHighlightedThreatSqs([]);
      const slotAlreadySolved =
        solvedRampKeys.includes(`${current.id}:slot:${slot.slotNumber}`) ||
        solvedRampKeys.includes(`${current.id}:${slot.item.id}`) ||
        (slot.source !== "transfer_bank" && slot.item.solved);
      if (slotAlreadySolved) {
        const best = resolveBestMove(slot.item);
        setInteraction({
          itemId: slot.item.id,
          boardFen: best ? best.afterFen : slot.item.fen,
          status: "solved",
          solutionLastMove: best ? [best.from, best.to] : undefined,
        });
      } else {
        setInteraction({
          itemId: slot.item.id,
          boardFen: slot.item.fen,
          status: "prompt",
          plyIndex: 0,
          solutionLastMove: undefined,
        });
      }
      setSyncToken((t) => t + 1);
    },
    [current, solvedRampKeys],
  );

  const handleMove = useCallback(
    (orig: Key, dest: Key) => {
      if (labMode === "endurance") {
        if (!activeEndurancePuzzle || !enduranceBoardUnlocked || enduranceStatus !== "running") return;
        const expected = activeEndurancePuzzle.steps[endurancePlyIdx];
        if (!expected || expected.side !== activeEndurancePuzzle.orientation) {
          return;
        }
        const uci = `${orig}${dest}`;
        if (expected.uci.startsWith(uci)) {
          const nextPly = endurancePlyIdx + 1;
          setEndurancePlyIdx(nextPly);
          setSyncToken((t) => t + 1);
          if (nextPly >= activeEndurancePuzzle.steps.length) {
            setEnduranceStatus("solved");
            const elapsed = Math.max(
              1,
              ENDURANCE_CLOCK_SECONDS - enduranceSecondsLeft,
            );
            const saved = recordEnduranceRun({
              id: `end-${Date.now()}`,
              puzzleId: activeEndurancePuzzle.id,
              moveNumber: activeEndurancePuzzle.moveNumber,
              isPostMove22: activeEndurancePuzzle.isPostMove22,
              totalPlies: activeEndurancePuzzle.totalPlies,
              pliesReached: nextPly,
              solved: true,
              timedOut: false,
              calculationCutoff: false,
              elapsedSec: elapsed,
              cctUnlockedSec: enduranceCctUnlockedSec,
              recordedAt: new Date().toISOString(),
            });
            setEnduranceRunsOverride(saved);
          }
          return;
        }
        setEnduranceStatus("wrong");
        const elapsed = Math.max(
          1,
          ENDURANCE_CLOCK_SECONDS - enduranceSecondsLeft,
        );
        const saved = recordEnduranceRun({
          id: `end-${Date.now()}`,
          puzzleId: activeEndurancePuzzle.id,
          moveNumber: activeEndurancePuzzle.moveNumber,
          isPostMove22: activeEndurancePuzzle.isPostMove22,
          totalPlies: activeEndurancePuzzle.totalPlies,
          pliesReached: endurancePlyIdx,
          solved: false,
          timedOut: false,
          calculationCutoff: detectCalculationCutoff({
            solved: false,
            pliesReached: endurancePlyIdx,
            timedOut: false,
          }),
          elapsedSec: elapsed,
          cctUnlockedSec: enduranceCctUnlockedSec,
          recordedAt: new Date().toISOString(),
        });
        setEnduranceRunsOverride(saved);
        setSyncToken((t) => t + 1);
        return;
      }

      if (!current || !activeBoardItem || threatLabLocked) return;
      if (status === "in_progress" && activePlyIndex % 2 === 1) return;
      const accepted = isAcceptedMistakeStepMove(
        activeBoardItem,
        activeSolutionSequence,
        activePlyIndex,
        orig,
        dest,
      );
      if (accepted) {
        const matchesPvStep =
          activeSolutionSequence.length > 1 &&
          activeSolutionSequence[activePlyIndex]?.uci === accepted.uci;
        if (matchesPvStep && activePlyIndex + 1 < activeSolutionSequence.length) {
          setActiveId(current.id);
          setInteraction({
            itemId: activeBoardItem.id,
            boardFen: accepted.afterFen,
            status: "in_progress",
            plyIndex: activePlyIndex + 1,
            solutionLastMove: [accepted.from, accepted.to],
          });
          setHintStep(0);
          setSyncToken((t) => t + 1);
          return;
        }
        if (labMode === "threat-lab" && firstInstinct) {
          const finalUci = `${orig}${dest}`;
          const finalSan = accepted.san || `${orig}${dest}`;
          const outcome = computeBlunderPrevented({
            firstInstinctUci: firstInstinct.uci,
            finalUci,
            playedBlunderUci: activeBoardItem.playedUci,
            acceptedUci: activeBoardItem.acceptedUci,
          });
          setLastComparison({
            itemId: activeBoardItem.id,
            firstInstinctSan: firstInstinct.san,
            finalSan,
            blunderPrevented: outcome.blunderPrevented,
          });
          recordThreatLabSession({
            itemId: activeBoardItem.id,
            firstInstinctUci: firstInstinct.uci,
            firstInstinctSan: firstInstinct.san,
            finalUci,
            finalSan,
            firstInstinctWasError: outcome.firstInstinctWasError,
            blunderPrevented: outcome.blunderPrevented,
            recordedAt: new Date().toISOString(),
          });
        }
        setActiveId(current.id);
        setInteraction({
          itemId: activeBoardItem.id,
          boardFen: accepted.afterFen,
          status: "solved",
          plyIndex: activePlyIndex + 1,
          solutionLastMove: [accepted.from, accepted.to],
        });
        setSolvedRampKeys((prev) => {
          const next = new Set(prev);
          next.add(`${current.id}:slot:${activeRampSlotNumber}`);
          next.add(`${current.id}:${activeBoardItem.id}`);
          return [...next];
        });
        const missKey = `${current.id}:${activeBoardItem.id}`;
        if (activeMotifKey && !penalizedMissKeys.includes(missKey)) {
          setMotifEloMapOverride(saveMotifEloUpdate(activeMotifKey, "success"));
        }
        setHintStep(0);
        setSyncToken((t) => t + 1);
        if (activeRampSource !== "transfer_bank") {
          markMistakeSolved(activeBoardItem.id);
          setRefreshTick((t) => t + 1);
        }
        return;
      }
      const missKey = `${current.id}:${activeBoardItem.id}`;
      if (activeMotifKey && !penalizedMissKeys.includes(missKey)) {
        setPenalizedMissKeys((prev) => [...prev, missKey]);
        setMotifEloMapOverride(saveMotifEloUpdate(activeMotifKey, "retry"));
      }
      setInteraction({
        itemId: activeBoardItem.id,
        boardFen: boardFen ?? activeBoardItem.fen,
        status: "miss",
        plyIndex: activePlyIndex,
        solutionLastMove: undefined,
      });
      setSyncToken((t) => t + 1);
    },
    [
      activeBoardItem,
      activeMotifKey,
      activePlyIndex,
      activeRampSlotNumber,
      activeRampSource,
      activeSolutionSequence,
      boardFen,
      current,
      firstInstinct,
      labMode,
      penalizedMissKeys,
      activeEndurancePuzzle,
      enduranceBoardUnlocked,
      enduranceCctUnlockedSec,
      endurancePlyIdx,
      enduranceSecondsLeft,
      enduranceStatus,
      status,
      threatLabLocked,
    ],
  );

  const revealSolution = useCallback(() => {
    if (!current || !activeBoardItem) return;
    setActiveId(current.id);
    const terminalMove =
      activeSolutionSequence[activeSolutionSequence.length - 1] ?? resolvedBest;
    setInteraction({
      itemId: activeBoardItem.id,
      boardFen: terminalMove ? terminalMove.afterFen : activeBoardItem.fen,
      status: "solved",
      plyIndex: activeSolutionSequence.length,
      solutionLastMove: terminalMove
        ? [terminalMove.from, terminalMove.to]
        : undefined,
    });
    setSolvedRampKeys((prev) => {
      const next = new Set(prev);
      next.add(`${current.id}:slot:${activeRampSlotNumber}`);
      next.add(`${current.id}:${activeBoardItem.id}`);
      return [...next];
    });
    setHintStep(0);
    setSyncToken((t) => t + 1);
    if (activeRampSource !== "transfer_bank") {
      markMistakeSolved(activeBoardItem.id);
      setRefreshTick((t) => t + 1);
    }
  }, [
    activeBoardItem,
    activeRampSlotNumber,
    activeRampSource,
    activeSolutionSequence,
    current,
    resolvedBest,
  ]);

  const handleRequestHint = useCallback(() => {
    setHintStep((prev) => (prev === 0 ? 1 : 2));
    setSyncToken((t) => t + 1);
  }, []);

  function jumpToNextUnsolved() {
    if (!current || taggedItems.length === 0) return;
    const idx = taggedItems.findIndex((m) => m.id === current.id);
    const next =
      taggedItems.find((m, i) => i > idx && !m.solved) ??
      taggedItems.find((m) => !m.solved && m.id !== current.id) ??
      taggedItems[(idx + 1) % taggedItems.length];
    if (next) {
      selectItem(next);
      setQueueTab("due");
      setPage(1);
    }
  }

  const currentIdx = current
    ? taggedItems.findIndex((m) => m.id === current.id)
    : -1;
  const activeBoardForLeaf = activeBoardItem ?? current;
  const queueLeafLabel =
    !isDnaMatrix && labMode === "quick" && activeBoardForLeaf
      ? `${activeBoardForLeaf.eco} · ${formatFigurineSan(activeBoardForLeaf.playedSan)}`
      : undefined;
  const breadcrumbSegments = useMemo(
    () =>
      resolveNavBreadcrumb(
        "mistakes",
        pathname,
        searchParams.toString(),
        queueLeafLabel,
      ),
    [pathname, queueLeafLabel, searchParams],
  );

  function jumpToPrevItem() {
    if (!current || taggedItems.length === 0) return;
    const idx = taggedItems.findIndex((m) => m.id === current.id);
    const prev = taggedItems[(idx - 1 + taggedItems.length) % taggedItems.length];
    if (prev) selectItem(prev);
  }

  return (
    <AppShell
      section="mistakes"
      breadcrumb="Mistakes"
      breadcrumbSegments={breadcrumbSegments}
      surface="dark"
    >
      <main
        data-testid="mistakes-workspace"
        data-layout={activeLayout}
        className={`mx-auto max-w-7xl space-y-4 px-2 py-2 sm:px-6 lg:px-8 xl:space-y-2.5 xl:py-2 ${
          activeLayout === "queue" ? "xl:max-w-[1760px]" : "xl:max-w-[1560px]"
        }`}
      >
        {!isOnline && (
          <div className="rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-4 py-3 text-xs text-[#E2E8F0]">
            <p className="font-bold text-[#FBBF24]">Offline Tournament Mode Active</p>
            <p className="mt-0.5 text-[#CBD5E1]">
              <strong className="text-[#F8FAFC]">Available Offline:</strong> Cached Mistake Queue, Opening Drills, OTB SAN/PGN recording, and local engine analysis.{" "}
              <strong className="text-[#F8FAFC]">Requires Network:</strong> Fresh Lichess sync and new cloud study imports.
            </p>
          </div>
        )}

        {activeLayout === "matrix" ? (
          <BlunderDnaMatrixView
            items={allItems}
            classificationsById={classificationsById}
            onBackToQueue={() =>
              navigateMistakesMode({ view: null, mode: "quick" })
            }
            onOpenDeficitProfile={() => setDeficitOpen(true)}
            deficitCount={allItems.length}
            onDrillSlice={({ family, severityTier }) => {
              setQueueTab("due");
              setPage(1);
              navigateMistakesMode({
                view: null,
                mode: "quick",
                family: family ?? null,
                severityTier: severityTier ?? null,
              });
            }}
          />
        ) : activeLayout === "endurance" ? (
          <div
            data-testid="endurance-shell"
            className="mx-auto max-w-[1320px] space-y-2.5 pb-4 xl:flex xl:h-[calc(100dvh-116px)] xl:flex-col xl:overflow-hidden xl:pb-0"
          >
            {!activeEndurancePuzzle ? (
              <VyuhamCard className="p-6 text-center">
                <p className="text-sm font-bold text-[#F8FAFC]">
                  Loading Endurance 90s Set…
                </p>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Prioritizing multi-ply (≥4 plies) positions from your games &amp; studies, then backfilling from the engine-verified Lichess CC0 Transfer Bank.
                </p>
              </VyuhamCard>
            ) : (
            <>
            <div
              data-testid="endurance-top-bar"
              className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#334155] bg-[#1E293B] px-3.5 py-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#F59E0B]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                  Endurance 90s
                </span>
                <span className="font-mono text-[11px] font-semibold tabular-nums text-[#CBD5E1]">
                  Puzzle {(enduranceIdx % endurancePuzzles.length) + 1} /{" "}
                  {endurancePuzzles.length}
                </span>
              </div>

              <div
                data-testid="endurance-clock-pill"
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 font-mono text-sm font-black tabular-nums ${
                  enduranceStatus === "solved"
                    ? "border-emerald-500/50 bg-emerald-950/50 text-emerald-300"
                    : enduranceStatus === "timeout"
                      ? "border-rose-500/60 bg-rose-950/60 text-rose-300"
                      : enduranceSecondsLeft < 15
                        ? "animate-pulse border-rose-500/60 bg-rose-950/60 text-rose-300"
                        : "border-[#F59E0B]/50 bg-[#0F172A] text-[#FBBF24]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    enduranceStatus === "solved"
                      ? "bg-emerald-400"
                      : enduranceStatus === "timeout" ||
                          (enduranceStatus === "running" && enduranceSecondsLeft < 15)
                        ? "bg-rose-400"
                        : "bg-[#F59E0B]"
                  }`}
                />
                <span>{formatCountdownClock(enduranceSecondsLeft)}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => resetEndurancePuzzle()}
                  className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                >
                  Reset 90s
                </button>
                <button
                  type="button"
                  data-testid="endurance-next-btn"
                  onClick={() =>
                    resetEndurancePuzzle(
                      (enduranceIdx + 1) % endurancePuzzles.length,
                    )
                  }
                  className="rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[11px] font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                >
                  Next Puzzle →
                </button>
                <button
                  type="button"
                  data-testid="endurance-back-to-queue-btn"
                  onClick={() =>
                    navigateMistakesMode({ mode: "quick", view: null })
                  }
                  className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] transition-colors hover:border-[#475569]"
                >
                  ← Back to Queue
                </button>
              </div>
            </div>

            <div className="grid min-h-0 flex-1 items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(360px,430px)] xl:items-stretch">
              <VyuhamCard className="flex min-h-0 min-w-0 flex-col p-1.5 sm:p-2.5">
                <BoardStage breakpoint="xl">
                  <BoardContainer
                    chromeOffset="14.5rem"
                    fitBreakpoint="xl"
                    testId="mistakes-board-wrap"
                  >
                    <ChessgroundBoard
                      key={`endurance:${activeEndurancePuzzle.id}`}
                      fen={enduranceBoardFen}
                      orientation={activeEndurancePuzzle.orientation}
                      turnColor={derived.turnColor}
                      dests={derived.dests}
                      lastMove={enduranceLastMove}
                      inCheck={derived.inCheck}
                      theme={theme}
                      autoShapes={autoShapes}
                      syncToken={syncToken}
                      onMove={handleMove}
                    />
                  </BoardContainer>
                </BoardStage>
              </VyuhamCard>

              <div className="min-w-0 overflow-visible xl:overflow-y-auto">
                <DeepCalculationEnduranceCard
                  puzzle={activeEndurancePuzzle}
                  puzzleIndex={enduranceIdx % endurancePuzzles.length}
                  totalPuzzles={endurancePuzzles.length}
                  plyIndex={endurancePlyIdx}
                  secondsLeft={enduranceSecondsLeft}
                  status={enduranceStatus}
                  selectedChecks={enduranceCctChecks}
                  selectedCaptures={enduranceCctCaptures}
                  threatScanned={enduranceThreatScanned}
                  cctEval={enduranceCctEval}
                  metrics={enduranceMetrics}
                  manualUnlocked={enduranceManualUnlock}
                  hideClock
                  onManualUnlock={() => setEnduranceManualUnlock(true)}
                  onToggleCheck={(san) => {
                    const removing = enduranceCctChecks.includes(san);
                    const nextChecks = removing
                      ? enduranceCctChecks.filter((x) => x !== san)
                      : [...enduranceCctChecks, san];
                    const isSharedCapture =
                      activeEndurancePuzzle.cct.checks.includes(san) &&
                      activeEndurancePuzzle.cct.captures.includes(san);
                    const nextCaptures = isSharedCapture
                      ? removing
                        ? enduranceCctCaptures.filter((x) => x !== san)
                        : enduranceCctCaptures.includes(san)
                          ? enduranceCctCaptures
                          : [...enduranceCctCaptures, san]
                      : enduranceCctCaptures;
                    setEnduranceCctChecks(nextChecks);
                    if (isSharedCapture) {
                      setEnduranceCctCaptures(nextCaptures);
                    }
                    if (
                      enduranceCctUnlockedSec === null &&
                      evaluateCctSelection(
                        activeEndurancePuzzle.cct,
                        nextChecks,
                        nextCaptures,
                        enduranceThreatScanned,
                      ).unlocked
                    ) {
                      setEnduranceCctUnlockedSec(
                        ENDURANCE_CLOCK_SECONDS - enduranceSecondsLeft,
                      );
                    }
                  }}
                  onToggleCapture={(san) => {
                    const removing = enduranceCctCaptures.includes(san);
                    const nextCaptures = removing
                      ? enduranceCctCaptures.filter((x) => x !== san)
                      : [...enduranceCctCaptures, san];
                    const isSharedCheck =
                      activeEndurancePuzzle.cct.captures.includes(san) &&
                      activeEndurancePuzzle.cct.checks.includes(san);
                    const nextChecks = isSharedCheck
                      ? removing
                        ? enduranceCctChecks.filter((x) => x !== san)
                        : enduranceCctChecks.includes(san)
                          ? enduranceCctChecks
                          : [...enduranceCctChecks, san]
                      : enduranceCctChecks;
                    setEnduranceCctCaptures(nextCaptures);
                    if (isSharedCheck) {
                      setEnduranceCctChecks(nextChecks);
                    }
                    if (
                      enduranceCctUnlockedSec === null &&
                      evaluateCctSelection(
                        activeEndurancePuzzle.cct,
                        nextChecks,
                        nextCaptures,
                        enduranceThreatScanned,
                      ).unlocked
                    ) {
                      setEnduranceCctUnlockedSec(
                        ENDURANCE_CLOCK_SECONDS - enduranceSecondsLeft,
                      );
                    }
                  }}
                  onToggleThreatScanned={() => {
                    const next = !enduranceThreatScanned;
                    setEnduranceThreatScanned(next);
                    if (
                      enduranceCctUnlockedSec === null &&
                      evaluateCctSelection(
                        activeEndurancePuzzle.cct,
                        enduranceCctChecks,
                        enduranceCctCaptures,
                        next,
                      ).unlocked
                    ) {
                      setEnduranceCctUnlockedSec(
                        ENDURANCE_CLOCK_SECONDS - enduranceSecondsLeft,
                      );
                    }
                  }}
                  onRetry={() => resetEndurancePuzzle()}
                  onNext={() =>
                    resetEndurancePuzzle(
                      (enduranceIdx + 1) % endurancePuzzles.length,
                    )
                  }
                />
              </div>
            </div>
            </>
            )}
          </div>
        ) : !current && (!isClient || (hydrating && allItems.length === 0)) ? (
          <div
            data-testid="mistakes-loading-skeleton"
            className="grid items-start gap-4 lg:grid-cols-12 xl:h-[calc(100dvh-112px)] xl:items-stretch xl:overflow-hidden"
            aria-busy="true"
          >
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-5 lg:col-span-5 xl:h-full">
              <div className="aspect-square w-full max-w-[460px] animate-pulse rounded-2xl bg-[#0F172A]/75" />
            </div>
            <div className="space-y-3 rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-5 lg:col-span-4 xl:h-full">
              <div className="h-6 w-1/2 animate-pulse rounded-lg bg-[#0F172A]/80" />
              <div className="h-28 animate-pulse rounded-xl bg-[#0F172A]/65" />
              <div className="h-20 animate-pulse rounded-xl bg-[#0F172A]/60" />
            </div>
            <div className="space-y-2.5 rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-4 lg:col-span-3 xl:h-full">
              <div className="h-9 animate-pulse rounded-xl bg-[#0F172A]/80" />
              {[0, 1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="h-14 animate-pulse rounded-xl border border-[#334155]/50 bg-[#0F172A]/60"
                />
              ))}
            </div>
          </div>
        ) : !current ? (
          <VyuhamCard className="px-6 py-14 text-center">
            <h1 className="text-lg font-bold text-[#F8FAFC]">
              {allItems.length > 0 && hasDrillSlice
                ? "No mistakes match this Blunder DNA slice"
                : allItems.length > 0 && sourceFilter !== "all"
                  ? `No ${sourceFilter === "online" ? "online game" : "study"} mistakes queued`
                  : allItems.length > 0 && cognitiveTag
                    ? `No mistakes tagged ${formatMistakeTag(cognitiveTag)}`
                    : allItems.length > 0 && queueTab === "solved"
                      ? "No solved mistakes in this queue yet"
                      : "No mistakes queued yet"}
            </h1>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94A3B8]">
              {allItems.length > 0
                ? "Adjust the selected category, Blunder DNA slice, or cognitive tag, or switch queue tabs to find another mistake."
                : "Sync your Lichess account in the top bar or import an annotated Study to turn blunders and inaccuracies into interactive board puzzles."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {allItems.length > 0 &&
                (sourceFilter !== "all" || cognitiveTag || hasDrillSlice) && (
                  <SlateButton
                    onClick={() => {
                      setSourceFilter("all");
                      setFamilyFilter(null);
                      setSeverityTierFilter(null);
                      setHopeFilter(null);
                      setSideFilter(null);
                      setCognitiveTag(null);
                      setQueueTab("due");
                      setPage(1);
                      navigateMistakesMode({
                        mode: "quick",
                        view: null,
                        family: null,
                        severityTier: null,
                      });
                    }}
                  >
                    Clear Filters
                  </SlateButton>
                )}
              {allItems.length > 0 && queueTab !== "due" && (
                <SlateButton
                  onClick={() => {
                    setQueueTab("due");
                    setPage(1);
                  }}
                >
                  Show Due ({dueItems.length})
                </SlateButton>
              )}
              <button
                id="empty-open-batch-extract-btn"
                type="button"
                onClick={() => setBatchOpen(true)}
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-4 py-2 text-xs font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25"
              >
                Scan PGNs (WASM)
              </button>
              <Link
                href="/studies"
                className="inline-flex min-h-[40px] items-center rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
              >
                Import Study →
              </Link>
              <button
                type="button"
                onClick={() => navigateMistakesMode({ mode: "endurance", view: null })}
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[#334155] bg-[#0F172A] px-4 py-2 text-xs font-bold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
              >
                Try Endurance 90s →
              </button>
            </div>
          </VyuhamCard>
        ) : (
          <>
            {(activeLayout === "focus" || activeLayout === "adaptive") && (
              <div
                data-testid={
                  activeLayout === "adaptive"
                    ? "adaptive-queue-strip"
                    : "focus-queue-strip"
                }
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] px-3.5 py-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#F59E0B]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                    {activeLayout === "adaptive"
                      ? "Adaptive Drills · 1:3 Motif Ramp"
                      : "Threat Lab · 6-Step Anti-Hope Loop"}
                  </span>
                  {current && (
                    <span className="font-mono text-[11px] tabular-nums text-[#CBD5E1]">
                      Item {currentIdx >= 0 ? currentIdx + 1 : 1} of {Math.max(taggedItems.length, 1)}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {current && (
                    <>
                      <button
                        type="button"
                        onClick={jumpToPrevItem}
                        className="rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                      >
                        ← Prev
                      </button>
                      <button
                        type="button"
                        onClick={jumpToNextUnsolved}
                        className="rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                      >
                        Next Unsolved →
                      </button>
                    </>
                  )}
                  {current && (
                    <button
                      type="button"
                      data-testid="focus-queue-drawer-btn"
                      onClick={() => setFocusQueueDrawerOpen((v) => !v)}
                      aria-expanded={focusQueueDrawerOpen}
                      className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 py-1 text-[11px] font-bold tabular-nums text-[#FBBF24] hover:bg-[#F59E0B]/20"
                    >
                      Queue Drawer ({items.length})
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="focus-back-to-queue-btn"
                    onClick={() => navigateMistakesMode({ mode: "quick", view: null })}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#475569]"
                  >
                    ← Back to Queue
                  </button>
                </div>
              </div>
            )}

            <div
              className={
                activeLayout === "focus" || activeLayout === "adaptive"
                  ? "grid min-h-0 items-start gap-4 lg:grid-cols-12 xl:h-[calc(100dvh-164px)] xl:grid-cols-[minmax(480px,1.15fr)_minmax(380px,1fr)] xl:items-stretch xl:overflow-hidden"
                  : `grid min-h-0 items-start gap-4 lg:grid-cols-12 xl:grid-cols-[minmax(440px,1.25fr)_minmax(300px,0.95fr)_336px] xl:items-stretch xl:gap-4 xl:overflow-hidden ${
                      !isOnline
                        ? "xl:h-[calc(100dvh-180px)]"
                        : "xl:h-[calc(100dvh-116px)]"
                    }`
              }
            >
              {/* Column 1: Board & Action Controls */}
              <div
                className={
                  activeLayout === "focus" || activeLayout === "adaptive"
                    ? "min-w-0 lg:col-span-6 xl:col-span-1 xl:h-full xl:min-h-0 xl:overflow-hidden"
                    : "min-w-0 lg:col-span-4 xl:col-span-1 xl:h-full xl:min-h-0 xl:overflow-hidden"
                }
              >
                <VyuhamCard className="flex h-full min-h-0 flex-col p-1.5 sm:p-2.5">
                  <BoardStage breakpoint="xl">
                    <BoardContainer
                      chromeOffset="14.5rem"
                      fitBreakpoint="xl"
                      testId="mistakes-board-wrap"
                    >
                      <div className="relative h-full w-full">
                        <ChessgroundBoard
                          fen={boardFen ?? (activeBoardItem ?? current)!.fen}
                          orientation={(activeBoardItem ?? current)!.sideToMove}
                          turnColor={derived.turnColor}
                          dests={derived.dests}
                          lastMove={solutionLastMove}
                          inCheck={derived.inCheck}
                          theme={theme}
                          autoShapes={autoShapes}
                          syncToken={syncToken}
                          onMove={handleMove}
                        />
                        {avdOverlayOn && boardVision && current && (
                          <AttackersDefendersOverlay
                            vision={boardVision}
                            orientation={(activeBoardItem ?? current).sideToMove}
                          />
                        )}
                      </div>
                    </BoardContainer>
                  </BoardStage>

                {/* Attackers vs. Defenders Board Vision Toggle + Vision Lab Link */}
                <BoardContainer
                  asTrack
                  chromeOffset="14.5rem"
                  className="mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-1.5">
                    <button
                      id="avd-overlay-toggle"
                      type="button"
                      aria-pressed={avdOverlayOn}
                      onClick={() => setAvdOverlayOn((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                        avdOverlayOn
                          ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                          : "border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#475569]"
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
                      <span>Attackers vs. Defenders</span>
                    </button>
                    <Link
                      href="/learn/vision"
                      data-testid="mistakes-vision-lab-cta"
                      title="Train Loose-Piece Sweep & 30s Coordinate Sprint"
                      className="inline-flex items-center whitespace-nowrap rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2 py-1 text-[10px] font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
                    >
                      Vision Lab →
                    </Link>
                  </div>
                  {avdOverlayOn && (
                    <div className="flex items-center gap-1.5 text-[9px] font-semibold">
                      <span className="rounded bg-[#F59E0B] px-1 py-px text-[#0F172A]">0D</span>
                      <span className="rounded bg-rose-600 px-1 py-px text-white">PIN</span>
                      <span className="rounded bg-indigo-600 px-1 py-px text-white">OVL</span>
                    </div>
                  )}
                </BoardContainer>

                {/* Board Action Buttons */}
                {status === "solved" ? (
                  <BoardContainer
                    asTrack
                    chromeOffset="14.5rem"
                    className="mt-1.5 grid shrink-0 grid-cols-2 gap-2"
                  >
                    <GoldButton
                      data-testid="board-next-unsolved-btn"
                      onClick={jumpToNextUnsolved}
                    >
                      Next Unsolved →
                    </GoldButton>
                    <SlateButton
                      onClick={() => {
                        const target = activeBoardItem ?? current;
                        setInteraction({
                          itemId: target.id,
                          boardFen: target.fen,
                          status: "prompt",
                          plyIndex: 0,
                          solutionLastMove: undefined,
                        });
                        setHintStep(0);
                        setThreatLabStep(1);
                        setFirstInstinct(null);
                        setHighlightedThreatSqs([]);
                        setSyncToken((t) => t + 1);
                      }}
                    >
                      Retry Position
                    </SlateButton>
                  </BoardContainer>
                ) : (
                  <BoardContainer
                    asTrack
                    chromeOffset="14.5rem"
                    className="mt-1.5 grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-3"
                  >
                    <GoldButton onClick={revealSolution}>
                      Show Solution
                    </GoldButton>
                    <SlateButton
                      disabled={hintStep >= 2}
                      onClick={handleRequestHint}
                    >
                      {hintStep === 1 ? "Hint (2/2)" : "Request Hint"}
                    </SlateButton>
                    <SlateButton
                      className="col-span-2 sm:col-span-1"
                      onClick={() => {
                        const target = activeBoardItem ?? current;
                        setInteraction({
                          itemId: target.id,
                          boardFen: target.fen,
                          status: "prompt",
                          plyIndex: 0,
                          solutionLastMove: undefined,
                        });
                        setHintStep(0);
                        setThreatLabStep(1);
                        setFirstInstinct(null);
                        setHighlightedThreatSqs([]);
                        setSyncToken((t) => t + 1);
                      }}
                    >
                      Retry Position
                    </SlateButton>
                  </BoardContainer>
                )}
              </VyuhamCard>
            </div>

            {/* Column 2: Active Error + Socratic Diagnosis + Mode Controls (Queue) or Dedicated Adaptive / Threat Lab */}
            <div
              data-testid="mistakes-center-rail"
              className={
                activeLayout === "focus" || activeLayout === "adaptive"
                  ? "min-w-0 space-y-3 lg:col-span-6 xl:col-span-1 xl:h-full xl:min-h-0 xl:overflow-y-auto xl:pr-0.5"
                  : "min-w-0 space-y-2.5 lg:col-span-4 xl:col-span-1 xl:h-full xl:min-h-0 xl:overflow-y-auto xl:pr-0.5"
              }
            >
              {/* Dedicated 1:3 Adaptive Motif Progress card (Adaptive Drills view only) */}
              {activeLayout === "adaptive" && motifRamp && (
                <AdaptiveMotifProgressCard
                  plan={motifRamp}
                  activeSlotNumber={activeRampSlotNumber}
                  solvedSlotNumbers={solvedRampSlotNumbers}
                  onSelectSlot={handleSelectRampSlot}
                />
              )}

              {/* Compact 1-line mistake summary header in Adaptive Drills (replaces duplicate full Active Error + Socratic Diagnosis cards) */}
              {current && activeLayout === "adaptive" && (() => {
                const item = activeBoardItem ?? current;
                const familyOrCause =
                  activeClassification?.familyLabel ??
                  item.cognitiveCause ??
                  (item.tacticalMotif === "opening_deviation"
                    ? "Opening Deviation"
                    : item.tacticalMotif);
                const summaryParts = [
                  formatFigurineSan(item.playedSan),
                  ...(item.evalBeforeAfter ? [item.evalBeforeAfter] : []),
                  ...(familyOrCause ? [familyOrCause] : []),
                ];
                return (
                  <div className="space-y-1.5">
                    <div
                      data-testid="adaptive-mistake-summary-header"
                      className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 text-xs"
                    >
                      <span
                        title={summaryParts.join(" · ")}
                        className="min-w-0 truncate font-mono font-semibold text-[#F8FAFC]"
                      >
                        {summaryParts.join(" · ")}
                      </span>
                      <Link
                        href="/mistakes?view=dna"
                        data-testid="mistakes-view-in-dna-link"
                        className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-[#FBBF24] hover:underline"
                      >
                        View in DNA →
                      </Link>
                    </div>
                    {(status === "solved" || status === "in_progress" || status === "miss" || hintStep > 0) && (
                      <p
                        role="status"
                        aria-live="polite"
                        data-testid="adaptive-drill-feedback"
                        className={`truncate rounded-lg border px-3 py-1.5 text-[11px] font-medium ${
                          status === "solved"
                            ? "border-emerald-500/40 bg-emerald-950/35 text-emerald-200"
                            : status === "in_progress"
                              ? "border-sky-500/40 bg-sky-950/30 text-sky-200"
                              : status === "miss"
                                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                                : "border-[#F59E0B]/40 bg-amber-950/25 text-[#FBBF24]"
                        }`}
                      >
                        {status === "solved"
                          ? `✓ Solved — Best Move: ${formatFigurineSan(resolvedBest ? resolvedBest.san : item.bestSan)}`
                          : status === "in_progress"
                            ? `Ply ${activePlyIndex}/${activeSolutionSequence.length} — ${activePlyIndex % 2 === 1 ? "opponent replying…" : "find the next forcing move!"}`
                            : hintStep === 1
                              ? (() => {
                                  const tgt = activeSolutionSequence[activePlyIndex] ?? resolvedBest;
                                  return tgt
                                    ? `Hint 1/2: Look closely at your piece on ${tgt.from.toUpperCase()}.`
                                    : `Hint 1/2: Look for a stronger move than ${formatFigurineSan(item.playedSan)}.`;
                                })()
                              : hintStep === 2
                                ? (() => {
                                    const tgt = activeSolutionSequence[activePlyIndex] ?? resolvedBest;
                                    return tgt
                                      ? `Hint 2/2: ${tgt.from} → ${tgt.to} (${formatFigurineSan(tgt.san)})`
                                      : `Hint 2/2: Avoid ${formatFigurineSan(item.playedSan)} and click Show Solution.`;
                                  })()
                                : `Not the strongest reply — avoid ${formatFigurineSan(item.playedSan)} and try again.`}
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* Compact Inspect Source Blunder toggle in Threat Lab Focus mode */}
              {current && activeLayout === "focus" && (
                <button
                  type="button"
                  data-testid="threat-lab-inspect-source-btn"
                  aria-expanded={inspectSourceBlunder}
                  onClick={() => setInspectSourceBlunder((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 text-left text-xs transition-colors hover:border-[#F59E0B]/50"
                >
                  <span className="truncate font-semibold text-[#CBD5E1]">
                    <span className="font-mono text-[#FBBF24]">
                      {(activeBoardItem ?? current).eco}
                    </span>{" "}
                    ·{" "}
                    <span className="font-mono text-[#F8FAFC]">
                      {formatFigurineSan((activeBoardItem ?? current).playedSan)}
                    </span>{" "}
                    ·{" "}
                    <span className="text-[#94A3B8]">
                      {(activeBoardItem ?? current).opening}
                    </span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-[11px] font-bold text-[#FBBF24]">
                    {inspectSourceBlunder
                      ? "Hide Source Blunder ▾"
                      : "Inspect Source Blunder ▸"}
                  </span>
                </button>
              )}

              {/* Active Error Summary Card (Queue mode, or collapsible in Threat Lab Focus mode) */}
              {current && (activeLayout === "queue" || (activeLayout === "focus" && inspectSourceBlunder)) && (
              <>
              <VyuhamCard className="p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#F8FAFC]">
                    Active Error
                  </h2>
                  <StatusPill
                    tone={
                      activeRampSource === "transfer_bank"
                        ? "slate"
                        : activeRampSource === "related"
                          ? "gold"
                          : formatSourceBadge(activeBoardItem ?? current).tone
                    }
                  >
                    {activeRampSource === "transfer_bank"
                      ? "Transfer Bank"
                      : activeRampSource === "related"
                        ? "Related · Your queue"
                        : formatSourceBadge(activeBoardItem ?? current).label}
                  </StatusPill>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/85 px-2.5 py-1 text-xs">
                  <span className="font-mono text-sm font-bold text-[#F8FAFC]">
                    {formatFigurineSan((activeBoardItem ?? current).playedSan)}
                  </span>
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold capitalize text-[#F87171]">
                    {(activeBoardItem ?? current).tacticalMotif === "opening_deviation"
                      ? "Opening Deviation"
                      : (activeBoardItem ?? current).severity}
                  </span>
                  {isPendingEngineVerificationDeviation(activeBoardItem ?? current) && (
                    <span
                      data-testid="pending-engine-check-badge"
                      className="rounded-full border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300"
                    >
                      Pending Engine Check
                    </span>
                  )}
                  {(activeBoardItem ?? current).cognitiveCause && (() => {
                    const cause = (activeBoardItem ?? current).cognitiveCause!;
                    const meta = isCognitiveFailureTag(cause)
                      ? COGNITIVE_FAILURE_TAG_META[cause]
                      : null;
                    return (
                      <span
                        title={meta?.shortHint}
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          meta
                            ? meta.badgeClass
                            : "border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FBBF24]"
                        }`}
                      >
                        {cause}
                      </span>
                    );
                  })()}
                  {(activeBoardItem ?? current).evalBeforeAfter && (
                    <span className="font-mono text-[11px] text-[#94A3B8]">
                      ({(activeBoardItem ?? current).evalBeforeAfter})
                    </span>
                  )}
                </div>

                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                  <span className="truncate font-semibold text-[#FBBF24]">
                    {(activeBoardItem ?? current).eco} · {(activeBoardItem ?? current).opening}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="truncate">
                      {(activeBoardItem ?? current).sourceGame}
                    </span>
                    {!activeClassification && (
                      <Link
                        href="/mistakes?view=dna"
                        data-testid="mistakes-view-in-dna-link"
                        className="shrink-0 whitespace-nowrap text-[10px] font-semibold text-[#FBBF24] hover:underline"
                      >
                        View in DNA →
                      </Link>
                    )}
                  </span>
                </div>

                {activeClassification && (
                  <div className="mt-1.5 space-y-1 border-t border-[#334155]/80 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span
                        data-testid="active-mistake-family"
                        className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 font-semibold text-[#FBBF24]"
                      >
                        {activeClassification.familyLabel}
                      </span>
                      <span
                        data-testid="active-mistake-severity"
                        className={`rounded-full border px-2 py-0.5 font-semibold ${SEVERITY_TIER_META[activeClassification.severityTier].badgeClass}`}
                      >
                        {SEVERITY_TIER_META[activeClassification.severityTier].label}
                      </span>
                      {activeClassification.hopeChessSubtype && (
                        <span className="rounded-full border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 font-semibold text-orange-300">
                          {HOPE_CHESS_LABELS[activeClassification.hopeChessSubtype]}
                        </span>
                      )}
                      <Link
                        href="/mistakes?view=dna"
                        data-testid="mistakes-view-in-dna-link"
                        className="ml-auto shrink-0 whitespace-nowrap font-semibold text-[#FBBF24] hover:underline"
                      >
                        View in DNA →
                      </Link>
                    </div>
                    <p
                      data-testid="active-mistake-microfix"
                      className="text-[11px] leading-snug text-[#CBD5E1]"
                    >
                      <span className="font-semibold text-[#FBBF24]">
                        Micro-Fix:{" "}
                      </span>
                      {activeClassification.microFix}
                    </p>
                  </div>
                )}
              </VyuhamCard>

              {/* Socratic Diagnosis ("Why It Failed") — zero spoilers before solved/Hint 2 */}
              <div
                role="status"
                aria-live="polite"
                data-testid="socratic-diagnosis-card"
                className={`rounded-2xl border p-2.5 text-xs leading-snug ${
                  status === "solved"
                    ? "border-emerald-500/40 bg-emerald-950/35 text-emerald-100"
                    : "border-[#F59E0B]/40 bg-amber-950/25 text-[#E2E8F0]"
                }`}
              >
                <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                  {status === "solved"
                    ? `✓ Resolved — Best Move: ${formatFigurineSan(resolvedBest ? resolvedBest.san : (activeBoardItem ?? current).bestSan)}`
                    : "Socratic Diagnosis · Why It Failed"}
                </p>
                {status === "solved" ? (
                  <p className="whitespace-pre-line text-[#E2E8F0]">
                    {(activeBoardItem ?? current).coachExplanation}
                  </p>
                ) : hintStep === 1 ? (
                  <p>
                    {resolvedBest
                      ? `Hint 1/2: Look closely at your piece on ${resolvedBest.from.toUpperCase()} — find its strongest move instead of ${formatFigurineSan((activeBoardItem ?? current).playedSan)}. Click Hint again to reveal the target square.`
                      : `Hint 1/2: Look for a stronger tactical resource than ${formatFigurineSan((activeBoardItem ?? current).playedSan)}.`}
                  </p>
                ) : hintStep === 2 ? (
                  <p>
                    {resolvedBest ? (
                      <>
                        Hint 2/2: Follow the blue arrow from{" "}
                        <span className="font-mono font-bold text-[#FBBF24]">
                          {resolvedBest.from}
                        </span>{" "}
                        to{" "}
                        <span className="font-mono font-bold text-[#FBBF24]">
                          {resolvedBest.to}
                        </span>{" "}
                        (
                        <span className="font-mono font-bold text-[#FBBF24]">
                          {formatFigurineSan(resolvedBest.san)}
                        </span>
                        ) instead of {formatFigurineSan((activeBoardItem ?? current).playedSan)}.
                      </>
                    ) : (
                      `Hint 2/2: Avoid ${formatFigurineSan((activeBoardItem ?? current).playedSan)} and click Show Solution to inspect the answer.`
                    )}
                  </p>
                ) : status === "in_progress" ? (
                  <p>
                    Good move! Continuing the {activeSolutionSequence.length}-ply forcing line (ply{" "}
                    <span className="font-mono font-bold text-[#FBBF24]">
                      {activePlyIndex}/{activeSolutionSequence.length}
                    </span>
                    ) — {activePlyIndex % 2 === 1 ? "opponent replying…" : "play your next move!"}
                  </p>
                ) : status === "miss" ? (
                  <p>
                    Not the strongest reply — avoid the red arrow (
                    {formatFigurineSan((activeBoardItem ?? current).playedSan)}) and try again, or
                    request a hint.
                  </p>
                ) : (
                  <p>
                    {formatMistakeDiagnosis({
                      sideToMove: (activeBoardItem ?? current).sideToMove,
                      playedMove: formatFigurineSan((activeBoardItem ?? current).playedSan),
                      playedUci: (activeBoardItem ?? current).playedUci,
                      fen: (activeBoardItem ?? current).fen,
                      evalTransition: (activeBoardItem ?? current).evalBeforeAfter,
                      motif: (activeBoardItem ?? current).tacticalMotif,
                      cognitiveCause: (activeBoardItem ?? current).cognitiveCause,
                      severity: (activeBoardItem ?? current).severity,
                      family: activeClassification?.mistakeFamily,
                    })}
                  </p>
                )}

                {status === "solved" &&
                  (activeBoardItem ?? current).topLinesSan &&
                  (activeBoardItem ?? current).topLinesSan!.length > 0 && (
                    <div
                      data-testid="mistake-top-lines"
                      className="mt-2 rounded-xl border border-[#334155] bg-[#0F172A]/75 px-2.5 py-1.5 text-[11px] text-[#CBD5E1]"
                    >
                      <span className="font-semibold text-[#FBBF24]">
                        Top Lines:{" "}
                      </span>
                      <span className="font-mono">
                        {(activeBoardItem ?? current).topLinesSan!.join(" · ")}
                      </span>
                    </div>
                  )}
              </div>

              </>
              )}

              {/* Drill Mode Switcher: rendered only in Queue layout */}
              {activeLayout === "queue" && (
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#334155] bg-[#0F172A]/85 p-1 text-[11px] font-semibold">
                <button
                  type="button"
                  data-testid="mode-quick-solve-btn"
                  aria-pressed={labMode === "quick"}
                  onClick={() => {
                    setHighlightedThreatSqs([]);
                    navigateMistakesMode({ mode: "quick", view: null });
                  }}
                  className={`rounded-lg py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    labMode === "quick"
                      ? "bg-[#334155] text-[#F8FAFC]"
                      : "text-[#CBD5E1] hover:text-[#F8FAFC]"
                  }`}
                >
                  Quick Solve
                </button>
                <button
                  type="button"
                  data-testid="mode-threat-lab-btn"
                  aria-pressed={labMode === "threat-lab"}
                  onClick={() => {
                    setThreatLabStep(1);
                    setFirstInstinct(null);
                    setHighlightedThreatSqs([]);
                    navigateMistakesMode({ mode: "threat-lab", view: null });
                  }}
                  className={`rounded-lg py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    labMode === "threat-lab"
                      ? "bg-[#F59E0B] font-bold text-[#0F172A]"
                      : "text-[#FBBF24] hover:bg-[#1E293B]"
                  }`}
                >
                  Threat Lab
                </button>
                <button
                  type="button"
                  data-testid="mode-endurance-btn"
                  aria-pressed={labMode === "endurance"}
                  onClick={() => {
                    setHighlightedThreatSqs([]);
                    resetEndurancePuzzle();
                    navigateMistakesMode({ mode: "endurance", view: null });
                  }}
                  className={`whitespace-nowrap rounded-lg py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    labMode === "endurance"
                      ? "bg-[#F59E0B] font-bold text-[#0F172A]"
                      : "text-[#FBBF24] hover:bg-[#1E293B]"
                  }`}
                >
                  Endurance 90s
                </button>
              </div>
              )}

              {labMode === "threat-lab" && boardVision && current ? (
                <ThreatLabDrill
                  key={(activeBoardItem ?? current).id}
                  item={activeBoardItem ?? current}
                  vision={boardVision}
                  status={status === "in_progress" ? "prompt" : status}
                  step={threatLabStep}
                  onStepChange={setThreatLabStep}
                  firstInstinctUci={firstInstinct?.uci ?? null}
                  onFirstInstinctChange={(uci, san) =>
                    setFirstInstinct({ uci, san })
                  }
                  onHighlightSquares={(sqs) =>
                    setHighlightedThreatSqs(sqs as Key[])
                  }
                  lastComparison={
                    lastComparison &&
                    lastComparison.itemId === (activeBoardItem ?? current).id
                      ? lastComparison
                      : null
                  }
                />
              ) : null}
            </div>

            {/* Focus / Adaptive Mode Queue Drawer Backdrop */}
            {(activeLayout === "focus" || activeLayout === "adaptive") && focusQueueDrawerOpen && current && (
              <div
                className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs"
                aria-hidden="true"
                onClick={() => setFocusQueueDrawerOpen(false)}
              />
            )}

            {/* Column 3: Pinned Queue Controller (Queue mode) or Slide-Over Drawer (Focus / Adaptive modes) */}
            {current && (activeLayout === "queue" || focusQueueDrawerOpen) && (
            <div
              data-testid={
                activeLayout === "focus" || activeLayout === "adaptive"
                  ? "focus-queue-drawer"
                  : "queue-controller-panel"
              }
              className={
                activeLayout === "focus" || activeLayout === "adaptive"
                  ? "fixed inset-y-0 right-0 z-50 flex w-96 max-w-[92vw] flex-col border-l border-[#334155] bg-[#1E293B] p-3.5 shadow-2xl"
                  : "flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-3 shadow-2xs lg:col-span-4 xl:col-span-1 xl:h-full xl:overflow-hidden"
              }
            >
              {/* Pinned Top */}
              <div className="shrink-0 space-y-1.5 border-b border-[#334155]/70 pb-2">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <h1 className="truncate text-xs font-bold text-[#F8FAFC]">
                      Queue Controller
                    </h1>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {(activeLayout === "focus" || activeLayout === "adaptive") && (
                      <button
                        type="button"
                        aria-label="Close Queue Drawer"
                        onClick={() => setFocusQueueDrawerOpen(false)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-[#334155] bg-[#0F172A] text-[10px] font-bold text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FBBF24]"
                      >
                        ✕
                      </button>
                    )}
                    <button
                      id="open-batch-extract-btn"
                      type="button"
                      title="Scan PGNs locally on this device"
                      onClick={() => setBatchOpen(true)}
                      className="inline-flex items-center rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/22"
                    >
                      Scan
                    </button>
                    <button
                      id="queue-filters-toggle"
                      type="button"
                      aria-expanded={filtersOpen}
                      onClick={() => setFiltersOpen((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                        filtersOpen ||
                        sourceFilter !== "all" ||
                        cognitiveTag !== null ||
                        !onlyMine ||
                        !impactGatedOnly
                          ? "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FBBF24]"
                          : "border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#475569]"
                      }`}
                    >
                      <span>Filters</span>
                      {(sourceFilter !== "all" ||
                        cognitiveTag !== null ||
                        !onlyMine ||
                        !impactGatedOnly) && (
                        <span
                          aria-label="Active filters"
                          className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]"
                        />
                      )}
                      <span aria-hidden="true">{filtersOpen ? "▲" : "▼"}</span>
                    </button>
                    {allItems.length > 0 && (
                      <SlateButton
                        className="min-h-[24px] px-1.5 py-0.5 text-[10px]"
                        onClick={() => {
                          resetSolvedMistakes();
                          const fresh = getMistakeQueue({ onlyMine, impactGatedOnly });
                          setRefreshTick((t) => t + 1);
                          const sourceFiltered =
                            sourceFilter === "all"
                              ? fresh
                              : fresh.filter((m) => m.sourceType === sourceFilter);
                          const filtered = cognitiveTag
                            ? sourceFiltered.filter(
                                (item) => getMistakeTag(item) === cognitiveTag,
                              )
                            : sourceFiltered;
                          if (filtered[0]) selectItem(filtered[0]);
                          setQueueTab("due");
                          setPage(1);
                        }}
                      >
                        Reset
                      </SlateButton>
                    )}
                  </div>
                </div>

                {/* Due Today, All, and Solved tabs — always visible */}
                <SegmentedControl
                  className="grid w-full grid-cols-3"
                  accent="slate"
                  options={[
                    { id: "due", label: "Due", count: dueItems.length },
                    { id: "all", label: "All", count: taggedItems.length },
                    { id: "solved", label: "Solved", count: solvedItems.length },
                  ]}
                  value={queueTab}
                  onChange={(next) => {
                    const nextItems =
                      next === "due"
                        ? dueItems
                        : next === "solved"
                          ? solvedItems
                          : taggedItems;
                    if (nextItems[0]) selectItem(nextItems[0]);
                    setQueueTab(next);
                    setPage(1);
                  }}
                />

                {/* Active Blunder DNA drill-down slice chips */}
                {hasDrillSlice && (
                  <div
                    data-testid="active-drill-slice"
                    className="flex flex-wrap items-center gap-1 text-[10px]"
                  >
                    {familyFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setFamilyFilter(null);
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2 py-0.5 font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                      >
                        <span>{MISTAKE_FAMILY_LABELS[familyFilter]}</span>
                        <span aria-hidden="true">×</span>
                      </button>
                    )}
                    {severityTierFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setSeverityTierFilter(null);
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2 py-0.5 font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                      >
                        <span>{SEVERITY_TIER_META[severityTierFilter].label}</span>
                        <span aria-hidden="true">×</span>
                      </button>
                    )}
                    {hopeFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setHopeFilter(null);
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-orange-500/45 bg-orange-500/15 px-2 py-0.5 font-semibold text-orange-300 hover:bg-orange-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                      >
                        <span>{HOPE_CHESS_LABELS[hopeFilter]}</span>
                        <span aria-hidden="true">×</span>
                      </button>
                    )}
                    {sideFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setSideFilter(null);
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-[#475569] bg-[#0F172A] px-2 py-0.5 font-semibold capitalize text-[#CBD5E1] hover:border-[#F59E0B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                      >
                        <span>{sideFilter}</span>
                        <span aria-hidden="true">×</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Quick 1-click Top Lines verification strip when collapsed */}
                {unverifiedDeviations.length > 0 && !filtersOpen && (
                  <button
                    type="button"
                    disabled={verifyingDeviations}
                    onClick={() => void handleVerifyDeviations()}
                    className="w-full rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/12 px-2.5 py-1 text-[10px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {verifyingDeviations
                      ? "Verifying…"
                      : `Verify (${unverifiedDeviations.length}) · Pending Engine Check`}
                  </button>
                )}

                {/* Collapsible Filters Drawer */}
                {filtersOpen && (
                  <div
                    data-testid="queue-filters-panel"
                    className="space-y-2.5 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5 text-[11px]"
                  >
                    <div className="space-y-1.5">
                      <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-[#E2E8F0]">
                        <input
                          type="checkbox"
                          checked={impactGatedOnly}
                          onChange={(e) => {
                            setImpactGatedOnly(e.target.checked);
                            setPage(1);
                          }}
                          className="h-3.5 w-3.5 rounded border-[#475569] accent-[#F59E0B]"
                        />
                        <span>Impact-Gated (≥100 cp)</span>
                      </label>
                      <button
                        type="button"
                        disabled={verifyingDeviations || unverifiedDeviations.length === 0}
                        onClick={() => void handleVerifyDeviations()}
                        className="w-full rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {verifyingDeviations
                          ? "Verifying…"
                          : unverifiedDeviations.length > 0
                            ? `Verify (${unverifiedDeviations.length}) · Pending Engine Check`
                            : "All Deviations Verified"}
                      </button>
                      {verifyStatus && (
                        <p className="text-[10px] font-medium text-[#CBD5E1]">
                          {verifyStatus}
                        </p>
                      )}
                    </div>

                    <div>
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                        Category
                      </p>
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: "all", label: `All (${allItems.length})` },
                            { id: "study", label: `Study / OTB (${studyCount})` },
                            { id: "online", label: `Online (${onlineCount})` },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              const nextSource =
                                f.id === "all"
                                  ? allItems
                                  : allItems.filter(
                                      (item) => item.sourceType === f.id,
                                    );
                              const nextTagged = cognitiveTag
                                ? nextSource.filter(
                                    (item) => getMistakeTag(item) === cognitiveTag,
                                  )
                                : nextSource;
                              const nextVisible =
                                queueTab === "due"
                                  ? nextTagged.filter((item) => !item.solved)
                                  : queueTab === "solved"
                                    ? nextTagged.filter((item) => item.solved)
                                    : nextTagged;
                              if (nextVisible[0]) selectItem(nextVisible[0]);
                              setSourceFilter(f.id);
                              setPage(1);
                            }}
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                              sourceFilter === f.id
                                ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                                : "border-[#334155] bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]"
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                        Cognitive Tag
                      </p>
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextVisible =
                              queueTab === "due"
                                ? sourceScoped.filter((item) => !item.solved)
                                : queueTab === "solved"
                                  ? sourceScoped.filter((item) => item.solved)
                                  : sourceScoped;
                            if (nextVisible[0]) selectItem(nextVisible[0]);
                            setCognitiveTag(null);
                            setPage(1);
                          }}
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                            cognitiveTag === null
                              ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                              : "border-[#334155] bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]"
                          }`}
                        >
                          All Tags
                        </button>
                        {tagOptions.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => {
                              const nextTagged = sourceScoped.filter(
                                (item) => getMistakeTag(item) === tag,
                              );
                              const nextVisible =
                                queueTab === "due"
                                  ? nextTagged.filter((item) => !item.solved)
                                  : queueTab === "solved"
                                    ? nextTagged.filter((item) => item.solved)
                                    : nextTagged;
                              if (nextVisible[0]) selectItem(nextVisible[0]);
                              setCognitiveTag(tag);
                              setPage(1);
                            }}
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize transition-colors ${
                              cognitiveTag === tag
                                ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                                : "border-[#334155] bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]"
                            }`}
                          >
                            {formatMistakeTag(tag)}
                          </button>
                        ))}
                        {tagOptions.length === 0 && (
                          <span className="text-[10px] text-[#64748B]">
                            No tagged mistakes yet
                          </span>
                        )}
                      </div>
                    </div>

                    <SegmentedControl
                      className="grid w-full grid-cols-2"
                      options={[
                        { id: "mine", label: "Mine" },
                        { id: "both", label: "All Players" },
                      ]}
                      value={onlyMine ? "mine" : "both"}
                      onChange={(v) => {
                        setOnlyMine(v === "mine");
                        setPage(1);
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Internally Scrollable Queue List */}
              <div
                data-testid="mistake-queue-scroll"
                className="min-h-0 flex-1 space-y-1 overflow-y-auto py-2 pr-1"
              >
                {pagedItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-3 py-8 text-center">
                    <p className="text-xs font-bold text-emerald-300">
                      {queueTab === "solved"
                        ? "No solved mistakes in this selection"
                        : "✓ All due mistakes cleared!"}
                    </p>
                    <p className="mt-1 text-[11px] text-[#94A3B8]">
                      {queueTab === "due" && unverifiedDeviations.length > 0
                        ? `${unverifiedDeviations.length} opening deviation${unverifiedDeviations.length === 1 ? " is" : "s are"} Pending Engine Check — run Engine Check above or switch to All to inspect.`
                        : "Switch queue tabs or open Filters to adjust category and cognitive tags."}
                    </p>
                  </div>
                ) : (
                  pagedItems.map((m) => {
                    const active = m.id === current.id;
                    const badge = formatSourceBadge(m);
                    const isPendingCheck = isPendingEngineVerificationDeviation(m);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => selectItem(m)}
                        className={`w-full rounded-xl border px-2.5 py-2 text-left transition-all ${
                          active
                            ? "border-[#F59E0B] bg-[#F59E0B]/10 ring-1 ring-[#F59E0B]/25"
                            : "border-[#334155] bg-[#0F172A]/70 hover:border-[#475569] hover:bg-[#1E293B]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-bold text-[#F8FAFC]">
                              <span className="tabular-nums">{m.eco}</span> ·{" "}
                              <span className="font-mono text-[#F87171]">
                                {formatFigurineSan(m.playedSan)}
                              </span>{" "}
                              · {m.opening}
                            </p>
                            <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[10px] text-[#94A3B8]">
                              <span className="truncate">
                                {badge.label} · {m.solved ? "Resolved" : isPendingCheck ? "Opening Deviation" : m.severity}
                              </span>
                              {isPendingCheck && (
                                <span
                                  data-testid="queue-pending-engine-check-badge"
                                  className="shrink-0 rounded-full border border-amber-500/45 bg-amber-500/15 px-1.5 py-px text-[9px] font-bold leading-tight text-amber-300"
                                >
                                  Pending Engine Check
                                </span>
                              )}
                              {m.cognitiveCause &&
                                isCognitiveFailureTag(m.cognitiveCause) && (
                                  <span
                                    title={
                                      COGNITIVE_FAILURE_TAG_META[m.cognitiveCause]
                                        .shortHint
                                    }
                                    className={`shrink-0 rounded-full border px-1.5 py-px text-[9px] font-semibold leading-tight ${COGNITIVE_FAILURE_TAG_META[m.cognitiveCause].badgeClass}`}
                                  >
                                    {m.cognitiveCause}
                                  </span>
                                )}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-[10px] font-bold tabular-nums ${
                              m.solved
                                ? "text-emerald-400"
                                : isPendingCheck
                                  ? "text-amber-300"
                                  : "text-[#FBBF24]"
                            }`}
                          >
                            {m.solved ? "✓" : isPendingCheck ? "Pending" : "Due"}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#1E293B]">
                          <div
                            className={`h-full rounded-full transition-all ${
                              m.solved ? "bg-[#10B981]" : "bg-[#F59E0B]"
                            }`}
                            style={{ width: m.solved ? "100%" : "25%" }}
                          />
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Pinned Bottom */}
              <div className="shrink-0 space-y-2 border-t border-[#334155]/70 pt-2">
                <PaginationBar
                  page={safePage}
                  totalPages={totalPages}
                  onPageChange={setPage}
                />
                <GoldButton
                  onClick={jumpToNextUnsolved}
                  className="min-h-[38px] w-full text-xs"
                >
                  Next Unsolved →
                </GoldButton>
              </div>
            </div>
            )}
          </div>
          </>
        )}

        {/* Non-blocking right-side slide-over Tactical Deficit Profile drawer (Blunder DNA view only) */}
        {activeLayout === "matrix" && deficitOpen && (
          <div className="pointer-events-none fixed inset-y-0 right-0 z-40 flex items-center p-4">
            <div
              role="dialog"
              data-testid="mistakes-dna-modal"
              aria-modal="false"
              aria-label="Tactical Deficit Profile"
              className="pointer-events-auto flex max-h-[82dvh] w-full max-w-sm flex-col rounded-2xl border border-[#334155] bg-[#1E293B]/95 p-4 shadow-2xl backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#334155] pb-2.5">
                <div className="min-w-0">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                    Tactical Deficit Profile
                  </h2>
                  <p className="mt-0.5 text-[10px] tabular-nums text-[#94A3B8]">
                    Across all {allItems.length} flagged{" "}
                    {allItems.length === 1 ? "mistake" : "mistakes"}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close Tactical Deficit Profile"
                  onClick={() => setDeficitOpen(false)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#334155] bg-[#0F172A] text-xs font-bold text-[#CBD5E1] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                >
                  ✕
                </button>
              </div>

              <div
                data-testid="tactical-deficit-body"
                className="min-h-0 flex-1 space-y-3 overflow-y-auto py-3 text-xs"
              >
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                      Total Flagged
                    </p>
                    <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#F8FAFC]">
                      {allItems.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                      Blunders
                    </p>
                    <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#F87171]">
                      {tacticalProfile.blunders}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    Top Tactical Motifs
                  </p>
                  {tacticalProfile.motifs.length > 0 ? (
                    <div className="space-y-1.5">
                      {tacticalProfile.motifs.map(([motif, count]) => (
                        <div
                          key={motif}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#334155]/80 bg-[#0F172A]/70 px-2.5 py-1.5"
                        >
                          <span className="truncate font-semibold capitalize text-[#E2E8F0]">
                            {formatMistakeTag(motif)}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-[#FBBF24]">
                            {count}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#64748B]">
                      No motifs tagged yet.
                    </p>
                  )}
                </div>

                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    Cognitive Triggers
                  </p>
                  {tacticalProfile.cognitiveCauses.length > 0 ? (
                    <div className="space-y-1.5">
                      {tacticalProfile.cognitiveCauses.map(([cause, count]) => (
                        <div
                          key={cause}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#334155]/80 bg-[#0F172A]/70 px-2.5 py-1.5"
                        >
                          <span className="truncate font-semibold capitalize text-[#E2E8F0]">
                            {formatMistakeTag(cause)}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-[#FBBF24]">
                            {count}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#64748B]">
                      No cognitive causes tagged yet.
                    </p>
                  )}
                </div>

                {blunderDna.topFamilies.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                      Root-Cause Breakdown
                    </p>
                    <div className="space-y-1.5">
                      {blunderDna.topFamilies.slice(0, 3).map((fam) => (
                        <div
                          key={fam.family}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#334155]/80 bg-[#0F172A]/70 px-2.5 py-1.5"
                        >
                          <span className="truncate text-[#CBD5E1]">
                            {fam.label}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-[#F8FAFC]">
                            {fam.count}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-[#334155] pt-2.5">
                <Link
                  href="/dashboard#blunder-dna"
                  onClick={() => setDeficitOpen(false)}
                  className="inline-flex w-full items-center justify-center rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/12 px-3 py-2 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
                >
                  View full Blunder DNA on Dashboard →
                </Link>
              </div>
            </div>
          </div>
        )}
        <BatchMistakeExtractorModal
          open={batchOpen}
          onClose={() => setBatchOpen(false)}
          onExtracted={(list) => {
            setRefreshTick((t) => t + 1);
            if (list[0]) {
              setQueueTab("due");
              setSourceFilter("all");
              setCognitiveTag(null);
              selectItem(list[0]);
              setPage(1);
            }
          }}
        />
      </main>
    </AppShell>
  );
}
