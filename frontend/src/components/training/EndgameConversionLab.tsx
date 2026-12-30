"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { EvalBar, formatEvalLabel, type EvalScore } from "@/components/board/EvalBar";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import { useIsClient } from "@/lib/clientHydration";
import { StockfishWorkerEngine } from "@/lib/chess/stockfishWorker";
import {
  ENDGAME_LAB_EVENT,
  buildEndgameModules,
  computeMaterialBalanceCp,
  createEmptyEndgameLabProgress,
  evaluateEndgameConversionStatus,
  evaluateGuidedEndgameMove,
  loadEndgameLabProgress,
  pickDeterministicEndgameReply,
  recordEndgameModuleComplete,
  type EndgameConversionStatus,
  type EndgameLabProgress,
} from "@/lib/chess/endgameLab";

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

export function EndgameConversionLab() {
  const isClient = useIsClient();
  const [theme] = useBoardTheme();
  const modules = useMemo(() => buildEndgameModules(), []);

  const [progressOverride, setProgressOverride] = useState<EndgameLabProgress | null>(null);
  const [moduleIdx, setModuleIdx] = useState(0);
  const [fenOverride, setFenOverride] = useState<string | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [moveLog, setMoveLog] = useState<string[]>([]);
  const [coachMsg, setCoachMsg] = useState<string | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [techniqueOpen, setTechniqueOpen] = useState(false);
  const [status, setStatus] = useState<EndgameConversionStatus>("in_progress");
  const [engineThinking, setEngineThinking] = useState(false);
  const [evalScore, setEvalScore] = useState<EvalScore>({ cp: 100, source: "estimate" });
  const [lastMove, setLastMove] = useState<[Key, Key] | undefined>(undefined);
  const [pendingPromotion, setPendingPromotion] = useState<{
    orig: Key;
    dest: Key;
  } | null>(null);
  const [syncToken, setSyncToken] = useState(0);

  const engineRef = useRef<StockfishWorkerEngine | null>(null);
  const replyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playerMovesRef = useRef(0);

  const cleanupEngine = useCallback(() => {
    if (replyTimeoutRef.current) {
      clearTimeout(replyTimeoutRef.current);
      replyTimeoutRef.current = null;
    }
    if (engineRef.current) {
      engineRef.current.terminate();
      engineRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onUpdate = () => setProgressOverride(loadEndgameLabProgress());
    window.addEventListener(ENDGAME_LAB_EVENT, onUpdate);
    return () => {
      window.removeEventListener(ENDGAME_LAB_EVENT, onUpdate);
      cleanupEngine();
    };
  }, [cleanupEngine]);

  const progress = useMemo<EndgameLabProgress>(() => {
    if (progressOverride) return progressOverride;
    if (!isClient) return createEmptyEndgameLabProgress();
    return loadEndgameLabProgress();
  }, [isClient, progressOverride]);

  const activeModule = modules[moduleIdx] ?? modules[0];
  const currentFen = fenOverride ?? activeModule.fen;
  const chessView = useMemo(() => new Chess(currentFen), [currentFen]);
  const turnColor = chessView.turn() === "w" ? "white" : "black";
  const inCheck = chessView.inCheck();

  const canMove =
    status === "in_progress" &&
    !engineThinking &&
    !pendingPromotion &&
    turnColor === activeModule.orientation;

  const dests = useMemo(() => {
    if (!canMove) return new Map<Key, Key[]>();
    return computeLegalDests(currentFen);
  }, [canMove, currentFen]);

  const autoShapes = useMemo<DrawShape[]>(() => {
    if (!showHint || activeModule.mode !== "guided") return [];
    const step = activeModule.steps[stepIdx];
    if (!step) return [];
    const chess = new Chess(currentFen);
    try {
      const m = chess.move(step.playerSan);
      if (!m) return [];
      return [{ orig: m.from as Key, dest: m.to as Key, brush: "green" }];
    } catch {
      return [];
    }
  }, [activeModule, currentFen, showHint, stepIdx]);

  const resetModule = useCallback(
    (nextIdx: number) => {
      cleanupEngine();
      playerMovesRef.current = 0;
      setModuleIdx(nextIdx);
      setFenOverride(null);
      setStepIdx(0);
      setMoveLog([]);
      setCoachMsg(null);
      setShowHint(false);
      setStatus("in_progress");
      setEngineThinking(false);
      setLastMove(undefined);
      setPendingPromotion(null);
      setEvalScore({
        cp: computeMaterialBalanceCp(modules[nextIdx]?.fen ?? modules[0].fen),
        source: "estimate",
      });
      setSyncToken((n) => n + 1);
    },
    [cleanupEngine, modules],
  );

  const applyPlayoutOpponentReply = useCallback(
    (afterPlayerFen: string, replyUci?: string, replyEvalCp?: number) => {
      const chess = new Chess(afterPlayerFen);
      if (chess.isGameOver()) {
        const res = evaluateEndgameConversionStatus(
          afterPlayerFen,
          activeModule.orientation === "white" ? "w" : "b",
          playerMovesRef.current,
          replyEvalCp,
        );
        setStatus(res);
        setEngineThinking(false);
        return;
      }

      let moved = null;
      if (replyUci && replyUci.length >= 4) {
        try {
          moved = chess.move({
            from: replyUci.slice(0, 2),
            to: replyUci.slice(2, 4),
            promotion: replyUci.length >= 5 ? replyUci[4] : "q",
          });
        } catch {
          moved = null;
        }
      }
      if (!moved) {
        const fallback = pickDeterministicEndgameReply(afterPlayerFen);
        if (fallback) {
          moved = chess.move(fallback.san);
        }
      }

      if (moved) {
        const nextFen = chess.fen();
        setFenOverride(nextFen);
        setLastMove([moved.from as Key, moved.to as Key]);
        setMoveLog((log) => [...log, `SF19: ${moved.san}`]);
        const nextCp =
          typeof replyEvalCp === "number"
            ? replyEvalCp
            : computeMaterialBalanceCp(nextFen);
        setEvalScore({
          cp: nextCp,
          source: typeof replyEvalCp === "number" ? "stockfish" : "estimate",
          depth: typeof replyEvalCp === "number" ? 8 : undefined,
        });
        const nextStatus = evaluateEndgameConversionStatus(
          nextFen,
          activeModule.orientation === "white" ? "w" : "b",
          playerMovesRef.current,
          nextCp,
        );
        setStatus(nextStatus);
        if (nextStatus === "converted") {
          setCoachMsg("Gate converted! Winning endgame advantage secured.");
          setProgressOverride(
            recordEndgameModuleComplete(
              activeModule.id,
              playerMovesRef.current,
              progress,
            ),
          );
        } else if (nextStatus === "draw_or_failed") {
          setCoachMsg("Advantage slipped or drawn. Reset and convert again!");
        } else {
          setCoachMsg(`Engine replied ${moved.san}. Keep pressing your passed pawns.`);
        }
      }
      setEngineThinking(false);
      setSyncToken((n) => n + 1);
    },
    [activeModule, progress],
  );

  const commitGuidedMove = (
    orig: Key,
    dest: Key,
    promotion: "q" | "r" | "b" | "n" = "q",
  ) => {
    const step = activeModule.steps[stepIdx];
    if (!step) return;
    const result = evaluateGuidedEndgameMove(
      step,
      currentFen,
      orig,
      dest,
      promotion,
    );
    setPendingPromotion(null);
    if (!result.legal || !result.playedSan) {
      setSyncToken((n) => n + 1);
      return;
    }

    if (!result.accepted) {
      setCoachMsg(
        result.feedback ??
          `Try again—${result.playedSan} isn't the precise technique move. ${step.playerHint}`,
      );
      setSyncToken((n) => n + 1);
      return;
    }

    const newLog = [...moveLog, result.playedSan];
    if (result.opponentReplySan) {
      newLog.push(result.opponentReplySan);
    }
    setShowHint(false);
    if (result.lastMove) {
      setLastMove([result.lastMove[0] as Key, result.lastMove[1] as Key]);
    }

    setFenOverride(result.nextFen);
    setMoveLog(newLog);
    setCoachMsg(step.commentary);
    playerMovesRef.current += 1;

    if (stepIdx + 1 >= activeModule.steps.length) {
      setStatus("converted");
      setProgressOverride(
        recordEndgameModuleComplete(
          activeModule.id,
          playerMovesRef.current,
          progress,
        ),
      );
    } else {
      setStepIdx((s) => s + 1);
    }
    setSyncToken((n) => n + 1);
  };

  const handleMove = (orig: Key, dest: Key) => {
    if (!canMove) return;

    if (activeModule.mode === "guided") {
      const piece = new Chess(currentFen).get(orig as Parameters<Chess["get"]>[0]);
      if (piece?.type === "p" && (dest[1] === "8" || dest[1] === "1")) {
        setPendingPromotion({ orig, dest });
        setCoachMsg("Choose your promotion piece below (Queen, Rook, Bishop, or Knight).");
        return;
      }
      commitGuidedMove(orig, dest, "q");
      return;
    }

    // Play-Out Gate vs. Stockfish 19 WASM (with graceful 1800ms deterministic fallback)
    const chess = new Chess(currentFen);
    let moved = null;
    try {
      moved = chess.move({ from: orig, to: dest, promotion: "q" });
    } catch {
      setSyncToken((n) => n + 1);
      return;
    }
    if (!moved) return;

    const afterFen = chess.fen();
    playerMovesRef.current += 1;
    setFenOverride(afterFen);
    setLastMove([moved.from as Key, moved.to as Key]);
    setMoveLog((log) => [...log, `You: ${moved.san}`]);
    setShowHint(false);
    setSyncToken((n) => n + 1);

    const immediateStatus = evaluateEndgameConversionStatus(
      afterFen,
      activeModule.orientation === "white" ? "w" : "b",
      playerMovesRef.current,
    );
    if (immediateStatus !== "in_progress") {
      setStatus(immediateStatus);
      if (immediateStatus === "converted") {
        setCoachMsg("Gate converted! Decisive material advantage or checkmate achieved.");
        setProgressOverride(
          recordEndgameModuleComplete(
            activeModule.id,
            playerMovesRef.current,
            progress,
          ),
        );
      } else {
        setCoachMsg("Position drawn or lost. Reset to try again.");
      }
      return;
    }

    setEngineThinking(true);
    setCoachMsg("Stockfish 19 is calculating defense…");

    let settled = false;
    const finish = (uci?: string, cp?: number) => {
      if (settled) return;
      settled = true;
      if (replyTimeoutRef.current) {
        clearTimeout(replyTimeoutRef.current);
        replyTimeoutRef.current = null;
      }
      applyPlayoutOpponentReply(afterFen, uci, cp);
    };

    replyTimeoutRef.current = setTimeout(() => {
      finish(undefined, undefined);
    }, 1800);

    try {
      if (!engineRef.current) {
        engineRef.current = new StockfishWorkerEngine({
          topLines: 1,
          onError: () => finish(undefined, undefined),
        });
      }
      engineRef.current.evaluate(afterFen, {
        depth: 8,
        onUpdate: (res) => {
          if (res.isComplete || res.depth >= 8) {
            const cp = typeof res.score.cp === "number" ? res.score.cp : undefined;
            finish(res.bestMoveUci, cp);
          }
        },
      });
    } catch {
      finish(undefined, undefined);
    }
  };

  const completedCount = modules.filter((m) => Boolean(progress.modules[m.id])).length;
  const activeGuidedStep =
    activeModule.mode === "guided" ? activeModule.steps[stepIdx] : null;

  return (
    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(260px,330px)] lg:grid-cols-[260px_minmax(0,1fr)_minmax(300px,370px)] lg:h-[calc(100dvh-168px)] lg:overflow-hidden">
      {/* Left Column: Endgame Modules */}
      <aside className="order-2 hidden min-h-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-3 lg:order-none lg:flex">
        <div className="shrink-0 border-b border-[#334155] pb-2.5 max-lg:border-b-0 max-lg:pb-0">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded-md bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
              Endgame Lab
            </span>
            <span className="font-mono text-xs font-bold tabular-nums text-[#F8FAFC]">
              {completedCount}/{modules.length} Passed
            </span>
          </div>
          <p className="mt-1.5 hidden text-[11px] text-[#94A3B8] lg:block">
            Theoretical rook &amp; pawn endings + Stockfish 19 play-out gate.
          </p>
        </div>

        {/* <lg: collapse the module list into a compact dropdown so the board stays above the fold */}
        <select
          aria-label="Select endgame module"
          data-testid="endgame-module-select"
          value={moduleIdx}
          onChange={(e) => resetModule(Number(e.target.value))}
          className="mt-2 min-h-[44px] w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 text-sm font-semibold text-[#F8FAFC] lg:hidden"
        >
          {modules.map((mod, idx) => (
            <option key={mod.id} value={idx}>
              {progress.modules[mod.id] ? "✓ " : ""}
              {mod.shortTitle}
            </option>
          ))}
        </select>
        <ul className="mt-2 hidden flex-1 space-y-1 overflow-y-auto pr-1 lg:block">
          {modules.map((mod, idx) => {
            const active = idx === moduleIdx;
            const done = Boolean(progress.modules[mod.id]);
            return (
              <li key={mod.id}>
                <button
                  type="button"
                  data-testid={`endgame-module-${mod.id}`}
                  onClick={() => resetModule(idx)}
                  className={`w-full rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                    active
                      ? "border-[#F59E0B] bg-[#F59E0B]/12 text-[#F8FAFC]"
                      : "border-[#334155] bg-[#0F172A]/70 text-[#CBD5E1] hover:border-[#475569]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[9px] font-bold uppercase tracking-wide text-[#94A3B8]">
                      {mod.category}
                      {mod.tierBand ? ` · ${mod.tierBand}` : ""}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        done
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-[#1E293B] text-[#94A3B8]"
                      }`}
                    >
                      {done ? "✓ Passed" : mod.mode === "playout" ? "SF19 Gate" : "Guided"}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs font-semibold text-[#F8FAFC]">
                    {mod.shortTitle}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Center Column: Board + Eval Bar */}
      <section className="order-1 flex min-h-0 flex-col items-center justify-center rounded-2xl border border-[#334155] bg-[#1E293B] p-2.5 sm:p-3 md:order-1 lg:order-none">
        {/* Compact unified toolbar (<lg): module selector + Step/Eval pill + Hint/Reset on one row */}
        <div
          data-testid="endgame-compact-toolbar"
          className="mb-2 flex w-full max-lg:max-w-[min(100%,56dvh,520px)] flex-wrap items-center justify-between gap-1.5 lg:hidden"
        >
          <select
            aria-label="Select endgame module"
            data-testid="endgame-compact-module-select"
            value={moduleIdx}
            onChange={(e) => resetModule(Number(e.target.value))}
            className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-[#334155] bg-[#0F172A] px-2 text-xs font-semibold text-[#F8FAFC]"
          >
            {modules.map((mod, idx) => (
              <option key={`cmp-${mod.id}`} value={idx}>
                {progress.modules[mod.id] ? "✓ " : ""}
                {mod.shortTitle}
              </option>
            ))}
          </select>
          <span
            className="shrink-0 rounded-full border border-[#334155] bg-[#0F172A] px-2 py-1 font-mono text-[10.5px] font-bold tabular-nums text-[#FBBF24]"
          >
            {activeModule.mode === "playout"
              ? `${evalScore.source === "stockfish" ? "SF19" : "Est"}: ${formatEvalLabel(evalScore)}`
              : `Step ${Math.min(stepIdx + 1, activeModule.steps.length)}/${activeModule.steps.length}`}
          </span>
          {activeModule.mode === "guided" && (
            <button
              type="button"
              onClick={() => setShowHint((v) => !v)}
              className="shrink-0 rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              {showHint ? "Hide" : "Hint"}
            </button>
          )}
          <button
            type="button"
            onClick={() => resetModule(moduleIdx)}
            className="shrink-0 rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#475569]"
          >
            Reset
          </button>
        </div>

        {/* Desktop Header (lg+) */}
        <div className="mb-2 hidden w-full max-w-[min(100%,calc(100dvh-275px))] items-center justify-between gap-2 lg:flex">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[#F8FAFC]">
              {activeModule.title}
            </p>
            <p className="truncate text-[11px] text-[#94A3B8]">
              Play as {activeModule.orientation === "white" ? "White" : "Black"} ·{" "}
              {status === "converted"
                ? "Gate Converted"
                : status === "draw_or_failed"
                  ? "Try Again"
                  : engineThinking
                    ? "Engine thinking…"
                    : "Your move"}
            </p>
          </div>
          <span
            data-testid="endgame-eval-pill"
            className="shrink-0 rounded-full border border-[#334155] bg-[#0F172A] px-2.5 py-1 font-mono text-[11px] font-bold tabular-nums text-[#FBBF24]"
          >
            {activeModule.mode === "playout"
              ? `${evalScore.source === "stockfish" ? "SF19" : "Est"}: ${formatEvalLabel(evalScore)}`
              : `Step ${Math.min(stepIdx + 1, activeModule.steps.length)}/${activeModule.steps.length}`}
          </span>
        </div>

        <div className="flex w-full items-stretch gap-2 max-md:max-w-[min(100%,56dvh,460px)] md:max-lg:max-w-[min(100%,56dvh,520px)] lg:max-w-[min(100%,calc(100dvh-295px))]">
          {activeModule.mode === "playout" && (
            <EvalBar
              score={evalScore}
              orientation={activeModule.orientation}
              analyzing={engineThinking}
            />
          )}
          <div className="min-w-0 flex-1 aspect-square">
            <ChessgroundBoard
              fen={currentFen}
              orientation={activeModule.orientation}
              turnColor={turnColor}
              dests={dests}
              lastMove={lastMove}
              inCheck={inCheck}
              theme={theme}
              autoShapes={autoShapes}
              syncToken={syncToken}
              onMove={handleMove}
            />
          </div>
        </div>

        {pendingPromotion && (
          <div
            data-testid="endgame-promotion-picker"
            className="mt-2 flex w-full max-w-[min(100%,calc(100dvh-275px))] flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/60 bg-[#0F172A] px-3 py-2"
          >
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#FBBF24]">
              Promote pawn to:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { code: "q", label: "Queen (Q)" },
                  { code: "r", label: "Rook (R)" },
                  { code: "b", label: "Bishop (B)" },
                  { code: "n", label: "Knight (N)" },
                ] as const
              ).map((choice) => (
                <button
                  key={choice.code}
                  type="button"
                  data-testid={`promote-${choice.code}`}
                  onClick={() =>
                    commitGuidedMove(
                      pendingPromotion.orig,
                      pendingPromotion.dest,
                      choice.code,
                    )
                  }
                  className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B] hover:text-[#FBBF24]"
                >
                  {choice.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPendingPromotion(null);
                  setSyncToken((n) => n + 1);
                }}
                className="rounded-lg px-2 py-1 text-[11px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="mt-2 hidden w-full max-w-[min(100%,calc(100dvh-275px))] items-center justify-between gap-2 lg:flex">
          {activeModule.mode === "guided" ? (
            <button
              type="button"
              onClick={() => setShowHint((v) => !v)}
              className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              {showHint ? "Hide Hint" : "Show Move Hint"}
            </button>
          ) : (
            <span className="text-[11px] text-[#94A3B8]">
              Target: mate, promotion, or +5.0
            </span>
          )}
          <button
            type="button"
            onClick={() => resetModule(moduleIdx)}
            className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#475569]"
          >
            Reset Position
          </button>
        </div>
      </section>

      {/* Right Column: Technique & Move Log (collapsible on <md, docked beside board on md+) */}
      <aside className="order-3 flex min-h-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-3 sm:p-3.5 md:order-2 lg:order-none">
        <button
          type="button"
          aria-expanded={techniqueOpen}
          onClick={() => setTechniqueOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left md:hidden"
        >
          <span className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
            Conversion Technique
          </span>
          <span className="text-[11px] font-semibold text-[#CBD5E1]">
            {techniqueOpen ? "Hide ▴" : "Show ▾"}
          </span>
        </button>
        <div className={`${techniqueOpen ? "mt-2 block" : "hidden"} shrink-0 md:mt-0 md:block`}>
          <h2 className="hidden text-xs font-bold uppercase tracking-wider text-[#FBBF24] md:block">
            Conversion Technique
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#E2E8F0]">
            {activeModule.goalSummary}
          </p>
          <div className="mt-2.5 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-2.5 text-xs leading-relaxed text-[#FDE68A]">
            <span className="font-bold uppercase tracking-wide text-[#FBBF24]">
              Key Rule:{" "}
            </span>
            {activeModule.keyRule}
          </div>
        </div>

        <div className={`${techniqueOpen ? "mt-2.5 flex" : "hidden"} min-h-0 flex-1 flex-col overflow-y-auto pr-0.5 md:mt-3 md:flex`}>
          {coachMsg ? (
            <div
              data-testid="endgame-coach-msg"
              className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
                status === "converted"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : status === "draw_or_failed"
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                    : "border-[#334155] bg-[#0F172A] text-[#E2E8F0]"
              }`}
            >
              {coachMsg}
            </div>
          ) : activeGuidedStep ? (
            <div className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2.5 text-xs leading-relaxed text-[#CBD5E1]">
              {activeGuidedStep.playerHint}
            </div>
          ) : (
            <div className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2.5 text-xs leading-relaxed text-[#CBD5E1]">
              Make your first move on the board. Local engine defends live (with instant offline fallback).
            </div>
          )}

          <div className="mt-3 rounded-xl border border-[#334155] bg-[#0F172A]/70 p-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
              Move History ({moveLog.length})
            </p>
            {moveLog.length === 0 ? (
              <p className="mt-1 text-[11px] text-[#64748B]">No moves played yet.</p>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {moveLog.map((m, i) => (
                  <span
                    key={`${m}-${i}`}
                    className="rounded bg-[#1E293B] px-2 py-0.5 font-mono text-[11px] text-[#F8FAFC]"
                  >
                    {m}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 shrink-0 border-t border-[#334155] pt-2.5">
          <button
            type="button"
            onClick={() => resetModule((moduleIdx + 1) % modules.length)}
            className={`w-full rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-wide transition-colors ${
              status === "converted"
                ? "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            }`}
          >
            {moduleIdx + 1 < modules.length
              ? "Next Endgame Module →"
              : "Back to Lucena Bridge →"}
          </button>
        </div>
      </aside>
    </div>
  );
}
