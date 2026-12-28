"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
import { useIsClient } from "@/lib/clientHydration";
import { AppShell } from "@/components/shell/AppShell";
import {
  GoldButton,
  PaginationBar,
  SegmentedControl,
  SlateButton,
  StatusPill,
  VyuhamCard,
} from "@/components/ui/vyuham/VyuhamPrimitives";
import { buildWarmupUrl } from "@/lib/chess/warmupParser";
import {
  deleteScoutWatchlistEntry,
  getAllScoutWatchlistEntries,
  putScoutWatchlistEntry,
  type ScoutWatchlistEntry,
} from "@/lib/storage/offlineDb";
import {
  buildDossierMarkdown,
  buildOtbPublicLookupLinks,
  buildRatingBandFallbackPlan,
  formatOpponentDisplayName,
} from "@/lib/prep/fallbackPlan";
import {
  loadOpeningMastery,
  type OpeningMasteryNode,
} from "@/lib/training/hub";

interface ScoutRatings {
  rapid: number | null;
  classical: number | null;
  blitz: number | null;
}

interface ScoutRecentForm {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
}

interface ScoutOpeningLine {
  eco: string;
  name: string;
  games: number;
  recent_30d_games: number;
  weighted_share_pct: number;
  win_rate: number;
  sample_moves_san: string[];
  warmup_color_for_you: "white" | "black";
}

interface OpponentScoutResponse {
  platform: "lichess" | "chesscom" | "otb";
  username: string;
  profile_url: string;
  federation?: string | null;
  federation_id?: string | null;
  ratings: ScoutRatings;
  total_games_sampled: number;
  recent_30d_games: number;
  recent_form: ScoutRecentForm;
  blunder_rate_per_game: number | null;
  avg_acpl: number | null;
  analyzed_games: number;
  avg_game_moves: number | null;
  style_notes: string[];
  as_white: ScoutOpeningLine[];
  as_black: ScoutOpeningLine[];
  scouted_at: string;
  hall_notes?: string;
  linked_handle?: {
    platform: "lichess" | "chesscom";
    username: string;
  } | null;
}

interface FederationPlayerMatch {
  source: "FIDE" | "CFC";
  player_id: string;
  name: string;
  title?: string | null;
  federation?: string | null;
  year?: number | null;
  standard_rating?: number | null;
  rapid_rating?: number | null;
  blitz_rating?: number | null;
  fide_id?: string | null;
  profile_url: string;
}

interface OnlineHandleCandidate {
  platform: "lichess" | "chesscom";
  username: string;
  title?: string | null;
  rating?: number | null;
}

interface OpponentLookupResponse {
  query: string;
  players: FederationPlayerMatch[];
  handle_candidates: OnlineHandleCandidate[];
}

type ScoutMode = "directory" | "lichess" | "chesscom" | "pgn";

const WATCHLIST_PAGE_SIZE = 6;
const NUMERIC_ID_RE = /^[0-9]{1,12}$/;

function formatAge(iso: string): string {
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(iso)) / 1000),
  );
  if (!Number.isFinite(diffSec)) return "Cached";
  if (diffSec < 60) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const EMPTY_WATCHLIST: ScoutWatchlistEntry[] = [];
let cachedPrepWatchlist: ScoutWatchlistEntry[] | null = null;

function readCachedPrepWatchlist(): ScoutWatchlistEntry[] | null {
  return cachedPrepWatchlist;
}

function writeCachedPrepWatchlist(entries: ScoutWatchlistEntry[]): void {
  cachedPrepWatchlist = entries;
}

