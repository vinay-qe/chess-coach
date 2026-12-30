"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import { useIsClient } from "@/lib/clientHydration";
import { AppShell } from "@/components/shell/AppShell";
import { ExecutiveKpiBar } from "@/components/ui/vyuham/ExecutiveKpiBar";
import {
  BlunderDnaCard,
  type ResolvedBlunderDnaFilters,
} from "@/components/ui/vyuham/BlunderDnaCard";
import { buildBlunderDnaReport } from "@/lib/chess/blunderTaxonomy";
import { RecommendedNextStepCard } from "@/components/training/RecommendedNextStepCard";
import {
  REACT_COACH_EVENT,
  runDeterministicReactCoach,
} from "@/lib/training/adaptiveCoach";
import { resolvePlayerEstimatedRating } from "@/lib/training/learnGating";
import { partitionMistakeQueue } from "@/lib/training/mistakeQueueGating";
import {
  THREAT_LAB_EVENT,
  loadThreatLabStats,
  type ThreatLabStats,
} from "@/lib/chess/threatLab";
import {
  VISION_LAB_EVENT,
  createEmptyVisionLabStats,
  loadVisionLabStats,
  type VisionLabStats,
} from "@/lib/chess/visionLab";
import {
  GATE0_CURRICULUM_EVENT,
  computeGate0MasterySummary,
  loadGate0Progress,
} from "@/lib/chess/socraticCurriculum";
import {
  ENDGAME_LAB_EVENT,
  buildEndgameModules,
  loadEndgameLabProgress,
} from "@/lib/chess/endgameLab";
import {
  COUNTRY_OPTIONS,
  detectCountryCode,
  getFederationMetaForCountry,
  type OtbFederation,
} from "@/lib/training/federation";
import {
  TacticalRadarChart,
  type RadarAxis,
} from "@/components/ui/vyuham/TacticalRadarChart";
import {
  GoldButton,
  SegmentedControl,
  SlateButton,
  StatusPill,
  VyuhamCard,
} from "@/components/ui/vyuham/VyuhamPrimitives";
import {
  loadSavedWorkbenchGames,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SESSION_USER_CHANGED_EVENT,
  SYNC_EVENT,
  SYNC_STATUS_EVENT,
  computeBlunderRateSummary,
  computeDynamicErrorRate,
  getMistakeQueue,
  loadCachedLichessSync,
  loadOpeningMastery,
  loadOtbConfig,
  loadSyncHealth,
  saveOtbConfig,
  setStudioHandoff,
  switchActiveSessionUser,
  type LichessSyncPayload,
  type MistakePuzzleItem,
  type OpeningMasteryNode,
  type OtbRatingConfig,
  type SyncHealthState,
  type SyncedLichessGame,
} from "@/lib/training/hub";
import { persistOtbConfigToCloud } from "@/lib/training/cloudSync";
import {
  getAllScoutWatchlistEntries,
  type ScoutWatchlistEntry,
} from "@/lib/storage/offlineDb";

interface OtbLookupResponse {
  federation: "CFC" | "FIDE";
  player_id: string;
  name: string;
  standard_rating: number | null;
  quick_rating: number | null;
  fide_id: string | null;
}

type DataScope = "all" | "otb" | "online";
type MobileSubTab = "focus" | "insights" | "feed";

function formatShortDate(epochMs: number): string {
  if (!epochMs) return "—";
  try {
    return new Date(epochMs).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "—";
  }
}

let cachedDashboardWatchlist: ScoutWatchlistEntry[] | null = null;
let cachedDashboardGeoCountry: string | null = null;
let cachedDashboardProfileName: string | null = null;
let cachedDashboardUserId: string | null = null;

