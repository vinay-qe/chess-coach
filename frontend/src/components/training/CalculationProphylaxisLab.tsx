"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Chess } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { formatEvalLabel } from "@/components/board/EvalBar";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import { useIsClient } from "@/lib/clientHydration";
import { extractCalculationPositions } from "@/lib/chess/calculationLab";
import {
  EVAL_SYMBOL_OPTIONS,
  estimatePositionCp,
  extractQuietCandidateMoves,
  gradeEvalSymbolGuess,
  isQuietEvalRecommendedForRating,
  type EvalSymbol,
} from "@/lib/chess/quietEvalDrill";
import { adaptCoachState } from "@/lib/training/adaptiveCoach";
import { loadStoredStudies } from "@/lib/chess/studies";
import {
  StockfishWorkerEngine,
  uciPvToSan,
  type StockfishEvalResult,
} from "@/lib/chess/stockfishWorker";
import {
  MISTAKES_EVENT,
  SYNC_EVENT,
  getMistakeQueue,
  loadCachedLichessSync,
  setStudioHandoff,
} from "@/lib/training/hub";

function computeLegalDests(fen: string): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  const chess = new Chess(fen);
  for (const m of chess.moves({ verbose: true })) {
    const from = m.from as Key;
    const to = m.to as Key;
    const list = dests.get(from) ?? [];
    list.push(to);
    dests.set(from, list);
  }
  return dests;
}

function uciToSanSafe(fen: string, uci?: string): string | null {
  if (!uci || uci.length < 4) return null;
  try {
    const chess = new Chess(fen);
    const moved = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.slice(4, 5) || undefined,
    });
    return moved?.san ?? null;
  } catch {
    return null;
  }
}

interface CalculationProphylaxisLabProps {
  onSwitchToEndgame?: () => void;
  initialQuietMode?: boolean;
  estimatedRating?: number | null;
}

