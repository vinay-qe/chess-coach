"use client";

import { useEffect, useMemo, useState } from "react";
import { Chess, type Square } from "chess.js";
import {
  evaluateCandidateBlunderCheck,
  type BoardVisionReport,
  type ProphylaxisGoal,
} from "@/lib/chess/threatLab";
import type { MistakePuzzleItem } from "@/lib/training/hub";

export type ThreatLabStep = 1 | 2 | 3 | 4 | 5 | 6;

export interface ThreatLabDrillProps {
  item: MistakePuzzleItem;
  vision: BoardVisionReport;
  status: "prompt" | "miss" | "solved";
  step: ThreatLabStep;
  onStepChange: (next: ThreatLabStep) => void;
  firstInstinctUci: string | null;
  onFirstInstinctChange: (uci: string, san: string) => void;
  onHighlightSquares?: (squares: Square[]) => void;
  lastComparison: {
    firstInstinctSan: string;
    finalSan: string;
    blunderPrevented: boolean;
  } | null;
}

const STEP_LABELS: Array<{ id: ThreatLabStep; short: string }> = [
  { id: 1, short: "Scan" },
  { id: 2, short: "Cand" },
  { id: 3, short: "Reply" },
  { id: 4, short: "Proph" },
  { id: 5, short: "Check" },
  { id: 6, short: "Play" },
];

const PROPHYLAXIS_OPTIONS: Array<{ id: ProphylaxisGoal; label: string }> = [
  { id: "defend_loose", label: "Defend loose piece" },
  { id: "stop_check_king", label: "Protect king / stop check" },
  { id: "prevent_tactic", label: "Prevent fork / pin" },
  { id: "control_break", label: "Neutralize center break" },
];

/**
 * 6-Step Anti-Hope Decision Loop (Task 1.6).
 * Locks board movement until the player completes Safety Scan + 10s check,
 * Candidate List, Best Reply, Prophylaxis, and Post-Move Blunder Check.
 */
