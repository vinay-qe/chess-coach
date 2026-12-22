"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import {
  ChessgroundBoard,
  type BoardTheme,
} from "@/components/board/ChessgroundBoard";
import { AppShell } from "@/components/shell/AppShell";
import {
  GoldButton,
  PaginationBar,
  SegmentedControl,
  SlateButton,
  StatusPill,
  VyuhamCard,
} from "@/components/ui/vyuham/VyuhamPrimitives";
import { StockfishWorkerEngine } from "@/lib/chess/stockfishWorker";
import { formatMistakeDiagnosis } from "@/lib/chess/coachExplanation";
import { formatFigurineSan, toDests } from "@/lib/chess/workbench";
import { createClient } from "@/lib/supabase/client";
import { syncUserCloudState } from "@/lib/training/cloudSync";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SYNC_EVENT,
  getMistakeQueue,
  markMistakeSolved,
  resetSolvedMistakes,
  saveDeviationEvalVerdict,
  type MistakePuzzleItem,
} from "@/lib/training/hub";

type MistakeSourceFilter = "all" | "online" | "study";
type QueueTab = "due" | "all" | "solved";

const PAGE_SIZE = 8;

function getMistakeTag(item: MistakePuzzleItem): string | null {
  return item.cognitiveCause ?? null;
}

function formatMistakeTag(tag: string): string {
  return tag.replaceAll("_", " ");
}

function formatSourceBadge(item: MistakePuzzleItem): {
  label: string;
  tone: "gold" | "slate" | "success";
} {
  if (item.sourceType === "study") {
    return { label: "Study / OTB", tone: "gold" };
  }
  const speed = item.sourceDetail
    ? item.sourceDetail.charAt(0).toUpperCase() + item.sourceDetail.slice(1)
    : "Online";
  return { label: `Online · ${speed}`, tone: "slate" };
}

