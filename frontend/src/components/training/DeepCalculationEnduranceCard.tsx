"use client";

import {
  ENDURANCE_CLOCK_SECONDS,
  formatCountdownClock,
  type CctEvaluationResult,
  type EnduranceMetricsSummary,
  type EndurancePuzzle,
} from "@/lib/chess/enduranceMode";

interface DeepCalculationEnduranceCardProps {
  puzzle: EndurancePuzzle;
  puzzleIndex: number;
  totalPuzzles: number;
  plyIndex: number;
  secondsLeft: number;
  status: "running" | "wrong" | "solved" | "timeout";
  selectedChecks: string[];
  selectedCaptures: string[];
  threatScanned: boolean;
  cctEval: CctEvaluationResult;
  metrics: EnduranceMetricsSummary;
  baselineLateGameErrors?: number;
  onToggleCheck: (san: string) => void;
  onToggleCapture: (san: string) => void;
  onToggleThreatScanned: () => void;
  onRetry: () => void;
  onNext: () => void;
  manualUnlocked?: boolean;
  onManualUnlock?: () => void;
  hideClock?: boolean;
}

export function DeepCalculationEnduranceCard({
  puzzle,
  puzzleIndex,
  totalPuzzles,
  plyIndex,
  secondsLeft,
  status,
  selectedChecks,
  selectedCaptures,
  threatScanned,
  cctEval,
  metrics,
  baselineLateGameErrors = 0,
  onToggleCheck,
  onToggleCapture,
  onToggleThreatScanned,
  onRetry,
  onNext,
  manualUnlocked = false,
  onManualUnlock,
  hideClock = false,
}: DeepCalculationEnduranceCardProps) {
  const clockPct = Math.max(
    0,
    Math.min(100, (secondsLeft / ENDURANCE_CLOCK_SECONDS) * 100),
  );
  const lowTime = secondsLeft <= 20;
  const isUnlocked = cctEval.unlocked || manualUnlocked;
  const validChecksCount = selectedChecks.filter((s) =>
    puzzle.cct.checks.includes(s),
  ).length;
  const validCapturesCount = selectedCaptures.filter((s) =>
    puzzle.cct.captures.includes(s),
  ).length;
  const checksComplete = cctEval.missingChecks === 0 && cctEval.wrongChecks === 0;
  const capturesComplete =
    cctEval.missingCaptures === 0 && cctEval.wrongCaptures === 0;
  const cctItemsPending = !checksComplete || !capturesComplete;

  return (
    <section
      data-testid="endurance-mode-card"
      className="space-y-2.5 rounded-2xl border border-[#F59E0B]/40 bg-[#1E293B] p-3 shadow-xs"
    >
      {/* Header & 90s Countdown Clock */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-[#F59E0B] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#0F172A]">
              Deep Calculation
            </span>
            <span
              data-testid="endurance-source-badge"
              className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ring-1 ${
                puzzle.source === "user_study"
                  ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/35"
                  : puzzle.source === "user_game"
                    ? "bg-sky-500/15 text-sky-300 ring-sky-500/35"
                    : "bg-[#0F172A] text-[#CBD5E1] ring-[#475569]"
              }`}
            >
              {puzzle.sourceLabel}
              {typeof puzzle.rating === "number" ? ` · ${puzzle.rating}` : ""}
            </span>
            <span className="font-mono text-[10px] font-bold tabular-nums text-[#CBD5E1]">
              {puzzleIndex + 1}/{totalPuzzles} · Move {puzzle.moveNumber}
            </span>
            {puzzle.isPostMove22 && (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-bold text-rose-200 ring-1 ring-rose-500/35">
                Move 22+
              </span>
            )}
          </div>
          <h3 className="mt-1 truncate text-xs font-bold text-[#F8FAFC]">
            {puzzle.title} ({puzzle.totalPlies} plies)
          </h3>
          <p className="text-[10px] text-[#94A3B8]">
            {puzzle.motif} · {puzzle.orientation === "white" ? "White" : "Black"} to move
          </p>
        </div>

        <div className="shrink-0 text-right">
          {!hideClock && (
            <div
              data-testid="endurance-clock"
              className={`rounded-lg border px-2 py-1 font-mono text-sm font-bold tabular-nums ${
                status === "solved"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : status === "timeout" || lowTime
                    ? "border-rose-500/50 bg-rose-500/20 text-rose-200"
                    : "border-[#F59E0B]/50 bg-[#0F172A] text-[#FBBF24]"
              }`}
            >
              {formatCountdownClock(secondsLeft)}
            </div>
          )}
          <p className={`${hideClock ? "" : "mt-0.5 "}text-[9px] tabular-nums text-[#94A3B8]`}>
            Ply {Math.min(plyIndex, puzzle.totalPlies)}/{puzzle.totalPlies}
          </p>
        </div>
      </div>

      {/* Countdown Progress Bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            status === "solved"
              ? "bg-emerald-500"
              : status === "timeout" || lowTime
                ? "bg-rose-500"
                : "bg-[#F59E0B]"
          }`}
          style={{ width: `${clockPct}%` }}
        />
      </div>

      {/* CCT Lock Panel */}
      <div
        data-testid="endurance-cct-panel"
        className={`rounded-xl border p-2.5 text-[11px] ${
          isUnlocked
            ? "border-emerald-500/40 bg-emerald-500/10"
            : "border-[#F59E0B]/35 bg-[#0F172A]/90"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`font-bold ${
              isUnlocked ? "text-emerald-300" : "text-[#FBBF24]"
            }`}
          >
            {isUnlocked
              ? manualUnlocked && !cctEval.unlocked
                ? `🔓 Board Unlocked — Execute ${puzzle.totalPlies}-ply mate`
                : `🔓 CCT Unlocked — Execute ${puzzle.totalPlies}-ply mate`
              : "🔒 CCT Lock Active — Board Locked"}
          </span>
          {!isUnlocked && status === "running" && onManualUnlock && (
            <button
              type="button"
              data-testid="cct-manual-unlock-btn"
              disabled={cctItemsPending}
              onClick={onManualUnlock}
              aria-describedby={cctItemsPending ? "cct-unlock-helper" : undefined}
              title={
                cctItemsPending
                  ? "Select all forcing checks & captures to unlock"
                  : "Unlock board to play the forcing sequence directly"
              }
              className={`shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                cctItemsPending
                  ? "cursor-not-allowed border-[#334155] bg-[#1E293B]/60 text-[#64748B]"
                  : "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FBBF24] hover:bg-[#F59E0B]/25"
              }`}
            >
              Unlock board
            </button>
          )}
        </div>
        {!isUnlocked && status === "running" && cctItemsPending && (
          <p
            id="cct-unlock-helper"
            data-testid="cct-unlock-helper"
            className="mt-0.5 text-[10px] text-[#94A3B8]"
          >
            Select all forcing checks &amp; captures to unlock
          </p>
        )}
        <p className="mt-0.5 text-[10px] leading-snug text-[#CBD5E1]">
          {manualUnlocked && !cctEval.unlocked
            ? "Board unlocked manually — play the forcing sequence directly on the board."
            : cctEval.statusMessage}
        </p>

        {/* Checks */}
        <div className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-[#94A3B8]">
              1. Forcing Checks ({validChecksCount}/{puzzle.cct.checks.length})
            </p>
            {checksComplete && (
              <span className="text-[9px] font-bold text-emerald-300">
                ✓ Complete
              </span>
            )}
          </div>
          {puzzle.cct.checkCandidates.length === 0 ? (
            <p className="mt-1 inline-flex items-center rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
              ✓ None (0 checks available)
            </p>
          ) : (
            <div className="mt-1 flex flex-wrap gap-1">
              {puzzle.cct.checkCandidates.map((san) => {
                const selected = selectedChecks.includes(san);
                const isReal = puzzle.cct.checks.includes(san);
                return (
                  <button
                    key={san}
                    type="button"
                    data-testid={`cct-check-btn-${san}`}
                    aria-pressed={selected}
                    disabled={isUnlocked || status !== "running"}
                    onClick={() => onToggleCheck(san)}
                    className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                      selected
                        ? isReal
                          ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                          : "border-rose-400 bg-rose-500/20 text-rose-200"
                        : "border-[#334155] bg-[#1E293B] text-[#E2E8F0] hover:border-[#F59E0B]/60"
                    } disabled:opacity-75`}
                  >
                    {san}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Captures */}
        <div className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-[#94A3B8]">
              2. Legal Captures ({validCapturesCount}/{puzzle.cct.captures.length})
            </p>
            {capturesComplete && (
              <span className="text-[9px] font-bold text-emerald-300">
                ✓ Complete
              </span>
            )}
          </div>
          {puzzle.cct.captures.length === 0 ? (
            <p className="mt-1 inline-flex items-center rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
              ✓ None (0 captures available)
            </p>
          ) : (
            <div className="mt-1 flex flex-wrap gap-1">
              {puzzle.cct.captureCandidates.map((san) => {
                const selected = selectedCaptures.includes(san);
                const isReal = puzzle.cct.captures.includes(san);
                return (
                  <button
                    key={san}
                    type="button"
                    data-testid={`cct-capture-btn-${san}`}
                    aria-pressed={selected}
                    disabled={isUnlocked || status !== "running"}
                    onClick={() => onToggleCapture(san)}
                    className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                      selected
                        ? isReal
                          ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                          : "border-rose-400 bg-rose-500/20 text-rose-200"
                        : "border-[#334155] bg-[#1E293B] text-[#E2E8F0] hover:border-[#F59E0B]/60"
                    } disabled:opacity-75`}
                  >
                    {san}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Threat scan confirmation */}
        <div className="mt-2">
          <button
            type="button"
            data-testid="cct-threat-toggle"
            aria-pressed={threatScanned}
            disabled={isUnlocked || status !== "running"}
            onClick={onToggleThreatScanned}
            className={`flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors ${
              threatScanned
                ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-100"
                : "border-[#334155] bg-[#1E293B] text-[#CBD5E1] hover:border-[#F59E0B]/60"
            }`}
          >
            <span
              className={`mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border text-[9px] font-bold ${
                threatScanned
                  ? "border-emerald-400 bg-emerald-500 text-[#0F172A]"
                  : "border-[#64748B]"
              }`}
            >
              {threatScanned ? "✓" : ""}
            </span>
            <span className="text-[10px] leading-tight">
              <strong className="block text-[#F8FAFC]">3. Threat Scan Confirmed</strong>
              <span className="text-[#94A3B8]">{puzzle.cct.threatNote}</span>
            </span>
          </button>
        </div>
      </div>

      {/* Run Outcome / Controls */}
      {status !== "running" && (
        <div
          data-testid="endurance-outcome-banner"
          className={`rounded-xl border px-2.5 py-2 text-[11px] ${
            status === "solved"
              ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-100"
              : "border-rose-500/45 bg-rose-950/40 text-rose-100"
          }`}
        >
          <p className="font-bold">
            {status === "solved"
              ? `✓ Sequence solved with ${formatCountdownClock(secondsLeft)} left!`
              : status === "timeout"
                ? `⏱ Flagged (00:00) — Calculation Cutoff at ply ${plyIndex}/${puzzle.totalPlies}.`
                : `Calculation Cutoff — wrong forcing move at ply ${plyIndex + 1}/${puzzle.totalPlies}.`}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[10px] font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              Retry Puzzle
            </button>
            <button
              type="button"
              data-testid="endurance-next-btn"
              onClick={onNext}
              className="flex-1 rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[10px] font-bold text-[#0F172A] hover:bg-[#D97706]"
            >
              Next Endurance Puzzle →
            </button>
          </div>
        </div>
      )}

      {/* Calculation Cutoff & Move 22+ Fatigue Telemetry */}
      <div
        data-testid="endurance-telemetry"
        className="grid grid-cols-3 gap-1.5 rounded-xl border border-[#334155] bg-[#0F172A]/85 p-2 text-center"
      >
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-wide text-[#94A3B8]">
            Cutoff Rate
          </p>
          <p className="font-mono text-xs font-bold tabular-nums text-[#FBBF24]">
            {metrics.totalRuns > 0 ? `${metrics.calculationCutoffRatePct}%` : "—"}
          </p>
        </div>
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-wide text-[#94A3B8]">
            Move 22+ Acc
          </p>
          <p className="font-mono text-xs font-bold tabular-nums text-[#F8FAFC]">
            {metrics.postMove22AccuracyPct !== null
              ? `${metrics.postMove22AccuracyPct}%`
              : baselineLateGameErrors > 0
                ? `${baselineLateGameErrors} err`
                : "—"}
          </p>
        </div>
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-wide text-[#94A3B8]">
            Solved
          </p>
          <p className="font-mono text-xs font-bold tabular-nums text-emerald-300">
            {metrics.solvedRuns}/{metrics.totalRuns}
          </p>
        </div>
      </div>
    </section>
  );
}
