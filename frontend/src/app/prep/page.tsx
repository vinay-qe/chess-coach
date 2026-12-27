"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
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

function PrepViewQuerySync({
  onCacheView,
}: {
  onCacheView: (open: boolean) => void;
}) {
  const sp = useSearchParams();
  const view = sp.get("view");
  useEffect(() => {
    onCacheView(view === "cache");
  }, [view, onCacheView]);
  return null;
}

export default function OpponentPrepPage() {
  const isClient = useIsClient();
  const [cacheViewOpen, setCacheViewOpen] = useState(false);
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

  const cachedWatchlist = useMemo(
    () => (isClient ? readCachedPrepWatchlist() : null),
    [isClient],
  );
  const watchlist = watchlistOverride ?? cachedWatchlist ?? EMPTY_WATCHLIST;
  const watchlistReady = watchlistReadyOverride || cachedWatchlist !== null;
  const report =
    reportOverride !== undefined
      ? reportOverride
      : cachedWatchlist && cachedWatchlist.length > 0 && cachedWatchlist[0].payload
        ? (cachedWatchlist[0].payload as OpponentScoutResponse)
        : null;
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
        `Official ${player.source} #${player.player_id}${player.federation ? ` (${player.federation})` : ""} profile loaded. Attach OTB PGN games or link their online handle below to map their opening repertoire.`,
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
      setReport(data);
      setLookupResult(null);
      showToast(`Built OTB dossier from ${data.total_games_sampled} games`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not parse opponent PGN.",
      );
    } finally {
      setBusy(false);
    }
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
    const id = `${report.platform}:${report.username.toLowerCase()}`;
    const entry: ScoutWatchlistEntry = {
      id,
      opponentName: report.username,
      platform: report.platform,
      payload: report,
      cachedAt: report.scouted_at || new Date().toISOString(),
    };
    await putScoutWatchlistEntry(entry);
    const updated = await getAllScoutWatchlistEntries();
    writeCachedPrepWatchlist(updated);
    setWatchlist(updated);
    showToast(`Pinned ${report.username} to Offline Watchlist`);
  }

  async function removeFromWatchlist(id: string, name: string) {
    await deleteScoutWatchlistEntry(id);
    const updated = await getAllScoutWatchlistEntries();
    writeCachedPrepWatchlist(updated);
    setWatchlist(updated);
    showToast(`Removed ${name} from Watchlist`);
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
      breadcrumbSegments={
        cacheViewOpen
          ? [
              { label: "Prep", href: "/prep" },
              { label: "Offline Cache Status", href: "/prep?view=cache" },
            ]
          : [
              { label: "Prep", href: "/prep" },
              { label: "Opponent Scout & Watchlist", href: "/prep" },
            ]
      }
      surface="dark"
    >
      <Suspense fallback={null}>
        <PrepViewQuerySync onCacheView={setCacheViewOpen} />
      </Suspense>
      <main className="mx-auto max-w-7xl xl:max-w-[1760px] space-y-5 px-4 py-5 sm:px-6 lg:px-8">
        {cacheViewOpen && (
          <section
            data-testid="prep-offline-cache-panel"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/40 bg-[#1E293B] px-4 py-3.5 shadow-lg"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" aria-hidden="true" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                  Offline Cache Status
                </h2>
              </div>
              <p className="text-xs text-[#CBD5E1] tabular-nums">
                Network:{" "}
                <strong className="text-[#F8FAFC]">
                  {isClient && typeof navigator !== "undefined" && !navigator.onLine ? "Offline" : "Online"}
                </strong>{" "}
                · Cached Watchlist Dossiers:{" "}
                <strong className="font-mono text-[#FBBF24]">{watchlist.length}</strong>{" "}
                · IndexedDB local cache &amp; Stockfish 19 WASM ready for tournament play.
              </p>
            </div>
            <Link
              href="/prep"
              onClick={() => setCacheViewOpen(false)}
              className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
            >
              Return to Scouting
            </Link>
          </section>
        )}
        {/* Header Bar (Wireframe 07) */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-[#F8FAFC] sm:text-2xl">
                Pre-Round Tournament Prep &amp; Opponent Scout
              </h1>
              <StatusPill tone={isOnline ? "success" : "gold"} className="shrink-0 whitespace-nowrap">
                ✓ {isOnline ? "Offline Ready" : "Offline Active"}
              </StatusPill>
            </div>
            <p className="mt-1 max-w-2xl text-xs text-[#94A3B8] sm:text-sm">
              Look up pairings by Name, CFC ID, FIDE ID, online handle, or OTB PGN — cached locally for zero-Wi-Fi tournament halls.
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
              <strong className="text-[#F8FAFC]">Available Offline:</strong> Pinned Offline Watchlist dossiers, cached Opening Warm-Up drills, manual OTB SAN/PGN recording, and Stockfish 19 WASM.{" "}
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
                  {entry.platform === "otb"
                    ? entry.opponentName
                    : `@${entry.opponentName}`}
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
                  <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-4 py-8 text-center">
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
                                {entry.platform === "otb"
                                  ? entry.opponentName
                                  : `@${entry.opponentName}`}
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
              <VyuhamCard className="px-6 py-16 text-center">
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
                      {report.platform === "otb"
                        ? report.username
                        : `@${report.username}`}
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
                        const lines: string[] = [
                          `# Pre-Round Dossier: ${report.platform === "otb" ? report.username : `@${report.username}`}`,
                          "",
                          `- **Source:** ${report.platform.toUpperCase()}${report.federation ? ` (${report.federation}${report.federation_id ? ` #${report.federation_id}` : ""})` : ""}`,
                          `- **Primary Rating:** ${primaryRating ?? "Unrated"}`,
                          `- **Games Sampled:** ${report.total_games_sampled} (${report.recent_30d_games} in last 30 days)`,
                          `- **Recent Form:** ${report.recent_form.wins}W / ${report.recent_form.draws}D / ${report.recent_form.losses}L (${report.recent_form.win_rate}%)`,
                        ];
                        if (report.avg_acpl !== null) lines.push(`- **Avg ACPL:** ${report.avg_acpl}`);
                        if (report.blunder_rate_per_game !== null) lines.push(`- **Blunder Rate:** ${report.blunder_rate_per_game.toFixed(1)}/game`);
                        lines.push("", "## As White");
                        for (const op of report.as_white.slice(0, 6)) {
                          lines.push(`- **${op.eco} ${op.name}** — ${op.games} games (${op.weighted_share_pct}% share, ${op.win_rate}% score)`);
                        }
                        lines.push("", "## As Black");
                        for (const op of report.as_black.slice(0, 6)) {
                          lines.push(`- **${op.eco} ${op.name}** — ${op.games} games (${op.weighted_share_pct}% share, ${op.win_rate}% score)`);
                        }
                        if (report.style_notes.length > 0) {
                          lines.push("", "## Style Notes");
                          for (const n of report.style_notes) lines.push(`- ${n}`);
                        }
                        const slug =
                          report.username
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")
                            .replace(/^-|-$/g, "") || "opponent";
                        const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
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

                {/* 30-Day Recent Form / Notes Strip */}
                <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs">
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

                {/* Side-by-Side White & Black Repertoire Cards */}
                <div className="grid gap-4 md:grid-cols-2">
                  {/* White Repertoire */}
                  <div className="vyuham-subcard p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-[#F8FAFC]">
                        ♔ White Repertoire
                      </h3>
                      <span className="text-[11px] text-[#94A3B8]">
                        You play Black
                      </span>
                    </div>
                    {report.as_white.length === 0 ? (
                      <p className="py-4 text-xs text-[#94A3B8]">
                        No White games parsed yet. Attach an OTB PGN or link their online handle to populate their White lines.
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
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-[#F8FAFC]">
                        ♚ Black Repertoire
                      </h3>
                      <span className="text-[11px] text-[#94A3B8]">
                        You play White
                      </span>
                    </div>
                    {report.as_black.length === 0 ? (
                      <p className="py-4 text-xs text-[#94A3B8]">
                        No Black games parsed yet. Attach an OTB PGN or link their online handle to populate their Black defenses.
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