export function CalculationProphylaxisLab({
  onSwitchToEndgame,
  initialQuietMode = false,
  estimatedRating = null,
}: CalculationProphylaxisLabProps) {
  const router = useRouter();
  const isClient = useIsClient();
  const [theme] = useBoardTheme();
  const [dataTick, setDataTick] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [threatsRevealed, setThreatsRevealed] = useState(false);
  const [quietOnly, setQuietOnly] = useState(initialQuietMode);
  const [evalGuess, setEvalGuess] = useState<EvalSymbol | null>(null);
  const [playedResult, setPlayedResult] = useState<{
    uci: string;
    san: string;
    afterFen: string;
    verdict: "match" | "alt" | "open";
    message: string;
  } | null>(null);
  const [syncToken, setSyncToken] = useState(0);
  const [engineBusy, setEngineBusy] = useState(false);
  const [engineResult, setEngineResult] = useState<StockfishEvalResult | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const engineRef = useRef<StockfishWorkerEngine | null>(null);

  useEffect(() => {
    const onRefresh = () => setDataTick((t) => t + 1);
    window.addEventListener(SYNC_EVENT, onRefresh);
    window.addEventListener(MISTAKES_EVENT, onRefresh);
    return () => {
      window.removeEventListener(SYNC_EVENT, onRefresh);
      window.removeEventListener(MISTAKES_EVENT, onRefresh);
    };
  }, []);

  useEffect(() => {
    return () => {
      engineRef.current?.terminate();
      engineRef.current = null;
    };
  }, []);

  const positions = useMemo(() => {
    void dataTick;
    if (!isClient) return [];
    const syncData = loadCachedLichessSync();
    const mistakes = getMistakeQueue();
    const studies = loadStoredStudies();
    return extractCalculationPositions({
      mistakes,
      studies,
      syncedGames: syncData?.recent_games ?? [],
      maxItems: 12,
    });
  }, [dataTick, isClient]);

  const safeIdx =
    positions.length > 0 ? Math.min(selectedIdx, positions.length - 1) : 0;
  const activePos = positions[safeIdx] ?? null;

  const selectPosition = useCallback((idx: number) => {
    setSelectedIdx(idx);
    setThreatsRevealed(false);
    setEvalGuess(null);
    setPlayedResult(null);
    setEngineResult(null);
    setEngineError(null);
    setSyncToken((n) => n + 1);
  }, []);

  const resetPosition = useCallback(() => {
    setEvalGuess(null);
    setPlayedResult(null);
    setEngineResult(null);
    setEngineError(null);
    setSyncToken((n) => n + 1);
  }, []);

  const runStockfishVerify = useCallback(async () => {
    if (!activePos || engineBusy) return;
    setEngineBusy(true);
    setEngineError(null);
    try {
      if (!engineRef.current) {
        engineRef.current = new StockfishWorkerEngine({ topLines: 2 });
      }
      const res = await engineRef.current.evaluateOnce(activePos.fen, 12);
      setEngineResult(res);
    } catch {
      setEngineError(
        "Stockfish 19 WASM could not analyze this position right now. Try opening it in Analysis Studio.",
      );
    } finally {
      setEngineBusy(false);
    }
  }, [activePos, engineBusy]);

  const handleOpenInStudio = useCallback(() => {
    if (!activePos) return;
    const pgn = activePos.studyPgn?.trim() || `[SetUp "1"]\n[FEN "${activePos.fen}"]\n\n*`;
    setStudioHandoff({
      pgn,
      title: activePos.title,
      eco: undefined,
      openingName: activePos.opening,
      orientation: activePos.orientation,
      source: activePos.sourceType === "study" ? "study" : "lichess",
    });
    router.push("/studio");
  }, [activePos, router]);

  const boardFen = playedResult?.afterFen ?? activePos?.fen ?? "";
  const chessView = useMemo(() => {
    if (!boardFen) return null;
    try {
      return new Chess(boardFen);
    } catch {
      return null;
    }
  }, [boardFen]);

  const quietAnalysis = useMemo(
    () => (boardFen ? extractQuietCandidateMoves(boardFen) : null),
    [boardFen],
  );

  const dests = useMemo(() => {
    if (!activePos || playedResult || !boardFen) return new Map<Key, Key[]>();
    if (quietOnly && quietAnalysis) {
      return quietAnalysis.quietDests;
    }
    return computeLegalDests(boardFen);
  }, [activePos, boardFen, playedResult, quietAnalysis, quietOnly]);

  const autoShapes = useMemo<DrawShape[]>(() => {
    if (!activePos) return [];
    const shapes: DrawShape[] = [];
    if (engineResult?.bestMoveUci && engineResult.bestMoveUci.length >= 4) {
      shapes.push({
        orig: engineResult.bestMoveUci.slice(0, 2) as Key,
        dest: engineResult.bestMoveUci.slice(2, 4) as Key,
        brush: "green",
      });
    } else if (
      playedResult?.verdict === "alt" &&
      activePos.targetUci &&
      activePos.targetUci.length >= 4
    ) {
      shapes.push({
        orig: activePos.targetUci.slice(0, 2) as Key,
        dest: activePos.targetUci.slice(2, 4) as Key,
        brush: "green",
      });
    } else if (activePos.lastMove && !playedResult) {
      shapes.push({
        orig: activePos.lastMove[0] as Key,
        dest: activePos.lastMove[1] as Key,
        brush: "yellow",
      });
    }
    return shapes;
  }, [activePos, engineResult, playedResult]);

  const handleMove = (orig: Key, dest: Key) => {
    if (!activePos || playedResult) return;
    const chess = new Chess(activePos.fen);
    let moved = null;
    try {
      moved = chess.move({ from: orig, to: dest, promotion: "q" });
    } catch {
      setSyncToken((n) => n + 1);
      return;
    }
    if (!moved) return;

    const uci = `${moved.from}${moved.to}${moved.promotion ?? ""}`;
    if (activePos.targetUci) {
      const isMatch =
        uci === activePos.targetUci ||
        (Boolean(activePos.targetSan) && moved.san === activePos.targetSan);
      setPlayedResult({
        uci,
        san: moved.san,
        afterFen: chess.fen(),
        verdict: isMatch ? "match" : "alt",
        message: isMatch
          ? `Exact match: ${moved.san}. ${activePos.coachNote}`
          : `You played ${moved.san}. Expected ${activePos.targetSan ?? activePos.targetUci}. Verify with Stockfish 19 if you think ${moved.san} is also strong.`,
      });
    } else {
      const compared = activePos.playedSan
        ? moved.san === activePos.playedSan
          ? `Same move as your game (${activePos.playedSan}).`
          : `You tested ${moved.san} (in the game you played ${activePos.playedSan}).`
        : `You tested ${moved.san}.`;
      setPlayedResult({
        uci,
        san: moved.san,
        afterFen: chess.fen(),
        verdict: "open",
        message: `${compared} Verify with Stockfish 19 WASM to compare candidate moves.`,
      });
    }
    setSyncToken((n) => n + 1);
  };

  if (!isClient) {
    return (
      <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-6 text-xs text-[#94A3B8]">
        Loading Calculation &amp; Prophylaxis Lab…
      </div>
    );
  }

  if (!activePos) {
    return (
      <div
        data-testid="calc-lab-empty"
        className="rounded-2xl border border-[#334155] bg-[#1E293B] p-6"
      >
        <div className="max-w-xl space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            1200+ Personalized Lab
          </div>
          <h2 className="text-lg font-extrabold text-[#F8FAFC]">
            Calculation &amp; Prophylaxis Lab
          </h2>
          <p className="text-xs leading-relaxed text-[#CBD5E1]">
            This lab pulls real middlegame and turning-point positions directly from your own synced games, mistake queue, and imported studies—never a generic static puzzle bank.
          </p>
          <p className="text-xs text-[#94A3B8]">
            Connect a Lichess account or import a PGN/study to populate your personal calculation and prophylaxis queue.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <Link
              href="/settings?tab=accounts"
              className="rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
            >
              Link Lichess / Chess.com
            </Link>
            <Link
              href="/studies"
              className="rounded-xl border border-[#475569] bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
            >
              Import Study / PGN
            </Link>
            {onSwitchToEndgame && (
              <button
                type="button"
                onClick={onSwitchToEndgame}
                className="rounded-xl border border-[#334155] bg-[#0F172A]/70 px-3.5 py-2 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/40 hover:text-[#F8FAFC]"
              >
                Practice Endgame Lab →
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const topLine = engineResult?.lines?.[0];
  const topBestSan = engineResult
    ? topLine?.pvSan?.[0] || uciToSanSafe(activePos.fen, engineResult.bestMoveUci)
    : null;
  const topPvSan =
    engineResult && topLine
      ? topLine.pvSan.length > 0
        ? topLine.pvSan.slice(0, 6).join(" ")
        : uciPvToSan(activePos.fen, topLine.pvUci, 6).join(" ")
      : "";

  return (
    <div
      data-testid="calc-lab-root"
      className="grid gap-4 lg:grid-cols-[minmax(320px,500px)_1fr]"
    >
      {/* Left: Interactive Board */}
      <div className="space-y-2.5 rounded-2xl border border-[#334155] bg-[#1E293B] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
              {activePos.sourceType === "mistake"
                ? "Mistake"
                : activePos.sourceType === "study"
                  ? "Study"
                  : "Synced Game"}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                activePos.focus === "prophylaxis"
                  ? "border border-sky-500/35 bg-sky-500/15 text-sky-300"
                  : "border border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
              }`}
            >
              {activePos.focus === "prophylaxis" ? "Prophylaxis" : "Calculation"}
            </span>
          </div>
          <span className="text-[11px] font-semibold text-[#CBD5E1]">
            {chessView?.turn() === "w" ? "White to move" : "Black to move"}
          </span>
        </div>

        <div className="overflow-hidden rounded-xl border border-[#334155]">
          <ChessgroundBoard
            key={activePos.id}
            fen={boardFen}
            orientation={activePos.orientation}
            turnColor={chessView?.turn() === "w" ? "white" : "black"}
            dests={dests}
            lastMove={activePos.lastMove as [Key, Key] | undefined}
            autoShapes={autoShapes}
            theme={theme}
            syncToken={syncToken}
            onMove={handleMove}
            inCheck={chessView?.inCheck() ?? false}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
          <span className="truncate" title={activePos.sourceLabel}>
            {activePos.sourceLabel}
          </span>
          {activePos.gameUrl && (
            <a
              href={activePos.gameUrl}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 font-semibold text-[#FBBF24] hover:underline"
            >
              Source ↗
            </a>
          )}
        </div>
      </div>

      {/* Right: Prophylaxis + Candidate Verification */}
      <div className="flex flex-col gap-3">
        <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold text-[#F8FAFC]">
                {activePos.title}
              </h2>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Position {safeIdx + 1} of {positions.length} · pulled from your own games &amp; studies
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeIdx === 0}
                onClick={() => selectPosition(Math.max(0, safeIdx - 1))}
                className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/50 disabled:opacity-40"
              >
                ← Prev
              </button>
              <button
                type="button"
                disabled={safeIdx + 1 >= positions.length}
                onClick={() =>
                  selectPosition(Math.min(positions.length - 1, safeIdx + 1))
                }
                className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/50 disabled:opacity-40"
              >
                Next →
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {positions.map((pos, idx) => (
              <button
                key={pos.id}
                type="button"
                onClick={() => selectPosition(idx)}
                title={pos.sourceLabel}
                className={`h-7 min-w-7 rounded-lg px-2 text-[11px] font-bold transition-colors ${
                  idx === safeIdx
                    ? "bg-[#F59E0B] text-[#0F172A]"
                    : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/40"
                }`}
              >
                {idx + 1}
              </button>
            ))}
          </div>
        </div>

        {/* Step 1: Prophylaxis Check */}
        <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#F8FAFC]">
              1. Prophylaxis Check — What is your opponent threatening?
            </p>
            <button
              type="button"
              data-testid="calc-reveal-threats-btn"
              onClick={() => setThreatsRevealed((v) => !v)}
              className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20"
            >
              {threatsRevealed ? "Hide Threats" : "Reveal Threats"}
            </button>
          </div>
          {threatsRevealed ? (
            activePos.opponentThreats.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#94A3B8]">
                  If you pass, watch out for:
                </span>
                {activePos.opponentThreats.map((threat) => (
                  <span
                    key={threat}
                    className="rounded-md border border-rose-500/35 bg-rose-500/15 px-2 py-0.5 font-mono text-xs font-bold text-rose-200"
                  >
                    {threat}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#CBD5E1]">
                No immediate forcing checks or big captures—focus on positional prophylaxis (king safety, pawn breaks, and improving your worst piece).
              </p>
            )
          ) : (
            <p className="text-xs text-[#94A3B8]">
              Scan your opponent&apos;s checks, captures, and threats before moving on the board.
            </p>
          )}
        </div>

        {/* Quiet Moves Filter & Eval Symbol Drill (1600+ / 1900+ Focus) */}
        <div
          data-testid="calc-eval-drill"
          className="rounded-2xl border border-[#334155] bg-[#1E293B] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-xs font-bold text-[#F8FAFC]">
                Quiet Moves &amp; Positional Eval
              </p>
              {isQuietEvalRecommendedForRating(estimatedRating) && (
                <span className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24]">
                  Recommended (1600+)
                </span>
              )}
            </div>
            <button
              type="button"
              data-testid="calc-quiet-filter-toggle"
              aria-pressed={quietOnly}
              onClick={() => {
                setQuietOnly((v) => !v);
                setSyncToken((n) => n + 1);
              }}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                quietOnly
                  ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                  : "border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/60"
              }`}
            >
              {quietOnly ? "Quiet Moves Only: ON" : "Filter Quiet Moves"}
            </button>
          </div>

          {quietAnalysis && (
            <p className="text-[11px] text-[#94A3B8]">
              {quietAnalysis.quietMoves.length} quiet (non-check, non-capture) candidate
              {quietAnalysis.quietMoves.length === 1 ? "" : "s"} ·{" "}
              {quietAnalysis.forcingCount} forcing move
              {quietAnalysis.forcingCount === 1 ? "" : "s"} excluded when active.
            </p>
          )}
          {quietOnly && quietAnalysis && quietAnalysis.quietMoves.length > 0 && (
            <div
              data-testid="calc-quiet-candidates"
              className="flex flex-wrap gap-1"
            >
              {quietAnalysis.quietMoves.slice(0, 12).map((mv) => (
                <span
                  key={mv.uci}
                  className="rounded-md border border-[#334155] bg-[#0F172A] px-1.5 py-0.5 font-mono text-[10px] text-[#E2E8F0]"
                >
                  {mv.san}
                </span>
              ))}
              {quietAnalysis.quietMoves.length > 12 && (
                <span className="px-1 py-0.5 font-mono text-[10px] text-[#94A3B8]">
                  +{quietAnalysis.quietMoves.length - 12} more
                </span>
              )}
            </div>
          )}

          {/* Fast Positional Eval Symbol Judgment */}
          <div className="space-y-2 border-t border-[#334155]/70 pt-2.5">
            <p className="text-[11px] font-semibold text-[#CBD5E1]">
              Judge the position before checking Stockfish (White&apos;s perspective):
            </p>
            <div className="grid grid-cols-5 gap-1.5">
              {EVAL_SYMBOL_OPTIONS.map((opt) => {
                const selected = evalGuess === opt.symbol;
                return (
                  <button
                    key={opt.symbol}
                    type="button"
                    data-testid={`calc-eval-btn-${opt.symbol}`}
                    title={opt.description}
                    onClick={() => {
                      setEvalGuess(opt.symbol);
                      const actualCp = engineResult?.score
                        ? typeof engineResult.score.mate === "number"
                          ? engineResult.score.mate > 0
                            ? 900
                            : -900
                          : (engineResult.score.cp ?? estimatePositionCp(activePos.fen))
                        : estimatePositionCp(activePos.fen);
                      const graded = gradeEvalSymbolGuess(opt.symbol, actualCp);
                      adaptCoachState({
                        motifKey: "calculation_collapse",
                        outcome: graded.exact || graded.close ? "success" : "retry",
                        accuracyPct: graded.exact ? 95 : graded.close ? 78 : 40,
                        format: "quiet_eval",
                      });
                    }}
                    className={`rounded-xl border py-1.5 font-mono text-xs font-extrabold transition-colors ${
                      selected
                        ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                        : "border-[#334155] bg-[#0F172A] text-[#F8FAFC] hover:border-[#F59E0B]/60"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {evalGuess && (() => {
              const actualCp = engineResult?.score
                ? typeof engineResult.score.mate === "number"
                  ? engineResult.score.mate > 0
                    ? 900
                    : -900
                  : (engineResult.score.cp ?? estimatePositionCp(activePos.fen))
                : estimatePositionCp(activePos.fen);
              const graded = gradeEvalSymbolGuess(evalGuess, actualCp);
              return (
                <p
                  data-testid="calc-eval-feedback"
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    graded.exact
                      ? "border-emerald-500/40 bg-emerald-950/35 text-emerald-200"
                      : graded.close
                        ? "border-[#F59E0B]/40 bg-amber-950/25 text-[#FBBF24]"
                        : "border-rose-500/40 bg-rose-950/30 text-rose-200"
                  }`}
                >
                  {graded.explanation}{" "}
                  {!engineResult && "Click Verify with Stockfish 19 below to double-check."}
                </p>
              );
            })()}
          </div>
        </div>

        {/* Step 2: Candidate Move & Stockfish Verification */}
        <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-4 space-y-3">
          <p className="text-xs font-bold text-[#F8FAFC]">
            2. Play Your Candidate Move on the Board
          </p>

          {playedResult ? (
            <div
              data-testid="calc-move-feedback"
              className={`rounded-xl border p-3 text-xs leading-relaxed ${
                playedResult.verdict === "match"
                  ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-100"
                  : playedResult.verdict === "alt"
                    ? "border-amber-500/40 bg-amber-500/12 text-amber-100"
                    : "border-[#475569] bg-[#0F172A] text-[#E2E8F0]"
              }`}
            >
              {playedResult.message}
            </div>
          ) : (
            <p className="text-xs text-[#94A3B8]">
              Drag or click your chosen move on the board.
              {activePos.sourceType === "game"
                ? " Raw synced games use Stockfish 19 WASM to judge your candidate move."
                : " Your move will be compared with the turning point from your mistake queue or study."}
            </p>
          )}

          {engineResult && (
            <div
              data-testid="calc-engine-result"
              className="rounded-xl border border-emerald-500/35 bg-[#0F172A] p-3 space-y-1"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-emerald-300">
                  Stockfish 19 (d{engineResult.depth}): {topBestSan ?? engineResult.bestMoveUci}
                </span>
                <span className="font-mono font-bold text-[#F8FAFC]">
                  {formatEvalLabel(engineResult.score)}
                </span>
              </div>
              {topPvSan && (
                <p className="font-mono text-[11px] text-[#94A3B8]">{topPvSan}</p>
              )}
            </div>
          )}

          {engineError && (
            <p className="text-xs text-rose-300">{engineError}</p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="calc-verify-sf19-btn"
              disabled={engineBusy}
              onClick={runStockfishVerify}
              className="rounded-xl bg-[#F59E0B] px-3.5 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#D97706] disabled:opacity-60"
            >
              {engineBusy ? "Analyzing (SF19)…" : "Verify with Stockfish 19"}
            </button>
            {playedResult && (
              <button
                type="button"
                onClick={resetPosition}
                className="rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/50"
              >
                Try Another Move
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenInStudio}
              className="ml-auto rounded-xl border border-[#334155] bg-[#0F172A]/80 px-3 py-1.5 text-xs font-semibold text-[#FBBF24] hover:border-[#F59E0B]/50"
            >
              Open in Analysis Studio →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
