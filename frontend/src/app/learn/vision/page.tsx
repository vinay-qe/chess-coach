"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Chess } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { AppShell } from "@/components/shell/AppShell";
import { BoardContainer, BoardStage } from "@/components/board/BoardContainer";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import { loadStoredStudies } from "@/lib/chess/studies";
import { useIsClient } from "@/lib/clientHydration";
import {
  MISTAKES_EVENT,
  SYNC_EVENT,
  getMistakeQueue,
  loadCachedLichessSync,
} from "@/lib/training/hub";
import {
  VISION_LAB_EVENT,
  buildCoverAndMoveDrills,
  buildLoosePieceSweepDrills,
  buildPersonalLoosePieceDrills,
  buildWhatChangedDrills,
  createEmptyVisionLabStats,
  extractPersonalVisionCandidates,
  fetchCoordinateSprintTargets,
  generateLocalCoordinateSprint,
  loadVisionLabStats,
  recordCoordinateSprintResult,
  recordSweepResult,
  recordVisualizationResult,
  recordWhatChangedResult,
  type CoordinateTarget,
  type LoosePieceSweepDrill,
  type VisionLabStats,
} from "@/lib/chess/visionLab";

type VisionMode = "sweep" | "what-changed" | "cover-move" | "coordinate-sprint";

const FILES_WHITE = ["a", "b", "c", "d", "e", "f", "g", "h"];
const RANKS_WHITE = ["8", "7", "6", "5", "4", "3", "2", "1"];

function getOrderedSquares(orientation: "white" | "black"): Key[] {
  const ranks = orientation === "white" ? RANKS_WHITE : [...RANKS_WHITE].reverse();
  const files = orientation === "white" ? FILES_WHITE : [...FILES_WHITE].reverse();
  const out: Key[] = [];
  for (const r of ranks) {
    for (const f of files) {
      out.push(`${f}${r}` as Key);
    }
  }
  return out;
}

const EMPTY_DESTS = new Map<Key, Key[]>();
const START_BOARD_FEN = new Chess().fen();