export function ThreatLabDrill({
  item,
  vision,
  status,
  step,
  onStepChange,
  firstInstinctUci,
  onFirstInstinctChange,
  onHighlightSquares,
  lastComparison,
}: ThreatLabDrillProps) {
  const [countdown, setCountdown] = useState<number>(10);
  const [timerRunning, setTimerRunning] = useState<boolean>(false);
  const [selectedThreatKey, setSelectedThreatKey] = useState<string | null>(null);
  const [noThreatConfirmed, setNoThreatConfirmed] = useState<boolean>(false);
  const [selectedCandidates, setSelectedCandidates] = useState<string[]>([]);
  const [replyConfirmed, setReplyConfirmed] = useState<boolean>(false);
  const [prophylaxisGoal, setProphylaxisGoal] = useState<ProphylaxisGoal | null>(null);
  const [pickedSafeUci, setPickedSafeUci] = useState<string | null>(null);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const allLegalMoves = useMemo(() => {
    try {
      const c = new Chess(item.fen);
      return c.moves({ verbose: true }).map((mv) => ({
        uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
        san: mv.san,
      }));
    } catch {
      return [];
    }
  }, [item.fen]);

  const candidateChecks = useMemo(
    () =>
      selectedCandidates.map((uci) => evaluateCandidateBlunderCheck(item.fen, uci)),
    [item.fen, selectedCandidates],
  );

  const primaryCheck = candidateChecks[0] ?? null;

  function toggleCandidate(uci: string) {
    setSelectedCandidates((prev) => {
      if (prev.includes(uci)) return prev.filter((x) => x !== uci);
      if (prev.length >= 3) return [...prev.slice(1), uci];
      return [...prev, uci];
    });
  }

  const boardLocked = step < 6 && status !== "solved";
  const threatConfirmed = Boolean(selectedThreatKey) || noThreatConfirmed;
  const step1Ready = Boolean(firstInstinctUci) && threatConfirmed;

  return (
    <section
      data-testid="threat-lab-drill"
      aria-label="Threat Lab 6-Step Anti-Hope Decision Loop"
      className="rounded-2xl border border-[#334155] bg-[#1E293B] p-3 text-xs text-[#F8FAFC]"
    >
      {/* Header */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#FBBF24]">
            Threat Lab · 6-Step Anti-Hope Loop
          </h3>
        </div>
        <span
          data-testid="threat-lab-lock-badge"
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
            boardLocked
              ? "border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FBBF24]"
              : "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
          }`}
        >
          {boardLocked ? "Board Locked · Scan First" : "Board Unlocked"}
        </span>
      </div>

      {/* 6-Step Progress Stepper */}
      <div className="mb-2 grid grid-cols-6 gap-1">
        {STEP_LABELS.map((s) => {
          const active = step === s.id;
          const done = step > s.id || status === "solved";
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                if (done || active) onStepChange(s.id);
              }}
              disabled={!done && !active}
              className={`rounded-lg border px-1 py-1 text-center text-[10px] font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                active
                  ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                  : done
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-[#334155] bg-[#0F172A]/60 text-[#94A3B8] disabled:cursor-not-allowed"
              }`}
            >
              {s.id}. {s.short}
            </button>
          );
        })}
      </div>

      {/* Step 1: Safety Scan + 10-Second Check + First Instinct */}
      {step === 1 && (
        <div className="space-y-2">
          {/* First Instinct Capture */}
          <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2">
            <label
              htmlFor="first-instinct-select"
              className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]"
            >
              1a. Lock Your First Instinct (Before Scanning)
            </label>
            <select
              id="first-instinct-select"
              value={firstInstinctUci ?? ""}
              onChange={(e) => {
                const uci = e.target.value;
                const found = allLegalMoves.find((m) => m.uci === uci);
                if (found) onFirstInstinctChange(found.uci, found.san);
              }}
              className="w-full rounded-lg border border-[#475569] bg-[#1E293B] px-2.5 py-1 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
            >
              <option value="">Choose your first instinct move…</option>
              {allLegalMoves.map((mv) => (
                <option key={mv.uci} value={mv.uci}>
                  {mv.san}
                </option>
              ))}
            </select>
          </div>

          {/* 10-Second Safety Check */}
          <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]">
                1b. 10-Second Safety Check
              </span>
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="safety-timer-value"
                  className="font-mono text-[11px] font-bold tabular-nums text-[#FBBF24]"
                >
                  {countdown}s
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (countdown === 0) setCountdown(10);
                    setTimerRunning((v) => !v);
                  }}
                  className="rounded-md border border-[#475569] bg-[#1E293B] px-2 py-0.5 text-[10px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B]"
                >
                  {timerRunning ? "Pause" : countdown === 0 ? "Restart" : "Start 10s"}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {vision.safetyChecklist.map((chk) => (
                <div
                  key={chk.id}
                  title={chk.detail}
                  className={`flex items-center justify-between gap-1 rounded-lg border px-2 py-1 text-[10px] ${
                    chk.status === "alert"
                      ? "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FCD34D]"
                      : "border-[#334155] bg-[#1E293B]/60 text-[#CBD5E1]"
                  }`}
                >
                  <span className="truncate">{chk.label}</span>
                  <span className="shrink-0 font-mono font-bold tabular-nums">
                    {chk.count}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Threat Identification Gate */}
          <div className="space-y-1.5 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]">
              1c. Click Opponent&apos;s Key Threat To Unlock Step 2
            </p>
            {vision.opponentThreats.length > 0 ? (
              <div className="space-y-1">
                {vision.opponentThreats.slice(0, 3).map((th) => {
                  const key = `${th.fromSquare}-${th.targetSquare}`;
                  const isSelected = selectedThreatKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      data-testid="threat-select-btn"
                      aria-pressed={isSelected}
                      onClick={() => {
                        setSelectedThreatKey(key);
                        setNoThreatConfirmed(false);
                        onHighlightSquares?.([th.fromSquare, th.targetSquare]);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                        isSelected
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                          : "border-[#475569] bg-[#1E293B] text-[#F8FAFC] hover:border-[#F59E0B]"
                      }`}
                    >
                      <span className="truncate">{th.label}</span>
                      <span
                        className={`ml-2 shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                          isSelected
                            ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-300"
                            : "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24]"
                        }`}
                      >
                        {isSelected ? "✓ Flagged" : "Flag"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                data-testid="threat-select-btn"
                aria-pressed={noThreatConfirmed}
                onClick={() => {
                  setNoThreatConfirmed(true);
                  setSelectedThreatKey(null);
                  onHighlightSquares?.([]);
                }}
                className={`w-full rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                  noThreatConfirmed
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                    : "border-[#475569] bg-[#1E293B] text-[#F8FAFC] hover:border-[#F59E0B]"
                }`}
              >
                {noThreatConfirmed
                  ? "✓ Confirmed: No immediate direct threat"
                  : "Confirm: No direct hanging threat"}
              </button>
            )}
          </div>

          <button
            type="button"
            data-testid="threat-lab-next-2"
            disabled={!step1Ready}
            title={
              step1Ready
                ? "Proceed to Step 2: Candidate List"
                : "Complete 1a (first instinct) and 1c (flag threat) to unlock Step 2"
            }
            onClick={() => onStepChange(2)}
            className="w-full rounded-xl border border-[#F59E0B] bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:border-[#334155] disabled:bg-[#0F172A] disabled:text-[#64748B] disabled:opacity-100"
          >
            Continue to Step 2: Candidate List →
          </button>
        </div>
      )}

      {/* Step 2: Candidate List */}
      {step === 2 && (
        <div className="space-y-2.5">
          <p className="text-[11px] text-[#CBD5E1]">
            Pick <strong className="text-[#F8FAFC]">2–3 candidate moves</strong> before committing to one idea ({selectedCandidates.length}/3 selected).
          </p>
          <div className="flex flex-wrap gap-1.5">
            {vision.candidateMoves.map((mv) => {
              const picked = selectedCandidates.includes(mv.uci);
              return (
                <button
                  key={mv.uci}
                  type="button"
                  data-testid="candidate-move-chip"
                  onClick={() => toggleCandidate(mv.uci)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    picked
                      ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                      : "border-[#475569] bg-[#0F172A] text-[#F8FAFC] hover:border-[#F59E0B]"
                  }`}
                >
                  {mv.san}
                </button>
              );
            })}
          </div>
          <select
            aria-label="Add another legal candidate move"
            value=""
            onChange={(e) => {
              if (e.target.value) toggleCandidate(e.target.value);
            }}
            className="w-full rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1.5 text-[11px] text-[#CBD5E1] focus:border-[#F59E0B] focus:outline-none"
          >
            <option value="">+ Add any other legal candidate…</option>
            {allLegalMoves.map((mv) => (
              <option key={mv.uci} value={mv.uci}>
                {mv.san}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="threat-lab-next-3"
            disabled={selectedCandidates.length < 2}
            onClick={() => onStepChange(3)}
            className="w-full rounded-xl border border-[#F59E0B] bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:border-[#334155] disabled:bg-[#0F172A] disabled:text-[#64748B] disabled:opacity-100"
          >
            Continue to Step 3: Opponent Best Reply →
          </button>
        </div>
      )}

      {/* Step 3: Opponent's Strongest Reply */}
      {step === 3 && (
        <div className="space-y-2.5">
          <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-3">
            <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
              Strongest Immediate Reply Scan
            </p>
            {primaryCheck ? (
              <p className="text-[11px] leading-relaxed text-[#CBD5E1]">
                After <strong className="font-mono text-[#F8FAFC]">{primaryCheck.san}</strong>, watch{" "}
                <strong className="font-mono text-[#FBBF24]">
                  {primaryCheck.opponentBestReply ?? "their developing reply"}
                </strong>
                . {primaryCheck.summary}
              </p>
            ) : (
              <p className="text-[11px] text-[#CBD5E1]">
                Return to Step 2 and pick at least 2 candidates.
              </p>
            )}
          </div>
          <button
            type="button"
            data-testid="threat-lab-next-4"
            onClick={() => {
              setReplyConfirmed(true);
              onStepChange(4);
            }}
            className="w-full rounded-xl bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
          >
            {replyConfirmed
              ? "Continue to Step 4: Prophylaxis →"
              : "I see opponent's best reply → Step 4"}
          </button>
        </div>
      )}

      {/* Step 4: Prophylaxis Check */}
      {step === 4 && (
        <div className="space-y-2.5">
          <p className="text-[11px] text-[#CBD5E1]">
            Tag the main idea your opponent wants next so your move neutralizes it:
          </p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {PROPHYLAXIS_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid="prophylaxis-option-btn"
                onClick={() => setProphylaxisGoal(opt.id)}
                className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors ${
                  prophylaxisGoal === opt.id
                    ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24]"
                    : "border-[#475569] bg-[#0F172A] text-[#F8FAFC] hover:border-[#F59E0B]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="threat-lab-next-5"
            disabled={!prophylaxisGoal}
            onClick={() => onStepChange(5)}
            className="w-full rounded-xl border border-[#F59E0B] bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:border-[#334155] disabled:bg-[#0F172A] disabled:text-[#64748B] disabled:opacity-100"
          >
            Continue to Step 5: Blunder Check →
          </button>
        </div>
      )}

      {/* Step 5: Post-Move Blunder Check */}
      {step === 5 && (
        <div className="space-y-2.5">
          <p className="text-[11px] text-[#CBD5E1]">
            Pick your safest post-scan candidate (0 new hanging pieces preferred):
          </p>
          <div className="space-y-1.5">
            {candidateChecks.map((chk) => (
              <button
                key={chk.uci}
                type="button"
                data-testid="blunder-check-candidate"
                onClick={() => setPickedSafeUci(chk.uci)}
                className={`flex w-full items-start justify-between gap-2 rounded-xl border px-3 py-2 text-left text-[11px] transition-colors ${
                  pickedSafeUci === chk.uci
                    ? "border-[#F59E0B] bg-[#F59E0B]/15"
                    : "border-[#334155] bg-[#0F172A]/80 hover:border-[#475569]"
                }`}
              >
                <div className="min-w-0">
                  <span className="font-mono font-bold text-[#F8FAFC]">
                    {chk.san}
                  </span>
                  <p className="mt-0.5 text-[10px] text-[#CBD5E1]">
                    {chk.summary}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    chk.isSafe
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-rose-500/20 text-rose-300"
                  }`}
                >
                  {chk.isSafe ? "Safe" : "Risky"}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="threat-lab-unlock-btn"
            disabled={!pickedSafeUci}
            onClick={() => onStepChange(6)}
            className="w-full rounded-xl border border-[#F59E0B] bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:border-[#334155] disabled:bg-[#0F172A] disabled:text-[#64748B] disabled:opacity-100"
          >
            Unlock Board &amp; Play Safe Move →
          </button>
        </div>
      )}

      {/* Step 6: Play & First Instinct vs. Post-Scan Comparison */}
      {step === 6 && (
        <div className="space-y-2">
          {status === "solved" && lastComparison ? (
            <div
              data-testid="threat-lab-comparison"
              className={`rounded-xl border p-3 text-[11px] leading-relaxed ${
                lastComparison.blunderPrevented
                  ? "border-emerald-500/45 bg-emerald-950/40 text-emerald-100"
                  : "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F8FAFC]"
              }`}
            >
              <p className="font-bold">
                {lastComparison.blunderPrevented
                  ? "✓ Anti-Hope Loop Prevented a Blunder!"
                  : "✓ Verified Safe Choice"}
              </p>
              <p className="mt-1 text-[#CBD5E1]">
                First instinct:{" "}
                <span className="font-mono font-bold text-[#F8FAFC]">
                  {lastComparison.firstInstinctSan}
                </span>{" "}
                → Post-scan:{" "}
                <span className="font-mono font-bold text-[#FBBF24]">
                  {lastComparison.finalSan}
                </span>
              </p>
            </div>
          ) : (
            <p className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
              Board unlocked — play your safest move on the chessboard now!
            </p>
          )}
        </div>
      )}
    </section>
  );
}
