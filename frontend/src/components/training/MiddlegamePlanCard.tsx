"use client";

import { useState } from "react";
import {
  evaluateStrategicPlanChoice,
  type MiddlegamePlanCardData,
} from "@/lib/chess/middlegamePlans";

interface MiddlegamePlanCardProps {
  plan: MiddlegamePlanCardData;
  onLoadDrillFen?: (fen: string, title: string, sideToMove: "white" | "black") => void;
  onClose?: () => void;
}

export function MiddlegamePlanCard({
  plan,
  onLoadDrillFen,
  onClose,
}: MiddlegamePlanCardProps) {
  const [drillIdx, setDrillIdx] = useState(0);
  const [selectedById, setSelectedById] = useState<Record<string, string>>({});

  const activeDrill = plan.drills[drillIdx % plan.drills.length];
  const selectedId = selectedById[activeDrill.id] ?? null;
  const evalResult = selectedId
    ? evaluateStrategicPlanChoice(activeDrill, selectedId)
    : null;

  const solvedCount = plan.drills.filter(
    (d) => selectedById[d.id] === d.correctOptionId,
  ).length;
  const answeredCount = plan.drills.filter((d) => Boolean(selectedById[d.id])).length;

  return (
    <section
      data-testid="middlegame-plan-card"
      className="space-y-3 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 text-[#E2E8F0] shadow-xl"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#334155] pb-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-[#F59E0B] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0F172A]">
              Middlegame Plan
            </span>
            <span className="rounded bg-[#0F172A] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]">
              {plan.ecoSummary}
            </span>
          </div>
          <h2 className="mt-1 text-sm font-bold text-[#F8FAFC]">
            {plan.structureName}
          </h2>
          <p className="text-[11px] text-[#94A3B8]">{plan.topLinesGuidance}</p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Middlegame Plan"
            className="rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FBBF24]"
          >
            Close
          </button>
        )}
      </div>

      {/* Structural Blueprint: Pawn Breaks, Outposts & Maneuvers */}
      <div className="grid gap-2.5 md:grid-cols-3">
        <div className="rounded-xl border border-[#334155] bg-[#0F172A]/85 p-2.5">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            Key Pawn Breaks
          </h3>
          <ul className="mt-1.5 space-y-1.5 text-[11px]">
            {plan.pawnBreaks.map((pb) => (
              <li key={pb.breakMove}>
                <span className="font-mono font-bold text-[#F8FAFC]">{pb.breakMove}</span>
                <span className="ml-1 rounded bg-[#1E293B] px-1 text-[9px] uppercase text-[#94A3B8]">
                  {pb.side}
                </span>
                <p className="mt-0.5 text-[10px] leading-snug text-[#CBD5E1]">
                  {pb.purpose}
                </p>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-[#334155] bg-[#0F172A]/85 p-2.5">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            Outpost Squares
          </h3>
          <ul className="mt-1.5 space-y-1.5 text-[11px]">
            {plan.outposts.map((op) => (
              <li key={op.square}>
                <span className="rounded bg-[#F59E0B]/20 px-1.5 py-px font-mono font-bold text-[#FBBF24]">
                  {op.square}
                </span>
                <span className="ml-1.5 text-[10px] font-semibold text-[#E2E8F0]">
                  {op.piece}
                </span>
                <p className="mt-0.5 text-[10px] leading-snug text-[#CBD5E1]">
                  {op.note}
                </p>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-[#334155] bg-[#0F172A]/85 p-2.5">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            Piece Maneuvers
          </h3>
          <ul className="mt-1.5 space-y-1.5 text-[10px] leading-snug text-[#CBD5E1]">
            {plan.maneuvers.map((mv, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#F59E0B]" />
                <span>{mv}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* 3-Position Interactive Strategic Plan Drill */}
      <div
        data-testid="middlegame-plan-drill"
        className="rounded-xl border border-[#F59E0B]/35 bg-[#0F172A]/90 p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
              3-Position Strategic Plan Drill
            </span>
            <span
              data-testid="middlegame-drill-score"
              className="rounded-full bg-[#1E293B] px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-emerald-300"
            >
              {solvedCount}/{plan.drills.length} correct ({answeredCount}/{plan.drills.length} done)
            </span>
          </div>
          <div className="flex items-center gap-1">
            {plan.drills.map((d, idx) => {
              const answered = Boolean(selectedById[d.id]);
              const ok = selectedById[d.id] === d.correctOptionId;
              return (
                <button
                  key={d.id}
                  type="button"
                  data-testid={`middlegame-drill-step-${idx + 1}`}
                  onClick={() => setDrillIdx(idx)}
                  className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums transition-colors ${
                    drillIdx === idx
                      ? "bg-[#F59E0B] text-[#0F172A]"
                      : answered
                        ? ok
                          ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                          : "bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40"
                        : "bg-[#1E293B] text-[#CBD5E1] hover:text-[#F8FAFC]"
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-[#F8FAFC]">
              {drillIdx + 1}. {activeDrill.title}
            </p>
            <p className="mt-0.5 text-[11px] text-[#CBD5E1]">
              {activeDrill.prompt}
            </p>
          </div>
          {onLoadDrillFen && (
            <button
              type="button"
              onClick={() =>
                onLoadDrillFen(
                  activeDrill.fen,
                  `${plan.structureName}: ${activeDrill.title}`,
                  activeDrill.sideToMove,
                )
              }
              className="shrink-0 rounded-lg border border-[#F59E0B]/45 bg-[#1E293B] px-2.5 py-1 text-[10px] font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/15"
            >
              Load Position on Board
            </button>
          )}
        </div>

        <div className="mt-2.5 space-y-1.5">
          {activeDrill.options.map((opt) => {
            const isSelected = selectedId === opt.id;
            const isCorrect = opt.id === activeDrill.correctOptionId;
            const showCorrect = Boolean(selectedId) && isCorrect;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`middlegame-option-${opt.id}`}
                onClick={() =>
                  setSelectedById((prev) => ({ ...prev, [activeDrill.id]: opt.id }))
                }
                className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left text-[11px] transition-colors ${
                  showCorrect
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-100"
                    : isSelected && !isCorrect
                      ? "border-rose-500/50 bg-rose-950/40 text-rose-100"
                      : "border-[#334155] bg-[#1E293B]/80 text-[#E2E8F0] hover:border-[#F59E0B]/60"
                }`}
              >
                <span className="mt-px font-mono text-[10px] font-bold uppercase text-[#FBBF24]">
                  {opt.id}.
                </span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {evalResult && (
          <div
            data-testid="middlegame-drill-feedback"
            className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
              evalResult.correct
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
                : "border-rose-500/40 bg-rose-950/35 text-rose-100"
            }`}
          >
            <p className="min-w-0 flex-1">
              <strong className="mr-1">
                {evalResult.correct ? "✓ Strong plan:" : "Review plan:"}
              </strong>
              {evalResult.rationale}
            </p>
            {drillIdx < plan.drills.length - 1 && (
              <button
                type="button"
                onClick={() => setDrillIdx((i) => Math.min(plan.drills.length - 1, i + 1))}
                className="shrink-0 rounded-md bg-[#F59E0B] px-2.5 py-1 text-[10px] font-bold text-[#0F172A] hover:bg-[#D97706]"
              >
                Next Position →
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
