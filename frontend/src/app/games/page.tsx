"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import {
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import {
  OPENINGS_EVENT,
  SYNC_EVENT,
  loadCachedLichessSync,
  setStudioHandoff,
  type LichessSyncPayload,
  type SyncedLichessGame,
} from "@/lib/training/hub";

type FilterKind = "all" | "lichess" | "otb";

function formatDate(epochMs: number): string {
  if (!epochMs) return "—";
  try {
    return new Date(epochMs).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return "—";
  }
}

export default function GamesAndScoresheetsPage() {
  const router = useRouter();
  const [filter, setFilter] = useState<FilterKind>("all");
  const [query, setQuery] = useState("");
  const [syncData, setSyncData] = useState<LichessSyncPayload | null>(null);
  const [otbGames, setOtbGames] = useState<SavedWorkbenchGame[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSyncData(loadCachedLichessSync());
      setOtbGames(loadSavedWorkbenchGames());
    }, 0);

    function onSync(e: Event) {
      const detail = (e as CustomEvent<LichessSyncPayload>).detail;
      setSyncData(detail ?? loadCachedLichessSync());
    }
    function onGamesUpdated() {
      setOtbGames(loadSavedWorkbenchGames());
    }
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener(OPENINGS_EVENT, onGamesUpdated);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener(OPENINGS_EVENT, onGamesUpdated);
    };
  }, []);

  const syncedHandle = syncData?.username?.trim() || "";

  function openLichessInStudio(g: SyncedLichessGame) {
    const selfName = syncedHandle || "Player";
    const white = g.user_color === "white" ? selfName : g.opponent_name;
    const black = g.user_color === "black" ? selfName : g.opponent_name;
    const result =
      g.result_for_user === "draw"
        ? "1/2-1/2"
        : (g.result_for_user === "win") === (g.user_color === "white")
          ? "1-0"
          : "0-1";
    const date = g.created_at
      ? new Date(g.created_at).toISOString().slice(0, 10)
      : "";
    setStudioHandoff({
      pgn:
        g.pgn ||
        `[Event "Lichess ${g.speed}"]\n[Site "${g.url}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n*`,
      title: `${g.opening_name ?? "Lichess Game"} vs ${g.opponent_name}`,
      white,
      black,
      result,
      date,
      orientation: g.user_color,
      source: "lichess",
      sourceGameId: g.id,
    });
    router.push("/studio");
  }

  function openOtbInStudio(g: SavedWorkbenchGame) {
    setStudioHandoff({
      pgn: g.pgn,
      title: g.title,
      white: g.white,
      black: g.black,
      result: g.result,
      date: g.date,
      source: "otb",
      sourceGameId: g.id,
    });
    router.push("/studio");
  }

  function deleteOtbGame(id: string) {
    const next = otbGames.filter((g) => g.id !== id);
    setOtbGames(next);
    persistSavedWorkbenchGames(next);
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
  }

  const q = query.trim().toLowerCase();

  const filteredOtb = useMemo(() => {
    if (filter === "lichess") return [];
    return otbGames.filter(
      (g) =>
        !q ||
        g.title.toLowerCase().includes(q) ||
        g.white.toLowerCase().includes(q) ||
        g.black.toLowerCase().includes(q),
    );
  }, [filter, otbGames, q]);

  const filteredLichess = useMemo(() => {
    if (filter === "otb") return [];
    return (syncData?.recent_games ?? []).filter(
      (g) =>
        !q ||
        g.opponent_name.toLowerCase().includes(q) ||
        (g.opening_name ?? "").toLowerCase().includes(q) ||
        (g.eco ?? "").toLowerCase().includes(q),
    );
  }, [filter, q, syncData?.recent_games]);

  return (
    <AppShell section="games" breadcrumb="Games & Scoresheets">
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B0F1A]">
              Games &amp; OTB Scoresheets
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              {syncedHandle
                ? `Live-synced games from @${syncedHandle} and recorded CFC / FIDE tournament scoresheets. `
                : "Connect your Lichess handle in the top bar to sync online games, or record CFC / FIDE tournament scoresheets. "}
              Use <strong>+ Import / Scan OTB</strong> in the top bar to add a new scoresheet.
            </p>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: "all", label: "All Games" },
                {
                  id: "lichess",
                  label: syncedHandle ? `Lichess (@${syncedHandle})` : "Lichess",
                },
                { id: "otb", label: `OTB & Saved (${otbGames.length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                  filter === f.id
                    ? "bg-white text-[#0B0F1A] shadow-2xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by opponent, ECO, or opening…"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none sm:max-w-xs"
          />
        </div>

        {/* Unified Archive Table */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-3">Source</th>
                  <th className="px-3 py-2.5">Result</th>
                  <th className="px-3 py-2.5">Players</th>
                  <th className="px-3 py-2.5">Opening / Event</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="py-2.5 pl-3 text-right">Studio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOtb.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3">
                      <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900 ring-1 ring-[#F59E0B]/40">
                        OTB
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono font-bold text-slate-800">
                      {g.result}
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-900">
                      {g.white} vs. {g.black}
                    </td>
                    <td className="px-3 py-3 text-slate-600">
                      {g.title} ({g.plyCount} plies)
                    </td>
                    <td className="px-3 py-3 text-slate-500">{g.date}</td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openOtbInStudio(g)}
                          className="rounded-lg bg-[#4338CA] px-3 py-1.5 font-semibold text-white hover:bg-[#3730A3]"
                        >
                          Analyze →
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteOtbGame(g.id)}
                          className="rounded-lg px-2 py-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}

                {filteredLichess.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3">
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase text-[#4338CA]">
                        {g.speed}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          g.result_for_user === "win"
                            ? "bg-emerald-50 text-emerald-700"
                            : g.result_for_user === "loss"
                              ? "bg-rose-50 text-rose-700"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {g.result_for_user}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-900">
                      {g.user_color === "white"
                        ? `${syncedHandle || "Player"} vs. ${g.opponent_name}`
                        : `${g.opponent_name} vs. ${syncedHandle || "Player"}`}
                    </td>
                    <td className="px-3 py-3 text-slate-600">
                      {g.eco ? `${g.eco} · ` : ""}
                      {g.opening_name ?? "Standard"}
                    </td>
                    <td className="px-3 py-3 text-slate-500">
                      {formatDate(g.created_at)}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => openLichessInStudio(g)}
                        className="rounded-lg bg-indigo-50 px-3 py-1.5 font-semibold text-[#4338CA] transition-colors hover:bg-[#4338CA] hover:text-white"
                      >
                        Analyze →
                      </button>
                    </td>
                  </tr>
                ))}

                {filteredOtb.length === 0 && filteredLichess.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No matching games found. Click <strong>Sync Games</strong> in the top bar or record an OTB scoresheet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </AppShell>
  );
}
