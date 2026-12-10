"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import {
  isBlankStudyChapter,
  loadStoredStudies,
  persistStoredStudies,
  updatePgnResultHeader,
  type StoredStudy,
  type StudyChapterData,
} from "@/lib/chess/studies";
import {
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import { persistStudyToCloud } from "@/lib/training/cloudSync";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SYNC_EVENT,
  loadCachedLichessSync,
  setStudioHandoff,
  type LichessSyncPayload,
  type SyncedLichessGame,
} from "@/lib/training/hub";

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
  const re = new RegExp(`\\[${header}\\s+"([^"]*)"\\]`, "i");
  const val = pgn.match(re)?.[1]?.trim() ?? "";
  if (!val || val === "?" || val === "????.??.??") return "";
  return val;
}

export default function GamesAndScoresheetsPage() {
  const router = useRouter();
  const [filter, setFilter] = useState<FilterKind>("all");
  const [speedFilter, setSpeedFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [syncData, setSyncData] = useState<LichessSyncPayload | null>(null);
  const [studies, setStudies] = useState<StoredStudy[]>([]);
  const [otbGames, setOtbGames] = useState<SavedWorkbenchGame[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2200);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSyncData(loadCachedLichessSync());
      setStudies(loadStoredStudies());
      setOtbGames(loadSavedWorkbenchGames());
    }, 0);

    function onSync(e: Event) {
      const detail = (e as CustomEvent<LichessSyncPayload>).detail;
      setSyncData(detail ?? loadCachedLichessSync());
      setStudies(loadStoredStudies());
    }
    function onGamesUpdated() {
      setOtbGames(loadSavedWorkbenchGames());
      setStudies(loadStoredStudies());
    }
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener(OPENINGS_EVENT, onGamesUpdated);
    window.addEventListener(MISTAKES_EVENT, onGamesUpdated);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener(OPENINGS_EVENT, onGamesUpdated);
      window.removeEventListener(MISTAKES_EVENT, onGamesUpdated);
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

  function openStudyChapterInStudio(row: StudyChapterRow) {
    setStudioHandoff({
      pgn: row.chapter.pgn,
      title: `${row.studyName} · ${row.chapter.name}`,
      white: row.white || "White",
      black: row.black || "Black",
      result: row.result,
      date: row.date,
      orientation: row.chapter.orientation,
      source: "study",
      sourceGameId: row.key,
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

  function updateOtbResult(id: string, nextResult: string) {
    const next = otbGames.map((g) =>
      g.id === id
        ? {
            ...g,
            result: nextResult,
            pgn: updatePgnResultHeader(g.pgn, nextResult),
          }
        : g,
    );
    setOtbGames(next);
    persistSavedWorkbenchGames(next);
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    showToast(`Result updated to ${nextResult === "1/2-1/2" ? "½-½" : nextResult}`);
  }

  function updateStudyChapterResult(
    studyLocalId: string,
    chapterIndex: number,
    nextResult: string,
  ) {
    let updatedStudy: StoredStudy | null = null;
    const nextStudies = studies.map((st) => {
      if (st.local_id !== studyLocalId) return st;
      const nextChapters = st.chapters.map((ch) =>
        ch.index === chapterIndex
          ? { ...ch, pgn: updatePgnResultHeader(ch.pgn, nextResult) }
          : ch,
      );
      updatedStudy = { ...st, chapters: nextChapters };
      return updatedStudy;
    });
    setStudies(nextStudies);
    persistStoredStudies(nextStudies);
    if (updatedStudy) {
      void persistStudyToCloud(updatedStudy);
    }
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    showToast(`Result updated to ${nextResult === "1/2-1/2" ? "½-½" : nextResult}`);
  }

  function deleteOtbGame(id: string) {
    const next = otbGames.filter((g) => g.id !== id);
    setOtbGames(next);
    persistSavedWorkbenchGames(next);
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

  const totalCount = onlineGames.length + studyChapters.length + otbGames.length;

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
                ? `Online Lichess games from @${syncedHandle}, imported Lichess Studies, and recorded OTB scoresheets kept clearly separated.`
                : "Connect your Lichess handle in the top bar to sync online games and studies, or record CFC / FIDE tournament scoresheets."}
            </p>
          </div>
          <Link
            href="/studies"
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-800 transition-colors hover:bg-violet-100 sm:self-auto"
          >
            Manage Lichess Studies ({studies.length}) →
          </Link>
        </div>

        {/* Filter & Search Bar */}
        <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap rounded-xl bg-slate-100 p-1">
              {(
                [
                  { id: "all", label: `All (${totalCount})` },
                  {
                    id: "online",
                    label: `Online Games (${onlineGames.length})`,
                  },
                  {
                    id: "study",
                    label: `Studies (${studyChapters.length})`,
                  },
                  { id: "otb", label: `OTB & Saved (${otbGames.length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFilter(f.id);
                    if (f.id !== "online") setSpeedFilter("all");
                  }}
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
              placeholder="Filter by opponent, study, ECO, or opening…"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none sm:max-w-xs"
            />
          </div>

          {/* Online Time-Control Breakdown & Sub-filter */}
          {onlineGames.length > 0 && (filter === "online" || filter === "all") && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-slate-400 uppercase tracking-wider text-[10px]">
                  Online format:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFilter("online");
                    setSpeedFilter("all");
                  }}
                  className={`rounded-full px-2.5 py-0.5 font-semibold transition-colors ${
                    filter === "online" && speedFilter === "all"
                      ? "bg-[#4338CA] text-white"
                      : "bg-indigo-50 text-[#4338CA] hover:bg-indigo-100"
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
                    }}
                    className={`rounded-full px-2.5 py-0.5 font-semibold transition-colors ${
                      filter === "online" && speedFilter === speed
                        ? "bg-[#4338CA] text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200/80"
                    }`}
                  >
                    {formatSpeedLabel(speed)} ({count})
                  </button>
                ))}
              </div>
              {syncData && syncData.total_games > onlineGames.length && (
                <span className="text-slate-400">
                  Showing latest {onlineGames.length} of {syncData.total_games} Lichess online games
                </span>
              )}
            </div>
          )}
        </div>

        {/* Unified Archive Table */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-3">Source</th>
                  <th className="px-3 py-2.5">Result</th>
                  <th className="px-3 py-2.5">Players / Chapter</th>
                  <th className="px-3 py-2.5">Opening / Study</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="py-2.5 pl-3 text-right">Studio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOtb.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3 whitespace-nowrap">
                      <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900 ring-1 ring-[#F59E0B]/40">
                        OTB
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        aria-label={`Result for ${g.white} vs ${g.black}`}
                        value={
                          ["1-0", "0-1", "1/2-1/2", "*"].includes(g.result)
                            ? g.result
                            : "*"
                        }
                        onChange={(e) => updateOtbResult(g.id, e.target.value)}
                        title="Update game result"
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] font-bold text-slate-800 transition-colors hover:border-[#4338CA] focus:border-[#4338CA] focus:outline-none"
                      >
                        <option value="1-0">1-0</option>
                        <option value="0-1">0-1</option>
                        <option value="1/2-1/2">½-½</option>
                        <option value="*">*</option>
                      </select>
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

                {filteredStudies.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3 whitespace-nowrap">
                      <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[10px] font-bold uppercase text-violet-800 ring-1 ring-violet-200/80">
                        Study
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        aria-label={`Result for ${row.studyName} ${row.chapter.name}`}
                        value={
                          ["1-0", "0-1", "1/2-1/2", "*"].includes(row.result)
                            ? row.result
                            : "*"
                        }
                        onChange={(e) =>
                          updateStudyChapterResult(
                            row.studyLocalId,
                            row.chapter.index,
                            e.target.value,
                          )
                        }
                        title="Update game result"
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] font-bold text-slate-800 transition-colors hover:border-violet-500 focus:border-violet-600 focus:outline-none"
                      >
                        <option value="1-0">1-0</option>
                        <option value="0-1">0-1</option>
                        <option value="1/2-1/2">½-½</option>
                        <option value="*">*</option>
                      </select>
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-900">
                      {row.white || row.black
                        ? `${row.white || "White"} vs. ${row.black || "Black"}`
                        : row.chapter.name}
                    </td>
                    <td className="px-3 py-3 text-slate-600">
                      <span className="font-semibold text-violet-800">
                        {row.studyName}
                      </span>
                      {" · "}
                      {row.chapter.eco ? `${row.chapter.eco} · ` : ""}
                      {row.chapter.opening ?? row.chapter.name}
                    </td>
                    <td className="px-3 py-3 text-slate-500">
                      {row.date || "—"}
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openStudyChapterInStudio(row)}
                          className="rounded-lg bg-violet-50 px-3 py-1.5 font-semibold text-violet-800 transition-colors hover:bg-violet-700 hover:text-white"
                        >
                          Analyze →
                        </button>
                        <Link
                          href="/studies"
                          className="rounded-lg px-2 py-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          Drill
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}

                {filteredLichess.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3 whitespace-nowrap">
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase text-[#4338CA] ring-1 ring-indigo-200/70">
                        Online · {formatSpeedLabel(g.speed)}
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

                {filteredOtb.length === 0 &&
                  filteredStudies.length === 0 &&
                  filteredLichess.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No matching games found. Click <strong>Sync Games</strong> in the top bar, import a Lichess study, or record an OTB scoresheet.
                      </td>
                    </tr>
                  )}
              </tbody>
            </table>
          </div>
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