export default function DashboardPage() {
  const isClient = useIsClient();
  const router = useRouter();
  const [scope, setScope] = useState<DataScope>("all");
  const [dnaFilters, setDnaFilters] = useState<ResolvedBlunderDnaFilters>({
    window: "last10",
    side: "both",
    timeControl: "all",
  });
  const [mobileTab, setMobileTab] = useState<MobileSubTab>("focus");
  const [showAllStrengths, setShowAllStrengths] = useState(false);
  const [showAllWeaknesses, setShowAllWeaknesses] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const [otbOverride, setOtb] = useState<OtbRatingConfig | null>(null);
  const [editingOtb, setEditingOtb] = useState(false);
  const [otbDraftFed, setOtbDraftFed] = useState<OtbFederation>("FIDE");
  const [otbDraftCountry, setOtbDraftCountry] = useState("INTL");
  const [otbDraftMembershipActive, setOtbDraftMembershipActive] = useState(false);
  const [otbDraftId, setOtbDraftId] = useState("");
  const [otbDraftName, setOtbDraftName] = useState("");
  const [otbDraftRating, setOtbDraftRating] = useState("");
  const [otbDraftTarget, setOtbDraftTarget] = useState("");
  const [otbLookupBusy, setOtbLookupBusy] = useState(false);
  const [otbLookupError, setOtbLookupError] = useState<string | null>(null);
  const [profileDisplayName, setProfileDisplayName] = useState(
    () => cachedDashboardProfileName ?? "",
  );
  const [geoCountry, setGeoCountry] = useState<string | null>(
    () => cachedDashboardGeoCountry,
  );
  const [otbVerifiedName, setOtbVerifiedName] = useState<string | null>(null);
  const [otbNameMismatch, setOtbNameMismatch] = useState(false);
  const [otbOwnershipConfirmed, setOtbOwnershipConfirmed] = useState(false);

  const [watchlistOverride, setWatchlist] = useState<ScoutWatchlistEntry[] | null>(
    null,
  );
  const [referenceNowMs, setReferenceNowMs] = useState<number>(0);

  const detectedCountry = useMemo(() => {
    if (!isClient) return "INTL";
    let timeZone: string | null = null;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
    } catch {
      timeZone = null;
    }
    const locale = typeof navigator !== "undefined" ? navigator.language : null;
    return detectCountryCode({ timeZone, locale });
  }, [isClient]);

  const localSnapshot = useMemo(() => {
    void refreshTick;
    if (!isClient) {
      return {
        syncData: null as LichessSyncPayload | null,
        syncHealth: null as SyncHealthState | null,
        otb: {
          federation: "FIDE" as OtbFederation,
          rating: null,
          targetRating: null,
        } as OtbRatingConfig,
        mistakes: [] as MistakePuzzleItem[],
        openings: [] as OpeningMasteryNode[],
        otbGames: [] as SavedWorkbenchGame[],
        watchlist: [] as ScoutWatchlistEntry[],
        threatLabStats: {
          totalSessions: 0,
          blundersPrevented: 0,
          changedMindCount: 0,
          preventionRatePct: 0,
          recentEntries: [],
        } as ThreatLabStats,
        visionLabStats: createEmptyVisionLabStats() as VisionLabStats,
        gate0Mastery: { completed: 0, total: 5, pct: 0 },
        endgameCompleted: 0,
        endgameTotal: 4,
      };
    }
    const endgameMods = buildEndgameModules();
    const endgameProg = loadEndgameLabProgress();
    return {
      syncData: loadCachedLichessSync(),
      syncHealth: loadSyncHealth(),
      otb: loadOtbConfig(),
      mistakes: getMistakeQueue({ onlyMine: true, impactGatedOnly: true }),
      openings: loadOpeningMastery(),
      otbGames: loadSavedWorkbenchGames(),
      watchlist: cachedDashboardWatchlist ?? [],
      threatLabStats: loadThreatLabStats(),
      visionLabStats: loadVisionLabStats(),
      gate0Mastery: computeGate0MasterySummary(loadGate0Progress()),
      endgameCompleted: endgameMods.filter((m) => Boolean(endgameProg.modules[m.id])).length,
      endgameTotal: endgameMods.length,
    };
  }, [isClient, refreshTick]);

  const syncData = localSnapshot.syncData;
  const syncHealth = localSnapshot.syncHealth;
  const threatLabStats = localSnapshot.threatLabStats;
  const visionLabStats = localSnapshot.visionLabStats;
  const gate0Mastery = localSnapshot.gate0Mastery;
  const endgameCompleted = localSnapshot.endgameCompleted;
  const endgameTotal = localSnapshot.endgameTotal;
  const otb = otbOverride ?? localSnapshot.otb;
  const mistakes = localSnapshot.mistakes;
  const openings = localSnapshot.openings;
  const otbGames = localSnapshot.otbGames;
  const watchlist = watchlistOverride ?? localSnapshot.watchlist;
  const effectiveCountry =
    otb.countryCode && otb.countryCode !== "INTL"
      ? otb.countryCode
      : geoCountry ?? detectedCountry;
  const fedMeta = useMemo(
    () => getFederationMetaForCountry(effectiveCountry),
    [effectiveCountry],
  );

  function checkNameMismatch(profileName: string, fetchedName: string): boolean {
    const cleanProfile = profileName.trim().toLowerCase();
    const cleanFetched = fetchedName.trim().toLowerCase();
    if (!cleanProfile || !cleanFetched) return false;
    const tokens = cleanProfile
      .split(/[\s._-]+/)
      .filter((t) => t.length >= 3);
    if (tokens.length === 0) return false;
    return !tokens.some((t) => cleanFetched.includes(t));
  }

  useEffect(() => {
    let active = true;

    void getAllScoutWatchlistEntries().then((entries) => {
      cachedDashboardWatchlist = entries;
      if (active) setWatchlist(entries);
    });

    if (cachedDashboardGeoCountry === null) {
      void fetch("/api/geo")
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { countryCode?: string } | null) => {
          if (data?.countryCode && data.countryCode !== "INTL") {
            cachedDashboardGeoCountry = data.countryCode;
            if (active) setGeoCountry(data.countryCode);
          }
        })
        .catch(() => {});
    }

    if (typeof navigator === "undefined" || navigator.onLine) {
      try {
        void createClient()
          .auth.getUser()
          .then(async ({ data: { user } }) => {
            if (!active || !user) return;
            const switchedOwner = cachedDashboardUserId !== user.id;
            if (switchedOwner) {
              await switchActiveSessionUser(user.id);
              cachedDashboardUserId = user.id;
              cachedDashboardWatchlist = null;
              if (active) {
                setOtb(null);
                setRefreshTick((t) => t + 1);
                void getAllScoutWatchlistEntries().then((entries) => {
                  cachedDashboardWatchlist = entries;
                  if (active) setWatchlist(entries);
                });
              }
            }
            const md = user.user_metadata ?? {};
            const name =
              (typeof md.display_name === "string" && md.display_name.trim()) ||
              (typeof md.full_name === "string" && md.full_name.trim()) ||
              (user.email ? user.email.split("@")[0] : "");
            cachedDashboardProfileName = name;
            if (active) setProfileDisplayName(name);
          })
          .catch(() => {});
      } catch {
        // missing Supabase env vars in offline/local preview
      }
    }

    function onSessionUserChanged() {
      cachedDashboardWatchlist = null;
      cachedDashboardProfileName = null;
      cachedDashboardUserId = null;
      setWatchlist([]);
      setProfileDisplayName("");
      setOtb(null);
      setRefreshTick((t) => t + 1);
    }

    function onExternalUpdate() {
      setOtb(null);
      setRefreshTick((t) => t + 1);
    }

    const nowTimer = window.setTimeout(() => {
      if (active) setReferenceNowMs(Date.now());
    }, 0);

    window.addEventListener(SESSION_USER_CHANGED_EVENT, onSessionUserChanged);
    window.addEventListener(SYNC_EVENT, onExternalUpdate);
    window.addEventListener(SYNC_STATUS_EVENT, onExternalUpdate);
    window.addEventListener(MISTAKES_EVENT, onExternalUpdate);
    window.addEventListener(OPENINGS_EVENT, onExternalUpdate);
    window.addEventListener(THREAT_LAB_EVENT, onExternalUpdate);
    window.addEventListener(VISION_LAB_EVENT, onExternalUpdate);
    window.addEventListener(GATE0_CURRICULUM_EVENT, onExternalUpdate);
    window.addEventListener(ENDGAME_LAB_EVENT, onExternalUpdate);
    window.addEventListener(REACT_COACH_EVENT, onExternalUpdate);
    return () => {
      active = false;
      window.clearTimeout(nowTimer);
      window.removeEventListener(SESSION_USER_CHANGED_EVENT, onSessionUserChanged);
      window.removeEventListener(SYNC_EVENT, onExternalUpdate);
      window.removeEventListener(SYNC_STATUS_EVENT, onExternalUpdate);
      window.removeEventListener(MISTAKES_EVENT, onExternalUpdate);
      window.removeEventListener(OPENINGS_EVENT, onExternalUpdate);
      window.removeEventListener(THREAT_LAB_EVENT, onExternalUpdate);
      window.removeEventListener(VISION_LAB_EVENT, onExternalUpdate);
      window.removeEventListener(GATE0_CURRICULUM_EVENT, onExternalUpdate);
      window.removeEventListener(ENDGAME_LAB_EVENT, onExternalUpdate);
      window.removeEventListener(REACT_COACH_EVENT, onExternalUpdate);
    };
  }, []);

  async function fetchOtbById() {
    if (otbDraftFed !== "CFC" && otbDraftFed !== "FIDE") {
      setOtbLookupError(
        `Automated lookup supports CFC and FIDE — enter your ${otbDraftFed} details directly and click Save.`,
      );
      return;
    }
    const cleanId = otbDraftId.trim();
    if (!cleanId) {
      setOtbLookupError(`Enter your ${otbDraftFed} ID first.`);
      return;
    }
    setOtbLookupBusy(true);
    setOtbLookupError(null);
    setOtbOwnershipConfirmed(false);
    try {
      const data = await apiFetch<OtbLookupResponse>(
        `/ratings/lookup?federation=${encodeURIComponent(otbDraftFed)}&player_id=${encodeURIComponent(cleanId)}`,
      );
      const bestRating = data.standard_rating ?? data.quick_rating;
      setOtbDraftName(data.name);
      setOtbVerifiedName(data.name);
      setOtbNameMismatch(checkNameMismatch(profileDisplayName, data.name));
      if (bestRating !== null) {
        setOtbDraftRating(String(bestRating));
      } else {
        setOtbDraftRating("");
        setOtbLookupError(
          `Found ${data.name}, but no published ${data.federation} rating yet — enter manually.`,
        );
      }
    } catch (err) {
      setOtbVerifiedName(null);
      setOtbNameMismatch(false);
      setOtbLookupError(
        err instanceof Error ? err.message : `Could not fetch ${otbDraftFed} ID.`,
      );
    } finally {
      setOtbLookupBusy(false);
    }
  }

  function getFedEntry(
    cfg: OtbRatingConfig,
    fed: OtbFederation,
  ): {
    playerId?: string;
    playerName?: string;
    rating: number | null;
    targetRating: number | null;
  } {
    if (cfg.byFederation?.[fed]) {
      return cfg.byFederation[fed]!;
    }
    if (cfg.federation === fed) {
      return {
        playerId: cfg.playerId,
        playerName: cfg.playerName,
        rating: cfg.rating,
        targetRating: cfg.targetRating,
      };
    }
    return { rating: null, targetRating: null };
  }

  function switchOtbFederation(nextFed: OtbFederation) {
    const entry = getFedEntry(otb, nextFed);
    setOtbDraftFed(nextFed);
    setOtbDraftId(entry.playerId ?? "");
    setOtbDraftName(entry.playerName ?? "");
    setOtbDraftRating(entry.rating !== null ? String(entry.rating) : "");
    setOtbDraftTarget(
      entry.targetRating !== null ? String(entry.targetRating) : "",
    );
    setOtbVerifiedName(
      entry.playerId && entry.playerName ? entry.playerName : null,
    );
    setOtbNameMismatch(false);
    setOtbOwnershipConfirmed(false);
    setOtbLookupError(null);
  }

  function saveOtbInline(e: React.FormEvent) {
    e.preventDefault();
    if (otbNameMismatch && !otbOwnershipConfirmed) {
      setOtbLookupError(
        `Please confirm that "${otbVerifiedName}" is your own ${otbDraftFed} ID before saving.`,
      );
      return;
    }
    const parsedRating = Number.parseInt(otbDraftRating, 10);
    const parsedTarget = Number.parseInt(otbDraftTarget, 10);
    const entry = {
      playerId: otbDraftId.trim() || undefined,
      playerName: otbDraftName.trim() || undefined,
      rating:
        Number.isFinite(parsedRating) &&
        parsedRating >= 100 &&
        parsedRating <= 3500
          ? parsedRating
          : null,
      targetRating:
        Number.isFinite(parsedTarget) &&
        parsedTarget >= 100 &&
        parsedTarget <= 3500
          ? parsedTarget
          : null,
    };
    const nextByFed = {
      ...(otb.byFederation ?? {
        [otb.federation]: {
          playerId: otb.playerId,
          playerName: otb.playerName,
          rating: otb.rating,
          targetRating: otb.targetRating,
        },
      }),
      [otbDraftFed]: entry,
    };
    const next: OtbRatingConfig = {
      federation: otbDraftFed,
      countryCode: otbDraftCountry,
      membershipActive: otbDraftMembershipActive,
      ...entry,
      byFederation: nextByFed,
    };
    setOtb(next);
    saveOtbConfig(next);
    void persistOtbConfigToCloud(next);
    setOtbLookupError(null);
    setEditingOtb(false);
  }

  function openLichessGameInStudio(g: SyncedLichessGame) {
    const playerName = syncData?.username?.trim() || "Player";
    const white = g.user_color === "white" ? playerName : g.opponent_name;
    const black = g.user_color === "black" ? playerName : g.opponent_name;
    const result =
      g.result_for_user === "draw"
        ? "1/2-1/2"
        : (g.result_for_user === "win") === (g.user_color === "white")
          ? "1-0"
          : "0-1";
    const date = g.created_at
      ? new Date(g.created_at).toISOString().slice(0, 10)
      : "";
    const pgn =
      g.pgn ||
      `[Event "Lichess ${g.speed}"]\n[Site "${g.url}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n*`;
    const hid = setStudioHandoff({
      pgn,
      title: `${g.opening_name ?? "Lichess Game"} vs ${g.opponent_name}`,
      white,
      black,
      result,
      date,
      eco: g.eco ?? undefined,
      openingName: g.opening_name ?? undefined,
      orientation: g.user_color,
      source: "lichess",
      sourceGameId: g.id,
    });
    router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
  }

  function openOtbGameInStudio(g: SavedWorkbenchGame) {
    const hid = setStudioHandoff({
      pgn: g.pgn,
      title: g.title,
      white: g.white,
      black: g.black,
      result: g.result,
      date: g.date,
      source: "otb",
      sourceGameId: g.id,
    });
    router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
  }

  const fideEntry = getFedEntry(otb, "FIDE");
  const domesticEntry = fedMeta.domesticFederation
    ? getFedEntry(otb, fedMeta.domesticFederation)
    : null;

  const lichessPrimary =
    syncData?.rapid?.rating ??
    syncData?.classical?.rating ??
    syncData?.blitz?.rating ??
    null;
  const lichessProg = syncData?.rapid?.rating
    ? syncData.rapid.prog
    : syncData?.classical?.rating
      ? syncData.classical.prog
      : (syncData?.blitz?.prog ?? 0);

  const scopedMistakes = useMemo(() => {
    if (scope === "otb") {
      return mistakes.filter((m) => m.sourceType === "study");
    }
    if (scope === "online") {
      return mistakes.filter((m) => m.sourceType === "online");
    }
    return mistakes;
  }, [mistakes, scope]);

  const dueMistakes = useMemo(
    () => partitionMistakeQueue(scopedMistakes).dueItems,
    [scopedMistakes],
  );

  const nextOpeningToDrill = useMemo(
    () =>
      openings.find((o) => !o.locked && o.isDue) ??
      openings.find((o) => !o.locked && o.masteryPct < 85) ??
      openings[0],
    [openings],
  );

  const topMasteredOpening = useMemo(() => {
    if (openings.length === 0) return null;
    return [...openings].sort((a, b) => b.masteryPct - a.masteryPct)[0];
  }, [openings]);

  // Derive Phase Accuracy & Time-Pressure metrics from real synced games + mistakes
  const phaseMetrics = useMemo(() => {
    const moveNumOf = (m: MistakePuzzleItem) => {
      const parsed = Number.parseInt(m.fen.split(" ")[5] ?? "18", 10);
      return Number.isFinite(parsed) ? parsed : 18;
    };
    const openingErrs = scopedMistakes.filter((m) => moveNumOf(m) <= 12).length;
    const midErrs = scopedMistakes.filter((m) => {
      const n = moveNumOf(m);
      return n > 12 && n <= 30;
    }).length;
    const endErrs = scopedMistakes.filter((m) => moveNumOf(m) > 30).length;
    const totalGames = Math.max(
      1,
      (scope !== "otb" ? (syncData?.recent_games?.length ?? 0) : 0) +
        (scope !== "online" ? otbGames.length : 0),
    );
    const hasReal = scopedMistakes.length > 0 || (syncData?.recent_games?.length ?? 0) > 0;
    const openingAcc = hasReal
      ? Math.max(52, Math.min(97, Math.round(94 - (openingErrs / totalGames) * 14)))
      : 92;
    const middleAcc = hasReal
      ? Math.max(48, Math.min(94, Math.round(86 - (midErrs / totalGames) * 15)))
      : 74;
    const endAcc = hasReal
      ? Math.max(45, Math.min(94, Math.round(84 - (endErrs / totalGames) * 18)))
      : 66;
    const lateBlunderShare =
      scopedMistakes.length > 0
        ? Math.min(
            95,
            Math.round(
              (scopedMistakes.filter((m) => moveNumOf(m) >= 22).length /
                scopedMistakes.length) *
                100,
            ),
          )
        : 58;
    return { openingAcc, middleAcc, endAcc, lateBlunderShare, hasReal };
  }, [scopedMistakes, scope, syncData, otbGames.length]);

  // Derive 5-axis Tactical Blind-Spot Radar from real mistake motifs
  const radarData = useMemo((): {
    axes: RadarAxis[];
    riskHeadline: string;
    hasRealData: boolean;
  } => {
    if (scopedMistakes.length === 0) {
      return {
        axes: [
          { label: "Hanging Pieces", score: 62 },
          { label: "Back-Rank", score: 48 },
          { label: "Pins & Skewers", score: 52 },
          { label: "Calculation Depth", score: 74 },
          { label: "Weak Squares", score: 44 },
        ],
        riskHeadline: "Calculation Cutoff (Baseline)",
        hasRealData: false,
      };
    }
    const counts = {
      hanging: 0,
      backRank: 0,
      pins: 0,
      calc: 0,
      weak: 0,
    };
    for (const m of scopedMistakes) {
      const text = `${m.opening ?? ""} ${m.coachExplanation ?? ""} ${m.severity}`.toLowerCase();
      if (text.includes("hang") || text.includes("undefended") || text.includes("blunder")) {
        counts.hanging += 1;
      } else if (text.includes("back") || text.includes("mate") || text.includes("king")) {
        counts.backRank += 1;
      } else if (text.includes("pin") || text.includes("skewer") || text.includes("fork")) {
        counts.pins += 1;
      } else if (text.includes("square") || text.includes("pawn") || text.includes("endgame")) {
        counts.weak += 1;
      } else {
        counts.calc += 1;
      }
    }
    const maxCount = Math.max(1, ...Object.values(counts));
    const toScore = (n: number) => Math.round(28 + (n / maxCount) * 66);
    const axes: RadarAxis[] = [
      { label: "Hanging Pieces", score: toScore(counts.hanging) },
      { label: "Back-Rank", score: toScore(counts.backRank) },
      { label: "Pins & Skewers", score: toScore(counts.pins) },
      { label: "Calculation Depth", score: toScore(counts.calc) },
      { label: "Weak Squares", score: toScore(counts.weak) },
    ];
    const highest = [...axes].sort((a, b) => b.score - a.score)[0];
    return {
      axes,
      riskHeadline: `${highest.label} (${highest.score >= 70 ? "High" : "Moderate"})`,
      hasRealData: true,
    };
  }, [scopedMistakes]);

  type RecentRow =
    | { kind: "otb"; key: string; sortAt: number; game: SavedWorkbenchGame }
    | { kind: "lichess"; key: string; sortAt: number; game: SyncedLichessGame };

  const recentRows = useMemo(() => {
    const otbItems: RecentRow[] =
      scope === "online"
        ? []
        : otbGames.map((g) => ({
            kind: "otb",
            key: `otb-${g.id}`,
            sortAt: Date.parse(g.savedAt) || 0,
            game: g,
          }));
    const onlineItems: RecentRow[] =
      scope === "otb"
        ? []
        : (syncData?.recent_games ?? []).map((g) => ({
            kind: "lichess",
            key: `li-${g.id}`,
            sortAt: g.created_at || 0,
            game: g,
          }));
    return [...otbItems, ...onlineItems]
      .sort((a, b) => b.sortAt - a.sortAt)
      .slice(0, 5);
  }, [scope, otbGames, syncData]);

  const topPhase =
    phaseMetrics.openingAcc >= phaseMetrics.middleAcc &&
    phaseMetrics.openingAcc >= phaseMetrics.endAcc
      ? `Opening Accuracy ${phaseMetrics.openingAcc}%`
      : phaseMetrics.middleAcc >= phaseMetrics.endAcc
        ? `Middlegame Accuracy ${phaseMetrics.middleAcc}%`
        : `Endgame Accuracy ${phaseMetrics.endAcc}%`;

  const weakestPhase =
    phaseMetrics.endAcc <= phaseMetrics.middleAcc &&
    phaseMetrics.endAcc <= phaseMetrics.openingAcc
      ? `Endgame Accuracy ${phaseMetrics.endAcc}%`
      : phaseMetrics.middleAcc <= phaseMetrics.openingAcc
        ? `Middlegame Accuracy ${phaseMetrics.middleAcc}%`
        : `Opening Accuracy ${phaseMetrics.openingAcc}%`;

  const chessDiagnostics = useMemo(() => {
    const recent = syncData?.recent_games ?? [];
    const whiteGames = recent.filter((g) => g.user_color === "white");
    const blackGames = recent.filter((g) => g.user_color === "black");
    const scorePct = (arr: SyncedLichessGame[]) => {
      if (arr.length === 0) return null;
      const pts = arr.reduce(
        (acc, g) =>
          acc + (g.result_for_user === "win" ? 1 : g.result_for_user === "draw" ? 0.5 : 0),
        0,
      );
      return Math.round((pts / arr.length) * 100);
    };
    const wPct = scorePct(whiteGames);
    const bPct = scorePct(blackGames);

    let strongerSide = "Play or sync games to compare White vs. Black scoring";
    let weakerSide: string | null = null;
    if (wPct !== null && bPct !== null) {
      if (wPct >= bPct) {
        strongerSide = `White pieces (${wPct}% score across ${whiteGames.length} games)`;
        weakerSide = `Black pieces (${bPct}% score across ${blackGames.length} games)`;
      } else {
        strongerSide = `Black pieces (${bPct}% score across ${blackGames.length} games)`;
        weakerSide = `White pieces (${wPct}% score across ${whiteGames.length} games)`;
      }
    } else if (wPct !== null) {
      strongerSide = `White pieces (${wPct}% score across ${whiteGames.length} games)`;
    } else if (bPct !== null) {
      strongerSide = `Black pieces (${bPct}% score across ${blackGames.length} games)`;
    }

    const topOps = (syncData?.top_openings ?? []).filter((o) => o.games >= 2);
    const poolOps = topOps.length > 0 ? topOps : (syncData?.top_openings ?? []);
    const strongOps = poolOps.filter((o) => o.win_rate >= 50);
    const bestOpening =
      strongOps.length > 0
        ? [...strongOps].sort(
            (a, b) => b.win_rate - a.win_rate || b.games - a.games,
          )[0]
        : null;
    const toughestOpening =
      poolOps.length > 1
        ? [...poolOps].sort(
            (a, b) => a.win_rate - b.win_rate || b.games - a.games,
          )[0]
        : null;

    const cleanestMotif = [...radarData.axes].sort((a, b) => a.score - b.score)[0];
    const blunderSummary = computeBlunderRateSummary(syncData, mistakes);
    const blunderRate =
      blunderSummary?.ratePerGame ?? syncData?.blunder_rate_per_game ?? null;

    return {
      strongerSide,
      weakerSide,
      bestOpening,
      toughestOpening,
      cleanestMotif,
      blunderRate,
      blunderRateSampleSize: blunderSummary?.analyzedGames ?? null,
    };
  }, [syncData, mistakes, radarData.axes]);

  const primaryOpponent = watchlist[0] ?? null;
  const blunderRateSummary = useMemo(
    () => computeBlunderRateSummary(syncData, mistakes),
    [syncData, mistakes],
  );
  const blunderRateLabel = useMemo(
    () => blunderRateSummary?.label ?? computeDynamicErrorRate(syncData, mistakes),
    [blunderRateSummary, syncData, mistakes],
  );
  const blunderDna = useMemo(
    () =>
      buildBlunderDnaReport(mistakes, syncData?.recent_games, {
        ...dnaFilters,
        nowMs: referenceNowMs || undefined,
      }),
    [mistakes, syncData, dnaFilters, referenceNowMs],
  );
  const effectiveCoachingRating = useMemo(() => {
    const candidates = [
      resolvePlayerEstimatedRating(syncData, otb),
      syncData?.classical?.rating ?? null,
      syncData?.rapid?.rating ?? null,
      syncData?.internal_tpr ?? null,
    ].filter((r): r is number => typeof r === "number" && Number.isFinite(r) && r > 0);
    return candidates.length > 0 ? Math.max(...candidates) : null;
  }, [syncData, otb]);
  const reactCoachResult = useMemo(
    () =>
      runDeterministicReactCoach({
        estimatedRating: effectiveCoachingRating,
        mistakes,
        syncedGames: syncData?.recent_games ?? [],
        openings,
        nowMs: referenceNowMs || undefined,
      }),
    [effectiveCoachingRating, syncData, mistakes, openings, referenceNowMs],
  );
  const syncStale = useMemo(
    () => ({
      isStale: syncHealth?.status === "error",
      reason: syncHealth?.message ?? "Last Lichess sync failed",
      lastSyncedAt: syncData?.synced_at ?? null,
    }),
    [syncHealth, syncData],
  );

  function downloadFile(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleExportAnalytics() {
    const payload = {
      exportedAt: new Date().toISOString(),
      countryCode: effectiveCountry,
      domesticFederation: fedMeta.domesticFederation,
      ratings: {
        fide: fideEntry.rating,
        domestic: domesticEntry?.rating ?? null,
        tpr30d: syncData?.internal_tpr ?? null,
        lichess: lichessPrimary,
      },
      phaseMetrics,
      blunderDna,
      blunderRateLabel,
      flaggedMovesCount: dueMistakes.length,
      openingsCount: openings.length,
      watchlistCount: watchlist.length,
    };
    downloadFile(
      JSON.stringify(payload, null, 2),
      "vyuham-analytics-export.json",
      "application/json",
    );
  }

  function handleDownloadPgns() {
    const pgns: string[] = [];
    for (const g of otbGames) if (g.pgn?.trim()) pgns.push(g.pgn.trim());
    for (const g of syncData?.recent_games ?? []) {
      if (g.pgn?.trim()) pgns.push(g.pgn.trim());
    }
    if (pgns.length === 0) return;
    downloadFile(pgns.join("\n\n"), "vyuham-games.pgn", "application/x-chess-pgn");
  }

  return (
    <AppShell section="dashboard" breadcrumb="Dashboard" surface="dark">
      <main className="mx-auto max-w-7xl xl:max-w-[1760px] space-y-4 px-4 py-4 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
        {/* (1) Country-Aware Executive KPI Bar (Wireframe v2 / Sprint 1 / Task 1.3) */}
        <ExecutiveKpiBar
          fideRating={fideEntry.rating}
          fideId={fideEntry.playerId ?? null}
          domesticFedLabel={fedMeta.domesticFederation}
          domesticRating={domesticEntry?.rating ?? null}
          domesticId={domesticEntry?.playerId ?? null}
          countryCode={effectiveCountry}
          activeFederation={otb.federation}
          membershipActive={Boolean(otb.membershipActive)}
          tpr30d={syncData?.internal_tpr ?? null}
          lichessRating={lichessPrimary}
          lichessProg={lichessProg}
          chesscomRating={null}
          blunderRateLabel={blunderRateLabel}
          blunderRateTooltip={blunderRateSummary?.tooltip ?? null}
          flaggedMovesCount={dueMistakes.length}
          tierLabel="Open Beta"
          onEditOtb={() => {
            if (!editingOtb) {
              const initialFed =
                otb.playerId || otb.rating !== null
                  ? otb.federation
                  : fedMeta.primaryFederation;
              const entry = getFedEntry(otb, initialFed);
              setOtbDraftFed(initialFed);
              setOtbDraftCountry(effectiveCountry);
              setOtbDraftMembershipActive(Boolean(otb.membershipActive));
              setOtbDraftId(entry.playerId ?? "");
              setOtbDraftName(entry.playerName ?? "");
              setOtbVerifiedName(
                entry.playerId && entry.playerName ? entry.playerName : null,
              );
              setOtbDraftRating(
                entry.rating !== null ? String(entry.rating) : "",
              );
              setOtbDraftTarget(
                entry.targetRating !== null ? String(entry.targetRating) : "",
              );
            }
            setEditingOtb((v) => !v);
          }}
        />

        {/* Inline OTB Federation Lookup Drawer */}
        {editingOtb && (
          <VyuhamCard className="p-4 sm:p-5" highlight>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#334155]">
              <div>
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Link Official OTB Rating (CFC / USCF / ECF / FIDE)
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Verify your national or FIDE ID to populate your Executive KPI Strip.
                </p>
              </div>
              <SegmentedControl
                options={[
                  { id: "CFC", label: "CFC" },
                  { id: "USCF", label: "USCF" },
                  { id: "ECF", label: "ECF" },
                  { id: "FIDE", label: "FIDE" },
                ]}
                value={otbDraftFed}
                onChange={switchOtbFederation}
              />
            </div>

            <form onSubmit={saveOtbInline} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
              <div>
                <label
                  htmlFor="otb-country-select"
                  className="mb-1 block text-xs font-semibold text-[#94A3B8]"
                >
                  Country
                </label>
                <select
                  id="otb-country-select"
                  value={
                    COUNTRY_OPTIONS.some((o) => o.code === otbDraftCountry)
                      ? otbDraftCountry
                      : "INTL"
                  }
                  onChange={(e) => {
                    const nextCountry = e.target.value;
                    setOtbDraftCountry(nextCountry);
                    const nextMeta = getFederationMetaForCountry(nextCountry);
                    switchOtbFederation(nextMeta.primaryFederation);
                  }}
                  className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-base text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                >
                  {COUNTRY_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#94A3B8]">
                  {otbDraftFed} ID
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={otbDraftId}
                    onChange={(e) => setOtbDraftId(e.target.value)}
                    placeholder={
                      otbDraftFed === "CFC"
                        ? "e.g. 176542"
                        : otbDraftFed === "USCF"
                          ? "e.g. 12345678"
                          : otbDraftFed === "ECF"
                            ? "e.g. 123456A"
                            : "FIDE ID"
                    }
                    className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-base text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  />
                  {(otbDraftFed === "CFC" || otbDraftFed === "FIDE") && (
                    <SlateButton
                      onClick={fetchOtbById}
                      disabled={otbLookupBusy}
                      className="shrink-0"
                    >
                      {otbLookupBusy ? "…" : "Fetch"}
                    </SlateButton>
                  )}
                </div>
                {otbDraftFed !== "CFC" && otbDraftFed !== "FIDE" && (
                  <p className="mt-1 text-[10px] text-[#94A3B8]">
                    Direct entry ({otbDraftFed})
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#94A3B8]">
                  Player Name
                </label>
                <input
                  type="text"
                  value={otbDraftName}
                  onChange={(e) => setOtbDraftName(e.target.value)}
                  placeholder="Official Name"
                  className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-base text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#94A3B8]">
                  Rating
                </label>
                <input
                  type="number"
                  value={otbDraftRating}
                  onChange={(e) => setOtbDraftRating(e.target.value)}
                  placeholder="1842"
                  className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 font-mono text-base text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#94A3B8]">
                  Target Rating
                </label>
                <input
                  type="number"
                  value={otbDraftTarget}
                  onChange={(e) => setOtbDraftTarget(e.target.value)}
                  placeholder="2000"
                  className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 font-mono text-base text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                />
              </div>

              <label className="sm:col-span-5 flex items-center gap-2 text-xs text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={otbDraftMembershipActive}
                  onChange={(e) => setOtbDraftMembershipActive(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#F59E0B]"
                />
                <span>
                  Membership Active ({otbDraftFed}) — displays an emerald active badge on your KPI strip.
                </span>
              </label>

              {otbNameMismatch && otbVerifiedName && (
                <label className="sm:col-span-5 flex items-center gap-2 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#FBBF24]">
                  <input
                    type="checkbox"
                    checked={otbOwnershipConfirmed}
                    onChange={(e) => setOtbOwnershipConfirmed(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#F59E0B]"
                  />
                  <span>
                    Confirm <strong>{otbVerifiedName}</strong> is my own {otbDraftFed} record.
                  </span>
                </label>
              )}

              {otbLookupError && (
                <p className="sm:col-span-5 text-xs font-medium text-[#F87171]">
                  {otbLookupError}
                </p>
              )}

              <div className="sm:col-span-5 flex items-center justify-end gap-2">
                <SlateButton onClick={() => setEditingOtb(false)}>
                  Cancel
                </SlateButton>
                <GoldButton type="submit">Save OTB Rating</GoldButton>
              </div>
            </form>
          </VyuhamCard>
        )}


        {/* Responsive Bento Grid:
             - Mobile (<md): Next Step -> Tabs -> Active tab cards
             - Portrait Tablet (md..lg): 2-col compact bento (Left: Next Step + Focus Actions + Radar | Right: Phase Accuracy + Strengths/Weaknesses + Watchlist)
             - Wide Desktop (xl+): 3-col layout */}
        <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-3 xl:grid-cols-3 xl:items-stretch xl:gap-4">
          {/* Mobile Bounded Viewport Sub-Tabs (Sprint 1: Focus / Insights / Feed) */}
          <div className="max-md:order-2 md:hidden">
            <SegmentedControl
              className="grid w-full grid-cols-3"
              options={[
                { id: "focus", label: "Focus" },
                { id: "insights", label: "Insights" },
                { id: "feed", label: "Feed" },
              ]}
              value={mobileTab}
              onChange={setMobileTab}
            />
          </div>

          {/* Left Bento Column (md..lg): Next Step + Today's 3 Focus Actions + Radar */}
          <div className="flex flex-col gap-3 max-md:contents md:col-start-1 md:row-start-1 xl:contents">
            <div className="max-md:order-1 xl:col-span-3 xl:col-start-1 xl:row-start-1">
        {/* Deterministic ReAct Coach: compact single-line pill so Today's 3 Focus Actions is the sole 3-task list */}
        {isClient && (
          <RecommendedNextStepCard
            result={reactCoachResult}
            summaryPill
            topWeaknessLabel={blunderDna.topFamilies[0]?.label ?? null}
            weakestPhaseLabel={weakestPhase}
          />
        )}

            </div>

            <div className={`max-md:order-3 md:col-start-1 xl:col-start-3 xl:row-start-3 xl:h-full ${mobileTab === "focus" ? "block" : "hidden md:block"}`}>
              {/* Column 3: Today's 3 Focus Actions */}
              <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-[#334155] bg-[#0F172A]/75 p-4">
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Today&apos;s 3 Focus Actions
                </h2>
                <div className="mt-3 space-y-2.5">
                  <div className="flex min-w-0 items-center justify-between gap-2 overflow-hidden rounded-xl border border-[#334155]/80 bg-[#1E293B]/60 px-3 py-2.5">
                    <p
                      title={
                        dueMistakes.length > 0
                          ? `1. Fix ${dueMistakes.length} Due Mistake${dueMistakes.length === 1 ? "" : "s"}`
                          : "1. All Due Mistakes Cleared"
                      }
                      className="min-w-0 flex-1 truncate text-xs font-medium text-[#F8FAFC]"
                    >
                      {dueMistakes.length > 0
                        ? `1. Fix ${dueMistakes.length} Due Mistake${dueMistakes.length === 1 ? "" : "s"}`
                        : "1. All Due Mistakes Cleared"}
                    </p>
                    <Link
                      href="/mistakes"
                      className="inline-flex min-h-[34px] shrink-0 items-center rounded-lg bg-[#F59E0B] px-3 py-1 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                    >
                      Practice Set →
                    </Link>
                  </div>

                  <div className="flex min-w-0 items-center justify-between gap-2 overflow-hidden rounded-xl border border-[#334155]/80 bg-[#1E293B]/60 px-3 py-2.5">
                    <p
                      title={
                        nextOpeningToDrill
                          ? `2. Drill ${nextOpeningToDrill.eco} ${nextOpeningToDrill.name}`
                          : "2. Drill Opening Repertoire"
                      }
                      className="min-w-0 flex-1 truncate text-xs font-medium text-[#E2E8F0]"
                    >
                      2.{" "}
                      {nextOpeningToDrill
                        ? `Drill ${nextOpeningToDrill.eco} ${nextOpeningToDrill.name}`
                        : "Drill Opening Repertoire"}
                    </p>
                    <Link
                      href="/openings"
                      className="inline-flex min-h-[34px] shrink-0 items-center rounded-lg border border-[#475569] bg-[#0F172A] px-3 py-1 text-xs font-semibold text-[#F8FAFC] transition-colors hover:bg-[#334155]"
                    >
                      Start Drill →
                    </Link>
                  </div>

                  <div className="flex min-w-0 items-center justify-between gap-2 overflow-hidden rounded-xl border border-[#334155]/80 bg-[#1E293B]/60 px-3 py-2.5">
                    {(() => {
                      const rawName = primaryOpponent?.opponentName?.trim() ?? "";
                      const isHandle = rawName !== "" && /^[^\s,@]+$/.test(rawName);
                      const label = rawName
                        ? `3. Prep vs ${isHandle ? "@" : ""}${rawName}`
                        : "3. Scout Upcoming Tournament Opponent";
                      return (
                        <p
                          title={label}
                          className="min-w-0 flex-1 truncate text-xs font-medium text-[#E2E8F0]"
                        >
                          {label}
                        </p>
                      );
                    })()}
                    <Link
                      href="/prep"
                      className="inline-flex min-h-[34px] shrink-0 items-center rounded-lg border border-[#475569] bg-[#0F172A] px-3 py-1 text-xs font-semibold text-[#F8FAFC] transition-colors hover:bg-[#334155]"
                    >
                      Open Scout →
                    </Link>
                  </div>
                </div>
              </div>
            </div>

            <div className={`max-md:order-4 xl:col-start-2 xl:row-start-4 xl:h-full ${mobileTab === "insights" ? "block" : "hidden md:block"}`}>
          {/* Card B: Tactical Blind-Spot Analysis Radar */}
          <VyuhamCard className="block h-full p-3.5 sm:p-4">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-[#F59E0B]" aria-hidden="true">⚠</span>
              <h2 className="text-sm font-bold text-[#F8FAFC]">
                Tactical Blind-Spot Analysis
              </h2>
            </div>
            <TacticalRadarChart
              axes={radarData.axes}
              riskHeadline={radarData.riskHeadline}
              hasRealData={radarData.hasRealData}
            />
          </VyuhamCard>

            </div>
          </div>

          {/* Right Bento Column (md..lg): Phase Accuracy + Compact Strengths/Weaknesses + Watchlist */}
          <div className="flex flex-col gap-3 max-md:contents md:col-start-2 md:row-start-1 xl:contents">
            <div className={`max-md:order-3 xl:col-start-1 xl:row-start-4 xl:h-full ${mobileTab === "insights" ? "block" : "hidden md:block"}`}>
          {/* Card A: Phase Accuracy & Time Pressure */}
          <VyuhamCard className="block h-full p-3.5 sm:p-4">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[#F59E0B]" aria-hidden="true">◎</span>
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Phase Accuracy &amp; Time Pressure
                </h2>
              </div>
              {!phaseMetrics.hasReal && (
                <StatusPill tone="slate">Baseline</StatusPill>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-xs">
                  <span className="font-semibold text-[#F8FAFC]">
                    Opening: {phaseMetrics.openingAcc}%
                  </span>
                  <span className="font-mono font-bold tabular-nums text-emerald-400">
                    {phaseMetrics.openingAcc}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
                  <div
                    className="h-full rounded-full bg-[#10B981] transition-all"
                    style={{ width: `${phaseMetrics.openingAcc}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-xs">
                  <span className="font-semibold text-[#F8FAFC]">
                    Middlegame: {phaseMetrics.middleAcc}%
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[#FBBF24]">
                    {phaseMetrics.middleAcc}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
                  <div
                    className="h-full rounded-full bg-[#F59E0B] transition-all"
                    style={{ width: `${phaseMetrics.middleAcc}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-xs">
                  <span className="font-semibold text-[#F8FAFC]">
                    Endgame: {phaseMetrics.endAcc}%
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[#F87171]">
                    {phaseMetrics.endAcc}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
                  <div
                    className="h-full rounded-full bg-[#EF4444] transition-all"
                    style={{ width: `${phaseMetrics.endAcc}%` }}
                  />
                </div>
              </div>

              <div className="pt-1">
                <div className="mb-1.5 flex items-baseline justify-between text-xs">
                  <span className="font-semibold text-[#F8FAFC]">
                    Late-Game Errors (Move 22+): {phaseMetrics.lateBlunderShare}%
                  </span>
                  <span className="text-[#F59E0B]" aria-hidden="true">⚠</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
                  <div
                    className="h-full rounded-full bg-[#F59E0B] transition-all"
                    style={{ width: `${phaseMetrics.lateBlunderShare}%` }}
                  />
                </div>
              </div>
            </div>
          </VyuhamCard>

            </div>

            <div className={`max-md:order-3 xl:contents ${mobileTab === "focus" ? "block" : "hidden md:block"}`}>
              <VyuhamCard className="p-3.5 sm:p-4 xl:contents">
                <div className="xl:col-span-3 xl:col-start-1 xl:row-start-2 xl:px-0.5 xl:py-0">
            <div className="mb-3 flex items-start justify-between gap-2.5 sm:items-center xl:mb-0">
              <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F59E0B]/15 text-[#F59E0B] ring-1 ring-[#F59E0B]/30">
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M18 18.72a9.094 9.094 0 0 0 3.741-.479 3 3 0 0 0-4.682-2.72m.94 3.198.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0 1 12 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 0 1 6 18.719m12 0a5.971 5.971 0 0 0-.941-3.197m0 0A5.995 5.995 0 0 0 12 12.75a5.995 5.995 0 0 0-5.058 2.772m0 0a3 3 0 0 0-4.681 2.72 8.986 8.986 0 0 0 3.74.477m.94-3.197a5.971 5.971 0 0 0-.94 3.197M15 6.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm-13.5 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z" />
                  </svg>
                </span>
                <h1 className="min-w-0 break-words text-base font-bold leading-tight tracking-tight text-[#F8FAFC] sm:text-lg">
                  Player Strengths, Weaknesses &amp; Focus Areas
                </h1>
              </div>

              <select
                data-testid="dashboard-scope-select"
                aria-label="Filter games scope"
                value={scope}
                onChange={(e) => setScope(e.target.value as DataScope)}
                className="shrink-0 rounded-xl border border-[#334155] bg-[#0F172A] px-2.5 py-1.5 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:hidden"
              >
                <option value="all">All Games</option>
                <option value="otb">OTB Games</option>
                <option value="online">Online</option>
              </select>

              <div className="hidden sm:block">
                <SegmentedControl
                  options={[
                    { id: "all", label: "All Games" },
                    { id: "otb", label: "OTB Games" },
                    { id: "online", label: "Online" },
                  ]}
                  value={scope}
                  onChange={setScope}
                />
              </div>
            </div>

                </div>
                <div className="grid gap-3 xl:contents">
                  <div className="xl:col-start-1 xl:row-start-3 xl:h-full">
              {/* Column 1: Core Strengths */}
              <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-950/45 via-[#0F172A]/80 to-[#0F172A]/90 p-4">
                <h2 className="min-w-0 text-sm font-bold text-[#F8FAFC]">
                  Core Strengths
                </h2>
                <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#E2E8F0]">
                  <li className="flex min-w-0 items-start gap-2 overflow-hidden">
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">✓</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Top Phase:</strong> {topPhase}
                    </span>
                  </li>
                  <li className="flex min-w-0 items-start gap-2 overflow-hidden">
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">✓</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Highest-Scoring Opening:</strong>{" "}
                      {chessDiagnostics.bestOpening ? (
                        <>
                          <span className="mr-1 inline-block rounded bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]">
                            {chessDiagnostics.bestOpening.eco}
                          </span>
                          <span>
                            {chessDiagnostics.bestOpening.name} ({chessDiagnostics.bestOpening.win_rate}% score · {chessDiagnostics.bestOpening.games}g)
                          </span>
                        </>
                      ) : topMasteredOpening && topMasteredOpening.masteryPct > 0 ? (
                        <>
                          <span className="mr-1 inline-block rounded bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]">
                            {topMasteredOpening.eco}
                          </span>
                          <span>
                            {topMasteredOpening.name} ({topMasteredOpening.masteryPct}% mastered)
                          </span>
                        </>
                      ) : (
                        "Building sample — no opening ≥50% yet"
                      )}
                    </span>
                  </li>
                  <li className={`${showAllStrengths ? "flex" : "hidden xl:flex"} min-w-0 items-start gap-2 overflow-hidden`}>
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">✓</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Stronger Color:</strong>{" "}
                      {chessDiagnostics.strongerSide}
                    </span>
                  </li>
                  <li className={`${showAllStrengths ? "flex" : "hidden xl:flex"} min-w-0 items-start gap-2 overflow-hidden`}>
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">✓</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Cleanest Tactical Area:</strong>{" "}
                      {chessDiagnostics.cleanestMotif.label} (lowest error rate)
                    </span>
                  </li>
                </ul>
                <button
                  type="button"
                  data-testid="strengths-show-all-btn"
                  onClick={() => setShowAllStrengths((v) => !v)}
                  className="mt-2.5 self-start text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 xl:hidden"
                >
                  {showAllStrengths ? "Show less" : "Show all (4)"}
                </button>
              </div>

                  </div>
                  <div className="xl:col-start-2 xl:row-start-3 xl:h-full">
              {/* Column 2: Primary Weaknesses */}
              <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-[#F59E0B]/30 bg-gradient-to-br from-amber-950/35 via-[#0F172A]/80 to-[#0F172A]/90 p-4">
                <h2 className="min-w-0 text-sm font-bold text-[#F8FAFC]">
                  Primary Weaknesses
                </h2>
                <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#E2E8F0]">
                  <li className="flex min-w-0 items-start gap-2 overflow-hidden">
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">⚠</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Weakest Phase:</strong> {weakestPhase}
                    </span>
                  </li>
                  <li className="flex min-w-0 items-start gap-2 overflow-hidden">
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">⚠</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Toughest Opening:</strong>{" "}
                      {chessDiagnostics.toughestOpening ? (
                        <>
                          <span className="mr-1 inline-block rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#F87171]">
                            {chessDiagnostics.toughestOpening.eco}
                          </span>
                          <span>
                            {chessDiagnostics.toughestOpening.name} ({chessDiagnostics.toughestOpening.win_rate}% as {chessDiagnostics.toughestOpening.color})
                          </span>
                        </>
                      ) : chessDiagnostics.weakerSide ? (
                        chessDiagnostics.weakerSide
                      ) : (
                        "Sync more games to isolate opening leaks"
                      )}
                    </span>
                  </li>
                  <li className={`${showAllWeaknesses ? "flex" : "hidden xl:flex"} min-w-0 items-start gap-2 overflow-hidden`}>
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">⚠</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Top Root-Cause Family:</strong>{" "}
                      {blunderDna.topFamilies[0]
                        ? `${blunderDna.topFamilies[0].label} · ${blunderDna.topFamilies[0].rootCauseTag}`
                        : "Sync games to isolate recurring root causes"}
                    </span>
                  </li>
                  <li className={`${showAllWeaknesses ? "flex" : "hidden xl:flex"} min-w-0 items-start gap-2 overflow-hidden`}>
                    <span className="mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true">⚠</span>
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="text-[#F8FAFC]">Active Mistake Queue:</strong>{" "}
                      {dueMistakes.length} due drill{dueMistakes.length === 1 ? "" : "s"}
                      {chessDiagnostics.blunderRate !== null
                        ? ` (${chessDiagnostics.blunderRate.toFixed(1)} blunders/game${chessDiagnostics.blunderRateSampleSize ? ` · n=${chessDiagnostics.blunderRateSampleSize}` : ""})`
                        : ""}
                    </span>
                  </li>
                </ul>
                <button
                  type="button"
                  data-testid="weaknesses-show-all-btn"
                  onClick={() => setShowAllWeaknesses((v) => !v)}
                  className="mt-2.5 self-start text-[11px] font-semibold text-[#FBBF24] hover:text-[#FDE68A] xl:hidden"
                >
                  {showAllWeaknesses ? "Show less" : "Show all (4)"}
                </button>
              </div>

                  </div>
                </div>
              </VyuhamCard>
            </div>

            <div className={`max-md:order-5 xl:col-start-3 xl:row-start-4 xl:h-full ${mobileTab === "feed" ? "block" : "hidden md:block"}`}>
          {/* Card C: Pre-Round Tournament Watchlist (Live IndexedDB Watchlist) */}
          <VyuhamCard className="flex h-full flex-col justify-between p-3.5 sm:p-4">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-[#F59E0B]" aria-hidden="true">🎯</span>
                  <h2 className="whitespace-nowrap text-sm font-bold text-[#F8FAFC]">
                    Watchlist
                  </h2>
                </div>
                <StatusPill tone="success" className="shrink-0 whitespace-nowrap">
                  Offline Ready
                </StatusPill>
              </div>

              {watchlist.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#334155] bg-[#0F172A]/60 p-4 text-center">
                  <p className="text-xs font-semibold text-[#F8FAFC]">
                    No opponents pinned yet
                  </p>
                  <p className="mt-1 text-xs text-[#94A3B8]">
                    Scout your section pairings in Tournament Prep to cache dossiers for zero-Wi-Fi hall review.
                  </p>
                  <Link
                    href="/prep"
                    className="mt-3 inline-flex min-h-[38px] items-center rounded-xl bg-[#F59E0B] px-3.5 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                  >
                    Scout First Opponent →
                  </Link>
                </div>
              ) : (
                <div className="space-y-2">
                  {watchlist.slice(0, 3).map((entry, idx) => {
                    const p = entry.payload as {
                      ratings?: { rapid?: number | null; classical?: number | null; blitz?: number | null };
                      as_white?: { eco: string; name: string }[];
                      as_black?: { eco: string; name: string }[];
                    } | null;
                    const cachedRating =
                      p?.ratings?.classical ?? p?.ratings?.rapid ?? p?.ratings?.blitz ?? null;
                    const topOp = p?.as_white?.[0] ?? p?.as_black?.[0] ?? null;
                    return (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/75 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-[#F8FAFC]">
                            {idx + 1}. @{entry.opponentName}
                            {cachedRating ? (
                              <span className="ml-1 font-mono font-normal text-[#94A3B8]">
                                ({cachedRating})
                              </span>
                            ) : null}
                          </p>
                          <p className="truncate text-[11px] text-[#94A3B8]">
                            {entry.platform === "lichess" ? "Lichess" : "Chess.com"} ·{" "}
                            {topOp ? `${topOp.eco} ${topOp.name}` : "Dossier cached"}
                          </p>
                        </div>
                        <Link
                          href="/prep"
                          className="shrink-0 rounded-lg border border-[#475569] bg-[#1E293B] px-2.5 py-1.5 text-[11px] font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                        >
                          Review Prep →
                        </Link>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <p className="mt-4 border-t border-[#334155] pt-3 text-[11px] text-[#94A3B8]">
              {watchlist.length} Opponent{watchlist.length === 1 ? "" : "s"} Cached Offline · Built-in Analysis Engine Ready
            </p>
          </VyuhamCard>
            </div>
          </div>
        </div>

        {/* (3b) Blunder DNA Widget (Task 1.5) + Threat Lab Telemetry (Task 1.6) */}
        <div
          className={`space-y-3 ${
            mobileTab === "insights" ? "block" : "hidden md:block"
          }`}
        >
          <BlunderDnaCard
            report={blunderDna}
            filters={dnaFilters}
            onFiltersChange={setDnaFilters}
            syncStale={syncStale}
            threatLabFooter={{
              ...threatLabStats,
              unsolvedTrapCount: blunderDna.hopeChessCounts.hope_chess_trap_based ?? 0,
            }}
          />
        </div>

        {/* (4) Recent Games + Executive Actions & Offline Readiness */}
        <div
          className={`grid gap-5 xl:grid-cols-3 ${
            mobileTab === "feed" ? "block" : "hidden md:grid"
          }`}
        >
          <VyuhamCard className="p-4 sm:p-5 xl:col-span-2">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Recent Games ({scope === "all" ? "All Sources" : scope === "otb" ? "OTB" : "Online"})
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Click any game to launch Analysis Studio with move-by-move engine evaluation.
                </p>
              </div>
              <Link
                href="/games"
                className="shrink-0 text-xs font-semibold text-[#FBBF24] hover:underline"
              >
                Open Full Ledger →
              </Link>
            </div>

            {!isClient && recentRows.length === 0 ? (
              <div data-testid="dashboard-games-skeleton" className="space-y-2.5 py-2" aria-busy="true">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-11 animate-pulse rounded-xl bg-[#0F172A]/70"
                  />
                ))}
              </div>
            ) : recentRows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/50 py-6 text-center text-xs text-[#94A3B8]">
                No games in this scope yet. Connect Lichess above or use{" "}
                <strong className="text-[#F8FAFC]">+ Import / Scan OTB</strong>.
              </p>
            ) : (
              <div className="divide-y divide-[#334155]/80">
                {recentRows.map((row) =>
                  row.kind === "lichess" ? (
                    <div
                      key={row.key}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-bold ${
                            row.game.result_for_user === "win"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : row.game.result_for_user === "loss"
                                ? "bg-rose-500/20 text-[#F87171]"
                                : "bg-[#334155] text-[#94A3B8]"
                          }`}
                        >
                          {row.game.result_for_user === "win"
                            ? "W"
                            : row.game.result_for_user === "loss"
                              ? "L"
                              : "D"}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#F8FAFC]">
                            vs. {row.game.opponent_name}
                            {row.game.opponent_rating ? (
                              <span className="ml-1 font-mono font-normal text-[#94A3B8]">
                                ({row.game.opponent_rating})
                              </span>
                            ) : null}
                          </p>
                          <p className="truncate text-[11px] text-[#94A3B8]">
                            {row.game.eco ? `${row.game.eco} · ` : ""}
                            {row.game.opening_name ?? "Lichess Game"} ·{" "}
                            {formatShortDate(row.game.created_at)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openLichessGameInStudio(row.game)}
                        className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1.5 text-[11px] font-semibold text-[#FBBF24] hover:border-[#F59E0B] hover:bg-[#334155]"
                      >
                        Analyze →
                      </button>
                    </div>
                  ) : (
                    <div
                      key={row.key}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="inline-flex h-6 shrink-0 items-center justify-center rounded-lg bg-[#F59E0B]/20 px-1.5 font-mono text-[10px] font-bold text-[#FBBF24]">
                          OTB
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#F8FAFC]">
                            {row.game.white} vs. {row.game.black}
                          </p>
                          <p className="truncate text-[11px] text-[#94A3B8]">
                            {row.game.title} · {row.game.result}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openOtbGameInStudio(row.game)}
                        className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1.5 text-[11px] font-semibold text-[#FBBF24] hover:border-[#F59E0B] hover:bg-[#334155]"
                      >
                        Analyze →
                      </button>
                    </div>
                  ),
                )}
              </div>
            )}
          </VyuhamCard>

          <VyuhamCard className="mt-5 flex flex-col justify-between p-4 sm:p-5 xl:mt-0">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Executive Actions &amp; Offline Readiness
                </h2>
                <StatusPill tone="success" className="shrink-0">
                  Ready
                </StatusPill>
              </div>
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleExportAnalytics}
                  className="flex w-full items-center justify-between rounded-xl border border-[#334155] bg-[#0F172A]/75 px-3.5 py-2.5 text-left text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                >
                  <span>Export Analytics (JSON)</span>
                  <span aria-hidden="true">↓</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPgns}
                  disabled={otbGames.length === 0 && (syncData?.recent_games?.length ?? 0) === 0}
                  className="flex w-full items-center justify-between rounded-xl border border-[#334155] bg-[#0F172A]/75 px-3.5 py-2.5 text-left text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>Download PGNs (.pgn)</span>
                  <span aria-hidden="true">↓</span>
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-1.5 border-t border-[#334155] pt-3 text-[11px] text-[#94A3B8]">
              <div className="flex items-center justify-between">
                <span>Offline Opening Lines</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    openings.length > 0 ? "text-[#E2E8F0]" : "text-[#64748B]"
                  }`}
                >
                  {openings.length}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Cached Watchlist Dossiers</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    watchlist.length > 0 ? "text-[#E2E8F0]" : "text-[#64748B]"
                  }`}
                >
                  {watchlist.length}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Due Mistake Drills</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    dueMistakes.length > 0
                      ? "text-[#FBBF24]"
                      : "text-[#64748B]"
                  }`}
                >
                  {dueMistakes.length}
                </span>
              </div>
            </div>
          </VyuhamCard>
        </div>

        {/* Compact Learn & Board-Vision Lab Progress Strip */}
        <VyuhamCard
          data-testid="dashboard-learn-vision-card"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                Learn &amp; Board-Vision
              </p>
              <p className="hidden text-xs font-semibold text-[#F8FAFC] sm:block">
                Socratic Track, Endgames &amp; Coordinate Reflexes
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
              <span className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[#CBD5E1]">
                Gate 0:{" "}
                <strong className="font-mono text-[#F8FAFC]">
                  {gate0Mastery.completed}/{gate0Mastery.total}
                </strong>
              </span>
              <span className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[#CBD5E1]">
                Endgames:{" "}
                <strong className="font-mono text-[#F8FAFC]">
                  {endgameCompleted}/{endgameTotal}
                </strong>
              </span>
              <span className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[#CBD5E1]">
                Best 30s Sprint:{" "}
                <strong className="font-mono text-[#FBBF24]">
                  {visionLabStats.bestSprintScore}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/learn"
              className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
            >
              Open Learn Hub →
            </Link>
            <Link
              href="/learn/vision"
              className="rounded-xl bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
            >
              30s Vision Sprint →
            </Link>
          </div>
        </VyuhamCard>
      </main>
    </AppShell>
  );
}
