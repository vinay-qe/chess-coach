"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { BoardContainer, BoardStage } from "@/components/board/BoardContainer";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import {
  buildTrapVsSafeItems,
  type DilemmaChoice,
} from "@/lib/chess/trapVsSafe";
import type { LichessPuzzleEntry } from "@/lib/chess/adaptiveMotifRamp";
import { formatFigurineSan } from "@/lib/chess/workbench";
import { adaptCoachState } from "@/lib/training/adaptiveCoach";
import type { MistakePuzzleItem, SyncedLichessGame } from "@/lib/training/hub";

interface TrapVsSafeDrillProps {
  mistakes: MistakePuzzleItem[];
  lichessPuzzles?: LichessPuzzleEntry[];
  syncedGames?: SyncedLichessGame[];
  familyFilter?: string | null;
  onExit: () => void;
}

export function TrapVsSafeDrill({
  mistakes,
  lichessPuzzles = [],
  syncedGames = [],
  familyFilter = null,
  onExit,
}: TrapVsSafeDrillProps) {
  const [boardTheme] = useBoardTheme();
  const [index, setIndex] = useState(0);
  const [pickedLabel, setPickedLabel] = useState<"A" | "B" | null>(null);
  const [replayStep, setReplayStep] = useState<0 | 1 | 2>(0);
  const [score, setScore] = useState({ right: 0, total: 0 });
  const [syncToken, setSyncToken] = useState(0);
  const replayTimerRef = useRef<number | null>(null);

  const items = useMemo(
    () =>
      buildTrapVsSafeItems(mistakes, lichessPuzzles, {
        familyFilter,
        maxItems: 15,
        minItems: 5,
      }),
    [familyFilter, lichessPuzzles, mistakes],
  );

  useEffect(() => {
    return () => {
      if (replayTimerRef.current !== null) {
        window.clearTimeout(replayTimerRef.current);
      }
    };
  }, []);

  const current = items.length > 0 ? items[index % items.length] : null;
  const pickedChoice: DilemmaChoice | null = current
    ? current.choices.find((c) => c.label === pickedLabel) ?? null
    : null;

  const trapChoice = current?.choices.find((c) => !c.isSafe) ?? null;

  const displayFen = useMemo(() => {
    if (!current) return "";
    if (replayStep === 1 && trapChoice) return trapChoice.afterFen;
    if (replayStep === 2 && current.refutationAfterFen) {
      return current.refutationAfterFen;
    }
    if (pickedChoice) return pickedChoice.afterFen;
    return current.fen;
  }, [current, pickedChoice, replayStep, trapChoice]);

  const lastMove = useMemo<[Key, Key] | undefined>(() => {
    if (!current) return undefined;
    if (replayStep === 1 && trapChoice) {
      return [trapChoice.from as Key, trapChoice.to as Key];
    }
    if (replayStep === 2 && current.refutationFrom && current.refutationTo) {
      return [current.refutationFrom as Key, current.refutationTo as Key];
    }
    if (pickedChoice) {
      return [pickedChoice.from as Key, pickedChoice.to as Key];
    }
    return undefined;
  }, [current, pickedChoice, replayStep, trapChoice]);

  const autoShapes = useMemo<DrawShape[]>(() => {
    if (!current) return [];
    if (replayStep === 2 && current.refutationFrom && current.refutationTo) {
      return [
        {
          orig: current.refutationFrom as Key,
          dest: current.refutationTo as Key,
          brush: "red",
        },
      ];
    }
    if (pickedChoice) {
      const safe = current.choices.find((c) => c.isSafe);
      if (safe) {
        return [
          {
            orig: safe.from as Key,
            dest: safe.to as Key,
            brush: "green",
          },
        ];
      }
    }
    return [];
  }, [current, pickedChoice, replayStep]);

  const handleChoose = (choice: DilemmaChoice) => {
    if (!current || pickedLabel !== null) return;
    setPickedLabel(choice.label);
    setReplayStep(0);
    setScore((prev) => ({
      right: prev.right + (choice.isSafe ? 1 : 0),
      total: prev.total + 1,
    }));
    adaptCoachState({
      motifKey: current.motifKey,
      outcome: choice.isSafe ? "success" : "retry",
      accuracyPct: choice.isSafe ? 95 : 35,
      format: "trap_safe",
      mistakes,
      syncedGames,
    });
    setSyncToken((n) => n + 1);
  };

  const handleReplayRefutation = () => {
    if (!current || !trapChoice) return;
    if (replayTimerRef.current !== null) {
      window.clearTimeout(replayTimerRef.current);
    }
    setReplayStep(1);
    setSyncToken((n) => n + 1);
    if (current.refutationAfterFen) {
      replayTimerRef.current = window.setTimeout(() => {
        setReplayStep(2);
        setSyncToken((n) => n + 1);
      }, 650);
    }
  };

  const handleNext = () => {
    if (replayTimerRef.current !== null) {
      window.clearTimeout(replayTimerRef.current);
    }
    setPickedLabel(null);
    setReplayStep(0);
    setIndex((i) => i + 1);
    setSyncToken((n) => n + 1);
  };

  if (!current) {
    return (
      <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-6 text-center">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          No Trap vs. Safe dilemmas ready yet
        </h2>
        <p className="mt-1 text-xs text-[#94A3B8]">
          Sync online games or scan PGNs to generate two-choice dilemmas from your own mistakes.
        </p>
        <button
          type="button"
          onClick={onExit}
          className="mt-4 rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A]"
        >
          ← Back to Queue
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="trap-safe-drill"
      className="mx-auto max-w-[1160px] space-y-1.5 sm:space-y-2.5 xl:flex xl:h-[calc(100dvh-118px)] xl:flex-col xl:overflow-hidden"
    >
      {/* Compact Top Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 sm:px-3 sm:py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-[#F59E0B]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            Trap vs. Safe
          </span>
          <span className="hidden rounded-full border border-[#334155] bg-[#0F172A] px-2 py-0.5 text-[10px] font-semibold text-[#CBD5E1] sm:inline-flex">
            {current.sourceLabel}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[#94A3B8]">
            {(index % items.length) + 1}/{items.length} · Score {score.right}/{score.total}
          </span>
        </div>
        <button
          type="button"
          data-testid="trap-safe-exit-btn"
          onClick={onExit}
          className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B]/60"
        >
          ← Back to Queue
        </button>
      </div>

      {/* Responsive Split: Board + Two-Choice Panel (360px friendly!) */}
      <div className="grid min-h-0 flex-1 items-start gap-3 xl:grid-cols-[minmax(440px,1.2fr)_minmax(340px,420px)] xl:items-stretch xl:overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-1.5 sm:p-2.5 xl:h-full xl:overflow-hidden">
          <BoardStage breakpoint="xl">
            <BoardContainer
              chromeOffset="14.5rem"
              fitBreakpoint="xl"
              testId="trap-safe-board-wrap"
              className="max-sm:max-w-[min(100%,calc(100dvh-21.5rem))]"
            >
              <ChessgroundBoard
                fen={displayFen}
                orientation={current.orientation}
                turnColor={current.orientation}
                dests={new Map()}
                lastMove={lastMove}
                inCheck={false}
                theme={boardTheme}
                autoShapes={autoShapes}
                syncToken={syncToken}
                onMove={() => {}}
              />
            </BoardContainer>
          </BoardStage>
        </div>

        <div className="flex min-w-0 flex-col justify-between gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] p-2.5 sm:gap-3 sm:p-4 xl:overflow-y-auto">
          <div className="space-y-2 sm:space-y-3">
            <div>
              <p className="text-[11px] font-semibold text-[#FBBF24]">
                {current.eco ? `${current.eco} · ` : ""}
                {current.opening}
                {current.evalSwing ? ` · ${current.evalSwing}` : ""}
              </p>
              <h2 className="mt-1 text-base font-extrabold text-[#F8FAFC]">
                Which move avoids the trap?
              </h2>
              <p className="mt-0.5 hidden text-xs text-[#94A3B8] sm:block">
                {current.orientation === "white" ? "White" : "Black"} to move. Compare both candidates carefully before tapping.
              </p>
            </div>

            {/* Two-Choice Buttons */}
            <div className="grid grid-cols-2 gap-2.5">
              {current.choices.map((choice, idx) => {
                const isPicked = pickedLabel === choice.label;
                const revealed = pickedLabel !== null;
                let styleClass =
                  "border-[#475569] bg-[#0F172A] text-[#F8FAFC] hover:border-[#F59E0B] hover:bg-[#F59E0B]/10";
                if (revealed) {
                  if (choice.isSafe) {
                    styleClass =
                      "border-emerald-500 bg-emerald-500/20 text-emerald-100";
                  } else if (isPicked) {
                    styleClass = "border-rose-500 bg-rose-500/20 text-rose-100";
                  } else {
                    styleClass =
                      "border-[#334155] bg-[#0F172A]/60 text-[#94A3B8]";
                  }
                }
                return (
                  <button
                    key={choice.label}
                    type="button"
                    data-testid={`trap-safe-choice-${idx}`}
                    disabled={revealed}
                    onClick={() => handleChoose(choice)}
                    className={`flex min-h-[68px] flex-col items-center justify-center rounded-2xl border-2 px-3 py-3 text-center transition-colors disabled:cursor-default ${styleClass}`}
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                      Option {choice.label}
                    </span>
                    <span className="mt-0.5 font-mono text-lg font-extrabold">
                      {formatFigurineSan(choice.san)}
                    </span>
                    {revealed && (
                      <span className="mt-0.5 text-[10px] font-bold uppercase">
                        {choice.isSafe ? "Safe Move ✓" : "Trap / Blunder"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {pickedChoice && (
              <div
                data-testid="trap-safe-feedback"
                className={`rounded-xl border p-3 text-xs leading-relaxed ${
                  pickedChoice.isSafe
                    ? "border-emerald-500/40 bg-emerald-950/35 text-emerald-100"
                    : "border-rose-500/40 bg-rose-950/35 text-rose-100"
                }`}
              >
                <p className="font-bold">
                  {pickedChoice.isSafe
                    ? `✓ Disciplined choice! ${formatFigurineSan(current.safeSan)} avoids the trap.`
                    : `✗ That was the trap (${formatFigurineSan(current.trapSan)}). Prefer ${formatFigurineSan(current.safeSan)}.`}
                </p>
                <p className="mt-1 opacity-90">{current.explanation}</p>
                {replayStep === 2 && current.refutationSan && (
                  <p className="mt-1.5 font-mono text-[11px] text-[#FBBF24]">
                    Refutation replayed: {formatFigurineSan(current.trapSan)} →{" "}
                    {formatFigurineSan(current.refutationSan)}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {pickedChoice && (
              <button
                type="button"
                data-testid="trap-safe-replay-refutation-btn"
                onClick={handleReplayRefutation}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-xl border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-3 py-2 text-xs font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
              >
                Replay Refutation{current.refutationSan ? ` (${formatFigurineSan(current.refutationSan)})` : ""}
              </button>
            )}
            <button
              type="button"
              data-testid="trap-safe-next-btn"
              onClick={handleNext}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-xl bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
            >
              Next Dilemma →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
