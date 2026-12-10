"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
import { AppShell } from "@/components/shell/AppShell";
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
  const [repertoireSide, setRepertoireSide] = useState<"white" | "black">(
    "white",
  );
  const [watchlist, setWatchlist] = useState<ScoutWatchlistEntry[]>([]);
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

    // Check offline watchlist cache first if offline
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
        "You are offline — select a cached section opponent from your Offline Watchlist below.",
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
      setRepertoireSide(data.as_white.length > 0 ? "white" : "black");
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

  async function handleToggleWatchlist() {
    if (!report || !currentWatchlistId) return;
    if (isSavedInWatchlist) {
      const next = await deleteScoutWatchlistEntry(currentWatchlistId);
      setWatchlist(next);
      showToast(`Removed @${report.username} from Offline Watchlist`);
      return;
    }
    const next = await putScoutWatchlistEntry({
      id: currentWatchlistId,
      opponentName: report.username,
      platform: report.platform,
      payload: report,
      cachedAt: new Date().toISOString(),
    });
    setWatchlist(next);
    showToast(`Saved @${report.username} for zero-network tournament prep`);
  }

  async function handleRemoveWatchlist(id: string, name: string) {
    const next = await deleteScoutWatchlistEntry(id);
    setWatchlist(next);
    showToast(`Removed @${name}`);
  }

  const activeLines = report
    ? repertoireSide === "white"
      ? report.as_white
      : report.as_black
    : [];

  return (
    <AppShell section="prep" breadcrumb="Opponent Prep">
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B0F1A]">
              Pre-Round Opponent Scout
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              30-day recency-weighted repertoire scan &amp; offline tournament
              hall watchlist (cache 4–6 section opponents before Round 1).
            </p>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-full px-3 py-1 text-xs font-semibold sm:self-auto ${
              isOnline
                ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200/80"
                : "bg-amber-50 text-amber-900 ring-1 ring-[#F59E0B]/40"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isOnline ? "bg-emerald-500" : "bg-[#F59E0B]"
              }`}
            />
            {isOnline
              ? `Online · ${watchlist.length} cached offline`
              : `Offline Mode · ${watchlist.length} cached`}
          </span>
        </div>

        {/* Scout Search Form */}
        <form
          onSubmit={handleScout}
          className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:flex-row sm:items-center"
        >
          <div className="inline-flex shrink-0 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            {(
              [
                { id: "lichess", label: "Lichess" },
                { id: "chesscom", label: "Chess.com" },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPlatform(p.id)}
                className={`rounded-lg px-3 py-1.5 transition-all ${
                  platform === p.id
                    ? "bg-white text-[#0B0F1A] shadow-2xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={
              platform === "lichess"
                ? "Enter opponent's Lichess username…"
                : "Enter opponent's Chess.com username…"
            }
            className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none focus:ring-3 focus:ring-[#4338CA]/15"
          />

          <button
            type="submit"
            disabled={busy}
            className="shrink-0 rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#3730A3] disabled:opacity-60"
          >
            {busy
              ? "Scouting…"
              : isOnline
                ? "Scout Opponent"
                : "Load from Cache"}
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 ring-1 ring-rose-200"
          >
            {error}
          </div>
        )}

        {/* 2-Card Fast Pre-Round Summary */}
        {report && (
          <div className="grid items-start gap-5 lg:grid-cols-12">
            {/* Card 1: Opponent Snapshot & Leak Profile */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs lg:col-span-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase text-[#4338CA]">
                      {report.platform === "lichess" ? "Lichess" : "Chess.com"}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {report.total_games_sampled} games ({report.recent_30d_games} in 30d)
                    </span>
                  </div>
                  <h2 className="mt-1 truncate text-lg font-bold tracking-tight text-[#0B0F1A]">
                    @{report.username}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => void handleToggleWatchlist()}
                  className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                    isSavedInWatchlist
                      ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 hover:bg-rose-50 hover:text-rose-700 hover:ring-rose-200"
                      : "bg-[#4338CA] text-white hover:bg-[#3730A3]"
                  }`}
                >
                  {isSavedInWatchlist
                    ? "✓ Cached Offline"
                    : "+ Save Offline"}
                </button>
              </div>

              {/* Ratings Strip */}
              <div className="mt-4 grid grid-cols-3 gap-2">
                {(
                  [
                    { label: "Rapid", val: report.ratings.rapid },
                    { label: "Classical", val: report.ratings.classical },
                    { label: "Blitz", val: report.ratings.blitz },
                  ] as const
                ).map((r) => (
                  <div
                    key={r.label}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2"
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {r.label}
                    </p>
                    <p className="mt-0.5 font-mono text-base font-bold text-[#0B0F1A]">
                      {r.val ?? "—"}
                    </p>
                  </div>
                ))}
              </div>

              {/* Key Metrics: 30d Form, Blunder Rate, Avg Length */}
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-xl border border-slate-100 bg-white p-2.5 ring-1 ring-slate-200/60">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    Recent Form
                  </p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900">
                    {report.recent_form.win_rate}%
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {report.recent_form.wins}W·{report.recent_form.draws}D·
                    {report.recent_form.losses}L
                  </p>
                </div>

                <div className="rounded-xl border border-slate-100 bg-white p-2.5 ring-1 ring-slate-200/60">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    Blunder Rate
                  </p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900">
                    {report.blunder_rate_per_game !== null
                      ? `${report.blunder_rate_per_game.toFixed(1)}/gm`
                      : "—"}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {report.avg_acpl !== null
                      ? `ACPL ${report.avg_acpl}`
                      : report.analyzed_games > 0
                        ? `${report.analyzed_games} evals`
                        : "Unanalyzed"}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-100 bg-white p-2.5 ring-1 ring-slate-200/60">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    Avg Length
                  </p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900">
                    {report.avg_game_moves !== null
                      ? `${report.avg_game_moves} mv`
                      : "—"}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {report.avg_game_moves !== null && report.avg_game_moves <= 30
                      ? "Sharp / quick"
                      : "Standard"}
                  </p>
                </div>
              </div>

              {/* Actionable Prep Takeaways */}
              {report.style_notes.length > 0 && (
                <div className="mt-4 space-y-1.5 rounded-xl bg-indigo-50/60 p-3.5 ring-1 ring-indigo-200/60">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#4338CA]">
                    Pre-Round Game Plan
                  </p>
                  <ul className="space-y-1 text-xs leading-relaxed text-slate-700">
                    {report.style_notes.map((note, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4338CA]" />
                        <span>{note}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Card 2: 30-Day Recency-Weighted Repertoire */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold tracking-tight text-[#0B0F1A]">
                    Likely Openings (30-Day Recency Weighted)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Games from the last 30 days are weighted 3× — click{" "}
                    <strong>Warm-Up</strong> to drill your counter-line offline.
                  </p>
                </div>

                <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setRepertoireSide("white")}
                    className={`rounded-lg px-3 py-1 transition-all ${
                      repertoireSide === "white"
                        ? "bg-white text-[#0B0F1A] shadow-2xs"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    Their White ({report.as_white.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepertoireSide("black")}
                    className={`rounded-lg px-3 py-1 transition-all ${
                      repertoireSide === "black"
                        ? "bg-white text-[#0B0F1A] shadow-2xs"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    Their Black ({report.as_black.length})
                  </button>
                </div>
              </div>

              {activeLines.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
                  No recent {repertoireSide} opening data found in sampled games.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {activeLines.map((line) => {
                    const warmupHref =
                      line.sample_moves_san.length >= 4
                        ? buildWarmupUrl({
                            eco: line.eco,
                            moves: line.sample_moves_san,
                            color: line.warmup_color_for_you,
                            name: line.name,
                            opponent: report.username,
                          })
                        : `/openings?eco=${encodeURIComponent(line.eco)}&color=${line.warmup_color_for_you}&opponent=${encodeURIComponent(report.username)}`;

                    return (
                      <div
                        key={`${line.eco}-${line.name}`}
                        className="rounded-xl border border-slate-200 p-3.5 transition-colors hover:border-indigo-300"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                                {line.eco}
                              </span>
                              <span className="truncate text-xs font-bold text-slate-900">
                                {line.name}
                              </span>
                              {line.recent_30d_games > 0 && (
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900 ring-1 ring-[#F59E0B]/40">
                                  {line.recent_30d_games} in 30d
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-[11px] text-slate-500">
                              {line.weighted_share_pct}% recency share ·{" "}
                              {line.games} {line.games === 1 ? "game" : "games"}{" "}
                              · Opponent scores {line.win_rate}%
                            </p>
                          </div>

                          <Link
                            href={warmupHref}
                            className="shrink-0 rounded-xl bg-[#4338CA] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#3730A3]"
                          >
                            ⚡ Warm-Up as{" "}
                            {line.warmup_color_for_you === "white"
                              ? "White"
                              : "Black"}
                          </Link>
                        </div>

                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-[#4338CA]"
                            style={{
                              width: `${Math.max(4, Math.min(100, line.weighted_share_pct))}%`,
                            }}
                          />
                        </div>

                        {line.sample_moves_san.length > 0 && (
                          <p className="mt-2 truncate font-mono text-[11px] text-slate-500">
                            {line.sample_moves_san.join(" ")}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* Offline Tournament Watchlist (Section Opponents) */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold tracking-tight text-[#0B0F1A]">
                Offline Tournament Watchlist ({watchlist.length})
              </h2>
              <p className="text-[11px] text-slate-500">
                Saved in device IndexedDB — works in airplane mode inside
                tournament halls with zero Wi-Fi.
              </p>
            </div>
          </div>

          {watchlist.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
              No section opponents cached yet. Scout your likely Round 1–5
              opponents above and click <strong>+ Save Offline</strong>.
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {watchlist.map((entry) => {
                const payload = entry.payload as OpponentScoutResponse | undefined;
                const active = currentWatchlistId === entry.id;
                const topW = payload?.as_white?.[0];
                const topB = payload?.as_black?.[0];
                return (
                  <div
                    key={entry.id}
                    className={`flex flex-col justify-between rounded-xl border p-3.5 transition-all ${
                      active
                        ? "border-[#4338CA] bg-indigo-50/40"
                        : "border-slate-200 hover:border-indigo-300"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                          {entry.platform ?? "lichess"}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {formatAge(entry.cachedAt)}
                        </span>
                      </div>
                      <p className="mt-1.5 truncate text-sm font-bold text-slate-900">
                        @{entry.opponentName}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Rapid {payload?.ratings?.rapid ?? "—"} · Blitz{" "}
                        {payload?.ratings?.blitz ?? "—"}
                      </p>
                      <div className="mt-2 space-y-0.5 text-[11px] text-slate-600">
                        {topW && (
                          <p className="truncate">
                            ♔ {topW.eco} {topW.name}
                          </p>
                        )}
                        {topB && (
                          <p className="truncate">
                            ♚ {topB.eco} {topB.name}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          if (payload) {
                            setReport(payload);
                            setRepertoireSide(
                              payload.as_white.length > 0 ? "white" : "black",
                            );
                          }
                        }}
                        className="font-semibold text-[#4338CA] hover:underline"
                      >
                        Open Report →
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleRemoveWatchlist(
                            entry.id,
                            entry.opponentName,
                          )
                        }
                        className="text-slate-400 hover:text-rose-600"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-20 right-4 z-50 rounded-xl bg-[#0B0F1A] px-4 py-2.5 text-xs font-semibold text-white shadow-lg lg:bottom-6"
          >
            ✓ {toast}
          </div>
        )}
      </main>
    </AppShell>
  );
}
