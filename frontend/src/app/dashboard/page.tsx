"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import {
  formatFigurineSan,
  loadSavedWorkbenchGames,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SYNC_EVENT,
  computeDynamicErrorRate,
  getMistakeQueue,
  loadCachedLichessSync,
  loadOpeningMastery,
  loadOtbConfig,
  saveOtbConfig,
  setStudioHandoff,
  type LichessSyncPayload,
  type MistakePuzzleItem,
  type OpeningMasteryNode,
  type OtbRatingConfig,
  type SyncedLichessGame,
} from "@/lib/training/hub";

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

export default function DashboardPage() {
  const router = useRouter();
  const [syncData, setSyncData] = useState<LichessSyncPayload | null>(null);
  const [otb, setOtb] = useState<OtbRatingConfig>({
    federation: "CFC",
    rating: null,
    targetRating: null,
  });
  const [editingOtb, setEditingOtb] = useState(false);
  const [otbDraftFed, setOtbDraftFed] = useState<"CFC" | "FIDE">("CFC");
  const [otbDraftRating, setOtbDraftRating] = useState("");
  const [otbDraftTarget, setOtbDraftTarget] = useState("");

  const [mistakes, setMistakes] = useState<MistakePuzzleItem[]>([]);
  const [openings, setOpenings] = useState<OpeningMasteryNode[]>([]);
  const [otbGames, setOtbGames] = useState<SavedWorkbenchGame[]>([]);

  useEffect(() => {
    function loadAll() {
      const cached = loadCachedLichessSync();
      setSyncData(cached);
      const cfg = loadOtbConfig();
      setOtb(cfg);
      setOtbDraftFed(cfg.federation);
      setOtbDraftRating(cfg.rating !== null ? String(cfg.rating) : "");
      setOtbDraftTarget(
        cfg.targetRating !== null ? String(cfg.targetRating) : "",
      );
      setMistakes(getMistakeQueue());
      setOpenings(loadOpeningMastery());
      setOtbGames(loadSavedWorkbenchGames());
    }

    const timer = window.setTimeout(loadAll, 0);

    function onSync(e: Event) {
      const detail = (e as CustomEvent<LichessSyncPayload>).detail;
      setSyncData(detail ?? loadCachedLichessSync());
      setMistakes(getMistakeQueue());
      setOpenings(loadOpeningMastery());
    }
    function onMistakes() {
      setMistakes(getMistakeQueue());
    }
    function onOpenings() {
      setOpenings(loadOpeningMastery());
      setOtbGames(loadSavedWorkbenchGames());
    }

    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener(MISTAKES_EVENT, onMistakes);
    window.addEventListener(OPENINGS_EVENT, onOpenings);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener(MISTAKES_EVENT, onMistakes);
      window.removeEventListener(OPENINGS_EVENT, onOpenings);
    };
  }, []);

  function saveOtbInline(e: React.FormEvent) {
    e.preventDefault();
    const parsedRating = Number.parseInt(otbDraftRating, 10);
    const parsedTarget = Number.parseInt(otbDraftTarget, 10);
    const next: OtbRatingConfig = {
      federation: otbDraftFed,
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
    setOtb(next);
    saveOtbConfig(next);
    setEditingOtb(false);
  }

  function openLichessGameInStudio(g: SyncedLichessGame) {
    const playerName = syncData?.username ?? "Player";
    const pgn =
      g.pgn ||
      `[Event "Lichess ${g.speed}"]\n[Site "${g.url}"]\n[White "${
        g.user_color === "white" ? playerName : g.opponent_name
      }"]\n[Black "${
        g.user_color === "black" ? playerName : g.opponent_name
      }"]\n\n*`;
    setStudioHandoff({
      pgn,
      title: `${g.opening_name ?? "Lichess Game"} vs ${g.opponent_name}`,
      orientation: g.user_color,
    });
    router.push("/studio");
  }

  function openOtbGameInStudio(g: SavedWorkbenchGame) {
    setStudioHandoff({ pgn: g.pgn, title: g.title });
    router.push("/studio");
  }

  const unresolvedMistakes = useMemo(
    () => mistakes.filter((m) => !m.solved),
    [mistakes],
  );
  const solvedCount = mistakes.length - unresolvedMistakes.length;

  const lichessPrimary =
    syncData?.rapid.rating ??
    syncData?.classical.rating ??
    syncData?.blitz.rating ??
    null;
  const lichessProg = syncData?.rapid.rating
    ? syncData.rapid.prog
    : syncData?.classical.rating
      ? syncData.classical.prog
      : (syncData?.blitz.prog ?? 0);

  const internalTpr = syncData?.internal_tpr ?? null;
  const errorRateText = computeDynamicErrorRate(syncData, mistakes);
  const nextOpeningToDrill = openings.find(
    (o) => !o.locked && o.masteryPct < 85,
  );

  const otbGap =
    otb.rating !== null && otb.targetRating !== null
      ? Math.max(0, otb.targetRating - otb.rating)
      : null;

  return (
    <AppShell section="dashboard" breadcrumb="Dashboard">
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
        {/* Top Heading Row */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B0F1A]">
              Competitive Training Hub
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Unified OTB &amp; Lichess performance, mistake-to-puzzle conversion queue, and gated repertoire mastery.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/studio"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50"
            >
              Open Analysis Studio
            </Link>
            <Link
              href={unresolvedMistakes.length > 0 ? "/mistakes" : "/studies"}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#3730A3]"
            >
              {unresolvedMistakes.length > 0
                ? `Start Daily Queue (${unresolvedMistakes.length}) →`
                : "Import Lichess Studies →"}
            </Link>
          </div>
        </div>

        {/* (a) UNIFIED ELO & TPR KPI CARDS */}
        <section
          aria-label="Unified Elo and Performance KPIs"
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {/* KPI 1: OTB Rating (CFC / FIDE) */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                OTB Rating ({otb.federation})
              </span>
              <button
                type="button"
                onClick={() => setEditingOtb((v) => !v)}
                className="rounded-lg px-2 py-0.5 text-[11px] font-semibold text-[#4338CA] hover:bg-indigo-50"
              >
                {editingOtb ? "Close" : otb.rating !== null ? "Edit" : "Set"}
              </button>
            </div>

            {editingOtb ? (
              <form onSubmit={saveOtbInline} className="mt-3 space-y-2">
                <div className="grid grid-cols-3 gap-1.5">
                  <select
                    aria-label="Federation"
                    value={otbDraftFed}
                    onChange={(e) =>
                      setOtbDraftFed(e.target.value as "CFC" | "FIDE")
                    }
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold"
                  >
                    <option value="CFC">CFC</option>
                    <option value="FIDE">FIDE</option>
                  </select>
                  <input
                    type="number"
                    aria-label="Current OTB rating"
                    value={otbDraftRating}
                    onChange={(e) => setOtbDraftRating(e.target.value)}
                    placeholder="Rating"
                    className="rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs"
                  />
                  <input
                    type="number"
                    aria-label="Target OTB rating"
                    value={otbDraftTarget}
                    onChange={(e) => setOtbDraftTarget(e.target.value)}
                    placeholder="Goal"
                    className="rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#4338CA] py-1.5 text-xs font-semibold text-white hover:bg-[#3730A3]"
                >
                  Save OTB Rating
                </button>
              </form>
            ) : (
              <>
                <div className="mt-2 flex items-baseline gap-2.5">
                  <span className="font-mono text-3xl font-bold tracking-tight text-[#0B0F1A]">
                    {otb.rating ?? "—"}
                  </span>
                  {otb.targetRating !== null && (
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-[#F59E0B]/40">
                      Goal {otb.targetRating}
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  {otb.rating === null
                    ? "Click Set to add your official CFC or FIDE rating"
                    : otbGap !== null && otbGap > 0
                      ? `${otbGap} pts to ${otb.federation} goal`
                      : `${otb.federation} rating active`}
                </p>
              </>
            )}
          </div>

          {/* KPI 2: Lichess Rating (Dynamic) */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Lichess Live
              </span>
              {syncData?.username && (
                <span className="font-mono text-[11px] font-semibold text-slate-400">
                  @{syncData.username}
                </span>
              )}
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <span className="font-mono text-3xl font-bold tracking-tight text-[#0B0F1A]">
                {lichessPrimary ?? "—"}
              </span>
              {lichessPrimary !== null && lichessProg !== 0 && (
                <span
                  className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                    lichessProg > 0
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {lichessProg > 0 ? `+${lichessProg}` : lichessProg}
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {syncData ? (
                <>
                  Classical{" "}
                  <strong className="text-slate-700">
                    {syncData.classical.rating ?? "—"}
                  </strong>{" "}
                  · Tactics{" "}
                  <strong className="text-slate-700">
                    {syncData.puzzle.rating ?? "—"}
                  </strong>
                </>
              ) : (
                "Connect your Lichess handle in the top bar"
              )}
            </p>
          </div>

          {/* KPI 3: Internal TPR */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Internal TPR
              </span>
              <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-[#4338CA]">
                Performance
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <span className="font-mono text-3xl font-bold tracking-tight text-[#0B0F1A]">
                {internalTpr ?? "—"}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {syncData
                ? `${syncData.wins}W · ${syncData.draws}D · ${syncData.losses}L (${syncData.total_games} games)`
                : "Sync Lichess games to calculate TPR"}
            </p>
          </div>

          {/* KPI 4: Blunder & Error Rate */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Blunder &amp; Error Rate
              </span>
              {unresolvedMistakes.length > 0 && (
                <span className="rounded-md bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 ring-1 ring-[#F59E0B]/40">
                  {unresolvedMistakes.length} queued
                </span>
              )}
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <span className="font-mono text-2xl font-bold tracking-tight text-[#0B0F1A]">
                {errorRateText ?? "—"}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {mistakes.length > 0
                ? `${solvedCount} of ${mistakes.length} annotated errors resolved`
                : "Import annotated studies or analyzed games"}
            </p>
          </div>
        </section>

        {/* MIDDLE 2-COLUMN HUB: (b) MISTAKE-TO-PUZZLE & DRILL QUEUE + (c) GATED OPENING MASTERY */}
        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* (b) Today's Mistake-to-Puzzle & Opening Drill Queue */}
          <section
            aria-label="Today's Mistake-to-Puzzle and Opening Drill Queue"
            className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-6 lg:col-span-7"
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold tracking-tight text-[#0B0F1A]">
                  Today&apos;s Mistake-to-Puzzle &amp; Drill Queue
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Dynamically extracted from your annotated Lichess studies and repertoire lines.
                </p>
              </div>
              {mistakes.length > 0 && (
                <Link
                  href="/mistakes"
                  className="shrink-0 text-xs font-semibold text-[#4338CA] hover:underline"
                >
                  View all ({mistakes.length}) →
                </Link>
              )}
            </div>

            {mistakes.length === 0 && !nextOpeningToDrill ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-5 py-9 text-center">
                <p className="text-sm font-semibold text-slate-800">
                  Your training queue is empty
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
                  Connect your Lichess handle and click <strong>Sync Games</strong> in the top bar (or import an annotated Lichess study) to automatically convert blunders and openings into daily drills.
                </p>
                <Link
                  href="/studies"
                  className="mt-4 inline-flex rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3730A3]"
                >
                  Import Lichess Studies →
                </Link>
              </div>
            ) : (
              <div className="space-y-2.5">
                {mistakes.slice(0, 4).map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 transition-colors hover:border-indigo-300 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                            item.solved
                              ? "bg-emerald-100 text-emerald-800"
                              : item.severity === "blunder"
                                ? "bg-rose-100 text-rose-800"
                                : item.severity === "mistake"
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-indigo-100 text-[#4338CA]"
                          }`}
                        >
                          {item.solved ? "Resolved" : item.severity}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-slate-500">
                          {item.eco}
                        </span>
                        <span className="truncate text-xs font-bold text-slate-900">
                          {item.opening}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">
                        Played{" "}
                        <span className="font-mono font-semibold text-rose-700">
                          {formatFigurineSan(item.playedSan)}
                        </span>{" "}
                        {item.evalBeforeAfter ? `(${item.evalBeforeAfter}) · ` : "· "}
                        <span className="text-slate-500">{item.sourceGame}</span>
                      </p>
                    </div>

                    <Link
                      href={`/mistakes?id=${encodeURIComponent(item.id)}`}
                      className={`shrink-0 rounded-xl px-3.5 py-2 text-center text-xs font-semibold transition-colors ${
                        item.solved
                          ? "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                          : "bg-[#4338CA] text-white hover:bg-[#3730A3]"
                      }`}
                    >
                      {item.solved ? "Review" : "Solve Puzzle →"}
                    </Link>
                  </div>
                ))}

                {nextOpeningToDrill && (
                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/45 p-3.5 sm:flex-row sm:items-center">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-[#F59E0B]/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                          Opening Drill
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-slate-500">
                          {nextOpeningToDrill.eco}
                        </span>
                        <span className="truncate text-xs font-bold text-slate-900">
                          {nextOpeningToDrill.name}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">
                        Current mastery: {nextOpeningToDrill.masteryPct}% — reach 85% to earn Tournament Gold and unlock Gate 3 branches.
                      </p>
                    </div>

                    <Link
                      href={`/openings?node=${encodeURIComponent(nextOpeningToDrill.id)}`}
                      className="shrink-0 rounded-xl bg-[#4338CA] px-3.5 py-2 text-center text-xs font-semibold text-white transition-colors hover:bg-[#3730A3]"
                    >
                      Drill Line →
                    </Link>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* (c) Gated Opening Mastery Progress Bars */}
          <section
            aria-label="Gated Opening Mastery"
            className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-6 lg:col-span-5"
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold tracking-tight text-[#0B0F1A]">
                  Gated Opening Mastery
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Built from your synced games &amp; studies. 85%+ earns Gold.
                </p>
              </div>
              <Link
                href="/openings"
                className="shrink-0 text-xs font-semibold text-[#4338CA] hover:underline"
              >
                Opening Tree →
              </Link>
            </div>

            {openings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-9 text-center">
                <p className="text-xs font-semibold text-slate-700">
                  No opening lines indexed yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Sync your Lichess games or import a study/OTB game to populate your repertoire gates.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {openings.slice(0, 6).map((node) => {
                  const isGold = !node.locked && node.masteryPct >= 85;
                  return (
                    <div key={node.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                            {node.eco}
                          </span>
                          <span
                            className={`truncate text-xs font-bold ${
                              node.locked ? "text-slate-400" : "text-slate-900"
                            }`}
                          >
                            {node.name}
                          </span>
                        </div>

                        {node.locked ? (
                          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                            Locked · Gate {node.gate}
                          </span>
                        ) : isGold ? (
                          <span className="shrink-0 rounded-full bg-[#F59E0B]/20 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900 ring-1 ring-[#F59E0B]/50">
                            ★ {node.masteryPct}% Gold
                          </span>
                        ) : (
                          <span className="shrink-0 font-mono text-xs font-bold text-[#4338CA]">
                            {node.masteryPct}%
                          </span>
                        )}
                      </div>

                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            node.locked
                              ? "bg-slate-300"
                              : isGold
                                ? "bg-[#F59E0B]"
                                : "bg-[#4338CA]"
                          }`}
                          style={{ width: `${Math.max(node.masteryPct, node.locked ? 0 : 4)}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="truncate">{node.gateTitle}</span>
                        {!node.locked && (
                          <Link
                            href={`/openings?node=${encodeURIComponent(node.id)}`}
                            className="shrink-0 font-semibold text-[#4338CA] hover:underline"
                          >
                            Drill
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* (d) RECENT GAMES LIST */}
        <section
          aria-label="Recent Games"
          className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold tracking-tight text-[#0B0F1A]">
                Recent Games
                {syncData?.username ? ` (@${syncData.username})` : ""}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Open any synced Lichess game or recorded OTB scoresheet on the Chessground board in Analysis Studio.
              </p>
            </div>
            <Link
              href="/games"
              className="text-xs font-semibold text-[#4338CA] hover:underline"
            >
              All Games &amp; Scoresheets →
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-3">Result</th>
                  <th className="px-3 py-2.5">Opponent</th>
                  <th className="px-3 py-2.5">Opening</th>
                  <th className="px-3 py-2.5">Format</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="py-2.5 pl-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {otbGames.slice(0, 3).map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3">
                      <span className="inline-flex rounded-md bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-900 ring-1 ring-[#F59E0B]/40">
                        {g.result}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-900">
                      {g.white} vs. {g.black}
                    </td>
                    <td className="px-3 py-3 text-slate-600">{g.title}</td>
                    <td className="px-3 py-3">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        OTB / Archive
                      </span>
                    </td>
                    <td className="px-3 py-3 text-slate-500">{g.date}</td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => openOtbGameInStudio(g)}
                        className="rounded-lg bg-indigo-50 px-3 py-1.5 font-semibold text-[#4338CA] transition-colors hover:bg-[#4338CA] hover:text-white"
                      >
                        Open in Studio →
                      </button>
                    </td>
                  </tr>
                ))}

                {(syncData?.recent_games ?? []).slice(0, 8).map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-bold uppercase ${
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
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          title={`Played as ${g.user_color}`}
                          className={`h-3 w-3 shrink-0 rounded-xs border ${
                            g.user_color === "white"
                              ? "border-slate-300 bg-white"
                              : "border-slate-900 bg-slate-900"
                          }`}
                        />
                        <span className="font-semibold text-slate-900">
                          {g.opponent_name}
                        </span>
                        {g.opponent_rating && (
                          <span className="font-mono text-[11px] text-slate-400">
                            ({g.opponent_rating})
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-600">
                      {g.eco && (
                        <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                          {g.eco}
                        </span>
                      )}
                      <span>{g.opening_name ?? "Standard Chess"}</span>
                    </td>
                    <td className="px-3 py-3 capitalize text-slate-600">
                      Lichess {g.speed}
                    </td>
                    <td className="px-3 py-3 text-slate-500">
                      {formatShortDate(g.created_at)}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => openLichessGameInStudio(g)}
                        className="rounded-lg bg-indigo-50 px-3 py-1.5 font-semibold text-[#4338CA] transition-colors hover:bg-[#4338CA] hover:text-white"
                      >
                        Open in Studio →
                      </button>
                    </td>
                  </tr>
                ))}

                {(!syncData || syncData.recent_games.length === 0) &&
                  otbGames.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No games synced yet. Connect your Lichess handle and click{" "}
                        <strong>Sync Games</strong> in the top bar, or add an OTB scoresheet via{" "}
                        <strong>+ Import / Scan OTB</strong>.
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