export default function VisionLabPage() {
  const isClient = useIsClient();
  const [theme] = useBoardTheme();
  const [mode, setMode] = useState<VisionMode>("sweep");
  const [statsOverride, setStatsOverride] = useState<VisionLabStats | null>(null);

  // Drill data (personal games/studies prioritized via Vision API; starter drills only when empty)
  const starterSweeps = useMemo(() => buildLoosePieceSweepDrills(), []);
  const wcDrills = useMemo(() => buildWhatChangedDrills(), []);
  const coverDrills = useMemo(() => buildCoverAndMoveDrills(), []);
  const [personalSweeps, setPersonalSweeps] = useState<LoosePieceSweepDrill[]>([]);
  const [personalSweepLoading, setPersonalSweepLoading] = useState(false);
  const [hasPersonalSources, setHasPersonalSources] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Mode 1: Loose-Piece & Ray Sweep state
  const [sweepIdx, setSweepIdx] = useState(0);
  const [foundLoose, setFoundLoose] = useState<string[]>([]);
  const [wrongFlashSq, setWrongFlashSq] = useState<string | null>(null);
  const [sweepWrongClicks, setSweepWrongClicks] = useState(0);
  const [raysRevealed, setRaysRevealed] = useState(false);
  const [sweepRecorded, setSweepRecorded] = useState(false);

  // Mode 2: "What Changed?" CCT Gate state
  const [wcIdx, setWcIdx] = useState(0);
  const [wcFlashPrev, setWcFlashPrev] = useState(false);
  const [wcSelected, setWcSelected] = useState<string | null>(null);
  const [wcFeedback, setWcFeedback] = useState<{ correct: boolean; text: string } | null>(null);

  // Mode 3: Cover-and-Move Visualization state
  const [covIdx, setCovIdx] = useState(0);
  const [covPhase, setCovPhase] = useState<"study" | "covered" | "revealed">("study");
  const [covCountdown, setCovCountdown] = useState(4);
  const [covSelected, setCovSelected] = useState<string | null>(null);
  const [covFeedback, setCovFeedback] = useState<{ correct: boolean; text: string } | null>(null);

  // Mode 4: 30s Coordinate Sprint state
  const [sprintTargets, setSprintTargets] = useState<CoordinateTarget[]>([]);
  const [sprintSource, setSprintSource] = useState<"backend" | "local">("local");
  const [sprintIdx, setSprintIdx] = useState(0);
  const [sprintActive, setSprintActive] = useState(false);
  const [sprintDone, setSprintDone] = useState(false);
  const [sprintTimeLeftMs, setSprintTimeLeftMs] = useState(30_000);
  const [sprintScore, setSprintScore] = useState(0);
  const [sprintAttempts, setSprintAttempts] = useState(0);
  const [sprintFlash, setSprintFlash] = useState<{ sq: string; ok: boolean } | null>(null);
  const [hideCoords, setHideCoords] = useState(false);
  const [sprintOrientation, setSprintOrientation] = useState<"white" | "black">("white");
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sprintEndedRef = useRef(false);

  useEffect(() => {
    const onUpdate = () => setStatsOverride(loadVisionLabStats());
    const onDataUpdate = () => setRefreshTick((t) => t + 1);
    window.addEventListener(VISION_LAB_EVENT, onUpdate);
    window.addEventListener(SYNC_EVENT, onDataUpdate);
    window.addEventListener(MISTAKES_EVENT, onDataUpdate);
    window.addEventListener("storage", onDataUpdate);
    return () => {
      window.removeEventListener(VISION_LAB_EVENT, onUpdate);
      window.removeEventListener(SYNC_EVENT, onDataUpdate);
      window.removeEventListener(MISTAKES_EVENT, onDataUpdate);
      window.removeEventListener("storage", onDataUpdate);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      if (wcTimerRef.current) clearTimeout(wcTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isClient) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      const syncData = loadCachedLichessSync();
      const studies = loadStoredStudies();
      const mistakes = getMistakeQueue();
      const syncedGames = syncData?.recent_games ?? [];
      if (!cancelled) {
        setHasPersonalSources(
          syncedGames.length > 0 || studies.length > 0 || mistakes.length > 0,
        );
      }
      const candidates = extractPersonalVisionCandidates({
        syncedGames,
        studies,
        mistakes: mistakes.map((m) => {
          const fullMove = Number.parseInt(m.fen.split(" ")[5] ?? "1", 10);
          return {
            id: m.id,
            title: m.opening && m.opening !== "—" ? `${m.opening} (${m.sourceGame})` : m.sourceGame,
            sourceType: m.sourceType === "study" ? "study" : "game",
            sideToMove: m.sideToMove,
            fen: m.fen,
            moveNumber: Number.isFinite(fullMove) && fullMove > 0 ? fullMove : undefined,
            tacticalMotif: m.tacticalMotif,
          };
        }),
        maxItems: 8,
      });
      if (candidates.length === 0) {
        if (!cancelled) {
          setPersonalSweeps([]);
          setPersonalSweepLoading(false);
        }
        return;
      }
      setPersonalSweepLoading(true);
      const drills = await buildPersonalLoosePieceDrills(candidates);
      if (!cancelled) {
        setPersonalSweeps(drills);
        setPersonalSweepLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isClient, refreshTick]);

  const stats = useMemo<VisionLabStats>(() => {
    if (statsOverride) return statsOverride;
    if (!isClient) return createEmptyVisionLabStats();
    return loadVisionLabStats();
  }, [isClient, statsOverride]);

  const sweepDrills = personalSweeps.length > 0 ? personalSweeps : starterSweeps;
  const activeSweep = sweepDrills[sweepIdx % sweepDrills.length] ?? sweepDrills[0];
  const activeWc = wcDrills[wcIdx] ?? wcDrills[0];
  const activeCov = coverDrills[covIdx] ?? coverDrills[0];

  const finishSprint = useCallback(
    (finalScore: number, finalAttempts: number) => {
      if (sprintEndedRef.current) return;
      sprintEndedRef.current = true;
      setSprintActive(false);
      setSprintDone(true);
      setSprintTimeLeftMs(0);
      setStatsOverride(recordCoordinateSprintResult(finalScore, finalAttempts, stats));
    },
    [stats],
  );

  // Strict 30s countdown timer for Coordinate Sprint
  useEffect(() => {
    if (!sprintActive) return;
    const interval = setInterval(() => {
      setSprintTimeLeftMs((prev) => {
        if (prev <= 100) {
          clearInterval(interval);
          return 0;
        }
        return prev - 100;
      });
    }, 100);
    return () => clearInterval(interval);
  }, [sprintActive]);

  useEffect(() => {
    if (sprintActive && sprintTimeLeftMs <= 0) {
      queueMicrotask(() => finishSprint(sprintScore, sprintAttempts));
    }
  }, [finishSprint, sprintActive, sprintAttempts, sprintScore, sprintTimeLeftMs]);

  // 4-second study countdown for Cover-and-Move Visualization
  useEffect(() => {
    if (mode !== "cover-move" || covPhase !== "study") return;
    const timer = setInterval(() => {
      setCovCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setCovPhase("covered");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [mode, covPhase, covIdx]);

  const resetSweep = (nextIdx: number) => {
    setSweepIdx(nextIdx);
    setFoundLoose([]);
    setWrongFlashSq(null);
    setSweepWrongClicks(0);
    setRaysRevealed(false);
    setSweepRecorded(false);
  };

  const sweepSolved =
    activeSweep.looseSquares.length > 0 &&
    foundLoose.length >= activeSweep.looseSquares.length;

  const handleSweepClick = (sq: Key) => {
    if (sweepSolved) return;
    if (activeSweep.looseSquares.includes(sq as typeof activeSweep.looseSquares[number])) {
      if (!foundLoose.includes(sq)) {
        const nextFound = [...foundLoose, sq];
        setFoundLoose(nextFound);
        if (nextFound.length >= activeSweep.looseSquares.length) {
          setRaysRevealed(true);
          if (!sweepRecorded) {
            setSweepRecorded(true);
            setStatsOverride(
              recordSweepResult(
                activeSweep.looseSquares.length,
                activeSweep.looseSquares.length + sweepWrongClicks,
                stats,
              ),
            );
          }
        }
      }
      return;
    }
    setSweepWrongClicks((n) => n + 1);
    setWrongFlashSq(sq);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setWrongFlashSq(null), 450);
  };

  const handleRevealRays = () => {
    // Strictly an optional visual hint: never auto-solves or disables clicking remaining squares
    setRaysRevealed((v) => !v);
  };

  const handleWcFlash = () => {
    setWcFlashPrev(true);
    if (wcTimerRef.current) clearTimeout(wcTimerRef.current);
    wcTimerRef.current = setTimeout(() => setWcFlashPrev(false), 750);
  };

  const handleWcChoose = (optId: string) => {
    if (wcFeedback?.correct) return;
    setWcSelected(optId);
    const opt = activeWc.options.find((o) => o.id === optId);
    const correct = optId === activeWc.correctOptionId;
    setWcFeedback({
      correct,
      text: opt?.feedback ?? "",
    });
    if (correct) {
      setStatsOverride(recordWhatChangedResult(true, stats));
    } else if (!wcSelected) {
      setStatsOverride(recordWhatChangedResult(false, stats));
    }
  };

  const resetWc = (nextIdx: number) => {
    setWcIdx(nextIdx);
    setWcFlashPrev(false);
    setWcSelected(null);
    setWcFeedback(null);
  };

  const handleCovChoose = (optId: string) => {
    if (covPhase === "revealed") return;
    setCovSelected(optId);
    const opt = activeCov.options.find((o) => o.id === optId);
    const correct = optId === activeCov.correctOptionId;
    setCovFeedback({ correct, text: opt?.feedback ?? "" });
    setCovPhase("revealed");
    setStatsOverride(recordVisualizationResult(correct, stats));
  };

  const resetCov = (nextIdx: number) => {
    setCovIdx(nextIdx);
    setCovPhase("study");
    setCovCountdown(4);
    setCovSelected(null);
    setCovFeedback(null);
  };

  const startCoordinateSprint = async () => {
    sprintEndedRef.current = false;
    setSprintDone(false);
    setSprintScore(0);
    setSprintAttempts(0);
    setSprintIdx(0);
    setSprintFlash(null);
    setSprintTimeLeftMs(30_000);
    const loaded = await fetchCoordinateSprintTargets(40);
    setSprintTargets(loaded.targets.length > 0 ? loaded.targets : generateLocalCoordinateSprint(40));
    setSprintSource(loaded.source);
    setSprintActive(true);
  };

  const currentSprintTarget = sprintTargets[sprintIdx % Math.max(sprintTargets.length, 1)];

  const handleSprintSquareClick = (sq: Key) => {
    if (!sprintActive || !currentSprintTarget) return;
    const isHit = sq === currentSprintTarget.square;
    const nextAttempts = sprintAttempts + 1;
    const nextScore = sprintScore + (isHit ? 1 : 0);
    setSprintAttempts(nextAttempts);
    if (isHit) {
      setSprintScore(nextScore);
      setSprintIdx((i) => i + 1);
    }
    setSprintFlash({ sq, ok: isHit });
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setSprintFlash(null), 260);
  };

  // Derive active board props for ChessgroundBoard
  const coverRevealedFen = useMemo(() => {
    if (mode !== "cover-move" || covPhase !== "revealed") return activeCov.fen;
    const chess = new Chess(activeCov.fen);
    try {
      chess.move(activeCov.revealMoveSan);
      return chess.fen();
    } catch {
      return activeCov.fen;
    }
  }, [activeCov, covPhase, mode]);

  const boardOrientation: "white" | "black" =
    mode === "sweep"
      ? activeSweep.orientation
      : mode === "what-changed"
        ? activeWc.orientation
        : mode === "cover-move"
          ? activeCov.orientation
          : sprintOrientation;

  const boardFen =
    mode === "sweep"
      ? activeSweep.fen
      : mode === "what-changed"
        ? wcFlashPrev
          ? activeWc.prevFen
          : activeWc.afterFen
        : mode === "cover-move"
          ? coverRevealedFen
          : START_BOARD_FEN;

  const boardLastMove: [Key, Key] | undefined =
    mode === "what-changed" && !wcFlashPrev ? activeWc.lastMove : undefined;

  const autoShapes = useMemo<DrawShape[]>(() => {
    if (mode === "sweep") {
      const shapes: DrawShape[] = foundLoose.map((sq) => ({
        orig: sq as Key,
        brush: "green",
      }));
      if (raysRevealed) {
        shapes.push(
          ...activeSweep.batteryRays.map((r) => ({
            orig: r.orig as Key,
            dest: r.dest as Key,
            brush: r.brush,
          })),
        );
      }
      return shapes;
    }
    if (mode === "what-changed" && !wcFlashPrev) {
      return [
        {
          orig: activeWc.lastMove[0] as Key,
          dest: activeWc.lastMove[1] as Key,
          brush: "red",
        },
      ];
    }
    return [];
  }, [activeSweep, activeWc, foundLoose, mode, raysRevealed, wcFlashPrev]);

  const orderedSquares = useMemo(
    () => getOrderedSquares(boardOrientation),
    [boardOrientation],
  );

  const sweepAccuracy =
    stats.sweepTotalSquares > 0
      ? Math.round((stats.sweepCorrectSquares / stats.sweepTotalSquares) * 100)
      : 0;
  const wcAccuracy =
    stats.whatChangedAttempts > 0
      ? Math.round((stats.whatChangedPassed / stats.whatChangedAttempts) * 100)
      : 0;
  const sprintAccuracy =
    sprintAttempts > 0 ? Math.round((sprintScore / sprintAttempts) * 100) : 0;

  return (
    <AppShell
      section="learn"
      breadcrumb="Learn"
      breadcrumbSegments={[
        { label: "Learn", href: "/learn" },
        { label: "Board-Vision Lab" },
      ]}
    >
      <div className="space-y-2 px-2 py-1.5 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-4 lg:px-6">
        {/* Top Mode Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Board-Vision Lab modes">
            {(
              [
                { id: "sweep", label: "Loose-Piece & Ray Sweep" },
                { id: "what-changed", label: '"What Changed?" CCT' },
                { id: "cover-move", label: "Cover-and-Move" },
                { id: "coordinate-sprint", label: "30s Coordinate Sprint" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={mode === item.id}
                data-testid={`vision-mode-${item.id}`}
                onClick={() => {
                  setSprintActive(false);
                  setMode(item.id);
                }}
                className={`whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs font-bold transition-colors ${
                  mode === item.id
                    ? "bg-[#F59E0B] text-[#0F172A]"
                    : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <Link
            href="/learn"
            className="inline-flex shrink-0 items-center whitespace-nowrap rounded-xl border border-[#334155] bg-[#0F172A] px-2.5 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
          >
            ← Learn &amp; Labs
          </Link>
        </div>

        {/* Main 2-Column Workspace */}
        <div className="grid min-w-0 items-start gap-3 lg:h-[calc(100dvh-170px)] lg:grid-cols-[minmax(0,1fr)_350px] lg:items-stretch lg:overflow-hidden">
          {/* Board Column */}
          <section className="flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-1.5 sm:p-2.5">
            <BoardContainer
              asTrack
              chromeOffset="13.5rem"
              className="mb-1.5 flex shrink-0 items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#F8FAFC]">
                  {mode === "sweep"
                    ? activeSweep.title
                    : mode === "what-changed"
                      ? activeWc.title
                      : mode === "cover-move"
                        ? activeCov.title
                        : "30s Coordinate Sprint"}
                </p>
                <p className="truncate text-[11px] text-[#94A3B8]">
                  {mode === "sweep"
                    ? `Found ${foundLoose.length} / ${activeSweep.looseSquares.length} loose pieces`
                    : mode === "what-changed"
                      ? `Opponent played ${activeWc.lastMoveSan}`
                      : mode === "cover-move"
                        ? covPhase === "study"
                          ? `Memorizing… board hides in ${covCountdown}s`
                          : covPhase === "covered"
                            ? "Board covered — answer from memory"
                            : `Revealed: ${activeCov.revealMoveSan}`
                        : sprintActive
                          ? `Click target square · ${sprintSource === "backend" ? "python-chess bitboard" : "offline bitboard"}`
                          : "Test board coordinate reflexes in 30 seconds"}
                </p>
              </div>

              {mode === "coordinate-sprint" ? (
                <span className="shrink-0 rounded-full border border-[#F59E0B]/40 bg-[#0F172A] px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-[#FBBF24]">
                  {(sprintTimeLeftMs / 1000).toFixed(1)}s
                </span>
              ) : (
                <span className="shrink-0 rounded-full border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#CBD5E1]">
                  {boardOrientation} view
                </span>
              )}
            </BoardContainer>

            <BoardStage breakpoint="lg">
              <BoardContainer
                chromeOffset="13.5rem"
                fitBreakpoint="lg"
                testId="vision-board-wrap"
                className={`relative ${
                  mode === "coordinate-sprint" && hideCoords
                    ? "[&_coords]:opacity-0"
                    : ""
                }`}
              >
                <ChessgroundBoard
                  fen={boardFen}
                  orientation={boardOrientation}
                  turnColor="white"
                  dests={EMPTY_DESTS}
                  lastMove={boardLastMove}
                  inCheck={false}
                  theme={theme}
                  autoShapes={autoShapes}
                  viewOnly={false}
                  selectableEnabled={true}
                  onSelectSquare={
                    mode === "sweep"
                      ? handleSweepClick
                      : mode === "coordinate-sprint"
                        ? handleSprintSquareClick
                        : undefined
                  }
                  onMove={() => undefined}
                />

                {/* Non-blocking highlight overlay — clicks go directly to Chessground */}
                {(mode === "sweep" || mode === "coordinate-sprint") && (
                  <div
                    role="grid"
                    className="pointer-events-none absolute inset-[6px] z-10 grid grid-cols-8 grid-rows-8"
                    aria-label="Square selection highlights"
                  >
                    {orderedSquares.map((sq) => {
                      const isFound = mode === "sweep" && foundLoose.includes(sq);
                      const isWrongSweep = mode === "sweep" && wrongFlashSq === sq;
                      const isHintedLoose =
                        mode === "sweep" &&
                        raysRevealed &&
                        activeSweep.looseSquares.includes(
                          sq as typeof activeSweep.looseSquares[number],
                        ) &&
                        !foundLoose.includes(sq);
                      const isSprintHit =
                        mode === "coordinate-sprint" &&
                        sprintFlash?.sq === sq &&
                        sprintFlash.ok;
                      const isSprintMiss =
                        mode === "coordinate-sprint" &&
                        sprintFlash?.sq === sq &&
                        !sprintFlash.ok;

                      return (
                        <div
                          key={sq}
                          data-square={sq}
                          className={`h-full w-full transition-colors ${
                            isFound || isSprintHit
                              ? "bg-emerald-400/35 ring-2 ring-inset ring-emerald-400"
                              : isHintedLoose
                                ? "bg-amber-400/25 ring-2 ring-inset ring-amber-400"
                                : isWrongSweep || isSprintMiss
                                  ? "bg-rose-500/40 ring-2 ring-inset ring-rose-400"
                                  : ""
                          }`}
                        />
                      );
                    })}
                  </div>
                )}

                {/* Target Square Banner Overlay during Coordinate Sprint */}
                {mode === "coordinate-sprint" && sprintActive && currentSprintTarget && (
                  <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    <span
                      data-testid="sprint-target-square"
                      className="rounded-2xl border border-[#F59E0B]/60 bg-[#0F172A]/82 px-5 py-2 font-mono text-4xl font-black tracking-wider text-[#FBBF24] shadow-xl backdrop-blur-xs"
                    >
                      {currentSprintTarget.square}
                    </span>
                  </div>
                )}

                {/* Cover-and-Move Veil */}
                {mode === "cover-move" && covPhase === "covered" && (
                  <div
                    data-testid="cover-move-veil"
                    className="absolute inset-[6px] z-20 flex flex-col items-center justify-center rounded-lg bg-[#0F172A]/95 p-6 text-center backdrop-blur-sm"
                  >
                    <span className="rounded-full bg-[#F59E0B]/20 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                      Board Covered
                    </span>
                    <p className="mt-3 max-w-xs text-sm font-semibold text-[#F8FAFC]">
                      Visualize the position from memory and answer the question on the right.
                    </p>
                  </div>
                )}
              </BoardContainer>
            </BoardStage>

            <BoardContainer
              asTrack
              chromeOffset="13.5rem"
              className="relative z-20 mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2"
            >
              {mode === "sweep" && (
                <>
                  <button
                    type="button"
                    data-testid="vision-reveal-rays-btn"
                    aria-pressed={raysRevealed}
                    onClick={handleRevealRays}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                  >
                    {raysRevealed ? "Hide Battery Rays" : "Reveal Battery Rays"}
                  </button>
                  <button
                    type="button"
                    onClick={() => resetSweep((sweepIdx + 1) % sweepDrills.length)}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#475569]"
                  >
                    Next Position →
                  </button>
                </>
              )}
              {mode === "what-changed" && (
                <>
                  <button
                    type="button"
                    onClick={handleWcFlash}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                  >
                    Flash Before / After
                  </button>
                  <button
                    type="button"
                    onClick={() => resetWc((wcIdx + 1) % wcDrills.length)}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#475569]"
                  >
                    Next CCT Quiz →
                  </button>
                </>
              )}
              {mode === "cover-move" && (
                <>
                  <button
                    type="button"
                    onClick={() => setCovPhase("covered")}
                    disabled={covPhase !== "study"}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24] disabled:opacity-45"
                  >
                    Cover Board Now
                  </button>
                  <button
                    type="button"
                    onClick={() => resetCov((covIdx + 1) % coverDrills.length)}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#475569]"
                  >
                    Next Visualization →
                  </button>
                </>
              )}
              {mode === "coordinate-sprint" && (
                <>
                  <button
                    type="button"
                    onClick={() => setHideCoords((v) => !v)}
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                  >
                    {hideCoords ? "Show Coordinates" : "Hide Coordinates"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSprintOrientation((o) => (o === "white" ? "black" : "white"))
                    }
                    className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#475569]"
                  >
                    Flip Board
                  </button>
                </>
              )}
            </BoardContainer>
          </section>

          {/* Right Control & Stats Rail */}
          <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto">
            {/* Active Mode Card */}
            <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-3.5">
              {mode === "sweep" && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                      Loose-Piece &amp; Ray Sweep
                    </h2>
                    <span className="font-mono text-[10px] font-semibold text-[#94A3B8]">
                      Position {(sweepIdx % sweepDrills.length) + 1} / {sweepDrills.length}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="vision-sweep-source-badge"
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                        activeSweep.sourceLabel === "Your Game" || activeSweep.sourceLabel === "Your Study"
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24]"
                      }`}
                    >
                      {activeSweep.sourceLabel ?? "Starter Drill"}
                    </span>
                    <span className="inline-flex items-center rounded-full border border-[#334155] bg-[#0F172A] px-2 py-0.5 text-[10px] font-semibold text-[#94A3B8]">
                      {activeSweep.analyzerSource === "backend"
                        ? "Backend Bitboard API"
                        : "Local Bitboard"}
                    </span>
                    {personalSweepLoading && (
                      <span className="text-[10px] text-[#94A3B8]">Scanning your games…</span>
                    )}
                  </div>
                  {activeSweep.sourceMeta && (
                    <p className="text-[11px] font-medium text-[#94A3B8]">
                      {activeSweep.sourceMeta}
                    </p>
                  )}
                  <p className="text-xs leading-relaxed text-[#E2E8F0]">
                    {activeSweep.prompt}
                  </p>
                  <div className="flex items-center justify-between rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs tabular-nums">
                    <span className="text-[#94A3B8]">Loose pieces found</span>
                    <span className="font-mono font-bold text-[#FBBF24]">
                      {foundLoose.length} / {activeSweep.looseSquares.length}
                    </span>
                  </div>
                  {personalSweeps.length === 0 && !personalSweepLoading && (
                    <div
                      data-testid="vision-no-qualifying-msg"
                      className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-[11px] leading-relaxed text-[#CBD5E1]"
                    >
                      {hasPersonalSources
                        ? "No qualifying middlegame positions yet (requires ply > 6, 3+ developed pieces, and real hanging pieces or battery rays). Showing tactical starter drills instead."
                        : "Showing tactical starter drills because no synced games or studies were found."}{" "}
                      <Link href="/settings?tab=accounts" className="font-semibold text-[#FBBF24] hover:underline">
                        Sync games
                      </Link>{" "}
                      or{" "}
                      <Link href="/studies" className="font-semibold text-[#FBBF24] hover:underline">
                        import a study
                      </Link>{" "}
                      to train from your own positions.
                    </div>
                  )}
                  {raysRevealed && (
                    <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs leading-relaxed text-emerald-200">
                      <p className="font-bold text-emerald-300">
                        {sweepSolved
                          ? "All Loose Pieces Found · Battery Rays"
                          : "Hint: Battery Rays Shown (Keep Clicking)"}
                      </p>
                      <p className="mt-1">{activeSweep.explanation}</p>
                      {activeSweep.batteryRays.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 text-[11px] text-emerald-100">
                          {activeSweep.batteryRays.map((r) => (
                            <li key={`${r.orig}-${r.dest}`}>• {r.label}</li>
                          ))}
                        </ul>
                      )}
                      {activeSweep.openedLines && activeSweep.openedLines.length > 0 && (
                        <div className="mt-2 border-t border-emerald-500/25 pt-1.5">
                          <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                            Opened Lines
                          </p>
                          <ul className="mt-0.5 space-y-0.5 text-[11px] text-emerald-100">
                            {activeSweep.openedLines.map((line) => (
                              <li key={line}>• {line}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => resetSweep((sweepIdx + 1) % sweepDrills.length)}
                    className="w-full rounded-xl bg-[#F59E0B] px-3 py-2 text-xs font-bold uppercase tracking-wide text-[#0F172A] hover:bg-[#D97706]"
                  >
                    Next Sweep Position →
                  </button>
                </div>
              )}

              {mode === "what-changed" && (
                <div className="space-y-2.5">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                    &quot;What Changed?&quot; CCT Gate
                  </h2>
                  <p className="text-xs font-semibold leading-relaxed text-[#F8FAFC]">
                    {activeWc.prompt}
                  </p>
                  <div className="space-y-2">
                    {activeWc.options.map((opt) => {
                      const picked = wcSelected === opt.id;
                      const isCorrect = opt.id === activeWc.correctOptionId;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleWcChoose(opt.id)}
                          className={`w-full rounded-xl border px-3 py-2 text-left text-xs leading-relaxed transition-colors ${
                            picked
                              ? isCorrect
                                ? "border-emerald-400 bg-emerald-500/15 text-[#F8FAFC]"
                                : "border-rose-400 bg-rose-500/15 text-[#F8FAFC]"
                              : "border-[#334155] bg-[#0F172A] text-[#E2E8F0] hover:border-[#F59E0B]/60"
                          }`}
                        >
                          <span className="mr-1.5 font-mono font-bold uppercase text-[#FBBF24]">
                            {opt.id}.
                          </span>
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {wcFeedback && (
                    <div
                      className={`rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                        wcFeedback.correct
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                      }`}
                    >
                      {wcFeedback.text}
                    </div>
                  )}
                </div>
              )}

              {mode === "cover-move" && (
                <div className="space-y-2.5">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                    Cover-and-Move Visualization
                  </h2>
                  <p className="text-[11px] text-[#94A3B8]">
                    {activeCov.studyPrompt}
                  </p>
                  <p className="text-xs font-semibold leading-relaxed text-[#F8FAFC]">
                    {activeCov.question}
                  </p>
                  <div className="space-y-2">
                    {activeCov.options.map((opt) => {
                      const picked = covSelected === opt.id;
                      const isCorrect = opt.id === activeCov.correctOptionId;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleCovChoose(opt.id)}
                          className={`w-full rounded-xl border px-3 py-2 text-left text-xs leading-relaxed transition-colors ${
                            picked
                              ? isCorrect
                                ? "border-emerald-400 bg-emerald-500/15 text-[#F8FAFC]"
                                : "border-rose-400 bg-rose-500/15 text-[#F8FAFC]"
                              : "border-[#334155] bg-[#0F172A] text-[#E2E8F0] hover:border-[#F59E0B]/60"
                          }`}
                        >
                          <span className="mr-1.5 font-mono font-bold uppercase text-[#FBBF24]">
                            {opt.id}.
                          </span>
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {covFeedback && (
                    <div
                      className={`rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                        covFeedback.correct
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                      }`}
                    >
                      {covFeedback.text}
                    </div>
                  )}
                </div>
              )}

              {mode === "coordinate-sprint" && (
                <div className="space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                    30s Coordinate Sprint
                  </h2>
                  <p className="text-xs leading-relaxed text-[#CBD5E1]">
                    Click each target square as fast as possible before the 30-second clock expires.
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div className="rounded-xl border border-[#334155] bg-[#0F172A] p-2.5">
                      <p className="text-[10px] font-bold uppercase text-[#94A3B8]">
                        Score
                      </p>
                      <p
                        data-testid="sprint-score"
                        className="mt-0.5 font-mono text-2xl font-black tabular-nums text-[#FBBF24]"
                      >
                        {sprintScore}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#334155] bg-[#0F172A] p-2.5">
                      <p className="text-[10px] font-bold uppercase text-[#94A3B8]">
                        Accuracy
                      </p>
                      <p className="mt-0.5 font-mono text-2xl font-black tabular-nums text-[#F8FAFC]">
                        {sprintAccuracy}%
                      </p>
                    </div>
                  </div>
                  {sprintDone && (
                    <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                      Sprint finished! Score: <strong className="font-mono">{sprintScore}</strong> ({sprintAccuracy}% accuracy).
                    </div>
                  )}
                  {!sprintActive ? (
                    <button
                      type="button"
                      data-testid="start-sprint-btn"
                      onClick={() => void startCoordinateSprint()}
                      className="w-full rounded-xl bg-[#F59E0B] px-3 py-2 text-xs font-bold uppercase tracking-wide text-[#0F172A] hover:bg-[#D97706]"
                    >
                      {sprintDone ? "Run Another 30s Sprint" : "Start 30s Coordinate Sprint"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => finishSprint(sprintScore, sprintAttempts)}
                      className="w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs font-bold uppercase tracking-wide text-[#CBD5E1] hover:border-rose-500/60 hover:text-rose-300"
                    >
                      Finish Sprint Now
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Persistent Vision Lab Stats Card */}
            <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-3.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Your Vision Lab Record
              </h3>
              <dl className="mt-2 space-y-1.5 text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <dt className="text-[#CBD5E1]">Best 30s Sprint</dt>
                  <dd className="font-mono font-bold text-[#FBBF24]">
                    {stats.bestSprintScore}
                    {stats.bestSprintScore > 0 ? ` (${stats.bestSprintAccuracyPct}%)` : ""}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#CBD5E1]">Sweeps Cleared</dt>
                  <dd className="font-mono font-bold text-[#F8FAFC]">
                    {stats.sweepsCompleted}
                    {stats.sweepTotalSquares > 0 ? ` · ${sweepAccuracy}%` : ""}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#CBD5E1]">CCT Quiz Accuracy</dt>
                  <dd className="font-mono font-bold text-[#F8FAFC]">
                    {stats.whatChangedAttempts > 0
                      ? `${stats.whatChangedPassed}/${stats.whatChangedAttempts} (${wcAccuracy}%)`
                      : "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#CBD5E1]">Visualization Drills</dt>
                  <dd className="font-mono font-bold text-[#F8FAFC]">
                    {stats.visualizationPassed}/{stats.visualizationAttempts}
                  </dd>
                </div>
              </dl>
            </div>
          </aside>
        </div>
      </div>
    </AppShell>
  );
}
