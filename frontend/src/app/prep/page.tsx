"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
import { useIsClient } from "@/lib/clientHydration";
import { AppShell } from "@/components/shell/AppShell";
import {
  GoldButton,
  PaginationBar,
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
  SESSION_USER_CHANGED_EVENT,
  loadOpeningMastery,
  type OpeningMasteryNode,
} from "@/lib/training/hub";
import { getMaiaBotPersona } from "@/lib/chess/maiaSparring";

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
  const pgnTextareaRef = useRef<HTMLTextAreaElement | null>(null);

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
  const [isOnlineOverride, setIsOnline] = useState<boolean | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const [inlinePlatform, setInlinePlatform] = useState<"lichess" | "chesscom">("lichess");
  const [inlineHandleDraft, setInlineHandleDraft] = useState<{
    key: string;
    value: string;
  } | null>(null);
  const [handleOverrideOpenState, setHandleOverrideOpenState] = useState<{
    key: string;
    open: boolean;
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
  const handleOverrideOpen = Boolean(
    report &&
      handleOverrideOpenState &&
      handleOverrideOpenState.key === activeDossierKey &&
      handleOverrideOpenState.open,
  );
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
  const isOnline =
    isOnlineOverride !== undefined
      ? isOnlineOverride
      : isClient && typeof navigator !== "undefined"
        ? navigator.onLine
        : true;

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }

  useEffect(() => {
    let active = true;
    const isCacheView =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("view") === "cache";
    if (isCacheView) {
      window.setTimeout(() => {
        if (active) setOfflinePopoverOpen(true);
      }, 0);
    }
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

    const onSessionUserChanged = () => {
      cachedPrepWatchlist = null;
      setWatchlist([]);
      setReport(null);
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener(SESSION_USER_CHANGED_EVENT, onSessionUserChanged);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.removeEventListener(SESSION_USER_CHANGED_EVENT, onSessionUserChanged);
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
      <main className="mx-auto max-w-7xl space-y-3 overflow-x-clip px-4 py-3.5 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-6 xl:max-w-[1760px] xl:px-8">
        {/* Compact Header Bar */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-[#F8FAFC] sm:text-xl">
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
            <p className="mt-0.5 max-w-2xl text-xs text-[#94A3B8]">
              Look up pairings by Name, CFC/FIDE ID, handle, or OTB PGN — pinned locally for zero-Wi-Fi halls.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/openings"
              className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#475569] hover:bg-[#334155]"
            >
              Opening Repertoire →
            </Link>
          </div>
        </div>

        {!isOnline && (
          <div className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs text-[#E2E8F0]">
            <p className="font-bold text-[#FBBF24]">Offline Tournament Hall Mode</p>
            <p className="mt-0.5 text-[#CBD5E1]">
              <strong className="text-[#F8FAFC]">Offline:</strong> Pinned Watchlist dossiers, cached warm-up drills, manual OTB PGN recording, and local analysis.{" "}
              <strong className="text-[#F8FAFC]">Online needed:</strong> Fresh FIDE/CFC and handle lookups.
            </p>
          </div>
        )}

        {/* Loading Skeleton while Watchlist hydrates */}
        {(!isClient || !watchlistReady) && !report && (
          <div data-testid="prep-loading-skeleton" className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)_268px] xl:grid-cols-[296px_minmax(0,1fr)_308px]" aria-busy="true">
            <div className="h-56 animate-pulse rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60" />
            <div className="h-72 animate-pulse rounded-2xl border border-[#334155]/70 bg-[#1E293B]/50" />
            <div className="h-56 animate-pulse rounded-2xl border border-[#334155]/70 bg-[#1E293B]/45" />
          </div>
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

        {/* 3-Column Pre-Round Tournament Brief */}
        <div
          data-testid="prep-brief-grid"
          className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[260px_minmax(0,1fr)_268px] xl:grid-cols-[296px_minmax(0,1fr)_308px]"
        >
          {/* Left Rail: Compact Search + Pinned Offline Watchlist */}
          <div data-testid="prep-left-rail" className={`min-w-0 space-y-3 ${report ? "max-lg:order-2" : ""}`}>
            {/* Compact Multi-Mode Scout Card */}
            <VyuhamCard data-testid="prep-search-card" className="min-w-0 space-y-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                  Scout Opponent
                </p>
                <span className="truncate text-[10px] text-[#94A3B8]">
                  {mode === "directory"
                    ? "Name / CFC / FIDE"
                    : mode === "pgn"
                      ? "Paste / upload PGN"
                      : "30-day weighted"}
                </span>
              </div>

              <div className="no-scrollbar flex flex-nowrap gap-0.5 overflow-x-auto rounded-lg border border-[#334155] bg-[#0F172A] p-0.5 text-[10.5px] font-semibold">
                {(
                  [
                    { id: "directory", label: "Name/ID" },
                    { id: "lichess", label: "Lichess" },
                    { id: "chesscom", label: "Chess.com" },
                    { id: "pgn", label: "OTB PGN" },
                  ] as const
                ).map((opt) => {
                  const active = mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setMode(opt.id);
                        setError(null);
                      }}
                      className={`min-h-[30px] min-w-0 flex-1 shrink-0 whitespace-nowrap truncate rounded-md px-1.5 py-1 transition-colors ${
                        active
                          ? "bg-[#F59E0B] text-[#0F172A]"
                          : "text-[#94A3B8] hover:text-[#F8FAFC]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {mode === "pgn" ? (
                <form onSubmit={handlePgnScout} className="space-y-2">
                  <input
                    type="text"
                    value={pgnOpponentName}
                    onChange={(e) => setPgnOpponentName(e.target.value)}
                    placeholder="Opponent full name"
                    aria-label="Opponent full name"
                    className="min-h-[34px] w-full min-w-0 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <div className="flex min-w-0 gap-1.5">
                    <input
                      type="number"
                      value={pgnRating}
                      onChange={(e) => setPgnRating(e.target.value)}
                      placeholder="Rating"
                      aria-label="OTB Rating"
                      className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1.5 font-mono text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                    />
                    <input
                      ref={pgnFileInputRef}
                      type="file"
                      accept=".pgn,.txt"
                      onChange={handlePgnFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => pgnFileInputRef.current?.click()}
                      className="min-h-[34px] shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                    >
                      ↑ .pgn
                    </button>
                  </div>
                  <textarea
                    ref={pgnTextareaRef}
                    rows={3}
                    value={pgnText}
                    onChange={(e) => setPgnText(e.target.value)}
                    placeholder="Paste PGN games featuring this opponent..."
                    className="w-full min-w-0 rounded-lg border border-[#475569] bg-[#0F172A] p-2 font-mono text-[11px] text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <GoldButton
                    type="submit"
                    disabled={busy}
                    className="min-h-[34px] w-full px-3 py-1.5"
                  >
                    {busy ? "Building…" : "Build OTB Dossier →"}
                  </GoldButton>
                </form>
              ) : (
                <form
                  onSubmit={handleSearchSubmit}
                  className="flex min-w-0 items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={queryInput}
                    onChange={(e) => setQueryInput(e.target.value)}
                    placeholder={
                      mode === "directory"
                        ? "Name, CFC or FIDE ID…"
                        : mode === "lichess"
                          ? "Lichess handle…"
                          : "Chess.com handle…"
                    }
                    aria-label="Opponent search input"
                    className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <GoldButton
                    type="submit"
                    disabled={busy}
                    className="min-h-[36px] shrink-0 whitespace-nowrap px-3 py-1.5"
                  >
                    {busy ? "…" : mode === "directory" ? "Find" : "Scout"}
                  </GoldButton>
                </form>
              )}

              {error && (
                <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] font-medium leading-snug text-[#F87171]">
                  {error}
                </p>
              )}

              {/* Compact Lookup Results */}
              {lookupResult && (
                <div className="space-y-2 border-t border-[#334155] pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                      Matches ({lookupResult.players.length + lookupResult.handle_candidates.length})
                    </p>
                    <button
                      type="button"
                      onClick={() => setLookupResult(null)}
                      className="text-[10px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
                    {lookupResult.players.map((pl) => (
                      <div
                        key={`${pl.source}-${pl.player_id}`}
                        className="rounded-xl border border-[#334155] bg-[#0F172A]/85 p-2.5"
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-[#F8FAFC]">
                              {pl.title ? (
                                <span className="mr-1 rounded bg-[#F59E0B]/20 px-1 py-0.5 font-mono text-[9px] font-bold text-[#FBBF24]">
                                  {pl.title}
                                </span>
                              ) : null}
                              {pl.name}
                            </p>
                            <p className="mt-0.5 truncate text-[10px] tabular-nums text-[#94A3B8]">
                              {pl.source} #{pl.player_id}
                              {pl.standard_rating ? ` · Std ${pl.standard_rating}` : ""}
                              {pl.rapid_rating ? ` · R ${pl.rapid_rating}` : ""}
                            </p>
                          </div>
                          <StatusPill tone="slate" className="shrink-0 px-1.5 py-0.5 text-[9px]">
                            {pl.source}
                          </StatusPill>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <GoldButton
                            disabled={busy}
                            onClick={() => void openFederationDossier(pl)}
                            className="min-h-[28px] px-2.5 py-0.5 text-[11px]"
                          >
                            {busy ? "…" : "Scout →"}
                          </GoldButton>
                          <SlateButton
                            onClick={() => {
                              prefillPgnFromFederation(pl);
                              window.setTimeout(() => pgnTextareaRef.current?.focus(), 0);
                            }}
                            className="min-h-[28px] px-2.5 py-0.5 text-[11px]"
                          >
                            + PGN
                          </SlateButton>
                        </div>
                      </div>
                    ))}
                    {lookupResult.handle_candidates.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                          Possible Handles
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {lookupResult.handle_candidates.map((cand) => (
                            <button
                              key={`${cand.platform}-${cand.username}`}
                              type="button"
                              onClick={() =>
                                void scoutOnlineHandle(cand.platform, cand.username)
                              }
                              className="inline-flex min-h-[28px] max-w-full items-center gap-1 rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-[10.5px] font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                            >
                              <span className="shrink-0 text-[9px] uppercase text-[#94A3B8]">
                                {cand.platform === "chesscom" ? "cc" : "li"}
                              </span>
                              <span className="truncate">@{cand.username}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </VyuhamCard>

            {/* Pinned Offline Watchlist Card */}
            <VyuhamCard data-testid="prep-watchlist-card" className={`min-w-0 p-3 ${watchlist.length > 0 ? "max-lg:hidden" : ""}`}>
              <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-[#334155] pb-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[#F8FAFC]">
                    Offline Watchlist
                  </p>
                  <p className="truncate text-[10.5px] text-[#94A3B8]">
                    Cached on device · Zero-Wi-Fi
                  </p>
                </div>
                <StatusPill tone="slate" className="shrink-0 px-2 py-0.5 text-[10px] tabular-nums">
                  {watchlist.length} Pinned
                </StatusPill>
              </div>

              {watchlist.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-3 py-5 text-center">
                  <p className="text-xs font-semibold text-[#F8FAFC]">
                    Watchlist empty
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-[#94A3B8]">
                    Scout an opponent above and click{" "}
                    <strong className="text-[#FBBF24]">Pin Offline</strong> for zero-Wi-Fi review.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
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
                        className={`rounded-xl border p-2.5 transition-all ${
                          isActive
                            ? "border-[#F59E0B] bg-[#F59E0B]/10 ring-1 ring-[#F59E0B]/30"
                            : "border-[#334155] bg-[#0F172A]/65 hover:border-[#475569]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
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
                                <span className="ml-1 font-mono text-[11px] font-normal text-[#94A3B8]">
                                  ({cachedRating})
                                </span>
                              ) : null}
                            </p>
                            <p className="mt-0.5 truncate text-[10.5px] text-[#94A3B8]">
                              {entry.platform === "otb"
                                ? p?.federation
                                  ? `${p.federation} OTB`
                                  : "OTB"
                                : entry.platform === "lichess"
                                  ? "Lichess"
                                  : "Chess.com"}{" "}
                              · {formatAge(entry.cachedAt)}
                            </p>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            <StatusPill tone="success" className="px-1.5 py-0.5 text-[9.5px]">
                              ✓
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
                              className="rounded-md px-1 py-0.5 text-[11px] text-[#94A3B8] hover:bg-[#334155] hover:text-[#F87171]"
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

              <p className="mt-2.5 border-t border-[#334155] pt-2 text-[10.5px] text-[#94A3B8]">
                {watchlist.length} dossier{watchlist.length === 1 ? "" : "s"} cached locally
              </p>
            </VyuhamCard>
          </div>

          {/* Center Column: Opponent Dossier + Merged Fallback + White/Black Repertoire */}
          <div data-testid="prep-center-dossier" className={`min-w-0 ${report ? "max-lg:order-1" : ""}`}>
            {!report ? (
              <VyuhamCard className="px-4 py-4 text-center lg:px-5 lg:py-8">
                <p className="text-sm font-bold text-[#F8FAFC] lg:text-base">
                  Ready to Scout Your Next Pairing
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#94A3B8]">
                  Search by <strong>Name, CFC, or FIDE ID</strong> — or switch to <strong>Lichess</strong>, <strong>Chess.com</strong>, or <strong>OTB PGN</strong>.
                </p>
              </VyuhamCard>
            ) : (
              <VyuhamCard className="min-w-0 space-y-3.5 p-4">
                {/* Dossier Header */}
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-lg font-extrabold tracking-tight text-[#F8FAFC]">
                      {formatOpponentDisplayName(report.platform, report.username)}
                      {primaryRating ? (
                        <span className="ml-2 font-mono text-sm font-bold tabular-nums text-[#FBBF24]">
                          ({primaryRating}
                          {report.federation ? ` ${report.federation}` : ""})
                        </span>
                      ) : null}
                    </h2>
                    <p className="mt-0.5 text-[11.5px] text-[#94A3B8]">
                      {report.federation && report.federation_id
                        ? `${report.federation} #${report.federation_id} · `
                        : ""}
                      {report.total_games_sampled} Games Parsed
                      {report.recent_30d_games > 0
                        ? ` · ${report.recent_30d_games} in 30d`
                        : ""}
                      {report.avg_acpl !== null
                        ? ` · ACPL ${report.avg_acpl}`
                        : ""}
                      {report.blunder_rate_per_game !== null
                        ? ` · ${report.blunder_rate_per_game.toFixed(1)} bl/g`
                        : ""}
                    </p>
                    {fallbackPlan && fallbackPlan.ratingBreakdown.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {fallbackPlan.ratingBreakdown.map((item) => (
                          <span
                            key={item.label}
                            className="inline-flex items-center rounded-md border border-[#334155] bg-[#0F172A]/85 px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-[#E2E8F0]"
                          >
                            {item.label === "Standard" ? "Std" : item.label} {item.value}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {isSavedInWatchlist ? (
                      <StatusPill tone="success" className="py-1 text-[11px]">
                        ✓ Pinned Offline
                      </StatusPill>
                    ) : (
                      <GoldButton
                        onClick={() => void saveCurrentToWatchlist()}
                        className="min-h-[34px] px-3 py-1"
                      >
                        Pin Offline
                      </GoldButton>
                    )}
                    {(report.total_games_sampled === 0 || report.platform === "otb") && (
                      <SlateButton
                        data-testid="link-handle-toggle"
                        active={handleOverrideOpen}
                        aria-expanded={handleOverrideOpen}
                        onClick={() =>
                          setHandleOverrideOpenState({
                            key: activeDossierKey,
                            open: !handleOverrideOpen,
                          })
                        }
                        className="min-h-[34px] whitespace-nowrap px-2.5 py-1 text-[11px]"
                      >
                        {handleOverrideOpen ? "Hide handle" : "Link handle"}
                      </SlateButton>
                    )}
                  </div>
                </div>

                {/* Collapsed Handle Override Form (only visible after clicking "Link handle") */}
                {handleOverrideOpen &&
                  (report.total_games_sampled === 0 || report.platform === "otb") && (
                    <form
                      onSubmit={(e) => void linkHandleToCurrentReport(e)}
                      className="flex flex-col gap-2 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-2.5 sm:flex-row sm:items-center"
                    >
                      <select
                        aria-label="Online handle platform"
                        value={inlinePlatform}
                        onChange={(e) =>
                          setInlinePlatform(
                            e.target.value === "chesscom" ? "chesscom" : "lichess",
                          )
                        }
                        className="min-h-[34px] shrink-0 rounded-lg border border-[#475569] bg-[#0F172A] px-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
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
                        placeholder="Known Lichess / Chess.com handle..."
                        className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                      />
                      <button
                        type="submit"
                        data-testid="inline-handle-override-submit"
                        disabled={busy}
                        className="inline-flex min-h-[34px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-[#F59E0B]/60 bg-[#0F172A] px-3 text-xs font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B] hover:text-[#0F172A] disabled:opacity-60"
                      >
                        {busy ? "Linking…" : "Link & Scan →"}
                      </button>
                    </form>
                  )}

                {/* 30-Day Recent Form Strip (when games are parsed) */}
                {report.total_games_sampled > 0 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3 py-2 text-xs">
                    <StatusPill tone="gold" className="py-0.5 text-[10.5px]">
                      30-Day Form
                    </StatusPill>
                    <span className="font-semibold tabular-nums text-[#F8FAFC]">
                      {report.recent_form.wins}W–{report.recent_form.draws}D–
                      {report.recent_form.losses}L ({report.recent_form.win_rate}%)
                    </span>
                    {report.style_notes[0] && (
                      <span className="min-w-0 text-[11.5px] text-[#E2E8F0]">
                        · {report.style_notes[0]}
                      </span>
                    )}
                  </div>
                )}

                {/* Merged Compact Rating-Band Fallback + Core Lines + Coaching Bullets Card */}
                {report.total_games_sampled === 0 && fallbackPlan && (
                  <div
                    data-testid="rating-band-fallback-panel"
                    className="space-y-2.5 rounded-xl border border-[#334155] bg-[#0F172A]/75 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <h3 className="text-xs font-bold text-[#F8FAFC]">
                          Rating-Band Fallback
                        </h3>
                        <StatusPill tone="gold" className="px-2 py-0.5 text-[10px]">
                          {fallbackPlan.bandLabel}
                        </StatusPill>
                        <StatusPill tone="slate" className="px-2 py-0.5 text-[10px]">
                          {getMaiaBotPersona(fallbackPlan.maiaElo).label}
                        </StatusPill>
                      </div>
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
                        className={`inline-flex shrink-0 items-center rounded-lg border px-2 py-0.5 text-[10.5px] font-bold transition-colors ${
                          fallbackEnabled
                            ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                            : "border-[#475569] bg-[#1E293B] text-[#E2E8F0] hover:border-[#F59E0B]"
                        }`}
                      >
                        Fallback: {fallbackEnabled ? "On" : "Off"}
                      </button>
                    </div>

                    {fallbackEnabled && (
                      <>
                        <p className="text-[11.5px] leading-snug text-[#CBD5E1]">
                          {fallbackPlan.ratingSpreadNote}
                        </p>

                        <div className="grid gap-2.5 border-t border-[#334155]/80 pt-2.5 sm:grid-cols-2">
                          <div className="min-w-0 space-y-1.5">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                              Your Core Lines
                            </p>
                            {coreLines.length > 0 ? (
                              <div className="space-y-1">
                                {coreLines.map((node) => (
                                  <Link
                                    key={node.id}
                                    href="/openings?mode=drill"
                                    className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-[#334155] bg-[#1E293B]/75 px-2.5 py-1.5 text-[11px] transition-colors hover:border-[#F59E0B]/60"
                                  >
                                    <span className="min-w-0 truncate font-semibold text-[#F8FAFC]">
                                      <span className="mr-1 font-mono text-[#FBBF24]">
                                        {node.eco}
                                      </span>
                                      {node.name}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-[#94A3B8]">
                                      {Math.round(node.masteryPct)}%
                                    </span>
                                  </Link>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[11px] text-[#94A3B8]">
                                No focus lines yet.{" "}
                                <Link
                                  href="/openings"
                                  className="font-semibold text-[#FBBF24] hover:underline"
                                >
                                  Configure →
                                </Link>
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                              Coaching Focus
                            </p>
                            <ul className="space-y-1 text-[11px] leading-snug text-[#CBD5E1]">
                              {fallbackPlan.prepChecklist.map((item) => (
                                <li key={item} className="flex items-start gap-1.5">
                                  <span className="mt-px shrink-0 text-[#FBBF24]">•</span>
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* White & Black Repertoire Grid */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  {/* White Repertoire */}
                  <div className="vyuham-subcard min-w-0 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <h3 className="truncate text-xs font-bold text-[#F8FAFC]">
                          ♔ White Repertoire
                        </h3>
                        {report.total_games_sampled === 0 && (
                          <StatusPill tone="slate" className="px-1.5 py-0.5 text-[9.5px]">
                            Unverified · 0
                          </StatusPill>
                        )}
                      </div>
                      <span className="shrink-0 text-[10.5px] text-[#94A3B8]">
                        You play Black
                      </span>
                    </div>
                    {report.as_white.length === 0 ? (
                      <p className="py-2 text-[11px] leading-snug text-[#94A3B8]">
                        0 games parsed — unverified. Use Link handle, Attach PGN, or Fallback above.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {report.as_white.slice(0, 4).map((line) => (
                          <div
                            key={`w-${line.eco}-${line.name}`}
                            className="rounded-lg border border-[#334155] bg-[#1E293B]/75 p-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-[11.5px] font-bold text-[#F8FAFC]">
                                  <span className="mr-1 font-mono text-[#FBBF24]">
                                    {line.eco}
                                  </span>
                                  {line.name}
                                </p>
                                <p className="mt-0.5 truncate text-[10.5px] tabular-nums text-[#94A3B8]">
                                  {line.weighted_share_pct}% · {line.games}g · {line.win_rate}% score
                                </p>
                              </div>
                              <Link
                                href={buildWarmupUrl({
                                  eco: line.eco,
                                  moves: line.sample_moves_san,
                                  color: line.warmup_color_for_you,
                                })}
                                className="shrink-0 rounded-md bg-[#F59E0B]/15 px-2 py-0.5 text-[10.5px] font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B] hover:text-[#0F172A]"
                              >
                                ⚡ Drill
                              </Link>
                            </div>
                            {line.sample_moves_san.length > 0 && (
                              <p className="mt-1 truncate font-mono text-[10px] text-[#94A3B8]">
                                {line.sample_moves_san.slice(0, 8).join(" ")}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Black Repertoire */}
                  <div className="vyuham-subcard min-w-0 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <h3 className="truncate text-xs font-bold text-[#F8FAFC]">
                          ♚ Black Repertoire
                        </h3>
                        {report.total_games_sampled === 0 && (
                          <StatusPill tone="slate" className="px-1.5 py-0.5 text-[9.5px]">
                            Unverified · 0
                          </StatusPill>
                        )}
                      </div>
                      <span className="shrink-0 text-[10.5px] text-[#94A3B8]">
                        You play White
                      </span>
                    </div>
                    {report.as_black.length === 0 ? (
                      <p className="py-2 text-[11px] leading-snug text-[#94A3B8]">
                        0 games parsed — unverified. Use Link handle, Attach PGN, or Fallback above.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {report.as_black.slice(0, 4).map((line) => (
                          <div
                            key={`b-${line.eco}-${line.name}`}
                            className="rounded-lg border border-[#334155] bg-[#1E293B]/75 p-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-[11.5px] font-bold text-[#F8FAFC]">
                                  <span className="mr-1 font-mono text-[#FBBF24]">
                                    {line.eco}
                                  </span>
                                  {line.name}
                                </p>
                                <p className="mt-0.5 truncate text-[10.5px] tabular-nums text-[#94A3B8]">
                                  {line.weighted_share_pct}% · {line.games}g · {line.win_rate}% score
                                </p>
                              </div>
                              <Link
                                href={buildWarmupUrl({
                                  eco: line.eco,
                                  moves: line.sample_moves_san,
                                  color: line.warmup_color_for_you,
                                })}
                                className="shrink-0 rounded-md bg-[#F59E0B]/15 px-2 py-0.5 text-[10.5px] font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B] hover:text-[#0F172A]"
                              >
                                ⚡ Drill
                              </Link>
                            </div>
                            {line.sample_moves_san.length > 0 && (
                              <p className="mt-1 truncate font-mono text-[10px] text-[#94A3B8]">
                                {line.sample_moves_san.slice(0, 8).join(" ")}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </VyuhamCard>
            )}
          </div>

          {/* Right Rail: Warm-Up / Sparring + Export + Hall Notes + Public Lookup Links */}
          <aside data-testid="prep-right-rail" className="min-w-0 space-y-3 max-lg:order-3">
            {!report ? (
              <VyuhamCard className="hidden p-3.5 lg:block">
                <p className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                  Pre-Round Toolkit
                </p>
                <p className="mt-1.5 text-[11.5px] leading-snug text-[#94A3B8]">
                  Select a pinned opponent or scout a pairing to unlock targeted Player vs. Bot practice, Markdown dossier export, hall notes, and federation lookups.
                </p>
              </VyuhamCard>
            ) : (
              <>
                {/* Card 1: Warm-Up, Player vs. Bot & Export */}
                <VyuhamCard data-testid="prep-actions-card" className="min-w-0 space-y-2 p-3.5">
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#FBBF24]">
                    Warm-Up &amp; Player vs. Bot
                  </p>

                  {primaryWarmupLine ? (
                    <>
                      <div className="rounded-xl border border-[#F59E0B]/40 bg-gradient-to-br from-amber-950/35 to-[#0F172A] p-2.5">
                        <p className="truncate font-mono text-xs font-bold text-[#F8FAFC]">
                          {primaryWarmupLine.eco} · {primaryWarmupLine.name}
                        </p>
                        {primaryWarmupLine.sample_moves_san.length > 0 && (
                          <p className="mt-0.5 truncate font-mono text-[10.5px] text-[#94A3B8]">
                            {primaryWarmupLine.sample_moves_san.slice(0, 8).join(" ")}
                          </p>
                        )}
                      </div>
                      <Link
                        href={buildWarmupUrl({
                          eco: primaryWarmupLine.eco,
                          moves: primaryWarmupLine.sample_moves_san,
                          color: primaryWarmupLine.warmup_color_for_you,
                        })}
                        className="flex min-h-[38px] w-full items-center justify-center rounded-xl bg-[#F59E0B] px-3 py-2 text-center text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                      >
                        ⚡ Practice This Line (10 Min)
                      </Link>
                      {fallbackPlan && (
                        <Link
                          href={`/studio?spar=1&elo=${fallbackPlan.maiaElo}`}
                          className="flex min-h-[36px] w-full items-center justify-center rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-center text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                        >
                          Player vs. {getMaiaBotPersona(fallbackPlan.maiaElo).label} in Studio →
                        </Link>
                      )}
                    </>
                  ) : fallbackPlan ? (
                    <>
                      <Link
                        href={`/studio?spar=1&elo=${fallbackPlan.maiaElo}`}
                        className="flex min-h-[38px] w-full items-center justify-center rounded-xl bg-[#F59E0B] px-3 py-2 text-center text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                      >
                        ⚡ Player vs. {getMaiaBotPersona(fallbackPlan.maiaElo).label} in Studio →
                      </Link>
                      <Link
                        href={`/openings?mode=spar&elo=${fallbackPlan.maiaElo}`}
                        className="flex min-h-[36px] w-full items-center justify-center rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-center text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                      >
                        Play My Repertoire ({getMaiaBotPersona(fallbackPlan.maiaElo).label}) →
                      </Link>
                    </>
                  ) : null}

                  <div className="space-y-1.5 border-t border-[#334155] pt-2">
                    {(report.platform === "otb" || report.total_games_sampled === 0) && (
                      <SlateButton
                        onClick={() => {
                          setPgnOpponentName(report.username);
                          setPgnRating(primaryRating ? String(primaryRating) : "");
                          setPgnFed(report.federation ?? "");
                          setPgnFedId(report.federation_id ?? "");
                          setMode("pgn");
                          window.setTimeout(() => pgnTextareaRef.current?.focus(), 0);
                        }}
                        className="min-h-[34px] w-full justify-center px-3 py-1.5"
                      >
                        + Attach OTB PGN
                      </SlateButton>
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
                      className="min-h-[34px] w-full justify-center px-3 py-1.5"
                    >
                      Export Dossier (.md)
                    </SlateButton>
                  </div>
                </VyuhamCard>

                {/* Card 2: Compact Hall Notes */}
                <VyuhamCard data-testid="prep-hall-notes-card" className="min-w-0 space-y-2 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="scout-hall-notes"
                      className="text-[10.5px] font-bold uppercase tracking-wider text-[#94A3B8]"
                    >
                      Hall Notes
                    </label>
                    <span className="text-[10px] text-[#64748B]">Offline saved</span>
                  </div>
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
                    placeholder="Round #, board #, crosstable notes..."
                    className="w-full min-w-0 resize-none rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <SlateButton
                    data-testid="hall-notes-save"
                    onClick={() => void saveHallNotes()}
                    className="min-h-[32px] w-full justify-center px-3 py-1 text-[11px]"
                  >
                    Save Note
                  </SlateButton>
                </VyuhamCard>

                {/* Card 3: Public Lookup Links */}
                {publicLookupLinks.length > 0 && (
                  <VyuhamCard data-testid="prep-lookup-links-card" className="min-w-0 space-y-2 p-3.5">
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#94A3B8]">
                      Public Lookup Links
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {publicLookupLinks.map((lnk) => (
                        <a
                          key={lnk.label}
                          href={lnk.href}
                          target="_blank"
                          rel="noreferrer"
                          title={lnk.hint}
                          className="inline-flex min-w-0 items-center justify-between gap-1 rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1.5 text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                        >
                          <span className="truncate">{lnk.label}</span>
                          <span className="shrink-0 text-[#94A3B8]">↗</span>
                        </a>
                      ))}
                    </div>
                  </VyuhamCard>
                )}
              </>
            )}
          </aside>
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
