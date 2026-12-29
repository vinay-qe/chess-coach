"use client";

import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import { useIsClient } from "@/lib/clientHydration";
import {
  GATE0_CURRICULUM_EVENT,
  buildGate0Lessons,
  computeGate0MasterySummary,
  createEmptyGate0Progress,
  loadGate0Progress,
  recordGate0LessonCompleted,
  resetGate0Progress,
  validateSocraticMoveExecution,
  validateSocraticStepAnswer,
  type Gate0CurriculumProgress,
  type SocraticStepNumber,
} from "@/lib/chess/socraticCurriculum";
import Link from "next/link";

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

const STEP_LABELS: Array<{ num: SocraticStepNumber; label: string }> = [
  { num: 1, label: "1. Shift" },
  { num: 2, label: "2. CCT" },
  { num: 3, label: "3. Moves" },
  { num: 4, label: "4. Check" },
  { num: 5, label: "5. Play" },
];

export function SocraticLessonLab() {
  const isClient = useIsClient();
  const [theme] = useBoardTheme();
  const lessons = useMemo(() => buildGate0Lessons(), []);

  const [progressOverride, setProgressOverride] = useState<Gate0CurriculumProgress | null>(null);
  const [lessonIdx, setLessonIdx] = useState(0);
  const [currentStep, setCurrentStep] = useState<SocraticStepNumber>(1);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ correct: boolean; text: string } | null>(null);
  const [mistakesInLesson, setMistakesInLesson] = useState(0);
  const [executedFen, setExecutedFen] = useState<string | null>(null);
  const [completedNow, setCompletedNow] = useState(false);
  const [replayingLesson, setReplayingLesson] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [syncToken, setSyncToken] = useState(0);

  useEffect(() => {
    const onUpdate = () => setProgressOverride(loadGate0Progress());
    window.addEventListener(GATE0_CURRICULUM_EVENT, onUpdate);
    return () => window.removeEventListener(GATE0_CURRICULUM_EVENT, onUpdate);
  }, []);

  const progress = useMemo<Gate0CurriculumProgress>(() => {
    if (progressOverride) return progressOverride;
    if (!isClient) return createEmptyGate0Progress();
    return loadGate0Progress();
  }, [isClient, progressOverride]);

  const mastery = useMemo(
    () => computeGate0MasterySummary(progress, lessons.length),
    [progress, lessons.length],
  );

  const allCompleted = mastery.completed >= lessons.length;
  const showTrackComplete = allCompleted && !replayingLesson;

  const activeLesson = lessons[lessonIdx] ?? lessons[0];
  const isPreviouslyCompleted = Boolean(progress.lessons[activeLesson.id]);
  const boardFen = executedFen ?? activeLesson.fen;
  const chessView = useMemo(() => new Chess(boardFen), [boardFen]);
  const turnColor = chessView.turn() === "w" ? "white" : "black";
  const inCheck = chessView.inCheck();

  const boardUnlocked = currentStep === 5 && !completedNow;

  const dests = useMemo(() => {
    if (!boardUnlocked) return new Map<Key, Key[]>();
    return computeLegalDests(boardFen);
  }, [boardFen, boardUnlocked]);

  const autoShapes = useMemo<DrawShape[]>(() => {
    if (showHint || completedNow) {
      return activeLesson.hintArrows.map((a) => ({
        orig: a.orig as Key,
        dest: a.dest as Key,
        brush: a.brush,
      }));
    }
    if (activeLesson.lastMove && !executedFen) {
      return [
        {
          orig: activeLesson.lastMove[0] as Key,
          dest: activeLesson.lastMove[1] as Key,
          brush: "red",
        },
      ];
    }
    return [];
  }, [activeLesson, completedNow, executedFen, showHint]);

  const selectLesson = (idx: number, fromUserClick = true) => {
    setLessonIdx(idx);
    if (fromUserClick) setReplayingLesson(true);
    setCurrentStep(1);
    setSelectedOption(null);
    setFeedback(null);
    setMistakesInLesson(0);
    setExecutedFen(null);
    setCompletedNow(false);
    setShowHint(false);
    setSyncToken((n) => n + 1);
  };

  const handleResetTrack = () => {
    const empty = resetGate0Progress();
    setProgressOverride(empty);
    setReplayingLesson(false);
    selectLesson(0, false);
  };

  const activeQuestionStep =
    currentStep <= 4 ? activeLesson.steps[currentStep - 1] : null;

  const handleChooseOption = (optionId: string) => {
    if (!activeQuestionStep) return;
    setSelectedOption(optionId);
    const res = validateSocraticStepAnswer(
      activeLesson,
      activeQuestionStep.step,
      optionId,
    );
    setFeedback({ correct: res.correct, text: res.feedback });
    if (!res.correct) {
      setMistakesInLesson((n) => n + 1);
    }
  };

  const handleAdvanceStep = () => {
    if (currentStep < 5) {
      setCurrentStep((s) => (s + 1) as SocraticStepNumber);
      setSelectedOption(null);
      setFeedback(null);
      setSyncToken((n) => n + 1);
    }
  };

  const handleMove = (orig: Key, dest: Key) => {
    if (!boardUnlocked) return;
    const res = validateSocraticMoveExecution(activeLesson, orig, dest);
    setFeedback({ correct: res.correct, text: res.feedback });
    if (!res.correct) {
      setMistakesInLesson((n) => n + 1);
      setSyncToken((n) => n + 1);
      return;
    }
    setExecutedFen(res.nextFen);
    setCompletedNow(true);
    setShowHint(true);
    const updated = recordGate0LessonCompleted(activeLesson.id, mistakesInLesson, progress);
    setProgressOverride(updated);
    setSyncToken((n) => n + 1);
  };

  return (
    <div
      className={`grid gap-3 lg:h-[calc(100dvh-196px)] lg:min-h-[480px] lg:overflow-hidden ${
        showTrackComplete
          ? "lg:grid-cols-[260px_minmax(0,1fr)]"
          : "lg:grid-cols-[260px_minmax(0,1fr)_minmax(310px,390px)]"
      }`}
    >
      {/* Left Column: Gate 0 Lesson Track */}
      <aside className="order-2 flex min-h-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-3 lg:order-none">
        <div className="shrink-0 border-b border-[#334155] pb-2.5 max-lg:border-b-0 max-lg:pb-0">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded-md bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
              Gate 0 Track
            </span>
            <span className="font-mono text-xs font-bold tabular-nums text-[#F8FAFC]">
              {mastery.completed}/{mastery.total} ({mastery.pct}%)
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
            <div
              className="h-full rounded-full bg-[#F59E0B] transition-all"
              style={{ width: `${mastery.pct}%` }}
            />
          </div>
        </div>

        {/* <lg: collapse the lesson track into a compact dropdown so the board stays above the fold */}
        <select
          aria-label="Select Gate 0 lesson"
          data-testid="gate0-lesson-select"
          value={lessonIdx}
          onChange={(e) => selectLesson(Number(e.target.value), true)}
          className="mt-2 min-h-[44px] w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 text-sm font-semibold text-[#F8FAFC] lg:hidden"
        >
          {lessons.map((lesson, idx) => (
            <option key={lesson.id} value={idx}>
              {progress.lessons[lesson.id] ? "✓ " : ""}
              {lesson.order}. {lesson.title}
            </option>
          ))}
        </select>
        <ul className="mt-2.5 hidden flex-1 space-y-1.5 overflow-y-auto pr-1 lg:block">
          {lessons.map((lesson, idx) => {
            const active = !showTrackComplete && idx === lessonIdx;
            const done = Boolean(progress.lessons[lesson.id]);
            return (
              <li key={lesson.id}>
                <button
                  type="button"
                  data-testid={`gate0-lesson-${lesson.order}`}
                  onClick={() => selectLesson(idx, true)}
                  className={`w-full rounded-xl border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? "border-[#F59E0B] bg-[#F59E0B]/12 text-[#F8FAFC]"
                      : "border-[#334155] bg-[#0F172A]/70 text-[#CBD5E1] hover:border-[#475569]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-[#94A3B8]">
                      Lesson {lesson.order} · {lesson.foundationSkill}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        done
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-[#1E293B] text-[#94A3B8]"
                      }`}
                    >
                      {done ? "✓ Done" : "Pending"}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs font-semibold text-[#F8FAFC]">
                    {lesson.title}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {showTrackComplete ? (
        <section
          data-testid="gate0-complete-card"
          className="order-1 flex min-h-0 flex-col items-center justify-center rounded-2xl border border-emerald-500/35 lg:order-none bg-[#1E293B] p-6 text-center shadow-xs"
        >
          <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-300 ring-1 ring-emerald-500/35">
            Gate 0 Foundation Complete · {mastery.completed}/{mastery.total} ({mastery.pct}%)
          </span>
          <h2 className="mt-3 text-xl font-bold tracking-tight text-[#F8FAFC]">
            You mastered all 5 Socratic core habits!
          </h2>
          <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-[#CBD5E1]">
            Opening tempo, loose-piece scanning, royal forks, absolute pins, and back-rank safety checks are locked in. Choose your next training track — or click any lesson on the left to replay it in review mode.
          </p>

          <div className="mt-5 grid w-full max-w-lg gap-2 sm:grid-cols-3">
            <Link
              href="/learn?tab=endgame"
              className="rounded-xl bg-[#F59E0B] px-3 py-2.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
            >
              Endgame Lab →
            </Link>
            <Link
              href="/learn/vision"
              className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2.5 text-xs font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
            >
              Board-Vision Lab →
            </Link>
            <Link
              href="/openings"
              className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2.5 text-xs font-bold text-[#E2E8F0] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              Openings →
            </Link>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => selectLesson(0, true)}
              className="rounded-xl border border-[#334155] bg-[#0F172A] px-3.5 py-1.5 text-xs font-semibold text-[#CBD5E1] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              Replay Lesson 1
            </button>
            <button
              type="button"
              data-testid="gate0-reset-track-btn"
              onClick={handleResetTrack}
              className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-950/60"
            >
              Reset Track
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Center Column: Interactive Board */}
          <section className="order-1 flex min-h-0 flex-col items-center justify-center rounded-2xl border border-[#334155] bg-[#1E293B] p-2.5 lg:order-none">
            <div className="mb-1.5 flex w-full max-w-[min(100%,calc(100dvh-320px))] items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#F8FAFC]">
                  {activeLesson.title}
                </p>
                <p className="truncate text-[11px] text-[#94A3B8]">
                  Opponent played{" "}
                  <span className="font-mono font-semibold text-[#F8FAFC]">
                    {activeLesson.opponentLastMoveSan}
                  </span>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {isPreviouslyCompleted && !completedNow && (
                  <span className="whitespace-nowrap rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-500/35">
                    ✓ Completed · Replay
                  </span>
                )}
                <span
                  data-testid="socratic-board-lock-badge"
                  className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${
                    boardUnlocked
                      ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                      : completedNow
                        ? "bg-[#F59E0B]/20 text-[#FBBF24] ring-1 ring-[#F59E0B]/40"
                        : "bg-[#0F172A] text-[#CBD5E1] ring-1 ring-[#334155]"
                  }`}
                >
                  {completedNow
                    ? "Mastered"
                    : boardUnlocked
                      ? "Board Unlocked"
                      : `Step ${currentStep}/5 · Locked`}
                </span>
              </div>
            </div>

            <div className="w-full max-w-[min(100%,calc(100dvh-320px))] aspect-square">
              <ChessgroundBoard
                fen={boardFen}
                orientation={activeLesson.orientation}
                turnColor={turnColor}
                dests={dests}
                lastMove={executedFen ? undefined : activeLesson.lastMove}
                inCheck={inCheck}
                theme={theme}
                autoShapes={autoShapes}
                syncToken={syncToken}
                onMove={handleMove}
              />
            </div>

            <div className="mt-2 flex w-full max-w-[min(100%,calc(100dvh-320px))] shrink-0 items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
              <button
                type="button"
                onClick={() => setShowHint((v) => !v)}
                className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
              >
                {showHint ? "Hide Arrow Hint" : "Show Arrow Hint"}
              </button>
              <div className="flex items-center gap-1.5">
                {allCompleted && (
                  <button
                    type="button"
                    onClick={() => setReplayingLesson(false)}
                    className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                  >
                    Summary
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => selectLesson(lessonIdx, true)}
                  className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#475569]"
                >
                  Restart Lesson
                </button>
              </div>
            </div>
          </section>

          {/* Right Column: 5-Step Socratic Coaching Panel */}
          <aside className="order-3 flex min-h-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-3 lg:order-none">
            <div className="shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
                  5-Step Socratic Coach
                </h2>
                <span className="font-mono text-[11px] tabular-nums text-[#94A3B8]">
                  Mistakes: {mistakesInLesson}
                </span>
              </div>

              <div className="mt-2 grid grid-cols-5 gap-1">
                {STEP_LABELS.map((s) => {
                  const active = s.num === currentStep;
                  const done = completedNow || s.num < currentStep;
                  return (
                    <div
                      key={s.num}
                      className={`rounded-md px-1 py-1 text-center text-[9px] font-bold leading-tight ${
                        active
                          ? "bg-[#F59E0B] text-[#0F172A]"
                          : done
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-[#0F172A] text-[#64748B]"
                      }`}
                    >
                      {s.label}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-2.5 flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
              {activeQuestionStep ? (
                <>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                    Step {activeQuestionStep.step} — {activeQuestionStep.title}
                  </p>
                  <p className="mt-1 text-sm font-semibold leading-snug text-[#F8FAFC]">
                    {activeQuestionStep.prompt}
                  </p>

                  <div className="mt-2.5 space-y-1.5">
                    {activeQuestionStep.options.map((opt) => {
                      const picked = selectedOption === opt.id;
                      const isCorrect = (
                        activeQuestionStep.acceptedOptionIds ?? [
                          activeQuestionStep.correctOptionId,
                        ]
                      ).includes(opt.id);
                      const styleClass = picked
                        ? isCorrect
                          ? "border-emerald-400 bg-emerald-500/15 text-[#F8FAFC]"
                          : "border-rose-400 bg-rose-500/15 text-[#F8FAFC]"
                        : "border-[#334155] bg-[#0F172A] text-[#E2E8F0] hover:border-[#F59E0B]/60";
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`socratic-option-${opt.id}`}
                          onClick={() => handleChooseOption(opt.id)}
                          className={`w-full rounded-xl border px-3 py-2 text-left text-xs leading-snug transition-colors ${styleClass}`}
                        >
                          <span className="mr-1.5 font-mono font-bold uppercase text-[#FBBF24]">
                            {opt.id}.
                          </span>
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {feedback && (
                    <div
                      data-testid="socratic-feedback"
                      className={`mt-2.5 rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                        feedback.correct
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                      }`}
                    >
                      {feedback.text}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                      Step 5 — Move Execution
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[#F8FAFC]">
                      {completedNow
                        ? activeLesson.completionTakeaway
                        : activeLesson.step5Instruction}
                    </p>
                  </div>
                  {feedback && (
                    <div
                      data-testid="socratic-feedback"
                      className={`rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                        feedback.correct
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                          : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                      }`}
                    >
                      {feedback.text}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-2.5 shrink-0 border-t border-[#334155] pt-2">
              {activeQuestionStep ? (
                <button
                  type="button"
                  data-testid="socratic-next-step-btn"
                  disabled={!feedback?.correct}
                  onClick={handleAdvanceStep}
                  className={`w-full rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-wide transition-colors ${
                    feedback?.correct
                      ? "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                      : "cursor-not-allowed border border-[#334155] bg-[#0F172A] text-[#64748B]"
                  }`}
                >
                  {currentStep === 4
                    ? "Unlock Board (Step 5) →"
                    : `Continue to Step ${currentStep + 1} →`}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="socratic-next-lesson-btn"
                  disabled={!completedNow}
                  onClick={() => {
                    if (lessonIdx + 1 < lessons.length) {
                      selectLesson(lessonIdx + 1, true);
                    } else {
                      setReplayingLesson(false);
                    }
                  }}
                  className={`w-full rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-wide transition-colors ${
                    completedNow
                      ? "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                      : "cursor-not-allowed border border-[#334155] bg-[#0F172A] text-[#64748B]"
                  }`}
                >
                  {lessonIdx + 1 < lessons.length
                    ? "Next Gate 0 Lesson →"
                    : "View Gate 0 Summary →"}
                </button>
              )}
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
