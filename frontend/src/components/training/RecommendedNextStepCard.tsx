"use client";

import { useState } from "react";
import Link from "next/link";
import type { ReactCoachResult } from "@/lib/training/adaptiveCoach";

interface RecommendedNextStepCardProps {
  result: ReactCoachResult;
  compact?: boolean;
  summaryPill?: boolean;
  topWeaknessLabel?: string | null;
  weakestPhaseLabel?: string | null;
}

const STAGE_PILL_STYLE: Record<string, string> = {
  New: "border-slate-500/40 bg-slate-500/15 text-slate-200",
  Learning: "border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FBBF24]",
  Review: "border-sky-500/40 bg-sky-500/15 text-sky-300",
  Mastered: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
};

export function RecommendedNextStepCard({
  result,
  compact = false,
  summaryPill = false,
  topWeaknessLabel = null,
  weakestPhaseLabel = null,
}: RecommendedNextStepCardProps) {
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const { observation, bottlenecks, plan, store } = result;
  const focus = plan.primaryFocus;
  const topBottleneck = bottlenecks[0] ?? null;

  const normFocus = focus.motifLabel.trim().toLowerCase();
  const normTop = (topWeaknessLabel ?? "").trim().toLowerCase();
  const isAligned = Boolean(
    normTop &&
      normFocus &&
      (normFocus === normTop ||
        normFocus.includes(normTop) ||
        normTop.includes(normFocus)),
  );
  const isMotifEloOverride = Boolean(
    !isAligned && (topWeaknessLabel || weakestPhaseLabel) && topBottleneck,
  );
  const alignmentTag = isAligned
    ? {
        label: "Aligned · Top Weakness",
        title: "Matches Top Root-Cause Family in Primary Weaknesses",
        className:
          "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      }
    : isMotifEloOverride && topBottleneck
      ? {
          label: `Motif Elo Priority · gap ${focus.gapScore}`,
          title: `Motif Elo (${topBottleneck.motifElo}/${topBottleneck.tierTargetElo}) overrides ${topWeaknessLabel ?? weakestPhaseLabel}`,
          className: "border-sky-500/40 bg-sky-500/15 text-sky-300",
        }
      : null;

  return (
    <section
      data-testid="react-coach-card"
      aria-label="Recommended Next Step"
      className={
        summaryPill
          ? "rounded-2xl border border-[#F59E0B]/35 bg-[#1E293B] px-3.5 py-2"
          : `rounded-2xl border border-[#F59E0B]/35 bg-gradient-to-br from-[#1E293B] via-[#1E293B] to-[#0F172A] ${
              compact ? "p-3" : "p-4 sm:p-5"
            }`
      }
    >
      {summaryPill ? (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
          <div
            data-testid="react-primary-focus"
            className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="shrink-0 rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                Recommended Next Step
              </span>
              {alignmentTag && (
                <span
                  data-testid="react-focus-alignment-tag"
                  title={alignmentTag.title}
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${alignmentTag.className}`}
                >
                  {alignmentTag.label}
                </span>
              )}
            </div>
            <h2 className="min-w-0 line-clamp-2 text-xs font-bold text-[#F8FAFC] sm:line-clamp-none sm:truncate">
              {focus.title}
            </h2>
            <span className="hidden shrink-0 rounded-full border border-[#334155] bg-[#0F172A] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1] sm:inline-flex">
              {observation.baseline.label}
            </span>
          </div>

          <div className="flex w-full shrink-0 items-center gap-1.5 sm:w-auto">
            <Link
              href={focus.ctaHref}
              data-testid="react-primary-cta"
              className="inline-flex min-h-[40px] w-full items-center justify-center whitespace-nowrap rounded-lg bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] sm:min-h-0 sm:w-auto sm:py-1"
            >
              {focus.ctaLabel}
            </Link>
            <button
              type="button"
              data-testid="react-telemetry-toggle"
              aria-expanded={telemetryOpen}
              onClick={() => setTelemetryOpen((v) => !v)}
              className="hidden items-center gap-1 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#F59E0B]/50 hover:text-[#FBBF24] sm:inline-flex"
            >
              <span>{telemetryOpen ? "Hide Trace" : "ReAct Trace"}</span>
              {plan.suppressedClutterCount > 0 && !telemetryOpen && (
                <span className="rounded bg-[#1E293B] px-1 py-px font-mono text-[10px] text-[#94A3B8]">
                  +{plan.suppressedClutterCount}
                </span>
              )}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5" data-testid="react-primary-focus">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                  Recommended Next Step
                </span>
                {alignmentTag && (
                  <span
                    data-testid="react-focus-alignment-tag"
                    title={alignmentTag.title}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${alignmentTag.className}`}
                  >
                    {alignmentTag.label}
                  </span>
                )}
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    STAGE_PILL_STYLE[focus.stage] ?? STAGE_PILL_STYLE.New
                  }`}
                >
                  {focus.stage}
                </span>
                <span className="hidden rounded-full border border-[#334155] bg-[#0F172A] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1] sm:inline-flex">
                  {observation.baseline.label}
                </span>
                <span className="rounded-full border border-[#334155] bg-[#0F172A] px-2 py-0.5 text-[10px] text-[#94A3B8]">
                  {focus.transferBadge}
                </span>
              </div>

              <h2
                className={`font-extrabold tracking-tight text-[#F8FAFC] ${
                  compact ? "text-sm" : "text-base sm:text-lg"
                }`}
              >
                {focus.title}
              </h2>
              <p className="max-w-3xl text-xs leading-relaxed text-[#CBD5E1]">
                {focus.reason}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Link
                href={focus.ctaHref}
                data-testid="react-primary-cta"
                className="inline-flex min-h-[38px] items-center justify-center whitespace-nowrap rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
              >
                {focus.ctaLabel}
              </Link>
              <button
                type="button"
                data-testid="react-telemetry-toggle"
                aria-expanded={telemetryOpen}
                onClick={() => setTelemetryOpen((v) => !v)}
                className="hidden min-h-[38px] items-center gap-1 whitespace-nowrap rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-[11px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#F59E0B]/50 hover:text-[#FBBF24] sm:inline-flex"
              >
                <span>{telemetryOpen ? "Hide Coach Trace" : "ReAct Trace"}</span>
                {plan.suppressedClutterCount > 0 && !telemetryOpen && (
                  <span className="rounded bg-[#1E293B] px-1 py-px font-mono text-[10px] text-[#94A3B8]">
                    +{plan.suppressedClutterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* At most 3 prioritized tasks */}
          <div
            data-testid="react-task-list"
            className={`mt-3 grid gap-2 ${
              compact ? "sm:grid-cols-3" : "md:grid-cols-3"
            }`}
          >
            {plan.tasks.slice(0, 3).map((task) => (
              <Link
                key={task.id}
                href={task.href}
                data-testid={`react-task-${task.priority}`}
                className="group flex min-w-0 items-start justify-between gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5 transition-colors hover:border-[#F59E0B]/60 hover:bg-[#0F172A]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold text-[#FBBF24]">
                      #{task.priority}
                    </span>
                    <span className="rounded bg-[#1E293B] px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-[#CBD5E1]">
                      {task.badge}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs font-bold text-[#F8FAFC] group-hover:text-[#FBBF24]">
                    {task.title}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-[#94A3B8]">
                    {task.subtitle}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-[#64748B] group-hover:text-[#FBBF24]">
                  →
                </span>
              </Link>
            ))}
          </div>
        </>
      )}

      {/* Collapsible Secondary Diagnostics (Observe -> Reason -> Act -> Adapt) */}
      {telemetryOpen && (
        <div
          data-testid="react-telemetry-drawer"
          className="mt-3 space-y-3 rounded-xl border border-[#334155] bg-[#0F172A]/90 p-3 text-[11px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#334155]/70 pb-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
              Observe → Reason → Act → Adapt (Deterministic · Zero LLM)
            </span>
            <span className="font-mono text-[10px] text-[#94A3B8]">
              Target Elo: {observation.baseline.targetElo} · Clock Tags:{" "}
              {observation.clkTaggedGames}/{observation.totalGames}g · Pace:{" "}
              {observation.calibrationBadge}
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-[#334155]/80 bg-[#1E293B]/60 p-2">
              <p className="text-[10px] text-[#94A3B8]">Phase Accuracy</p>
              <p className="mt-0.5 font-mono text-[11px] text-[#F8FAFC]">
                O:{observation.phaseAccuracy.opening.accuracyPct}% · M:
                {observation.phaseAccuracy.middlegame.accuracyPct}% · E:
                {observation.phaseAccuracy.endgame.accuracyPct}%
              </p>
            </div>
            <div className="rounded-lg border border-[#334155]/80 bg-[#1E293B]/60 p-2">
              <p className="text-[10px] text-[#94A3B8]">SM-2 Mastery</p>
              <p className="mt-0.5 font-mono text-[11px] text-[#F8FAFC]">
                N:{observation.sm2Counts.New} L:{observation.sm2Counts.Learning} R:
                {observation.sm2Counts.Review} M:{observation.sm2Counts.Mastered}
              </p>
            </div>
            <div className="rounded-lg border border-[#334155]/80 bg-[#1E293B]/60 p-2">
              <p className="text-[10px] text-[#94A3B8]">Matched Bot</p>
              <p className="mt-0.5 font-mono text-[11px] text-[#FBBF24]">
                {focus.botLabel}
              </p>
            </div>
            <div className="rounded-lg border border-[#334155]/80 bg-[#1E293B]/60 p-2">
              <p className="text-[10px] text-[#94A3B8]">Last Adaptation</p>
              <p className="mt-0.5 truncate text-[11px] text-[#CBD5E1]">
                {store.lastActionNote ?? "No drill adapted yet"}
              </p>
            </div>
          </div>

          {bottlenecks.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-left font-mono text-[10px]">
                <thead>
                  <tr className="border-b border-[#334155] text-[#94A3B8]">
                    <th className="py-1 pr-2 font-semibold">Motif</th>
                    <th className="py-1 pr-2 font-semibold">Share</th>
                    <th className="py-1 pr-2 font-semibold">Elo / Target</th>
                    <th className="py-1 pr-2 font-semibold">Gap Score</th>
                    <th className="py-1 pr-2 font-semibold">SM-2</th>
                    <th className="py-1 font-semibold">Transfer (10–15g)</th>
                  </tr>
                </thead>
                <tbody>
                  {bottlenecks.map((b) => (
                    <tr
                      key={b.motifKey}
                      className="border-b border-[#334155]/40 text-[#E2E8F0]"
                    >
                      <td className="py-1 pr-2 font-sans font-semibold">{b.label}</td>
                      <td className="py-1 pr-2 tabular-nums">
                        {b.sharePct}% (w={b.frequencyWeight})
                      </td>
                      <td className="py-1 pr-2 tabular-nums">
                        {b.motifElo}/{b.tierTargetElo}
                      </td>
                      <td className="py-1 pr-2 font-bold tabular-nums text-[#FBBF24]">
                        {b.gapScore}
                      </td>
                      <td className="py-1 pr-2">{b.masteryStage}</td>
                      <td className="py-1">{b.transfer.badgeLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
