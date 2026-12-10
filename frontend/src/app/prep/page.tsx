"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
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
  platform: "lichess" | "chesscom";
  username: string;
  profile_url: string;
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

const WATCHLIST_PAGE_SIZE = 6;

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

export default function OpponentPrepPage() {
  const [platform, setPlatform] = useState<"lichess" | "chesscom">("lichess");
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<OpponentScoutResponse | null>(null);
  const [watchlist, setWatchlist] = useState<ScoutWatchlistEntry[]>([]);
  const [watchlistPage, setWatchlistPage] = useState(1);
  const [searchDrawerOpen, setSearchDrawerOpen] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }

  useEffect(() => {
    void getAllScoutWatchlistEntries().then((entries) => {
      setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
      setWatchlist(entries);
      if (entries.length > 0 && entries[0].payload) {
        setReport(entries[0].payload as OpponentScoutResponse);
        setSearchDrawerOpen(false);
      }
    });

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  async function handleScout(e: React.FormEvent) {
    e.preventDefault();
    const clean = username.trim();
    if (!clean) {
      setError("Enter an opponent username to scout.");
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
    setWatchlist(updated);
    showToast(`Pinned @${report.username} to Offline Watchlist`);
  }

  async function removeFromWatchlist(id: string, name: string) {
    await deleteScoutWatchlistEntry(id);
    const updated = await getAllScoutWatchlistEntries();
    setWatchlist(updated);
    showToast(`Removed @${name} from Watchlist`);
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
    <AppShell section="prep" breadcrumb="Tournament Prep" surface="dark">
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
        {/* Header Bar (Wireframe 07) */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-[#F8FAFC] sm:text-2xl">
                Pre-Round Tournament Prep &amp; Opponent Scout
              </h1>
              <StatusPill tone={isOnline ? "success" : "gold"}>
                ✓ {isOnline ? "Offline Ready" : "Offline Active"}
              </StatusPill>
            </div>
            <p className="mt-1 text-xs text-[#94A3B8] sm:text-sm">
              Targeted pre-game preparation dossiers cached locally for tournament play.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SlateButton
              active={searchDrawerOpen}
              onClick={() => setSearchDrawerOpen((v) => !v)}
            >
              + Scout Opponent
            </SlateButton>
            <Link
              href="/openings"
              className="inline-flex min-h-[38px] items-center rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] transition-colors hover:border-[#475569] hover:bg-[#334155]"
            >
              Opening Repertoire →
            </Link>
          </div>
        </div>

        {/* Collapsible Scout Lookup Bar */}
        {searchDrawerOpen && (
          <VyuhamCard className="p-4 sm:p-5">
            <form
              onSubmit={handleScout}
              className="flex flex-col gap-3 md:flex-row md:items-center"
            >
              <SegmentedControl
                options={[
                  { id: "lichess", label: "Lichess" },
                  { id: "chesscom", label: "Chess.com" },
                ]}
                value={platform}
                onChange={setPlatform}
              />

              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={
                  platform === "lichess"
                    ? "Enter opponent Lichess username…"
                    : "Enter opponent Chess.com username…"
                }
                aria-label="Opponent username"
                className="min-h-[42px] flex-1 rounded-xl border border-[#475569] bg-[#0F172A] px-3.5 py-2 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-sm"
              />

              <GoldButton type="submit" disabled={busy}>
                {busy ? "Scouting Games…" : "Generate Dossier →"}
              </GoldButton>
            </form>

            {error && (
              <p className="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-medium text-[#F87171]">
                {error}
              </p>
            )}
          </VyuhamCard>
        )}

        {/* 2-Column Master-Detail Split-Pane (Wireframe 07 / UX Spec §5.2) */}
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
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#F8FAFC]">
                      OFFLINE WATCHLIST ({watchlist.length} PINNED)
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
                      Scout a section competitor above and click{" "}
                      <strong className="text-[#FBBF24]">Pin Offline</strong> to keep their dossier ready in the tournament hall.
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
                                @{entry.opponentName}
                                {cachedRating ? (
                                  <span className="ml-1 font-mono font-normal text-[#94A3B8]">
                                    ({cachedRating})
                                  </span>
                                ) : null}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-[#94A3B8]">
                                {entry.platform === "lichess"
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
                  Enter any Lichess or Chess.com handle above to weight their last 30 days 3×, expose their primary White &amp; Black systems, and launch a 1-click Opening Warm-Up.
                </p>
              </VyuhamCard>
            ) : (
              <VyuhamCard className="space-y-5 p-5 sm:p-6">
                {/* Dossier Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold tracking-tight text-[#F8FAFC] sm:text-xl">
                      @{report.username}
                      {primaryRating ? (
                        <span className="ml-2 font-mono text-base font-bold tabular-nums text-[#FBBF24]">
                          ({primaryRating})
                        </span>
                      ) : null}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#94A3B8]">
                      {report.total_games_sampled} Games Parsed ·{" "}
                      {report.recent_30d_games} in Last 30 Days (3× Weighted)
                      {report.avg_acpl !== null
                        ? ` · Avg ACPL ${report.avg_acpl}`
                        : ""}
                      {report.blunder_rate_per_game !== null
                        ? ` · ${report.blunder_rate_per_game.toFixed(1)} blunders/game`
                        : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {isSavedInWatchlist ? (
                      <StatusPill tone="success">✓ Pinned Offline</StatusPill>
                    ) : (
                      <GoldButton onClick={() => void saveCurrentToWatchlist()}>
                        Pin Offline
                      </GoldButton>
                    )}
                    <a
                      href={report.profile_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[38px] items-center rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
                    >
                      Profile ↗
                    </a>
                  </div>
                </div>

                {/* 30-Day Recent Form Strip */}
                <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs">
                  <StatusPill tone="gold">30-Day Recent Form</StatusPill>
                  <span className="font-semibold text-[#F8FAFC] tabular-nums">
                    {report.recent_form.wins}W–{report.recent_form.draws}D–
                    {report.recent_form.losses}L ({report.recent_form.win_rate}% score)
                  </span>
                  {report.style_notes[0] && (
                    <span className="text-[#E2E8F0]">
                      · {report.style_notes[0]}
                    </span>
                  )}
                </div>

                {/* Side-by-Side White & Black Repertoire Cards (Wireframe 07) */}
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
                        No White games found in sample.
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
                        No Black games found in sample.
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

                {/* Bottom Pre-Game Warm-Up Recommendation Banner (Wireframe 07) */}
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
