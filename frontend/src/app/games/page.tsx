"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useIsClient } from "@/lib/clientHydration";
import { AppShell } from "@/components/shell/AppShell";
import {
  PaginationBar,
  SegmentedControl,
  VyuhamCard,
} from "@/components/ui/vyuham/VyuhamPrimitives";
import {
  buildChapterMainlinePgn,
  extractPgnResult,
  isBlankStudyChapter,
  loadStoredStudies,
  type StoredStudy,
  type StudyChapterData,
} from "@/lib/chess/studies";
import {
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SYNC_EVENT,
  loadCachedLichessSync,
  setStudioHandoff,
  type LichessSyncPayload,
  type SyncedLichessGame,
} from "@/lib/training/hub";
import { createClient } from "@/lib/supabase/client";
import { syncUserCloudState } from "@/lib/training/cloudSync";

type FilterKind = "all" | "online" | "study" | "otb";

interface StudyChapterRow {
  key: string;
  studyLocalId: string;
  studyName: string;
  studyRelation: StoredStudy["relation"];
  chapter: StudyChapterData;
  white: string;
  black: string;
  result: string;
  date: string;
}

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

function formatSpeedLabel(speed: string): string {
  const clean = (speed || "online").trim();
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function extractPgnHeader(pgn: string, header: string): string {
  const target = header.toLowerCase();
  const line = pgn
    .split(/\r?\n/)
    .find((l) => l.trimStart().toLowerCase().startsWith(`[${target} `));
  const val = line?.match(/^\[[A-Za-z0-9_]+\s+"([^"]*)"\]/)?.[1]?.trim() ?? "";
  if (!val || val === "?" || val === "????.??.??") return "";
  return val;
}

export default function GamesAndScoresheetsPage() {
  const isClient = useIsClient();
  const router = useRouter();
  const [filter, setFilter] = useState<FilterKind>("all");
  const [speedFilter, setSpeedFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const [cloudHydrationDone, setCloudHydrationDone] = useState(false);

  const localSnapshot = useMemo(() => {
    void refreshTick;
    if (!isClient) {
      return {
        syncData: null as LichessSyncPayload | null,
        studies: [] as StoredStudy[],
        otbGames: [] as SavedWorkbenchGame[],
      };
    }
    return {
      syncData: loadCachedLichessSync(),
      studies: loadStoredStudies(),
      otbGames: loadSavedWorkbenchGames(),
    };
  }, [isClient, refreshTick]);

  const { syncData, studies, otbGames } = localSnapshot;

  useEffect(() => {
    let active = true;

    async function hydrateCloud() {
      try {
        const online = typeof navigator === "undefined" ? true : navigator.onLine;
        if (!online) return;
        const {
          data: { user },
        } = await createClient().auth.getUser();
        if (!user || !active) return;
        await syncUserCloudState(user);
        if (active) setRefreshTick((t) => t + 1);
      } catch {
        // offline or missing auth — keep local cache
      } finally {
        if (active) setCloudHydrationDone(true);
      }
    }
    void hydrateCloud();

    function onExternalUpdate() {
      setRefreshTick((t) => t + 1);
    }
    window.addEventListener(SYNC_EVENT, onExternalUpdate);
    window.addEventListener(OPENINGS_EVENT, onExternalUpdate);
    window.addEventListener(MISTAKES_EVENT, onExternalUpdate);
    return () => {
      active = false;
      window.removeEventListener(SYNC_EVENT, onExternalUpdate);
      window.removeEventListener(OPENINGS_EVENT, onExternalUpdate);
      window.removeEventListener(MISTAKES_EVENT, onExternalUpdate);
    };
  }, []);

  const syncedHandle = syncData?.username?.trim() || "";
  const onlineGames = useMemo(() => syncData?.recent_games ?? [], [syncData]);

  const studyChapters = useMemo<StudyChapterRow[]>(() => {
    const rows: StudyChapterRow[] = [];
    for (const st of studies) {
      for (const ch of st.chapters) {
        if (isBlankStudyChapter(ch) || (ch.mainline_ply_count ?? 0) === 0) {
          continue;
        }
        const white = extractPgnHeader(ch.pgn, "White");
        const black = extractPgnHeader(ch.pgn, "Black");
        const result = extractPgnHeader(ch.pgn, "Result") || "*";
        const date = extractPgnHeader(ch.pgn, "Date") || st.imported_at.slice(0, 10);
        rows.push({
          key: `${st.local_id}-${ch.index}`,
          studyLocalId: st.local_id,
          studyName: st.name,
          studyRelation: st.relation,
          chapter: ch,
          white,
          black,
          result,
          date,
        });
      }
    }
    return rows;
  }, [studies]);

  const speedCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of onlineGames) {
      const key = (g.speed || "other").toLowerCase();
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [onlineGames]);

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
    const hid = setStudioHandoff({
      pgn:
        g.pgn ||
        `[Event "Lichess ${g.speed}"]\n[Site "${g.url}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n*`,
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
    router.push(
      `/studio?game=${encodeURIComponent(g.id)}&ply=0&handoff=${encodeURIComponent(hid)}`,
    );
  }

  function openStudyChapterInStudio(row: StudyChapterRow) {
    const rawPgn = row.chapter.pgn?.trim() || "";
    const fallbackPgn = buildChapterMainlinePgn(row.studyName, row.chapter);
    const hid = setStudioHandoff({
      pgn: rawPgn || fallbackPgn,
      fallbackPgn,
      title: `${row.studyName} · ${row.chapter.name}`,
      white: row.white || "White",
      black: row.black || "Black",
      result: extractPgnResult(row.chapter.pgn),
      date: row.date,
      eco: row.chapter.eco ?? undefined,
      openingName: row.chapter.opening ?? undefined,
      orientation: row.chapter.orientation,
      source: "study",
      sourceGameId: row.key,
      studyId: row.studyLocalId,
      chapterIndex: row.chapter.index,
    });
    router.push(
      `/studio?study=${encodeURIComponent(row.studyLocalId)}&chapter=${row.chapter.index}&ply=0&handoff=${encodeURIComponent(hid)}`,
    );
  }

  function openOtbInStudio(g: SavedWorkbenchGame) {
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
    router.push(
      `/studio?game=${encodeURIComponent(g.id)}&ply=0&handoff=${encodeURIComponent(hid)}`,
    );
  }

  function deleteOtbGame(id: string) {
    const next = otbGames.filter((g) => g.id !== id);
    persistSavedWorkbenchGames(next);
    setRefreshTick((t) => t + 1);
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
  }

  const q = query.trim().toLowerCase();

  const filteredOtb = useMemo(() => {
    if (filter !== "all" && filter !== "otb") return [];
    return otbGames.filter(
      (g) =>
        !q ||
        g.title.toLowerCase().includes(q) ||
        g.white.toLowerCase().includes(q) ||
        g.black.toLowerCase().includes(q),
    );
  }, [filter, otbGames, q]);

  const filteredStudies = useMemo(() => {
    if (filter !== "all" && filter !== "study") return [];
    return studyChapters.filter(
      (row) =>
        !q ||
        row.studyName.toLowerCase().includes(q) ||
        row.chapter.name.toLowerCase().includes(q) ||
        row.white.toLowerCase().includes(q) ||
        row.black.toLowerCase().includes(q) ||
        (row.chapter.opening ?? "").toLowerCase().includes(q) ||
        (row.chapter.eco ?? "").toLowerCase().includes(q),
    );
  }, [filter, q, studyChapters]);

  const filteredLichess = useMemo(() => {
    if (filter !== "all" && filter !== "online") return [];
    return onlineGames.filter((g) => {
      if (
        filter === "online" &&
        speedFilter !== "all" &&
        (g.speed || "other").toLowerCase() !== speedFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        g.opponent_name.toLowerCase().includes(q) ||
        (g.opening_name ?? "").toLowerCase().includes(q) ||
        (g.eco ?? "").toLowerCase().includes(q) ||
        (g.speed ?? "").toLowerCase().includes(q)
      );
    });
  }, [filter, onlineGames, q, speedFilter]);

  const [page, setPage] = useState(1);
  const [expandedOpeningKey, setExpandedOpeningKey] = useState<string | null>(null);
  const PAGE_SIZE = 15;

  const unifiedRows = useMemo(() => {
    type LedgerRow =
      | { kind: "otb"; key: string; game: SavedWorkbenchGame }
      | { kind: "study"; key: string; row: StudyChapterRow }
      | { kind: "online"; key: string; game: SyncedLichessGame };
    return [
      ...filteredOtb.map((g): LedgerRow => ({ kind: "otb", key: g.id, game: g })),
      ...filteredStudies.map((r): LedgerRow => ({ kind: "study", key: r.key, row: r })),
      ...filteredLichess.map((g): LedgerRow => ({ kind: "online", key: g.id, game: g })),
    ];
  }, [filteredOtb, filteredStudies, filteredLichess]);

  const totalPages = Math.max(1, Math.ceil(unifiedRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return unifiedRows.slice(start, start + PAGE_SIZE);
  }, [unifiedRows, safePage]);

  const totalCount = onlineGames.length + studyChapters.length + otbGames.length;

  return (
    <AppShell section="games" breadcrumb="Games Ledger" surface="dark">
      <main className="mx-auto max-w-7xl xl:max-w-[1760px] space-y-5 px-4 py-5 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 sm:items-end">
          <div className="min-w-0">
            <h1
              title={
                syncedHandle
                  ? `Online games from @${syncedHandle}, Study chapters, and recorded OTB scoresheets kept clearly separated.`
                  : "Connect your Lichess handle in the top bar to sync online games, import Studies from any platform, or record OTB scoresheets."
              }
              className="text-xl font-bold tracking-tight text-[#F8FAFC] sm:text-2xl"
            >
              Games Ledger
            </h1>
            <p className="mt-0.5 hidden text-xs text-[#94A3B8] lg:block lg:text-sm">
              {syncedHandle
                ? `Online games from @${syncedHandle}, Study chapters, and recorded OTB scoresheets kept clearly separated.`
                : "Connect your Lichess handle in the top bar to sync online games, import Studies from any platform, or record OTB scoresheets."}
            </p>
          </div>
          <span className="hidden shrink-0 font-mono text-xs text-[#94A3B8] tabular-nums sm:inline">
            Showing {pagedRows.length} of {unifiedRows.length} games
          </span>
          <span
            data-testid="games-mobile-count-pill"
            className="shrink-0 rounded-full border border-[#334155] bg-[#1E293B] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#CBD5E1] tabular-nums sm:hidden"
          >
            {syncData && syncData.total_games > onlineGames.length && (filter === "online" || filter === "all")
              ? `${pagedRows.length}/${unifiedRows.length} · ${onlineGames.length}/${syncData.total_games} online`
              : `${pagedRows.length}/${unifiedRows.length} games`}
          </span>
        </div>

        {/* Filter & Search Bar */}
        <VyuhamCard className="space-y-3 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <SegmentedControl
              options={[
                { id: "all", label: "All", count: totalCount },
                { id: "online", label: "Online", count: onlineGames.length },
                { id: "study", label: "Studies", count: studyChapters.length },
                { id: "otb", label: "OTB", count: otbGames.length },
              ]}
              value={filter}
              onChange={(next) => {
                setFilter(next);
                setPage(1);
                if (next !== "online") setSpeedFilter("all");
              }}
            />

            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Filter opponent, ECO, or study"
              className="min-h-[38px] w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3.5 py-2 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:max-w-xs sm:text-xs"
            />
          </div>

          {/* Online Time-Control Breakdown & Sub-filter */}
          {onlineGames.length > 0 && (filter === "online" || filter === "all") && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#334155] pt-2.5 text-[11px]">
              <div className="no-scrollbar flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto">
                <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Online format:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFilter("online");
                    setSpeedFilter("all");
                    setPage(1);
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold transition-colors ${
                    filter === "online" && speedFilter === "all"
                      ? "bg-[#F59E0B] text-[#0F172A]"
                      : "border border-[#334155] bg-[#0F172A] text-[#94A3B8] hover:text-[#F8FAFC]"
                  }`}
                >
                  All Online ({onlineGames.length})
                </button>
                {speedCounts.map(([speed, count]) => (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => {
                      setFilter("online");
                      setSpeedFilter(speed);
                      setPage(1);
                    }}
                    className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold transition-colors ${
                      filter === "online" && speedFilter === speed
                        ? "bg-[#F59E0B] text-[#0F172A]"
                        : "border border-[#334155] bg-[#0F172A] text-[#94A3B8] hover:text-[#F8FAFC]"
                    }`}
                  >
                    {formatSpeedLabel(speed)} ({count})
                  </button>
                ))}
              </div>
              {syncData && syncData.total_games > onlineGames.length && (
                <span className="hidden text-[#94A3B8] sm:inline">
                  Showing latest {onlineGames.length} of {syncData.total_games} online games
                </span>
              )}
            </div>
          )}
        </VyuhamCard>

        {/* Adaptive Games Ledger: Stacked Cards on Mobile (<768px), Full Table on Desktop (>=768px) */}
        <VyuhamCard className="p-4 sm:p-5">
          {/* Mobile Match Cards (Zero Horizontal Overflow — TC-UX-04) */}
          <div className="space-y-2.5 md:hidden">
            {pagedRows.length === 0 && (!isClient || (!cloudHydrationDone && unifiedRows.length === 0)) ? (
              <div data-testid="games-loading-skeleton-mobile" className="space-y-2.5" aria-busy="true">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-24 animate-pulse rounded-2xl border border-[#334155]/60 bg-[#0F172A]/70"
                  />
                ))}
              </div>
            ) : pagedRows.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#94A3B8]">
                No matching games found. Click{" "}
                <strong className="text-[#F8FAFC]">Sync Games</strong> in the top bar, import a study, or record an OTB scoresheet.
              </p>
            ) : (
              pagedRows.map((entry) => {
                if (entry.kind === "otb") {
                  const g = entry.game;
                  return (
                    <div
                      key={entry.key}
                      className="rounded-2xl border border-[#334155] bg-[#0F172A]/80 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24]">
                            OTB
                          </span>
                          <span className="rounded-md border border-[#334155] bg-[#1E293B] px-2 py-0.5 font-mono text-[10px] font-bold text-[#F8FAFC]">
                            {g.result === "1/2-1/2" ? "½-½" : g.result}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#94A3B8]">{g.date}</span>
                      </div>
                      <p className="mt-2 break-words text-xs font-bold text-[#F8FAFC]">
                        {g.white} vs. {g.black}
                      </p>
                      <p className="mt-0.5 break-words text-[11px] text-[#94A3B8]">
                        {g.title} ({g.plyCount} plies)
                      </p>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => deleteOtbGame(g.id)}
                          className="rounded-lg px-2 py-1.5 text-xs text-[#94A3B8] hover:text-[#F87171]"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => openOtbInStudio(g)}
                          className="min-h-[36px] rounded-lg bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A]"
                        >
                          Analyze →
                        </button>
                      </div>
                    </div>
                  );
                }

                if (entry.kind === "study") {
                  const row = entry.row;
                  return (
                    <div
                      key={entry.key}
                      className="rounded-2xl border border-[#334155] bg-[#0F172A]/80 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-md border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-violet-300">
                            Study
                          </span>
                          <span className="rounded-md border border-[#334155] bg-[#1E293B] px-2 py-0.5 font-mono text-[10px] font-bold text-[#F8FAFC]">
                            {row.result === "1/2-1/2" ? "½-½" : row.result}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#94A3B8]">{row.date || "—"}</span>
                      </div>
                      <p className="mt-2 break-words text-xs font-bold text-[#F8FAFC]">
                        {row.white || row.black
                          ? `${row.white || "White"} vs. ${row.black || "Black"}`
                          : row.chapter.name}
                      </p>
                      <p className="mt-0.5 break-words text-[11px] text-[#CBD5E1]">
                        {row.chapter.eco ? `${row.chapter.eco} · ` : ""}
                        {row.chapter.opening ?? row.chapter.name}
                      </p>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-[#94A3B8]">
                          {row.studyName}
                        </span>
                        <button
                          type="button"
                          onClick={() => openStudyChapterInStudio(row)}
                          className="min-h-[36px] shrink-0 rounded-lg border border-[#334155] bg-[#1E293B] px-3 py-1.5 text-xs font-semibold text-[#FBBF24]"
                        >
                          Analyze →
                        </button>
                      </div>
                    </div>
                  );
                }

                const g = entry.game;
                return (
                  <div
                    key={entry.key}
                    className="rounded-2xl border border-[#334155] bg-[#0F172A]/80 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-md border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-300">
                          Online · {formatSpeedLabel(g.speed)}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                            g.result_for_user === "win"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : g.result_for_user === "loss"
                                ? "bg-rose-500/20 text-[#F87171]"
                                : "bg-[#334155] text-[#94A3B8]"
                          }`}
                        >
                          {g.result_for_user}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#94A3B8]">
                        {formatDate(g.created_at)}
                      </span>
                    </div>
                    <p className="mt-2 flex items-center gap-1.5 break-words text-xs font-bold text-[#F8FAFC]">
                      <span
                        title={`Played as ${g.user_color}`}
                        aria-label={`Played as ${g.user_color}`}
                        className={`inline-block h-2.5 w-2.5 shrink-0 rounded-xs border ${
                          g.user_color === "white"
                            ? "border-[#CBD5E1] bg-[#F8FAFC]"
                            : "border-[#64748B] bg-[#0F172A]"
                        }`}
                      />
                      <span>
                        {g.user_color === "white"
                          ? `${syncedHandle || "Player"} vs. ${g.opponent_name}`
                          : `${g.opponent_name} vs. ${syncedHandle || "Player"}`}
                      </span>
                    </p>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <p
                        title={`${g.eco ? `${g.eco} · ` : ""}${g.opening_name ?? "Standard"}`}
                        onClick={() => setExpandedOpeningKey((prev) => (prev === `m-${entry.key}` ? null : `m-${entry.key}`))}
                        className={`min-w-0 cursor-pointer break-words text-[11px] text-[#94A3B8] ${
                          expandedOpeningKey === `m-${entry.key}` ? "" : "line-clamp-1"
                        }`}
                      >
                        {g.eco ? `${g.eco} · ` : ""}
                        {g.opening_name ?? "Standard"}
                      </p>
                      <button
                        type="button"
                        onClick={() => openLichessInStudio(g)}
                        className="min-h-[36px] shrink-0 rounded-lg border border-[#334155] bg-[#1E293B] px-3 py-1.5 text-xs font-semibold text-[#FBBF24]"
                      >
                        Analyze →
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Multi-Column Table (>=768px) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#334155] text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  <th className="py-2.5 pr-3">Source</th>
                  <th className="px-3 py-2.5">Result</th>
                  <th className="px-3 py-2.5">Players</th>
                  <th className="px-3 py-2.5">Opening</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="py-2.5 pl-3 text-right">Studio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#334155]/80">
                {pagedRows.map((entry) => {
                  if (entry.kind === "otb") {
                    const g = entry.game;
                    return (
                      <tr key={entry.key} className="align-middle hover:bg-[#334155]/35">
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span className="rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24]">
                            OTB
                          </span>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className="inline-flex min-w-[2.5rem] justify-center rounded-md border border-[#334155] bg-[#0F172A] px-2 py-0.5 font-mono text-[10px] font-bold text-[#F8FAFC]">
                            {g.result === "1/2-1/2" ? "½-½" : g.result}
                          </span>
                        </td>
                        <td className="px-3 py-3 font-semibold text-[#F8FAFC]">
                          {g.white} vs. {g.black}
                        </td>
                        <td className="px-3 py-3 text-[#E2E8F0]">
                          {g.title} ({g.plyCount} plies)
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap text-[#94A3B8]">
                          {g.date}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openOtbInStudio(g)}
                              className="rounded-lg bg-[#F59E0B] px-3 py-1.5 font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
                            >
                              Analyze →
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteOtbGame(g.id)}
                              className="rounded-lg px-2 py-1.5 text-[#94A3B8] hover:bg-rose-500/15 hover:text-[#F87171]"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === "study") {
                    const row = entry.row;
                    return (
                      <tr key={entry.key} className="align-middle hover:bg-[#334155]/35">
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span className="rounded-md border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-violet-300">
                            Study
                          </span>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          {row.result === "*" ? (
                            <Link
                              href={`/studies?study=${encodeURIComponent(row.studyLocalId)}&chapter=${row.chapter.index}`}
                              title="Result not set in study — click to set in Studies"
                              className="inline-flex min-w-[2.5rem] justify-center rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                            >
                              *
                            </Link>
                          ) : (
                            <span className="inline-flex min-w-[2.5rem] justify-center rounded-md border border-[#334155] bg-[#0F172A] px-2 py-0.5 font-mono text-[10px] font-bold text-[#F8FAFC]">
                              {row.result === "1/2-1/2" ? "½-½" : row.result}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 font-semibold text-[#F8FAFC]">
                          {row.white || row.black
                            ? `${row.white || "White"} vs. ${row.black || "Black"}`
                            : row.chapter.name}
                        </td>
                        <td className="px-3 py-3 text-[#E2E8F0]">
                          <p className="font-medium text-[#F8FAFC]">
                            {row.chapter.eco ? `${row.chapter.eco} · ` : ""}
                            {row.chapter.opening ?? row.chapter.name}
                          </p>
                          <p className="text-[11px] text-[#94A3B8]">
                            {row.studyName}
                          </p>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap text-[#94A3B8]">
                          {row.date || "—"}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openStudyChapterInStudio(row)}
                            className="rounded-lg border border-[#334155] bg-[#0F172A] px-3 py-1.5 font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B] hover:bg-[#F59E0B] hover:text-[#0F172A]"
                          >
                            Analyze →
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  const g = entry.game;
                  return (
                    <tr key={entry.key} className="align-middle hover:bg-[#334155]/35">
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span className="rounded-md border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-300">
                          Online · {formatSpeedLabel(g.speed)}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex min-w-[2.5rem] justify-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                            g.result_for_user === "win"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : g.result_for_user === "loss"
                                ? "bg-rose-500/20 text-[#F87171]"
                                : "bg-[#334155] text-[#94A3B8]"
                          }`}
                        >
                          {g.result_for_user}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-semibold text-[#F8FAFC]">
                        <span className="inline-flex items-center gap-2">
                          <span
                            title={`Played as ${g.user_color}`}
                            aria-label={`Played as ${g.user_color}`}
                            className={`inline-block h-2.5 w-2.5 shrink-0 rounded-xs border ${
                              g.user_color === "white"
                                ? "border-[#CBD5E1] bg-[#F8FAFC]"
                                : "border-[#64748B] bg-[#0F172A]"
                            }`}
                          />
                          <span>
                            {g.user_color === "white"
                              ? `${syncedHandle || "Player"} vs. ${g.opponent_name}`
                              : `${g.opponent_name} vs. ${syncedHandle || "Player"}`}
                          </span>
                        </span>
                      </td>
                      <td
                        className="max-w-[240px] px-3 py-3 text-[#E2E8F0] xl:max-w-none"
                        title={`${g.eco ? `${g.eco} · ` : ""}${g.opening_name ?? "Standard"}`}
                        onClick={() => setExpandedOpeningKey((prev) => (prev === `t-${entry.key}` ? null : `t-${entry.key}`))}
                      >
                        <span className={expandedOpeningKey === `t-${entry.key}` ? "break-words" : "line-clamp-1 cursor-pointer xl:line-clamp-none"}>
                          {g.eco ? `${g.eco} · ` : ""}
                          {g.opening_name ?? "Standard"}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-[#94A3B8]">
                        {formatDate(g.created_at)}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openLichessInStudio(g)}
                          className="rounded-lg border border-[#334155] bg-[#0F172A] px-3 py-1.5 font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B] hover:bg-[#F59E0B] hover:text-[#0F172A]"
                        >
                          Analyze →
                        </button>
                      </td>
                    </tr>
                  );
                })}

                {pagedRows.length === 0 && (!isClient || (!cloudHydrationDone && unifiedRows.length === 0)) && (
                  <>
                    {[0, 1, 2, 3].map((idx) => (
                      <tr key={`skel-${idx}`} aria-busy="true">
                        <td colSpan={6} className="py-3">
                          <div className="h-7 animate-pulse rounded-lg bg-[#0F172A]/70" />
                        </td>
                      </tr>
                    ))}
                  </>
                )}

                {pagedRows.length === 0 && isClient && (cloudHydrationDone || unifiedRows.length > 0) && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[#94A3B8]">
                      No matching games found. Click{" "}
                      <strong className="text-[#F8FAFC]">Sync Games</strong> in the top bar, import a study, or record an OTB scoresheet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-3 border-t border-[#334155] pt-2">
            <PaginationBar
              page={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
            />
          </div>
        </VyuhamCard>
      </main>
    </AppShell>
  );
}
