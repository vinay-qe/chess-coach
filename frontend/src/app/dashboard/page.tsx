"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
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
  getOpeningStageMeta,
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
import { persistOtbConfigToCloud } from "@/lib/training/cloudSync";

interface OtbLookupResponse {
  federation: "CFC" | "FIDE";
  player_id: string;
  name: string;
  standard_rating: number | null;
  quick_rating: number | null;
  fide_id: string | null;
}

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
  const [otbDraftId, setOtbDraftId] = useState("");
  const [otbDraftName, setOtbDraftName] = useState("");
  const [otbDraftRating, setOtbDraftRating] = useState("");
  const [otbDraftTarget, setOtbDraftTarget] = useState("");
  const [otbLookupBusy, setOtbLookupBusy] = useState(false);
  const [otbLookupError, setOtbLookupError] = useState<string | null>(null);
  const [profileDisplayName, setProfileDisplayName] = useState("");
  const [otbVerifiedName, setOtbVerifiedName] = useState<string | null>(null);
  const [otbNameMismatch, setOtbNameMismatch] = useState(false);
  const [otbOwnershipConfirmed, setOtbOwnershipConfirmed] = useState(false);

  const [mistakes, setMistakes] = useState<MistakePuzzleItem[]>([]);
  const [openings, setOpenings] = useState<OpeningMasteryNode[]>([]);
  const [otbGames, setOtbGames] = useState<SavedWorkbenchGame[]>([]);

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

    function loadAll() {
      const cached = loadCachedLichessSync();
      setSyncData(cached);
      const cfg = loadOtbConfig();
      setOtb(cfg);
      setOtbDraftFed(cfg.federation);
      setOtbDraftId(cfg.playerId ?? "");
      setOtbDraftName(cfg.playerName ?? "");
      setOtbVerifiedName(cfg.playerId && cfg.playerName ? cfg.playerName : null);
      setOtbDraftRating(cfg.rating !== null ? String(cfg.rating) : "");
      setOtbDraftTarget(
        cfg.targetRating !== null ? String(cfg.targetRating) : "",
      );
      setMistakes(getMistakeQueue());
      setOpenings(loadOpeningMastery());
      setOtbGames(loadSavedWorkbenchGames());
    }

    const timer = window.setTimeout(loadAll, 0);

    void createClient()
      .auth.getUser()
      .then(({ data: { user } }) => {
        if (!active || !user) return;
        const md = user.user_metadata ?? {};
        const name =
          (typeof md.display_name === "string" && md.display_name.trim()) ||
          (typeof md.full_name === "string" && md.full_name.trim()) ||
          (user.email ? user.email.split("@")[0] : "");
        setProfileDisplayName(name);
      });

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
      const cfg = loadOtbConfig();
      setOtb(cfg);
      setOpenings(loadOpeningMastery());
      setOtbGames(loadSavedWorkbenchGames());
    }

    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener(MISTAKES_EVENT, onMistakes);
    window.addEventListener(OPENINGS_EVENT, onOpenings);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener(MISTAKES_EVENT, onMistakes);
      window.removeEventListener(OPENINGS_EVENT, onOpenings);
    };
  }, []);

  async function fetchOtbById() {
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
    fed: "CFC" | "FIDE",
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

  function switchOtbFederation(nextFed: "CFC" | "FIDE") {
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

  function clearOtbRating() {
    const nextByFed = {
      ...(otb.byFederation ?? {
        [otb.federation]: {
          playerId: otb.playerId,
          playerName: otb.playerName,
          rating: otb.rating,
          targetRating: otb.targetRating,
        },
      }),
      [otbDraftFed]: {
        playerId: undefined,
        playerName: undefined,
        rating: null,
        targetRating: null,
      },
    };
    const cleared: OtbRatingConfig = {
      federation: otbDraftFed,
      playerId: undefined,
      playerName: undefined,
      rating: null,
      targetRating: null,
      byFederation: nextByFed,
    };
    setOtb(cleared);
    saveOtbConfig(cleared);
    void persistOtbConfigToCloud(cleared);
    setOtbDraftId("");
    setOtbDraftName("");
    setOtbDraftRating("");
    setOtbDraftTarget("");
    setOtbVerifiedName(null);
    setOtbNameMismatch(false);
    setOtbOwnershipConfirmed(false);
    setOtbLookupError(null);
    setEditingOtb(false);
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
    setStudioHandoff({
      pgn,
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

  function openOtbGameInStudio(g: SavedWorkbenchGame) {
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
  const nextOpeningToDrill =
    openings.find((o) => !o.locked && o.isDue) ??
    openings.find((o) => !o.locked && o.masteryPct < 85);

  const otbGap =
    otb.rating !== null && otb.targetRating !== null
      ? Math.max(0, otb.targetRating - otb.rating)
      : null;

  type RecentRow =
    | { kind: "otb"; key: string; sortAt: number; game: SavedWorkbenchGame }
    | { kind: "lichess"; key: string; sortAt: number; game: SyncedLichessGame };

  const recentRows: RecentRow[] = [
    ...otbGames.map(
      (g): RecentRow => ({
        kind: "otb",
        key: `otb-${g.id}`,
        sortAt: Date.parse(g.savedAt) || 0,
        game: g,
      }),
    ),
    ...(syncData?.recent_games ?? []).map(
      (g): RecentRow => ({
        kind: "lichess",
        key: `li-${g.id}`,
        sortAt: g.created_at || 0,
        game: g,
      }),
    ),
  ]
    .sort((a, b) => b.sortAt - a.sortAt)
    .slice(0, 5);

  const queueMistakes = mistakes.slice(0, 4);
  const firstActionableId =
    queueMistakes.find((m) => !m.solved)?.id ??
    (nextOpeningToDrill ? `drill-${nextOpeningToDrill.id}` : null);

  const kpiCell = "min-w-0 px-3.5 py-3 sm:px-5 sm:py-3.5 border-slate-200";
  const kpiLabel =
    "text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-slate-500";
  const kpiValue =
    "font-mono text-xl sm:text-2xl font-bold tracking-tight text-[#0B0F1A]";
  const kpiSub = "mt-0.5 truncate text-[11px] text-slate-500";

  return (
    <AppShell section="dashboard" breadcrumb="Dashboard">
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        {/* Header: single primary action */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B0F1A]">
              Competitive Training Hub
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Ratings, today&apos;s drills, and repertoire progress at a glance.
            </p>
          </div>
          <Link
            href={unresolvedMistakes.length > 0 ? "/mistakes" : "/studies"}
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl bg-[#4338CA] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#3730A3] sm:self-auto"
          >
            {unresolvedMistakes.length > 0
              ? `Start Daily Queue (${unresolvedMistakes.length}) →`
              : "Import Lichess Studies →"}
          </Link>
        </div>

        {/* (a) Unified KPI bar */}
        <section
          aria-label="Unified Elo and Performance KPIs"
          className="grid grid-cols-2 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs xl:grid-cols-4"
        >
          {/* OTB */}
          <div className={kpiCell}>
            <div className="flex items-center justify-between gap-2">
              <span className={kpiLabel}>OTB Rating ({otb.federation})</span>
              <button
                type="button"
                onClick={() => setEditingOtb((v) => !v)}
                className="rounded px-1.5 text-[11px] font-semibold text-[#4338CA] hover:bg-indigo-50"
              >
                {editingOtb ? "Close" : otb.rating !== null ? "Edit" : "Set"}
              </button>
            </div>
            {editingOtb ? (
              <form onSubmit={saveOtbInline} className="mt-1.5 space-y-1.5">
                <div className="flex gap-1">
                  <select
                    aria-label="Federation"
                    value={otbDraftFed}
                    onChange={(e) =>
                      switchOtbFederation(e.target.value as "CFC" | "FIDE")
                    }
                    className="rounded-md border border-slate-300 px-1 py-0.5 text-xs font-semibold"
                  >
                    <option value="CFC">CFC</option>
                    <option value="FIDE">FIDE</option>
                  </select>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`${otbDraftFed} player ID`}
                    value={otbDraftId}
                    onChange={(e) => {
                      setOtbDraftId(e.target.value);
                      setOtbVerifiedName(null);
                      setOtbNameMismatch(false);
                      setOtbOwnershipConfirmed(false);
                    }}
                    placeholder={`${otbDraftFed} ID`}
                    className="min-w-0 flex-1 rounded-md border border-slate-300 px-1.5 py-0.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={otbLookupBusy}
                    onClick={() => void fetchOtbById()}
                    className="shrink-0 rounded-md bg-[#4338CA] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#3730A3] disabled:opacity-60"
                  >
                    {otbLookupBusy ? "…" : "Fetch"}
                  </button>
                </div>

                {otbVerifiedName && (
                  <div
                    className={`rounded-md px-2 py-1 text-[11px] leading-snug ${
                      otbNameMismatch
                        ? "border border-amber-300 bg-amber-50 text-amber-900"
                        : "border border-emerald-200 bg-emerald-50 text-emerald-900"
                    }`}
                  >
                    <p className="font-semibold">
                      {otbNameMismatch ? "⚠️ " : "✓ "}
                      {otbDraftFed}: {otbVerifiedName}
                    </p>
                    {otbNameMismatch && (
                      <label className="mt-1 flex cursor-pointer items-start gap-1.5 text-[10px]">
                        <input
                          type="checkbox"
                          checked={otbOwnershipConfirmed}
                          onChange={(e) =>
                            setOtbOwnershipConfirmed(e.target.checked)
                          }
                          className="mt-0.5 accent-[#4338CA]"
                        />
                        <span>
                          Name differs from your profile ({profileDisplayName}). Confirm this is your ID.
                        </span>
                      </label>
                    )}
                  </div>
                )}

                <div className="flex gap-1">
                  <input
                    type="number"
                    aria-label="Current OTB rating"
                    value={otbDraftRating}
                    readOnly={Boolean(otbVerifiedName && otbDraftRating)}
                    onChange={(e) => setOtbDraftRating(e.target.value)}
                    placeholder="Rating"
                    title={
                      otbVerifiedName && otbDraftRating
                        ? `Verified from ${otbDraftFed} (click Clear to remove)`
                        : "Enter rating manually or click Fetch"
                    }
                    className={`min-w-0 flex-1 rounded-md border px-1.5 py-0.5 font-mono text-xs ${
                      otbVerifiedName && otbDraftRating
                        ? "border-slate-200 bg-slate-100 text-slate-600"
                        : "border-slate-300"
                    }`}
                  />
                  <input
                    type="number"
                    aria-label="Target OTB rating"
                    value={otbDraftTarget}
                    onChange={(e) => setOtbDraftTarget(e.target.value)}
                    placeholder="Goal"
                    className="min-w-0 flex-1 rounded-md border border-slate-300 px-1.5 py-0.5 font-mono text-xs"
                  />
                  <button
                    type="submit"
                    disabled={otbNameMismatch && !otbOwnershipConfirmed}
                    className="shrink-0 rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    Save
                  </button>
                  {(otb.rating !== null || otb.playerId || otbDraftId || otbDraftRating) && (
                    <button
                      type="button"
                      onClick={clearOtbRating}
                      title="Delete saved OTB ID and rating"
                      className="shrink-0 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {otbLookupError && (
                  <p className="text-[11px] leading-snug text-rose-600">
                    {otbLookupError}
                  </p>
                )}
              </form>
            ) : (
              <>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className={kpiValue}>{otb.rating ?? "—"}</span>
                  {otb.targetRating !== null && (
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-[#F59E0B]/40">
                      Goal {otb.targetRating}
                    </span>
                  )}
                </div>
                <p className={kpiSub}>
                  {otb.rating === null
                    ? "Click Set to fetch by CFC / FIDE ID"
                    : otbGap !== null && otbGap > 0
                      ? `${otbGap} pts to ${otb.federation} goal`
                      : otb.playerId
                        ? `${otb.federation} #${otb.playerId}${otb.playerName ? ` · ${otb.playerName}` : ""}`
                        : `${otb.federation} rating active`}
                </p>
              </>
            )}
          </div>

          {/* Lichess */}
          <div className={`${kpiCell} border-l`}>
            <div className="flex items-center justify-between gap-2">
              <span className={kpiLabel}>Lichess Live</span>
              {syncData?.username && (
                <span className="truncate font-mono text-[11px] text-slate-400">
                  @{syncData.username}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className={kpiValue}>{lichessPrimary ?? "—"}</span>
              {lichessPrimary !== null && lichessProg !== 0 && (
                <span
                  className={`font-mono text-[11px] font-bold ${
                    lichessProg > 0 ? "text-emerald-600" : "text-rose-600"
                  }`}
                >
                  {lichessProg > 0 ? `+${lichessProg}` : lichessProg}
                </span>
              )}
            </div>
            <p className={kpiSub}>
              {syncData
                ? `Classical ${syncData.classical.rating ?? "—"} · Tactics ${syncData.puzzle.rating ?? "—"}`
                : "Connect your Lichess handle in the top bar"}
            </p>
          </div>

          {/* TPR */}
          <div className={`${kpiCell} border-t xl:border-l xl:border-t-0`}>
            <span className={kpiLabel}>Internal TPR</span>
            <div className="mt-1">
              <span className={kpiValue}>{internalTpr ?? "—"}</span>
            </div>
            <p className={kpiSub}>
              {syncData
                ? `${syncData.wins}W · ${syncData.draws}D · ${syncData.losses}L (${syncData.total_games} games)`
                : "Sync Lichess games to calculate TPR"}
            </p>
          </div>

          {/* Error rate */}
          <div className={`${kpiCell} border-l border-t xl:border-t-0`}>
            <div className="flex items-center justify-between gap-2">
              <span className={kpiLabel}>Blunder &amp; Error Rate</span>
              {unresolvedMistakes.length > 0 && (
                <span className="font-mono text-[10px] font-bold text-amber-700">
                  {unresolvedMistakes.length} queued
                </span>
              )}
            </div>
            <div className="mt-1">
              <span className={kpiValue}>{errorRateText ?? "—"}</span>
            </div>
            <p className={kpiSub}>
              {mistakes.length > 0
                ? `${solvedCount} of ${mistakes.length} errors resolved`
                : "Import annotated studies or analyzed games"}
            </p>
          </div>
        </section>

        <div className="grid items-start gap-5 lg:grid-cols-12">
          {/* (b) Queue */}
          <section
            aria-label="Today's Mistake-to-Puzzle and Opening Drill Queue"
            className="min-w-0 rounded-2xl border border-slate-200/90 bg-white shadow-2xs lg:col-span-7"
          >
            <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4 sm:px-5">
              <h2 className="min-w-0 truncate text-sm font-bold tracking-tight text-[#0B0F1A]">
                Today&apos;s Mistake-to-Puzzle &amp; Drill Queue
              </h2>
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
              <div className="border-t border-slate-100 px-4 py-8 text-center sm:px-5">
                <p className="text-sm font-semibold text-slate-800">
                  Your training queue is empty
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
                  Connect your Lichess handle and sync from the top bar, or
                  import an annotated study, to turn mistakes into daily drills.
                </p>
                <Link
                  href="/studies"
                  className="mt-3 inline-flex text-xs font-semibold text-[#4338CA] hover:underline"
                >
                  Import Lichess Studies →
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {queueMistakes.map((item) => {
                  const primary = item.id === firstActionableId;
                  return (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-slate-50 sm:px-5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`shrink-0 rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-wider ${
                              item.solved
                                ? "bg-emerald-50 text-emerald-700"
                                : item.severity === "blunder"
                                  ? "bg-rose-50 text-rose-700"
                                  : item.severity === "mistake"
                                    ? "bg-amber-50 text-amber-800"
                                    : "bg-indigo-50 text-[#4338CA]"
                            }`}
                          >
                            {item.solved ? "Resolved" : item.severity}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-px text-[9px] font-bold uppercase ${
                              item.sourceType === "study"
                                ? "bg-violet-50 text-violet-800 ring-1 ring-violet-200/80"
                                : "bg-indigo-50 text-[#4338CA] ring-1 ring-indigo-200/70"
                            }`}
                          >
                            {item.sourceType === "study"
                              ? "Study"
                              : `Online · ${
                                  item.sourceDetail
                                    ? item.sourceDetail.charAt(0).toUpperCase() +
                                      item.sourceDetail.slice(1)
                                    : "Lichess"
                                }`}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {item.eco}
                          </span>
                          <span className="truncate text-xs font-semibold text-slate-900">
                            {item.opening}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          Played{" "}
                          <span className="font-mono font-semibold text-rose-700">
                            {formatFigurineSan(item.playedSan)}
                          </span>
                          {item.evalBeforeAfter ? ` (${item.evalBeforeAfter})` : ""}
                          {" · "}
                          {item.sourceGame}
                        </p>
                      </div>
                      <Link
                        href={`/mistakes?id=${encodeURIComponent(item.id)}`}
                        className={
                          primary
                            ? "shrink-0 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#3730A3]"
                            : "shrink-0 text-xs font-semibold text-[#4338CA] hover:underline"
                        }
                      >
                        {item.solved ? "Review →" : "Solve →"}
                      </Link>
                    </li>
                  );
                })}

                {nextOpeningToDrill && (
                  <li className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-slate-50 sm:px-5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="shrink-0 rounded bg-amber-50 px-1.5 py-px text-[10px] font-bold uppercase tracking-wider text-amber-800">
                          Opening Drill
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {nextOpeningToDrill.eco}
                        </span>
                        <span className="truncate text-xs font-semibold text-slate-900">
                          {nextOpeningToDrill.name}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500">
                        Mastery {nextOpeningToDrill.masteryPct}% · reach 85% to
                        unlock the next gate
                      </p>
                    </div>
                    <Link
                      href={`/openings?node=${encodeURIComponent(nextOpeningToDrill.id)}`}
                      className={
                        firstActionableId === `drill-${nextOpeningToDrill.id}`
                          ? "shrink-0 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#3730A3]"
                          : "shrink-0 text-xs font-semibold text-[#4338CA] hover:underline"
                      }
                    >
                      Drill →
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </section>

          {/* (c) Opening Mastery */}
          <section
            aria-label="Opening Mastery"
            className="min-w-0 rounded-2xl border border-slate-200/90 bg-white shadow-2xs lg:col-span-5"
          >
            <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4 sm:px-5">
              <h2 className="min-w-0 truncate text-sm font-bold tracking-tight text-[#0B0F1A]">
                Opening Mastery
              </h2>
              <Link
                href="/openings"
                className="shrink-0 text-xs font-semibold text-[#4338CA] hover:underline"
              >
                Opening Tree →
              </Link>
            </div>

            {openings.length === 0 ? (
              <div className="border-t border-slate-100 px-5 py-8 text-center">
                <p className="text-xs font-semibold text-slate-700">
                  No opening lines indexed yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Sync games or import a study/OTB game to build your repertoire.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {openings.slice(0, 6).map((node) => {
                  const isGold = !node.locked && node.masteryPct >= 85;
                  const stageMeta = getOpeningStageMeta(node.gate);
                  const row = (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="font-mono text-[10px] font-bold text-slate-400">
                            {node.eco}
                          </span>
                          <span
                            className={`truncate text-xs font-semibold ${
                              node.locked ? "text-slate-400" : "text-slate-900"
                            }`}
                          >
                            {node.name}
                          </span>
                        </div>
                        <span
                          title={isGold ? getOpeningStageMeta(2).tooltip : stageMeta.tooltip}
                          className={`shrink-0 font-mono text-[11px] font-bold ${
                            node.locked
                              ? "text-slate-400"
                              : isGold
                                ? "text-amber-600"
                                : "text-[#4338CA]"
                          }`}
                        >
                          {node.locked
                            ? `🔒 ${stageMeta.label}`
                            : isGold
                              ? `★ ${node.masteryPct}%`
                              : `${node.masteryPct}%`}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            node.locked
                              ? "bg-slate-300"
                              : isGold
                                ? "bg-[#F59E0B]"
                                : "bg-[#4338CA]"
                          }`}
                          style={{
                            width: `${Math.max(node.masteryPct, node.locked ? 0 : 3)}%`,
                          }}
                        />
                      </div>
                    </>
                  );
                  return (
                    <li key={node.id}>
                      {node.locked ? (
                        <div className="px-5 py-2.5" title={node.gateTitle}>
                          {row}
                        </div>
                      ) : (
                        <Link
                          href={`/openings?node=${encodeURIComponent(node.id)}`}
                          title={node.gateTitle}
                          className="block px-5 py-2.5 transition-colors hover:bg-slate-50"
                        >
                          {row}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* (d) Recent Games — 5 most recent */}
        <section
          aria-label="Recent Games"
          className="rounded-2xl border border-slate-200/90 bg-white shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2 px-5 pb-3 pt-4">
            <h2 className="text-sm font-bold tracking-tight text-[#0B0F1A]">
              Recent Games
            </h2>
            <Link
              href="/games"
              className="text-xs font-semibold text-[#4338CA] hover:underline"
            >
              View all →
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-y border-slate-100 bg-slate-50/60 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2 pl-4 pr-2 sm:pl-5 sm:pr-3">Result</th>
                  <th className="px-2 py-2 sm:px-3">Opponent</th>
                  <th className="px-2 py-2 sm:px-3">Opening</th>
                  <th className="hidden px-3 py-2 sm:table-cell">Format</th>
                  <th className="hidden px-3 py-2 md:table-cell">Date</th>
                  <th className="py-2 pl-2 pr-4 text-right sm:pl-3 sm:pr-5">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentRows.map((row) =>
                  row.kind === "otb" ? (
                    <tr key={row.key} className="hover:bg-slate-50">
                      <td className="py-2.5 pl-4 pr-2 sm:pl-5 sm:pr-3">
                        <span className="font-mono text-[11px] font-bold text-amber-700">
                          {row.game.result}
                        </span>
                      </td>
                      <td className="max-w-[9rem] truncate px-2 py-2.5 font-semibold text-slate-900 sm:max-w-none sm:px-3">
                        {row.game.white} vs. {row.game.black}
                      </td>
                      <td className="max-w-[8rem] truncate px-2 py-2.5 text-slate-600 sm:max-w-[16rem] sm:px-3">
                        {row.game.title}
                      </td>
                      <td className="hidden px-3 py-2.5 sm:table-cell">
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900 ring-1 ring-[#F59E0B]/40">
                          OTB
                        </span>
                      </td>
                      <td className="hidden px-3 py-2.5 text-slate-500 md:table-cell">
                        {row.game.date}
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-2 pr-4 text-right sm:pl-3 sm:pr-5">
                        <button
                          type="button"
                          onClick={() => openOtbGameInStudio(row.game)}
                          className="font-semibold text-[#4338CA] hover:underline"
                        >
                          Review ↗
                        </button>
                      </td>
                    </tr>
                  ) : (
                    <tr key={row.key} className="hover:bg-slate-50">
                      <td className="py-2.5 pl-4 pr-2 sm:pl-5 sm:pr-3">
                        <span
                          className={`text-[11px] font-bold uppercase ${
                            row.game.result_for_user === "win"
                              ? "text-emerald-600"
                              : row.game.result_for_user === "loss"
                                ? "text-rose-600"
                                : "text-slate-500"
                          }`}
                        >
                          {row.game.result_for_user}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 sm:px-3">
                        <div className="flex items-center gap-1.5 sm:gap-2">
                          <span
                            title={`Played as ${row.game.user_color}`}
                            className={`h-2.5 w-2.5 shrink-0 rounded-xs border ${
                              row.game.user_color === "white"
                                ? "border-slate-300 bg-white"
                                : "border-slate-900 bg-slate-900"
                            }`}
                          />
                          <span className="max-w-[6.5rem] truncate font-semibold text-slate-900 sm:max-w-none">
                            {row.game.opponent_name}
                          </span>
                          {row.game.opponent_rating && (
                            <span className="hidden font-mono text-[11px] text-slate-400 sm:inline">
                              {row.game.opponent_rating}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="max-w-[7.5rem] truncate px-2 py-2.5 text-slate-600 sm:max-w-[16rem] sm:px-3">
                        {row.game.eco && (
                          <span className="mr-1.5 hidden font-mono text-[10px] font-bold text-slate-400 sm:inline">
                            {row.game.eco}
                          </span>
                        )}
                        {row.game.opening_name ?? "Standard Chess"}
                      </td>
                      <td className="hidden px-3 py-2.5 sm:table-cell">
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase text-[#4338CA] ring-1 ring-indigo-200/70">
                          Online · {row.game.speed}
                        </span>
                      </td>
                      <td className="hidden px-3 py-2.5 text-slate-500 md:table-cell">
                        {formatShortDate(row.game.created_at)}
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-2 pr-4 text-right sm:pl-3 sm:pr-5">
                        <button
                          type="button"
                          onClick={() => openLichessGameInStudio(row.game)}
                          className="font-semibold text-[#4338CA] hover:underline"
                        >
                          Review ↗
                        </button>
                      </td>
                    </tr>
                  ),
                )}

                {recentRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                      No games yet. Sync Lichess from the top bar or add an OTB
                      scoresheet via <strong>+ Import / Scan OTB</strong>.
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