export default function OpponentPrepPage() {
  const isClient = useIsClient();
  const [offlinePopoverOpen, setOfflinePopoverOpen] = useState(false);
  const offlinePopoverRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<ScoutMode>("directory");
  const [queryInput, setQueryInput] = useState("");
  const [pgnOpponentName, setPgnOpponentName] = useState("");
  const [pgnRating, setPgnRating] = useState("");
  const [pgnFed, setPgnFed] = useState<string>("");
  const [pgnFedId, setPgnFedId] = useState<string>("");
  const [pgnText, setPgnText] = useState("");
  const pgnFileInputRef = useRef<HTMLInputElement | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] =
    useState<OpponentLookupResponse | null>(null);
  const [reportOverride, setReport] = useState<OpponentScoutResponse | null | undefined>(
    undefined,
  );
  const [watchlistOverride, setWatchlist] = useState<ScoutWatchlistEntry[] | null>(
    null,
  );
  const [watchlistReadyOverride, setWatchlistReady] = useState(false);
  const [watchlistPage, setWatchlistPage] = useState(1);
  const [searchDrawerOpenOverride, setSearchDrawerOpenRaw] = useState<boolean | undefined>(
    undefined,
  );
  const [isOnlineOverride, setIsOnline] = useState<boolean | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const [inlinePlatform, setInlinePlatform] = useState<"lichess" | "chesscom">("lichess");
  const [inlineHandleDraft, setInlineHandleDraft] = useState<{
    key: string;
    value: string;
  } | null>(null);
  const [fallbackOverride, setFallbackOverride] = useState<{
    key: string;
    enabled: boolean;
  } | null>(null);
  const [hallNotesDraft, setHallNotesDraft] = useState<{
    key: string;
    value: string;
  } | null>(null);

  const cachedWatchlist = useMemo(
    () => (isClient ? readCachedPrepWatchlist() : null),
    [isClient],
  );
  const watchlist = watchlistOverride ?? cachedWatchlist ?? EMPTY_WATCHLIST;
  const watchlistReady = watchlistReadyOverride || cachedWatchlist !== null;
  const report =
    reportOverride !== undefined
      ? reportOverride
      : watchlist.length > 0 && watchlist[0].payload
        ? (watchlist[0].payload as OpponentScoutResponse)
        : null;
  const activeDossierKey = report
    ? `${report.platform}:${report.username.toLowerCase()}`
    : "";
  const inlineHandleValue =
    inlineHandleDraft && inlineHandleDraft.key === activeDossierKey
      ? inlineHandleDraft.value
      : "";
  const fallbackEnabled = report
    ? fallbackOverride && fallbackOverride.key === activeDossierKey
      ? fallbackOverride.enabled
      : report.total_games_sampled === 0
    : false;
  const hallNotesValue = report
    ? hallNotesDraft && hallNotesDraft.key === activeDossierKey
      ? hallNotesDraft.value
      : (report.hall_notes ?? "")
    : "";
  const coreLines = useMemo<OpeningMasteryNode[]>(() => {
    if (!isClient) return [];
    try {
      const all = loadOpeningMastery();
      const sortBest = (a: OpeningMasteryNode, b: OpeningMasteryNode) =>
        b.masteryPct - a.masteryPct || b.sourceGames - a.sourceGames;
      const white = all.filter((n) => n.color === "white").sort(sortBest).slice(0, 2);
      const black = all.filter((n) => n.color === "black").sort(sortBest).slice(0, 2);
      return [...white, ...black];
    } catch {
      return [];
    }
  }, [isClient]);
  const fallbackPlan = useMemo(
    () => (report ? buildRatingBandFallbackPlan(report.ratings) : null),
    [report],
  );
  const publicLookupLinks = useMemo(
    () =>
      report
        ? buildOtbPublicLookupLinks({
            name: report.username,
            federation: report.federation,
            federationId: report.federation_id,
            profileUrl: report.profile_url,
          })
        : [],
    [report],
  );
  const searchDrawerOpen =
    searchDrawerOpenOverride !== undefined
      ? searchDrawerOpenOverride
      : watchlistReady && watchlist.length === 0;
  const isOnline =
    isOnlineOverride !== undefined
      ? isOnlineOverride
      : isClient && typeof navigator !== "undefined"
        ? navigator.onLine
        : true;

  function setSearchDrawerOpen(next: boolean | ((prev: boolean) => boolean)) {
    setSearchDrawerOpenRaw((prev) => {
      const current = prev !== undefined ? prev : watchlistReady && watchlist.length === 0;
      return typeof next === "function" ? next(current) : next;
    });
  }

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }

  useEffect(() => {
    let active = true;
    void getAllScoutWatchlistEntries()
      .then((entries) => {
        writeCachedPrepWatchlist(entries);
        if (!active) return;
        setWatchlist(entries);
        setWatchlistReady(true);
      })
      .catch(() => {
        if (active) setWatchlistReady(true);
      });

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!offlinePopoverOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        offlinePopoverRef.current &&
        !offlinePopoverRef.current.contains(event.target as Node)
      ) {
        setOfflinePopoverOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOfflinePopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [offlinePopoverOpen]);

  async function scoutOnlineHandle(
    platform: "lichess" | "chesscom",
    handle: string,
  ) {
    const clean = handle.trim();
    if (!clean) {
      setError("Enter a username to scout.");
      return;
    }
    if (!isOnline) {
      const cached = watchlist.find(
        (w) =>
          w.opponentName.toLowerCase() === clean.toLowerCase() &&
          w.platform === platform,
      );
      if (cached?.payload) {
        setReport(cached.payload as OpponentScoutResponse);
        setError(null);
        showToast(`Loaded @${cached.opponentName} from offline cache`);
        return;
      }
      setError(
        "Offline Ready mode active — pick a cached opponent from your Offline Watchlist.",
      );
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<OpponentScoutResponse>(
        `/scout/${platform}/${encodeURIComponent(clean)}?max_games=60`,
      );
      setReport(data);
      setLookupResult(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not fetch opponent games right now.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function runDirectoryLookup(rawQuery: string) {
    const clean = rawQuery.trim();
    if (clean.length < 2) {
      setError("Enter a player name, CFC ID, or FIDE ID (at least 2 characters).");
      return;
    }
    if (!isOnline) {
      const cached = watchlist.find((w) =>
        w.opponentName.toLowerCase().includes(clean.toLowerCase()),
      );
      if (cached?.payload) {
        setReport(cached.payload as OpponentScoutResponse);
        setError(null);
        showToast(`Loaded ${cached.opponentName} from offline cache`);
        return;
      }
      setError("You are offline — select a cached opponent from your Offline Watchlist.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<OpponentLookupResponse>(
        `/scout/lookup?q=${encodeURIComponent(clean)}`,
      );
      setLookupResult(data);
      if (data.players.length === 0 && data.handle_candidates.length === 0) {
        setError(
          `No FIDE/CFC profile or Lichess handle matched "${clean}". You can still upload their OTB games under the "OTB PGN" tab or pin a manual OTB dossier.`,
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not search player directory right now.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = queryInput.trim();
    if (!clean) {
      setError("Enter a player name, CFC/FIDE ID, or online handle.");
      return;
    }

    // Smart auto-detection: if user typed spaces or a numeric CFC/FIDE ID while on Lichess/Chess.com,
    // automatically switch to Name / CFC / FIDE lookup instead of throwing a handle validation error!
    if (
      mode === "directory" ||
      ((mode === "lichess" || mode === "chesscom") &&
        (clean.includes(" ") || NUMERIC_ID_RE.test(clean)))
    ) {
      if (mode !== "directory") setMode("directory");
      await runDirectoryLookup(clean);
      return;
    }

    if (mode === "lichess" || mode === "chesscom") {
      await scoutOnlineHandle(mode, clean);
    }
  }

  async function openFederationDossier(player: FederationPlayerMatch) {
    setPgnOpponentName(player.name);
    setPgnRating(
      player.standard_rating
        ? String(player.standard_rating)
        : player.rapid_rating
          ? String(player.rapid_rating)
          : "",
    );
    setPgnFed(player.source);
    setPgnFedId(player.player_id);

    const fideId =
      player.fide_id || (player.source === "FIDE" ? player.player_id : null);

    if (isOnline && fideId) {
      setBusy(true);
      setError(null);
      try {
        const data = await apiFetch<OpponentScoutResponse>(
          `/scout/fide/${encodeURIComponent(fideId)}?name=${encodeURIComponent(player.name)}&max_games=40`,
        );
        setReport(data);
        setLookupResult(null);
        showToast(
          data.total_games_sampled > 0
            ? `Scouted ${data.total_games_sampled} games for ${player.name}`
            : `Loaded ${player.source} profile for ${player.name}`,
        );
        return;
      } catch {
        // Fall through to local federation profile stub if live fetch fails
      } finally {
        setBusy(false);
      }
    }

    const nowIso = new Date().toISOString();
    const otbReport: OpponentScoutResponse = {
      platform: "otb",
      username: player.name,
      profile_url: player.profile_url,
      federation: player.source,
      federation_id: player.player_id,
      ratings: {
        classical: player.standard_rating ?? null,
        rapid: player.rapid_rating ?? null,
        blitz: player.blitz_rating ?? null,
      },
      total_games_sampled: 0,
      recent_30d_games: 0,
      recent_form: { games: 0, wins: 0, draws: 0, losses: 0, win_rate: 0 },
      blunder_rate_per_game: null,
      avg_acpl: null,
      analyzed_games: 0,
      avg_game_moves: null,
      style_notes: [
        `Official ${player.source} #${player.player_id}${player.federation ? ` (${player.federation})` : ""} profile loaded. No public Lichess/Chess.com handle auto-linked (common for youth & OTB-only profiles). Link a known handle below, attach OTB PGNs, or use Rating-Band Fallback prep.`,
      ],
      as_white: [],
      as_black: [],
      scouted_at: nowIso,
    };
    setReport(otbReport);
    showToast(`Loaded ${player.source} profile for ${player.name}`);
  }

  function prefillPgnFromFederation(player: FederationPlayerMatch) {
    setPgnOpponentName(player.name);
    setPgnRating(
      player.standard_rating
        ? String(player.standard_rating)
        : player.rapid_rating
          ? String(player.rapid_rating)
          : "",
    );
    setPgnFed(player.source);
    setPgnFedId(player.player_id);
    setMode("pgn");
    setError(null);
  }

  async function syncPinnedEntryIfSaved(
    nextReport: OpponentScoutResponse,
    previousId?: string | null,
  ) {
    const nextId = `${nextReport.platform}:${nextReport.username.toLowerCase()}`;
    const wasSaved = watchlist.some(
      (w) => w.id === nextId || (previousId && w.id === previousId),
    );
    if (!wasSaved) return;
    const entry: ScoutWatchlistEntry = {
      id: nextId,
      opponentName: nextReport.username,
      platform: nextReport.platform,
      payload: nextReport,
      cachedAt: new Date().toISOString(),
    };
    const optimistic = [
      entry,
      ...watchlist.filter((w) => w.id !== nextId && (!previousId || w.id !== previousId)),
    ].slice(0, 8);
    writeCachedPrepWatchlist(optimistic);
    setWatchlist(optimistic);
    try {
      if (previousId && previousId !== nextId) {
        await deleteScoutWatchlistEntry(previousId);
      }
      const updated = await putScoutWatchlistEntry(entry);
      writeCachedPrepWatchlist(updated);
      setWatchlist(updated);
    } catch {
      // Keep optimistic state if IDB throws
    }
  }

  async function handlePgnScout(e: React.FormEvent) {
    e.preventDefault();
    if (!pgnOpponentName.trim() || !pgnText.trim()) {
      setError("Enter the opponent's name and paste or upload their PGN games.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const parsedRating = Number.parseInt(pgnRating, 10);
      const prevId =
        report &&
        report.username.toLowerCase() === pgnOpponentName.trim().toLowerCase()
          ? `${report.platform}:${report.username.toLowerCase()}`
          : null;
      const preservedNotes =
        report &&
        report.username.toLowerCase() === pgnOpponentName.trim().toLowerCase()
          ? hallNotesValue
          : undefined;
      const data = await apiFetch<OpponentScoutResponse>("/scout/pgn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          opponent_name: pgnOpponentName.trim(),
          pgn_text: pgnText,
          rating:
            Number.isFinite(parsedRating) &&
            parsedRating >= 100 &&
            parsedRating <= 3500
              ? parsedRating
              : null,
          federation: pgnFed || null,
          federation_id: pgnFedId || null,
        }),
      });
      const merged: OpponentScoutResponse = preservedNotes
        ? { ...data, hall_notes: preservedNotes }
        : data;
      setReport(merged);
      setLookupResult(null);
      await syncPinnedEntryIfSaved(merged, prevId);
      showToast(`Built OTB dossier from ${data.total_games_sampled} games`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not parse opponent PGN.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function linkHandleToCurrentReport(e: React.FormEvent) {
    e.preventDefault();
    if (!report) return;
    const clean = inlineHandleValue.trim().replace(/^@+/, "");
    if (!clean) {
      setError(`Enter a ${inlinePlatform === "lichess" ? "Lichess" : "Chess.com"} handle to link.`);
      return;
    }
    if (!isOnline) {
      setError("Connect to the network to scan and link a live online handle.");
      return;
    }
    const previousReport = report;
    const previousId = `${previousReport.platform}:${previousReport.username.toLowerCase()}`;
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<OpponentScoutResponse>(
        `/scout/${inlinePlatform}/${encodeURIComponent(clean)}?max_games=60`,
      );
      const merged: OpponentScoutResponse = {
        ...data,
        username:
          previousReport.federation && previousReport.platform === "otb"
            ? `${previousReport.username} (@${clean})`
            : data.username,
        federation: previousReport.federation ?? data.federation ?? null,
        federation_id: previousReport.federation_id ?? data.federation_id ?? null,
        profile_url: data.profile_url || previousReport.profile_url,
        ratings: {
          classical: previousReport.ratings.classical ?? data.ratings.classical ?? null,
          rapid: previousReport.ratings.rapid ?? data.ratings.rapid ?? null,
          blitz: previousReport.ratings.blitz ?? data.ratings.blitz ?? null,
        },
        hall_notes: hallNotesValue.trim() || previousReport.hall_notes || undefined,
        linked_handle: { platform: inlinePlatform, username: clean },
      };
      setReport(merged);
      setInlineHandleDraft(null);
      await syncPinnedEntryIfSaved(merged, previousId);
      showToast(`Linked @${clean} (${merged.total_games_sampled} games parsed)`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Could not fetch games for @${clean}.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveHallNotes() {
    if (!report) return;
    const trimmed = hallNotesValue.trim();
    const nextReport: OpponentScoutResponse = {
      ...report,
      hall_notes: trimmed,
    };
    setReport(nextReport);
    setHallNotesDraft({ key: activeDossierKey, value: trimmed });
    await syncPinnedEntryIfSaved(nextReport);
    showToast("Hall notes saved");
  }

  async function handlePgnFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setPgnText(text);
      showToast(`Loaded ${file.name}`);
    } catch {
      setError("Could not read the selected PGN file.");
    }
    e.target.value = "";
  }

  const currentWatchlistId = report
    ? `${report.platform}:${report.username.toLowerCase()}`
    : null;
  const isSavedInWatchlist = useMemo(
    () =>
      Boolean(
        currentWatchlistId &&
          watchlist.some((w) => w.id === currentWatchlistId),
      ),
    [currentWatchlistId, watchlist],
  );

  async function saveCurrentToWatchlist() {
    if (!report) return;
    const trimmedNotes = hallNotesValue.trim();
    const payload: OpponentScoutResponse = trimmedNotes
      ? { ...report, hall_notes: trimmedNotes }
      : report;
    const id = `${payload.platform}:${payload.username.toLowerCase()}`;
    const entry: ScoutWatchlistEntry = {
      id,
      opponentName: payload.username,
      platform: payload.platform,
      payload,
      cachedAt: new Date().toISOString(),
    };
    const optimistic = [entry, ...watchlist.filter((w) => w.id !== id)].slice(0, 8);
    setReport(payload);
    writeCachedPrepWatchlist(optimistic);
    setWatchlist(optimistic);
    setWatchlistPage(1);
    showToast(`Pinned ${payload.username} to Offline Watchlist`);
    try {
      const updated = await putScoutWatchlistEntry(entry);
      writeCachedPrepWatchlist(updated);
      setWatchlist(updated);
    } catch {
      // Optimistic state already visible
    }
  }

  async function removeFromWatchlist(id: string, name: string) {
    const optimistic = watchlist.filter((w) => w.id !== id);
    writeCachedPrepWatchlist(optimistic);
    setWatchlist(optimistic);
    showToast(`Removed ${name} from Watchlist`);
    try {
      const updated = await deleteScoutWatchlistEntry(id);
      writeCachedPrepWatchlist(updated);
      setWatchlist(updated);
    } catch {
      // Optimistic state already visible
    }
  }

  const totalWatchlistPages = Math.max(
    1,
    Math.ceil(watchlist.length / WATCHLIST_PAGE_SIZE),
  );
  const pagedWatchlist = useMemo(() => {
    const start = (watchlistPage - 1) * WATCHLIST_PAGE_SIZE;
    return watchlist.slice(start, start + WATCHLIST_PAGE_SIZE);
  }, [watchlist, watchlistPage]);

  const primaryWarmupLine = useMemo(() => {
    if (!report) return null;
    const all = [...report.as_white, ...report.as_black];
    if (all.length === 0) return null;
    return all.sort((a, b) => b.weighted_share_pct - a.weighted_share_pct)[0];
  }, [report]);

  const primaryRating = report
    ? (report.ratings.classical ??
        report.ratings.rapid ??
        report.ratings.blitz ??
        null)
    : null;

  return (
    <AppShell
      section="prep"
      breadcrumb="Prep"
      breadcrumbSegments={[
        { label: "Prep", href: "/prep" },
        { label: "Opponent Scout & Watchlist", href: "/prep" },
      ]}
      surface="dark"
    >
      <main className="mx-auto max-w-7xl xl:max-w-[1760px] space-y-4 px-4 py-4 sm:px-6 lg:px-8">
        {/* Header Bar (Wireframe 07) */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-[#F8FAFC] sm:text-2xl">
                Pre-Round Tournament Prep &amp; Opponent Scout
              </h1>
              <div ref={offlinePopoverRef} className="relative inline-flex shrink-0">
                <button
                  type="button"
                  data-testid="prep-offline-pill"
                  aria-expanded={offlinePopoverOpen}
                  aria-haspopup="dialog"
                  onClick={() => setOfflinePopoverOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    isOnline
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                      : "border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FBBF24] hover:bg-[#F59E0B]/25"
                  }`}
                >
                  ✓ {isOnline ? "Offline Ready" : "Offline Active"}
                </button>
                {offlinePopoverOpen && (
                  <div
                    role="dialog"
                    aria-label="Offline status"
                    data-testid="prep-offline-popover"
                    className="absolute left-0 top-full z-30 mt-2 w-60 rounded-xl border border-[#334155] bg-[#1E293B] p-3 text-left text-xs shadow-xl"
                  >
                    <div className="flex items-center gap-2 font-semibold text-[#F8FAFC]">
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full ${isOnline ? "bg-emerald-400" : "bg-[#F59E0B]"}`}
                      />
                      <span>{isOnline ? "Online" : "Offline"}</span>
                    </div>
                    <p className="mt-1.5 font-mono text-[11px] tabular-nums text-[#CBD5E1]">
                      {watchlist.length} saved on this device
                    </p>
                    <p className="mt-1 text-[11px] text-[#94A3B8]">
                      Ready for zero-Wi-Fi tournament halls
                    </p>
                  </div>
                )}
              </div>
            </div>
            <p className="mt-1 max-w-2xl text-xs text-[#94A3B8] sm:text-sm">
              Look up pairings by Name, CFC ID, FIDE ID, online handle, or OTB PGN — saved locally for zero-Wi-Fi tournament halls.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <SlateButton
              active={searchDrawerOpen}
              onClick={() => setSearchDrawerOpen((v) => !v)}
            >
              + Scout Opponent
            </SlateButton>
            <Link
              href="/openings"
              className="inline-flex min-h-[38px] shrink-0 items-center whitespace-nowrap rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#475569] hover:bg-[#334155]"
            >
              Opening Repertoire →
            </Link>
          </div>
        </div>

        {!isOnline && (
          <div className="rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-4 py-3 text-xs text-[#E2E8F0]">
            <p className="font-bold text-[#FBBF24]">Offline Tournament Hall Mode</p>
            <p className="mt-0.5 text-[#CBD5E1]">
              <strong className="text-[#F8FAFC]">Available Offline:</strong> Pinned Offline Watchlist dossiers, cached Opening Warm-Up drills, manual OTB SAN/PGN recording, and local engine analysis.{" "}
              <strong className="text-[#F8FAFC]">Requires Network:</strong> Fresh FIDE/CFC lookups and live Lichess/Chess.com scouting.
            </p>
          </div>
        )}

        {/* Loading Skeleton while Watchlist hydrates */}
        {(!isClient || !watchlistReady) && !report && (
          <div data-testid="prep-loading-skeleton" className="space-y-4" aria-busy="true">
            <div className="h-36 animate-pulse rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60" />
            <div className="h-48 animate-pulse rounded-2xl border border-[#334155]/70 bg-[#1E293B]/50" />
          </div>
        )}

        {/* Unified Multi-Mode Scout Bar */}
        {searchDrawerOpen && (
          <VyuhamCard className="space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl
                options={[
                  { id: "directory", label: "Name / CFC / FIDE" },
                  { id: "lichess", label: "Lichess" },
                  { id: "chesscom", label: "Chess.com" },
                  { id: "pgn", label: "OTB PGN" },
                ]}
                value={mode}
                onChange={(next) => {
                  setMode(next);
                  setError(null);
                }}
              />
              <span
                title={
                  mode === "directory"
                    ? "Best when you only have the tournament pairing sheet"
                    : mode === "pgn"
                      ? "Upload/paste games from ChessBase, TWIC, or club broadcasts"
                      : "Direct 30-day recency-weighted handle scan"
                }
                className="text-[11px] text-[#94A3B8]"
              >
                {mode === "directory"
                  ? "Match from a pairing sheet"
                  : mode === "pgn"
                    ? "Upload/paste PGN games"
                    : "30-day recency-weighted scan"}
              </span>
            </div>

            {mode === "pgn" ? (
              <form onSubmit={handlePgnScout} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <input
                    type="text"
                    value={pgnOpponentName}
                    onChange={(e) => setPgnOpponentName(e.target.value)}
                    placeholder="Opponent full name"
                    className="min-h-[42px] rounded-xl border border-[#475569] bg-[#0F172A] px-3.5 py-2 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  />
                  <input
                    type="number"
                    value={pgnRating}
                    onChange={(e) => setPgnRating(e.target.value)}
                    placeholder="OTB Rating (optional)"
                    className="min-h-[42px] rounded-xl border border-[#475569] bg-[#0F172A] px-3.5 py-2 font-mono text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      ref={pgnFileInputRef}
                      type="file"
                      accept=".pgn,.txt"
                      onChange={handlePgnFileChange}
                      className="hidden"
                    />
                    <SlateButton
                      onClick={() => pgnFileInputRef.current?.click()}
                      className="w-full"
                    >
                      ↑ Upload .pgn File
                    </SlateButton>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={pgnText}
                  onChange={(e) => setPgnText(e.target.value)}
                  placeholder="Paste one or more PGN games featuring this opponent (White/Black headers matched automatically)..."
                  className="w-full rounded-xl border border-[#475569] bg-[#0F172A] p-3 font-mono text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                />
                <div className="flex justify-end">
                  <GoldButton type="submit" disabled={busy}>
                    {busy ? "Building Dossier…" : "Build OTB Repertoire Dossier →"}
                  </GoldButton>
                </div>
              </form>
            ) : (
              <form
                onSubmit={handleSearchSubmit}
                className="flex flex-col gap-3 md:flex-row md:items-center"
              >
                <input
                  type="text"
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder={
                    mode === "directory"
                      ? "Enter player name, CFC ID, or FIDE ID…"
                      : mode === "lichess"
                        ? "Enter Lichess username (no spaces)…"
                        : "Enter Chess.com username (no spaces)…"
                  }
                  aria-label="Opponent search input"
                  className="min-h-[42px] flex-1 rounded-xl border border-[#475569] bg-[#0F172A] px-3.5 py-2 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-sm"
                />
                <GoldButton type="submit" disabled={busy}>
                  {busy
                    ? "Searching…"
                    : mode === "directory"
                      ? "Find Opponent →"
                      : "Generate Dossier →"}
                </GoldButton>
              </form>
            )}

            {error && (
              <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-[#F87171]">
                {error}
              </p>
            )}

            {/* Lookup Matches (FIDE/CFC Official Profiles + Possible Online Handles) */}
            {lookupResult && (
              <div className="space-y-4 border-t border-[#334155] pt-4">
                {lookupResult.players.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                      Official Federation Profiles ({lookupResult.players.length})
                    </p>
                    <div className="grid gap-2.5 md:grid-cols-2">
                      {lookupResult.players.map((pl) => (
                        <div
                          key={`${pl.source}-${pl.player_id}`}
                          className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[#334155] bg-[#0F172A]/80 p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-[#F8FAFC]">
                                {pl.title ? (
                                  <span className="mr-1.5 rounded bg-[#F59E0B]/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]">
                                    {pl.title}
                                  </span>
                                ) : null}
                                {pl.name}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#94A3B8] tabular-nums">
                                {pl.source} #{pl.player_id}
                                {pl.federation ? ` · ${pl.federation}` : ""}
                                {pl.standard_rating
                                  ? ` · Std ${pl.standard_rating}`
                                  : ""}
                                {pl.rapid_rating
                                  ? ` · Rapid ${pl.rapid_rating}`
                                  : ""}
                                {pl.blitz_rating
                                  ? ` · Blitz ${pl.blitz_rating}`
                                  : ""}
                              </p>
                            </div>
                            <StatusPill tone="slate">{pl.source}</StatusPill>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <GoldButton
                              disabled={busy}
                              onClick={() => void openFederationDossier(pl)}
                              className="min-h-[34px] px-3 py-1"
                            >
                              {busy ? "Scouting…" : "Scout Dossier →"}
                            </GoldButton>
                            <SlateButton
                              onClick={() => prefillPgnFromFederation(pl)}
                              className="min-h-[34px] px-3 py-1"
                            >
                              + Add OTB PGN
                            </SlateButton>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {lookupResult.handle_candidates.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#94A3B8]">
                      Possible Online Handles (Verify Identity Before Scouting)
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {lookupResult.handle_candidates.map((cand) => (
                        <button
                          key={`${cand.platform}-${cand.username}`}
                          type="button"
                          onClick={() =>
                            void scoutOnlineHandle(cand.platform, cand.username)
                          }
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                        >
                          <span className="text-[10px] uppercase text-[#94A3B8]">
                            {cand.platform}
                          </span>
                          <span>@{cand.username}</span>
                          <span className="text-[#F59E0B]">→</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </VyuhamCard>
        )}

        {/* Mobile Horizontal Watchlist Quick Toggle Pills */}
        {watchlist.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1 lg:hidden">
            {watchlist.map((entry) => {
              const active = currentWatchlistId === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    if (entry.payload) {
                      setReport(entry.payload as OpponentScoutResponse);
                    }
                  }}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                      : "border-[#334155] bg-[#1E293B] text-[#E2E8F0]"
                  }`}
                >
                  {formatOpponentDisplayName(entry.platform, entry.opponentName)}
                </button>
              );
            })}
          </div>
        )}

        {/* 2-Column Master-Detail Split-Pane (Wireframe v2) */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left Column: Offline Tournament Watchlist */}
          <div className="lg:col-span-4">
            <p className="mb-2.5 text-sm font-bold text-[#F8FAFC]">
              Offline Tournament Watchlist ({watchlist.length} Pinned)
            </p>
            <VyuhamCard className="flex flex-col justify-between p-4">
              <div>
                <div className="mb-3 flex items-center justify-between border-b border-[#334155] pb-2.5">
                  <div>
                    <p className="text-xs font-semibold text-[#F8FAFC]">
                      Saved Dossiers
                    </p>
                    <p className="text-[11px] text-[#94A3B8]">
                      Offline Ready · Cached on Device
                    </p>
                  </div>
                </div>

                {watchlist.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-4 py-6 text-center">
                    <p className="text-xs font-semibold text-[#F8FAFC]">
                      Watchlist empty
                    </p>
                    <p className="mt-1 text-xs text-[#94A3B8]">
                      Search any opponent by Name, CFC/FIDE ID, or handle above and click{" "}
                      <strong className="text-[#FBBF24]">Pin Offline</strong> for zero-Wi-Fi hall review.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {pagedWatchlist.map((entry) => {
                      const isActive = currentWatchlistId === entry.id;
                      const p = entry.payload as OpponentScoutResponse | null;
                      const cachedRating =
                        p?.ratings?.classical ??
                        p?.ratings?.rapid ??
                        p?.ratings?.blitz ??
                        null;
                      return (
                        <div
                          key={entry.id}
                          className={`rounded-2xl border p-3 transition-all ${
                            isActive
                              ? "border-[#F59E0B] bg-[#F59E0B]/10 ring-1 ring-[#F59E0B]/30"
                              : "border-[#334155] bg-[#0F172A]/65 hover:border-[#475569]"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (entry.payload) {
                                  setReport(
                                    entry.payload as OpponentScoutResponse,
                                  );
                                }
                              }}
                              className="min-w-0 flex-1 text-left"
                            >
                              <p className="truncate text-xs font-bold text-[#F8FAFC]">
                                {formatOpponentDisplayName(entry.platform, entry.opponentName)}
                                {cachedRating ? (
                                  <span className="ml-1 font-mono font-normal text-[#94A3B8]">
                                    ({cachedRating})
                                  </span>
                                ) : null}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-[#94A3B8]">
                                {entry.platform === "otb"
                                  ? p?.federation
                                    ? `${p.federation} OTB`
                                    : "OTB Dossier"
                                  : entry.platform === "lichess"
                                    ? "Lichess"
                                    : "Chess.com"}{" "}
                                · {formatAge(entry.cachedAt)}
                              </p>
                            </button>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <StatusPill tone="success" className="py-0.5 text-[10px]">
                                ✓ Ready
                              </StatusPill>
                              <button
                                type="button"
                                onClick={() =>
                                  void removeFromWatchlist(
                                    entry.id,
                                    entry.opponentName,
                                  )
                                }
                                title="Remove from watchlist"
                                aria-label={`Remove ${entry.opponentName}`}
                                className="rounded-lg px-1.5 py-0.5 text-xs text-[#94A3B8] hover:bg-[#334155] hover:text-[#F87171]"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <PaginationBar
                  page={watchlistPage}
                  totalPages={totalWatchlistPages}
                  onPageChange={setWatchlistPage}
                />
              </div>

              <p className="mt-4 border-t border-[#334155] pt-3 text-[11px] text-[#94A3B8]">
                {watchlist.length} dossier{watchlist.length === 1 ? "" : "s"} cached locally · Zero-Wi-Fi hall access
              </p>
            </VyuhamCard>
          </div>

          {/* Right Column: Opponent Dossier */}
          <div className="lg:col-span-8">
            <p className="mb-2.5 text-sm font-bold text-[#F8FAFC]">
              Opponent Dossier
            </p>
            {!report ? (
              <VyuhamCard className="px-6 py-12 text-center">
                <p className="text-base font-bold text-[#F8FAFC]">
                  Ready to Scout Your Next Pairing
                </p>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94A3B8]">
                  Search by <strong>Player Name, CFC ID, or FIDE ID</strong> when you only have the pairing sheet — or switch to <strong>Lichess</strong>, <strong>Chess.com</strong>, or <strong>OTB PGN</strong> to map their White &amp; Black repertoire.
                </p>
              </VyuhamCard>
            ) : (
              <VyuhamCard className="space-y-5 p-5 sm:p-6">
                {/* Dossier Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold tracking-tight text-[#F8FAFC] sm:text-xl">
                      {formatOpponentDisplayName(report.platform, report.username)}
                      {primaryRating ? (
                        <span className="ml-2 font-mono text-base font-bold tabular-nums text-[#FBBF24]">
                          ({primaryRating}
                          {report.federation ? ` ${report.federation}` : ""})
                        </span>
                      ) : null}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#94A3B8]">
                      {report.federation && report.federation_id
                        ? `${report.federation} #${report.federation_id} · `
                        : ""}
                      {report.total_games_sampled} Games Parsed
                      {report.recent_30d_games > 0
                        ? ` · ${report.recent_30d_games} in Last 30 Days (3× Weighted)`
                        : ""}
                      {report.avg_acpl !== null
                        ? ` · Avg ACPL ${report.avg_acpl}`
                        : ""}
                      {report.blunder_rate_per_game !== null
                        ? ` · ${report.blunder_rate_per_game.toFixed(1)} blunders/game`
                        : ""}
                    </p>
                    {fallbackPlan && fallbackPlan.ratingBreakdown.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {fallbackPlan.ratingBreakdown.map((item) => (
                          <span
                            key={item.label}
                            className="inline-flex items-center rounded-md border border-[#334155] bg-[#0F172A]/85 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#E2E8F0]"
                          >
                            {item.label === "Standard" ? "Std" : item.label} {item.value}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isSavedInWatchlist ? (
                      <StatusPill tone="success">✓ Pinned Offline</StatusPill>
                    ) : (
                      <GoldButton onClick={() => void saveCurrentToWatchlist()}>
                        Pin Offline
                      </GoldButton>
                    )}
                    <SlateButton
                      onClick={() => {
                        const markdown = buildDossierMarkdown({
                          ...report,
                          hall_notes: hallNotesValue,
                        });
                        const slug =
                          report.username
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")
                            .replace(/^-|-$/g, "") || "opponent";
                        const blob = new Blob([markdown], { type: "text/markdown" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `dossier-${slug}.md`;
                        a.click();
                        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                        showToast(`Exported dossier-${slug}.md`);
                      }}
                    >
                      Export Dossier
                    </SlateButton>
                    {report.platform === "otb" && (
                      <SlateButton
                        onClick={() => {
                          setPgnOpponentName(report.username);
                          setPgnRating(primaryRating ? String(primaryRating) : "");
                          setPgnFed(report.federation ?? "");
                          setPgnFedId(report.federation_id ?? "");
                          setMode("pgn");
                          setSearchDrawerOpen(true);
                        }}
                      >
                        + Attach OTB PGN
                      </SlateButton>
                    )}
                    {report.profile_url && (
                      <a
                        href={report.profile_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-[38px] items-center rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
                      >
                        Profile ↗
                      </a>
                    )}
                  </div>
                </div>

                {/* 30-Day Recent Form / OTB Profile + Inline Handle Override Strip */}
                <div className="space-y-3 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3.5 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <StatusPill tone="gold">
                        {report.total_games_sampled > 0
                          ? "30-Day Recent Form"
                          : "OTB Profile"}
                      </StatusPill>
                      {report.total_games_sampled > 0 && (
                        <span className="font-semibold text-[#F8FAFC] tabular-nums">
                          {report.recent_form.wins}W–{report.recent_form.draws}D–
                          {report.recent_form.losses}L ({report.recent_form.win_rate}% score)
                        </span>
                      )}
                      {report.style_notes[0] && (
                        <span className="text-[#E2E8F0]">
                          {report.total_games_sampled > 0 ? "· " : ""}
                          {report.style_notes[0]}
                        </span>
                      )}
                    </div>
                    {report.total_games_sampled === 0 && (
                      <button
                        type="button"
                        data-testid="rating-band-fallback-toggle"
                        aria-pressed={fallbackEnabled}
                        onClick={() =>
                          setFallbackOverride({
                            key: activeDossierKey,
                            enabled: !fallbackEnabled,
                          })
                        }
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                          fallbackEnabled
                            ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                            : "border-[#475569] bg-[#0F172A] text-[#E2E8F0] hover:border-[#F59E0B]"
                        }`}
                      >
                        Rating-Band Fallback: {fallbackEnabled ? "On" : "Off"}
                      </button>
                    )}
                  </div>

                  {(report.total_games_sampled === 0 || report.platform === "otb") && (
                    <form
                      onSubmit={(e) => void linkHandleToCurrentReport(e)}
                      className="flex flex-col gap-2 border-t border-[#F59E0B]/20 pt-2.5 sm:flex-row sm:items-center"
                    >
                      <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-[#FBBF24]">
                        Handle Override
                      </span>
                      <select
                        aria-label="Online handle platform"
                        value={inlinePlatform}
                        onChange={(e) =>
                          setInlinePlatform(
                            e.target.value === "chesscom" ? "chesscom" : "lichess",
                          )
                        }
                        className="min-h-[36px] shrink-0 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                      >
                        <option value="lichess">Lichess</option>
                        <option value="chesscom">Chess.com</option>
                      </select>
                      <input
                        type="text"
                        data-testid="inline-handle-override-input"
                        value={inlineHandleValue}
                        onChange={(e) =>
                          setInlineHandleDraft({
                            key: activeDossierKey,
                            value: e.target.value,
                          })
                        }
                        placeholder="Link known Lichess / Chess.com handle..."
                        className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-[#475569] bg-[#0F172A] px-3 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                      />
                      <button
                        type="submit"
                        data-testid="inline-handle-override-submit"
                        disabled={busy}
                        className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-lg border border-[#F59E0B]/60 bg-[#0F172A] px-3 text-xs font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B] hover:text-[#0F172A] disabled:opacity-60"
                      >
                        {busy ? "Linking…" : "Link & Scan →"}
                      </button>
                    </form>
                  )}
                </div>

                {/* Rating-Band Fallback Prep Plan (shown when 0 games parsed & toggle is On) */}
                {report.total_games_sampled === 0 && fallbackEnabled && fallbackPlan && (
                  <div
                    data-testid="rating-band-fallback-panel"
                    className="space-y-4 rounded-2xl border border-[#334155] bg-[#0F172A]/75 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-[#F8FAFC]">
                            Rating-Band Fallback Prep Plan
                          </h3>
                          <StatusPill tone="gold">{fallbackPlan.bandLabel}</StatusPill>
                          <StatusPill tone="slate">Maia {fallbackPlan.maiaElo}</StatusPill>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#CBD5E1]">
                          {fallbackPlan.ratingSpreadNote}
                        </p>
                      </div>
                    </div>

                    {/* Sparring & OTB Actions */}
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/studio?spar=1&elo=${fallbackPlan.maiaElo}`}
                        className="inline-flex min-h-[38px] items-center justify-center rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                      >
                        ⚡ Spar vs. Maia {fallbackPlan.maiaElo} in Studio →
                      </Link>
                      <Link
                        href={`/openings?mode=spar&elo=${fallbackPlan.maiaElo}`}
                        className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-[#475569] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                      >
                        Spar My Repertoire (Maia {fallbackPlan.maiaElo}) →
                      </Link>
                      <SlateButton
                        onClick={() => {
                          setPgnOpponentName(report.username);
                          setPgnRating(primaryRating ? String(primaryRating) : "");
                          setPgnFed(report.federation ?? "");
                          setPgnFedId(report.federation_id ?? "");
                          setMode("pgn");
                          setSearchDrawerOpen(true);
                        }}
                      >
                        + Attach OTB PGN
                      </SlateButton>
                    </div>

                    {/* Dynamic Core Lines to Prep */}
                    <div className="space-y-2 border-t border-[#334155] pt-3">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                        Your Core Lines to Prep
                      </p>
                      {coreLines.length > 0 ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {coreLines.map((node) => (
                            <Link
                              key={node.id}
                              href="/openings?mode=drill"
                              className="flex items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#1E293B]/70 px-3 py-2 text-xs transition-colors hover:border-[#F59E0B]/60"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-[#F8FAFC]">
                                  <span className="mr-1.5 font-mono text-[#FBBF24]">
                                    {node.eco}
                                  </span>
                                  {node.name}
                                </p>
                                <p className="text-[10px] capitalize text-[#94A3B8]">
                                  {node.color} · {Math.round(node.masteryPct)}% mastery
                                </p>
                              </div>
                              <span className="shrink-0 text-[11px] font-bold text-[#FBBF24]">
                                Drill →
                              </span>
                            </Link>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-[#94A3B8]">
                          No focus openings configured yet.{" "}
                          <Link
                            href="/openings"
                            className="font-semibold text-[#FBBF24] hover:underline"
                          >
                            Configure Focus Openings →
                          </Link>
                        </p>
                      )}
                    </div>

                    {/* Checklist */}
                    <ul className="space-y-1 border-t border-[#334155] pt-3 text-xs text-[#CBD5E1]">
                      {fallbackPlan.prepChecklist.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <span className="mt-0.5 text-[#FBBF24]">•</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>

                    {/* Public OTB Context & Lookup Links */}
                    {publicLookupLinks.length > 0 && (
                      <div className="space-y-2 border-t border-[#334155] pt-3">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                          Public OTB Context &amp; Lookup Links
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {publicLookupLinks.map((lnk) => (
                            <a
                              key={lnk.label}
                              href={lnk.href}
                              target="_blank"
                              rel="noreferrer"
                              title={lnk.hint}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                            >
                              {lnk.label} ↗
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Hall Notes */}
                    <div className="space-y-2 border-t border-[#334155] pt-3">
                      <label
                        htmlFor="scout-hall-notes"
                        className="block text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]"
                      >
                        Hall Notes (Saved with Pinned Offline Dossier)
                      </label>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <textarea
                          id="scout-hall-notes"
                          data-testid="hall-notes-input"
                          rows={2}
                          value={hallNotesValue}
                          onChange={(e) =>
                            setHallNotesDraft({
                              key: activeDossierKey,
                              value: e.target.value,
                            })
                          }
                          placeholder="Round #, board #, recent crosstable notes, or reminders for the hall..."
                          className="min-w-0 flex-1 rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                        />
                        <SlateButton
                          data-testid="hall-notes-save"
                          onClick={() => void saveHallNotes()}
                          className="self-start sm:self-end"
                        >
                          Save Note
                        </SlateButton>
                      </div>
                    </div>
                  </div>
                )}

                {/* Side-by-Side White & Black Repertoire Cards */}
                <div className="grid gap-4 md:grid-cols-2">
                  {/* White Repertoire */}
                  <div className="vyuham-subcard p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-[#F8FAFC]">
                          ♔ White Repertoire
                        </h3>
                        {report.total_games_sampled === 0 && (
                          <StatusPill tone="slate" className="py-0.5 text-[10px]">
                            Unverified · 0 Games
                          </StatusPill>
                        )}
                      </div>
                      <span className="text-[11px] text-[#94A3B8]">
                        You play Black
                      </span>
                    </div>
                    {report.as_white.length === 0 ? (
                      <p className="py-4 text-xs text-[#94A3B8]">
                        0 games parsed — treat as unverified. Link a handle above, attach OTB PGNs, or prep your own core lines via Rating-Band Fallback.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {report.as_white.slice(0, 4).map((line) => (
                          <div
                            key={`w-${line.eco}-${line.name}`}
                            className="rounded-xl border border-[#334155] bg-[#1E293B]/75 p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold text-[#F8FAFC]">
                                  <span className="mr-1.5 font-mono text-[#FBBF24]">
                                    {line.eco}
                                  </span>
                                  {line.name}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[#94A3B8] tabular-nums">
                                  {line.weighted_share_pct}% share · {line.games}{" "}
                                  games · {line.win_rate}% score
                                </p>
                              </div>
                              <Link
                                href={buildWarmupUrl({
                                  eco: line.eco,
                                  moves: line.sample_moves_san,
                                  color: line.warmup_color_for_you,
                                })}
                                className="shrink-0 rounded-lg bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B] hover:text-[#0F172A]"
                              >
                                ⚡ Warm-Up
                              </Link>
                            </div>
                            {line.sample_moves_san.length > 0 && (
                              <p className="mt-1.5 truncate font-mono text-[11px] text-[#94A3B8]">
                                {line.sample_moves_san.slice(0, 8).join(" ")}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Black Repertoire */}
                  <div className="vyuham-subcard p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-[#F8FAFC]">
                          ♚ Black Repertoire
                        </h3>
                        {report.total_games_sampled === 0 && (
                          <StatusPill tone="slate" className="py-0.5 text-[10px]">
                            Unverified · 0 Games
                          </StatusPill>
                        )}
                      </div>
                      <span className="text-[11px] text-[#94A3B8]">
                        You play White
                      </span>
                    </div>
                    {report.as_black.length === 0 ? (
                      <p className="py-4 text-xs text-[#94A3B8]">
                        0 games parsed — treat as unverified. Link a handle above, attach OTB PGNs, or prep your own core lines via Rating-Band Fallback.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {report.as_black.slice(0, 4).map((line) => (
                          <div
                            key={`b-${line.eco}-${line.name}`}
                            className="rounded-xl border border-[#334155] bg-[#1E293B]/75 p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold text-[#F8FAFC]">
                                  <span className="mr-1.5 font-mono text-[#FBBF24]">
                                    {line.eco}
                                  </span>
                                  {line.name}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[#94A3B8] tabular-nums">
                                  {line.weighted_share_pct}% share · {line.games}{" "}
                                  games · {line.win_rate}% score
                                </p>
                              </div>
                              <Link
                                href={buildWarmupUrl({
                                  eco: line.eco,
                                  moves: line.sample_moves_san,
                                  color: line.warmup_color_for_you,
                                })}
                                className="shrink-0 rounded-lg bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B] hover:text-[#0F172A]"
                              >
                                ⚡ Warm-Up
                              </Link>
                            </div>
                            {line.sample_moves_san.length > 0 && (
                              <p className="mt-1.5 truncate font-mono text-[11px] text-[#94A3B8]">
                                {line.sample_moves_san.slice(0, 8).join(" ")}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Compact Hall Notes display when games are parsed and notes exist */}
                {report.total_games_sampled > 0 && hallNotesValue.trim().length > 0 && (
                  <div className="rounded-xl border border-[#334155] bg-[#0F172A]/70 px-3.5 py-2.5 text-xs">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                      Saved Hall Notes
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-[#E2E8F0]">
                      {hallNotesValue}
                    </p>
                  </div>
                )}

                {/* Bottom Pre-Game Warm-Up Recommendation Banner */}
                {primaryWarmupLine && (
                  <div className="flex flex-col gap-3 rounded-2xl border border-[#F59E0B]/55 bg-gradient-to-r from-amber-950/40 via-[#1E293B] to-[#1E293B] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                        Pre-Game Warm-Up Recommendation
                      </p>
                      <p className="mt-1 truncate font-mono text-sm font-bold text-[#F8FAFC]">
                        {primaryWarmupLine.eco} · {primaryWarmupLine.name}
                      </p>
                      {primaryWarmupLine.sample_moves_san.length > 0 && (
                        <p className="mt-0.5 truncate font-mono text-xs text-[#94A3B8]">
                          {primaryWarmupLine.sample_moves_san
                            .slice(0, 10)
                            .join(" ")}
                        </p>
                      )}
                    </div>
                    <Link
                      href={buildWarmupUrl({
                        eco: primaryWarmupLine.eco,
                        moves: primaryWarmupLine.sample_moves_san,
                        color: primaryWarmupLine.warmup_color_for_you,
                      })}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#F59E0B] px-5 py-2.5 text-xs font-bold text-[#0F172A] shadow-sm transition-colors hover:bg-[#D97706]"
                    >
                      ⚡ Practice This Line Now (10 Min)
                    </Link>
                  </div>
                )}
              </VyuhamCard>
            )}
          </div>
        </div>

        {toast && (
          <div
            role="status"
            className="fixed bottom-24 right-4 z-40 rounded-xl border border-[#F59E0B]/40 bg-[#0B1222] px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] shadow-2xl lg:bottom-6 lg:right-6"
          >
            {toast}
          </div>
        )}
      </main>
    </AppShell>
  );
}