export default function MistakeQueuePage() {
  const [onlyMine, setOnlyMine] = useState(true);
  const [impactGatedOnly, setImpactGatedOnly] = useState(true);
  const [verifyingDeviations, setVerifyingDeviations] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<MistakeSourceFilter>("all");
  const [cognitiveTag, setCognitiveTag] = useState<string | null>(null);
  const [queueTab, setQueueTab] = useState<QueueTab>("due");
  const [page, setPage] = useState(1);
  const [hydrating, setHydrating] = useState(true);
  const [isOnline, setIsOnline] = useState(true);

  const [allItems, setAllItems] = useState<MistakePuzzleItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [boardFen, setBoardFen] = useState<string>(DEFAULT_POSITION);
  const [status, setStatus] = useState<"prompt" | "miss" | "solved">("prompt");
  const [hintOn, setHintOn] = useState(false);
  const [syncToken, setSyncToken] = useState(0);
  const [theme] = useState<BoardTheme>("brown");

  const selectItem = useCallback((item: MistakePuzzleItem) => {
    setActiveId(item.id);
    setBoardFen(item.fen);
    setStatus(item.solved ? "solved" : "prompt");
    setHintOn(false);
    setSyncToken((t) => t + 1);
  }, []);

  const sourceScoped = useMemo(
    () =>
      sourceFilter === "all"
        ? allItems
        : allItems.filter((m) => m.sourceType === sourceFilter),
    [allItems, sourceFilter],
  );

  const tagOptions = useMemo(
    () =>
      Array.from(
        new Set(
          allItems
            .map(getMistakeTag)
            .filter((tag): tag is string => tag !== null),
        ),
      ).sort((a, b) => a.localeCompare(b)),
    [allItems],
  );

  const taggedItems = useMemo(
    () =>
      cognitiveTag
        ? sourceScoped.filter((item) => getMistakeTag(item) === cognitiveTag)
        : sourceScoped,
    [cognitiveTag, sourceScoped],
  );
  const dueItems = useMemo(
    () => taggedItems.filter((m) => !m.solved),
    [taggedItems],
  );
  const solvedItems = useMemo(
    () => taggedItems.filter((m) => m.solved),
    [taggedItems],
  );
  const items =
    queueTab === "due"
      ? dueItems
      : queueTab === "solved"
        ? solvedItems
        : taggedItems;

  const tacticalProfile = useMemo(() => {
    const countTags = (getTag: (item: MistakePuzzleItem) => string | null) => {
      const counts = new Map<string, number>();
      for (const item of allItems) {
        const tag = getTag(item);
        if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 2);
    };

    return {
      motifs: countTags((item) => item.tacticalMotif ?? null),
      cognitiveCauses: countTags((item) => item.cognitiveCause ?? null),
      blunders: allItems.filter((item) => item.severity === "blunder").length,
    };
  }, [allItems]);

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return items.slice(start, start + PAGE_SIZE);
  }, [items, safePage]);

  const onlineCount = useMemo(
    () => allItems.filter((m) => m.sourceType === "online").length,
    [allItems],
  );
  const studyCount = useMemo(
    () => allItems.filter((m) => m.sourceType === "study").length,
    [allItems],
  );

  const unverifiedDeviations = useMemo(
    () =>
      allItems.filter(
        (m) => m.tacticalMotif === "opening_deviation" && !m.engineVerified,
      ),
    [allItems],
  );

  const handleVerifyDeviations = useCallback(async () => {
    if (verifyingDeviations || unverifiedDeviations.length === 0) return;
    setVerifyingDeviations(true);
    let engine: StockfishWorkerEngine | null = null;
    try {
      engine = new StockfishWorkerEngine({ topLines: 2 });
      let kept = 0;
      let filtered = 0;
      const batch = unverifiedDeviations.slice(0, 6);
      for (let i = 0; i < batch.length; i++) {
        const item = batch[i];
        setVerifyStatus(`Checking ${i + 1} / ${batch.length} via Top Lines…`);
        const verdict = await engine.evaluateDeviationImpact(
          item.fen,
          item.playedUci,
          item.sideToMove,
          12,
        );
        saveDeviationEvalVerdict(item.id, {
          cpLoss: verdict.cpLoss,
          tacticalRefutation: verdict.tacticalRefutation,
          flagged: verdict.flagged,
          reason: verdict.reason,
          severity: verdict.severity,
          bestMoveUci: verdict.bestMoveUci,
          topLinesSan: verdict.topLinesSan,
        });
        if (verdict.flagged) kept += 1;
        else filtered += 1;
      }
      setAllItems(getMistakeQueue({ onlyMine, impactGatedOnly }));
      setVerifyStatus(
        `Verified ${batch.length}: ${kept} flagged (≥100 cp), ${filtered} sound creative plans ignored.`,
      );
    } catch {
      setVerifyStatus("Top Lines verification unavailable offline — try again once engine loads.");
    } finally {
      engine?.terminate();
      setVerifyingDeviations(false);
    }
  }, [impactGatedOnly, onlyMine, unverifiedDeviations, verifyingDeviations]);

  useEffect(() => {
    let active = true;

    function reload() {
      const list = getMistakeQueue({ onlyMine, impactGatedOnly });
      if (!active) return;
      setAllItems(list);
      const filtered =
        sourceFilter === "all"
          ? list
          : list.filter((m) => m.sourceType === sourceFilter);
      const params = new URLSearchParams(window.location.search);
      const requestedId = params.get("id");
      const target =
        filtered.find((m) => m.id === requestedId) ??
        filtered.find((m) => !m.solved) ??
        filtered[0];
      if (target) {
        selectItem(target);
      } else {
        setActiveId(null);
      }
    }

    async function hydrateCloudAndReload() {
      const onlineNow =
        typeof navigator === "undefined" ? true : navigator.onLine;
      setIsOnline(onlineNow);
      reload();
      if (onlineNow) {
        try {
          const {
            data: { user },
          } = await createClient().auth.getUser();
          if (user && active) {
            await syncUserCloudState(user);
            if (active) reload();
          }
        } catch {
          // keep local cache on network/auth failure
        }
      }
      if (active) setHydrating(false);
    }

    const timer = window.setTimeout(() => {
      void hydrateCloudAndReload();
    }, 0);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener(SYNC_EVENT, reload);
    window.addEventListener(MISTAKES_EVENT, reload);
    window.addEventListener(OPENINGS_EVENT, reload);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener(SYNC_EVENT, reload);
      window.removeEventListener(MISTAKES_EVENT, reload);
      window.removeEventListener(OPENINGS_EVENT, reload);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [onlyMine, impactGatedOnly, sourceFilter, selectItem]);

  const current = useMemo(
    () =>
      sourceScoped.find((m) => m.id === activeId) ??
      items[0] ??
      sourceScoped[0] ??
      null,
    [activeId, items, sourceScoped],
  );

  const derived = useMemo(() => {
    const chess = new Chess(boardFen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    return {
      turnColor,
      inCheck: chess.inCheck(),
      dests: status === "solved" ? new Map<Key, Key[]>() : toDests(chess),
    };
  }, [boardFen, status]);

  const autoShapes: DrawShape[] = useMemo(() => {
    if (!current) return [];
    const shapes: DrawShape[] = [];
    if (current.playedUci.length >= 4 && status !== "solved") {
      shapes.push({
        orig: current.playedUci.slice(0, 2) as Key,
        dest: current.playedUci.slice(2, 4) as Key,
        brush: "red",
      });
    }
    if (hintOn && status !== "solved" && current.acceptedUci[0]?.length >= 4) {
      shapes.push({
        orig: current.acceptedUci[0].slice(0, 2) as Key,
        dest: current.acceptedUci[0].slice(2, 4) as Key,
        brush: "blue",
      });
    }
    if (status === "solved" && current.acceptedUci[0]?.length >= 4) {
      shapes.push({
        orig: current.acceptedUci[0].slice(0, 2) as Key,
        dest: current.acceptedUci[0].slice(2, 4) as Key,
        brush: "green",
      });
    }
    return shapes;
  }, [current, hintOn, status]);

  const handleMove = useCallback(
    (orig: Key, dest: Key) => {
      if (!current) return;
      const uci = `${orig}${dest}`;
      if (current.acceptedUci.some((a) => a.startsWith(uci))) {
        const chess = new Chess(current.fen);
        const promo = current.acceptedUci
          .find((a) => a.startsWith(uci))
          ?.slice(4, 5) as "q" | "r" | "b" | "n" | undefined;
        chess.move({ from: orig, to: dest, promotion: promo || "q" });
        setBoardFen(chess.fen());
        setStatus("solved");
        setHintOn(false);
        markMistakeSolved(current.id);
        setAllItems(getMistakeQueue({ onlyMine, impactGatedOnly }));
        return;
      }
      setStatus("miss");
      setSyncToken((t) => t + 1);
    },
    [current, impactGatedOnly, onlyMine],
  );

  const revealSolution = useCallback(() => {
    if (!current) return;
    const bestUci = current.acceptedUci[0];
    if (bestUci && bestUci.length >= 4) {
      try {
        const chess = new Chess(current.fen);
        const promo = bestUci.slice(4, 5) as "q" | "r" | "b" | "n" | undefined;
        chess.move({
          from: bestUci.slice(0, 2),
          to: bestUci.slice(2, 4),
          promotion: promo || "q",
        });
        setBoardFen(chess.fen());
      } catch {
        // keep current fen if move parse fails
      }
    }
    setStatus("solved");
    setHintOn(false);
    markMistakeSolved(current.id);
    setAllItems(getMistakeQueue({ onlyMine, impactGatedOnly }));
  }, [current, impactGatedOnly, onlyMine]);

  function jumpToNextUnsolved() {
    if (!current || taggedItems.length === 0) return;
    const idx = taggedItems.findIndex((m) => m.id === current.id);
    const next =
      taggedItems.find((m, i) => i > idx && !m.solved) ??
      taggedItems.find((m) => !m.solved && m.id !== current.id) ??
      taggedItems[(idx + 1) % taggedItems.length];
    if (next) {
      selectItem(next);
      setQueueTab("due");
      setPage(1);
    }
  }

  return (
    <AppShell
      section="mistakes"
      breadcrumb="Mistake Queue & Pattern Mastery"
      subBreadcrumb={current?.opening}
      surface="dark"
    >
      <main className="mx-auto max-w-7xl xl:max-w-[1760px] space-y-4 px-4 py-5 sm:px-6 lg:px-8">
        {!isOnline && (
          <div className="rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-4 py-3 text-xs text-[#E2E8F0]">
            <p className="font-bold text-[#FBBF24]">Offline Tournament Mode Active</p>
            <p className="mt-0.5 text-[#CBD5E1]">
              <strong className="text-[#F8FAFC]">Available Offline:</strong> Cached Mistake Queue, Opening Drills, OTB SAN/PGN recording, and Stockfish 19 WASM analysis.{" "}
              <strong className="text-[#F8FAFC]">Requires Network:</strong> Fresh Lichess sync and new cloud study imports.
            </p>
          </div>
        )}

        {!current ? (
          <VyuhamCard className="px-6 py-14 text-center">
            <h1 className="text-lg font-bold text-[#F8FAFC]">
              {hydrating
                ? "Syncing your games & studies…"
                : allItems.length > 0 && sourceFilter !== "all"
                  ? `No ${sourceFilter === "online" ? "online game" : "study"} mistakes queued`
                  : allItems.length > 0 && cognitiveTag
                    ? `No mistakes tagged ${formatMistakeTag(cognitiveTag)}`
                    : allItems.length > 0 && queueTab === "solved"
                      ? "No solved mistakes in this queue yet"
                  : "No mistakes queued yet"}
            </h1>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94A3B8]">
              {hydrating
                ? "Loading your persisted Supabase studies and Lichess games for this profile."
                : allItems.length > 0
                  ? "Adjust the selected category or cognitive tag, or switch queue tabs to find another mistake."
                  : "Sync your Lichess account in the top bar or import an annotated Study to turn blunders and inaccuracies into interactive board puzzles."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {allItems.length > 0 && (sourceFilter !== "all" || cognitiveTag) && (
                <SlateButton
                  onClick={() => {
                    setSourceFilter("all");
                    setCognitiveTag(null);
                    setQueueTab("due");
                    setPage(1);
                  }}
                >
                  Clear Filters
                </SlateButton>
              )}
              {allItems.length > 0 && queueTab !== "due" && (
                <SlateButton
                  onClick={() => {
                    setQueueTab("due");
                    setPage(1);
                  }}
                >
                  Show Due ({dueItems.length})
                </SlateButton>
              )}
              <Link
                href="/studies"
                className="inline-flex min-h-[40px] items-center rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
              >
                Import Study →
              </Link>
            </div>
          </VyuhamCard>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-12 xl:gap-5">
            {/* Column 1: Board & Action Controls */}
            <div className="min-w-0 space-y-4 lg:col-span-4">
              <VyuhamCard className="p-3.5 sm:p-5">
                <div className="mx-auto w-full max-w-[500px]">
                  <ChessgroundBoard
                    fen={boardFen}
                    orientation={current.sideToMove}
                    turnColor={derived.turnColor}
                    dests={derived.dests}
                    inCheck={derived.inCheck}
                    theme={theme}
                    autoShapes={autoShapes}
                    syncToken={syncToken}
                    onMove={handleMove}
                  />
                </div>

                {/* Board Action Buttons */}
                <div className="mx-auto mt-3.5 grid max-w-[500px] grid-cols-2 gap-2 sm:grid-cols-3">
                  <GoldButton
                    disabled={status === "solved"}
                    onClick={revealSolution}
                  >
                    Show Solution
                  </GoldButton>
                  <SlateButton
                    disabled={status === "solved"}
                    onClick={() => setHintOn(true)}
                  >
                    Request Hint
                  </SlateButton>
                  <SlateButton
                    className="col-span-2 sm:col-span-1"
                    onClick={() => {
                      setBoardFen(current.fen);
                      setStatus("prompt");
                      setHintOn(false);
                      setSyncToken((t) => t + 1);
                    }}
                  >
                    Retry Position
                  </SlateButton>
                </div>
              </VyuhamCard>
            </div>

            {/* Column 2: Active Error + Socratic Diagnosis + 1:3 Adaptive Ramp */}
            <div className="min-w-0 space-y-4 lg:col-span-4">
              {/* Active Error Summary Card */}
              <VyuhamCard className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#F8FAFC]">
                    Active Error
                  </h2>
                  <StatusPill tone={formatSourceBadge(current).tone}>
                    {formatSourceBadge(current).label}
                  </StatusPill>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/85 px-3 py-2.5 text-xs">
                  <span className="font-mono text-sm font-bold text-[#F8FAFC]">
                    {formatFigurineSan(current.playedSan)}
                  </span>
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold capitalize text-[#F87171]">
                    {current.tacticalMotif === "opening_deviation"
                      ? "Opening Deviation"
                      : current.severity}
                  </span>
                  {current.cognitiveCause && (
                    <span className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/40">
                      {current.cognitiveCause}
                    </span>
                  )}
                  {current.evalBeforeAfter && (
                    <span className="font-mono text-[11px] text-[#94A3B8]">
                      ({current.evalBeforeAfter})
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                  <span className="truncate font-semibold text-[#FBBF24]">
                    {current.eco} · {current.opening}
                  </span>
                  <span className="shrink-0 truncate">{current.sourceGame}</span>
                </div>
              </VyuhamCard>

              {/* Socratic Diagnosis ("Why It Failed") */}
              <div
                role="status"
                aria-live="polite"
                className={`rounded-2xl border p-4 text-xs leading-relaxed sm:p-5 ${
                  status === "solved"
                    ? "border-emerald-500/40 bg-emerald-950/35 text-emerald-100"
                    : "border-[#F59E0B]/40 bg-amber-950/25 text-[#E2E8F0]"
                }`}
              >
                <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                  {status === "solved"
                    ? `✓ Resolved — Best Move: ${formatFigurineSan(current.bestSan)}`
                    : "Socratic Diagnosis · Why It Failed"}
                </p>
                {status === "solved" ? (
                  <p className="whitespace-pre-line text-[#E2E8F0]">
                    {current.coachExplanation}
                  </p>
                ) : hintOn ? (
                  <p>
                    Follow the blue arrow — play{" "}
                    <span className="font-mono font-bold text-[#FBBF24]">
                      {formatFigurineSan(current.bestSan)}
                    </span>{" "}
                    instead of {formatFigurineSan(current.playedSan)}.
                  </p>
                ) : status === "miss" ? (
                  <p>
                    Not the strongest reply — avoid the red arrow (
                    {formatFigurineSan(current.playedSan)}) and try again, or
                    request a hint.
                  </p>
                ) : (
                  <p>
                    {formatMistakeDiagnosis({
                      sideToMove: current.sideToMove,
                      playedMove: formatFigurineSan(current.playedSan),
                      sourceGame: current.sourceGame,
                      evalTransition: current.evalBeforeAfter,
                      topContinuation:
                        current.topLinesSan?.[0] ??
                        current.bestSan.replace(/^\d+\.\.\.\s*|^\d+\.\s*/, ""),
                      motif: current.tacticalMotif
                        ? current.tacticalMotif.replaceAll("_", " ")
                        : current.cognitiveCause,
                    })}
                  </p>
                )}

                {current.topLinesSan && current.topLinesSan.length > 0 && (
                  <div className="mt-3 rounded-xl border border-[#334155] bg-[#0F172A]/75 px-3 py-2 text-[11px] text-[#CBD5E1]">
                    <span className="font-semibold text-[#FBBF24]">
                      Top Lines:{" "}
                    </span>
                    <span className="font-mono">
                      {current.topLinesSan.join(" · ")}
                    </span>
                  </div>
                )}
              </div>

              {/* 1:3 Adaptive Motif Ramp */}
              <VyuhamCard className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                    1:3 Adaptive Motif Progress
                  </h3>
                  <span className="font-mono text-[10px] text-[#94A3B8]">
                    {status === "solved" ? "1 / 4 Complete" : "Step 1 Active"}
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-center text-[10px] font-semibold">
                  <div
                    className={`rounded-lg border px-1.5 py-2 ${
                      status === "solved"
                        ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                        : "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                    }`}
                  >
                    1. Exact
                  </div>
                  {[2, 3, 4].map((slot) => (
                    <div
                      key={slot}
                      className="rounded-lg border border-[#334155] bg-[#0F172A]/70 px-1.5 py-2 text-[#94A3B8]"
                    >
                      {slot}. Motif
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-[#94A3B8]">
                  Solve the exact position first, then reinforce the pattern across upcoming variations in your queue.
                </p>
              </VyuhamCard>
            </div>

            {/* Column 3: Queue Controller & Paginated List */}
            <div className="min-w-0 space-y-4 lg:col-span-4">
              <VyuhamCard className="space-y-3.5 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h1 className="text-base font-bold text-[#F8FAFC]">
                    Queue Controller
                  </h1>
                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Real blunders &amp; impact-gated deviations (≥100 cp).
                  </p>
                </div>
                {allItems.length > 0 && (
                  <SlateButton
                    className="min-h-[30px] px-2 py-1 text-[10px]"
                    onClick={() => {
                      resetSolvedMistakes();
                      const fresh = getMistakeQueue({ onlyMine, impactGatedOnly });
                      setAllItems(fresh);
                      const sourceFiltered =
                        sourceFilter === "all"
                          ? fresh
                          : fresh.filter((m) => m.sourceType === sourceFilter);
                      const filtered = cognitiveTag
                        ? sourceFiltered.filter(
                            (item) => getMistakeTag(item) === cognitiveTag,
                          )
                        : sourceFiltered;
                      if (filtered[0]) selectItem(filtered[0]);
                      setQueueTab("due");
                      setPage(1);
                    }}
                  >
                    Reset
                  </SlateButton>
                )}
              </div>

              {/* Impact-Gated Deviation Filter & Top Lines Verification Bar */}
              <div className="space-y-2 rounded-xl border border-[#334155] bg-[#0F172A]/75 px-3 py-2 text-[11px]">
                <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-[#E2E8F0]">
                  <input
                    type="checkbox"
                    checked={impactGatedOnly}
                    onChange={(e) => {
                      setImpactGatedOnly(e.target.checked);
                      setPage(1);
                    }}
                    className="h-3.5 w-3.5 rounded border-[#475569] accent-[#F59E0B]"
                  />
                  <span>Impact-Gated (≥100 cp)</span>
                </label>
                <button
                  type="button"
                  disabled={verifyingDeviations || unverifiedDeviations.length === 0}
                  onClick={() => void handleVerifyDeviations()}
                  className="w-full rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {verifyingDeviations
                    ? "Verifying…"
                    : unverifiedDeviations.length > 0
                      ? `Verify (${unverifiedDeviations.length}) · Top Lines`
                      : "All Deviations Verified"}
                </button>
              </div>
              {verifyStatus && (
                <p className="text-[11px] font-medium text-[#CBD5E1]">
                  {verifyStatus}
                </p>
              )}

              {/* Due Today, All Mistakes, and Solved tabs */}
              <SegmentedControl
                className="grid w-full grid-cols-3"
                accent="slate"
                options={[
                  { id: "due", label: "Due Today", count: dueItems.length },
                  {
                    id: "all",
                    label: "All Mistakes",
                    count: taggedItems.length,
                  },
                  { id: "solved", label: "Solved", count: solvedItems.length },
                ]}
                value={queueTab}
                onChange={(next) => {
                  const nextItems =
                    next === "due"
                      ? dueItems
                      : next === "solved"
                        ? solvedItems
                        : taggedItems;
                  if (nextItems[0]) selectItem(nextItems[0]);
                  setQueueTab(next);
                  setPage(1);
                }}
              />

              {/* Category and cognitive tag filters */}
              <div className="space-y-2">
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    Category
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "all", label: `All Games (${allItems.length})` },
                        { id: "study", label: `Study / OTB (${studyCount})` },
                        { id: "online", label: `Online (${onlineCount})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          const nextSource =
                            f.id === "all"
                              ? allItems
                              : allItems.filter(
                                  (item) => item.sourceType === f.id,
                                );
                          const nextTagged = cognitiveTag
                            ? nextSource.filter(
                                (item) => getMistakeTag(item) === cognitiveTag,
                              )
                            : nextSource;
                          const nextVisible =
                            queueTab === "due"
                              ? nextTagged.filter((item) => !item.solved)
                              : queueTab === "solved"
                                ? nextTagged.filter((item) => item.solved)
                                : nextTagged;
                          if (nextVisible[0]) selectItem(nextVisible[0]);
                          setSourceFilter(f.id);
                          setPage(1);
                        }}
                        className={`min-h-[30px] rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          sourceFilter === f.id
                            ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                            : "border-[#334155] bg-[#0F172A]/70 text-[#94A3B8] hover:text-[#F8FAFC]"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    Cognitive Tag
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextVisible =
                          queueTab === "due"
                            ? sourceScoped.filter((item) => !item.solved)
                            : queueTab === "solved"
                              ? sourceScoped.filter((item) => item.solved)
                              : sourceScoped;
                        if (nextVisible[0]) selectItem(nextVisible[0]);
                        setCognitiveTag(null);
                        setPage(1);
                      }}
                      className={`min-h-[30px] rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        cognitiveTag === null
                          ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                          : "border-[#334155] bg-[#0F172A]/70 text-[#94A3B8] hover:text-[#F8FAFC]"
                      }`}
                    >
                      All Tags
                    </button>
                    {tagOptions.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          const nextTagged = sourceScoped.filter(
                            (item) => getMistakeTag(item) === tag,
                          );
                          const nextVisible =
                            queueTab === "due"
                              ? nextTagged.filter((item) => !item.solved)
                              : queueTab === "solved"
                                ? nextTagged.filter((item) => item.solved)
                                : nextTagged;
                          if (nextVisible[0]) selectItem(nextVisible[0]);
                          setCognitiveTag(tag);
                          setPage(1);
                        }}
                        className={`min-h-[30px] rounded-full border px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                          cognitiveTag === tag
                            ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                            : "border-[#334155] bg-[#0F172A]/70 text-[#94A3B8] hover:text-[#F8FAFC]"
                        }`}
                      >
                        {formatMistakeTag(tag)}
                      </button>
                    ))}
                    {tagOptions.length === 0 && (
                      <span className="text-[11px] text-[#64748B]">
                        No tagged mistakes yet
                      </span>
                    )}
                  </div>
                </div>

                <SegmentedControl
                  className="grid w-full grid-cols-2"
                  options={[
                    { id: "mine", label: "Mine" },
                    { id: "both", label: "All Players" },
                  ]}
                  value={onlyMine ? "mine" : "both"}
                  onChange={(v) => {
                    setOnlyMine(v === "mine");
                    setPage(1);
                  }}
                />
              </div>

              </VyuhamCard>
              <VyuhamCard className="space-y-3.5 p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#F8FAFC]">
                    Queue List
                  </h2>
                  <span className="text-[10px] text-[#94A3B8]">
                    {items.length} {queueTab === "solved" ? "solved" : "mistakes"}
                  </span>
                </div>

              {/* Paginated Mistake List */}
              {pagedItems.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-3 py-8 text-center">
                  <p className="text-xs font-bold text-emerald-300">
                    {queueTab === "solved"
                      ? "No solved mistakes in this selection"
                      : "✓ All due mistakes cleared!"}
                  </p>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Switch queue tabs or adjust the category and cognitive tag filters.
                  </p>
                </div>
              ) : (
                <div className="max-h-[360px] space-y-2 overflow-y-auto pr-0.5">
                  {pagedItems.map((m) => {
                    const active = m.id === current.id;
                    const badge = formatSourceBadge(m);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => selectItem(m)}
                        className={`w-full rounded-xl border p-3 text-left transition-all ${
                          active
                            ? "border-[#F59E0B] bg-[#F59E0B]/10 ring-1 ring-[#F59E0B]/25"
                            : "border-[#334155] bg-[#0F172A]/70 hover:border-[#475569] hover:bg-[#1E293B]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-bold text-[#F8FAFC]">
                              {m.eco} ·{" "}
                              <span className="font-mono text-[#F87171]">
                                {formatFigurineSan(m.playedSan)}
                              </span>{" "}
                              · {m.opening}
                            </p>
                            <p className="mt-0.5 truncate text-[10px] text-[#94A3B8]">
                              {badge.label} · {m.solved ? "Resolved" : m.severity}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-[10px] font-bold ${
                              m.solved ? "text-emerald-400" : "text-[#FBBF24]"
                            }`}
                          >
                            {m.solved ? "✓" : "Due"}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#1E293B]">
                          <div
                            className={`h-full rounded-full transition-all ${
                              m.solved ? "bg-[#10B981]" : "bg-[#F59E0B]"
                            }`}
                            style={{ width: m.solved ? "100%" : "25%" }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <PaginationBar
                page={safePage}
                totalPages={totalPages}
                onPageChange={setPage}
              />

              {/* Persistent Full-Width Gold CTA */}
              <GoldButton
                onClick={jumpToNextUnsolved}
                className="min-h-[44px] w-full text-xs"
              >
                Next Unsolved →
              </GoldButton>
            </VyuhamCard>
            <VyuhamCard className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                  Tactical Deficit Profile
                </h2>
                <span className="text-[10px] text-[#94A3B8]">
                  {allItems.length} queued
                </span>
              </div>
              <div className="mt-3 space-y-3 text-[11px]">
                <div>
                  <p className="mb-1 font-semibold text-[#CBD5E1]">
                    Most common tactical motif
                  </p>
                  {tacticalProfile.motifs.length > 0 ? (
                    tacticalProfile.motifs.map(([motif, count]) => (
                      <div
                        key={motif}
                        className="mb-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="truncate capitalize text-[#94A3B8]">
                          {formatMistakeTag(motif)}
                        </span>
                        <span className="shrink-0 font-mono text-[#FBBF24]">
                          {count}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-[#64748B]">
                      No motif data available yet.
                    </p>
                  )}
                </div>
                <div className="border-t border-[#334155] pt-2.5">
                  <p className="mb-1 font-semibold text-[#CBD5E1]">
                    Most common cognitive trigger
                  </p>
                  {tacticalProfile.cognitiveCauses.length > 0 ? (
                    tacticalProfile.cognitiveCauses.map(([cause, count]) => (
                      <div
                        key={cause}
                        className="mb-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="truncate capitalize text-[#94A3B8]">
                          {formatMistakeTag(cause)}
                        </span>
                        <span className="shrink-0 font-mono text-[#FBBF24]">
                          {count}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-[#64748B]">
                      No cognitive tags available yet.
                    </p>
                  )}
                </div>
                <p className="border-t border-[#334155] pt-2.5 text-[#94A3B8]">
                  Blunders in queue:{" "}
                  <span className="font-semibold text-rose-300">
                    {tacticalProfile.blunders}
                  </span>
                </p>
              </div>
            </VyuhamCard>
            </div>
          </div>
        )}
      </main>
    </AppShell>
  );
}
