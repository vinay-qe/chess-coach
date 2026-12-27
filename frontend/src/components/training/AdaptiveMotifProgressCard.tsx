"use client";

import { VyuhamCard } from "@/components/ui/vyuham/VyuhamPrimitives";
import type {
  AdaptiveMotifRampPlan,
  AdaptiveMotifSlot,
} from "@/lib/chess/adaptiveMotifRamp";

interface AdaptiveMotifProgressCardProps {
  plan: AdaptiveMotifRampPlan;
  activeSlotNumber: 1 | 2 | 3 | 4;
  solvedSlotNumbers: ReadonlySet<number>;
  onSelectSlot: (slot: AdaptiveMotifSlot) => void;
}

const SOURCE_BADGE_CLASS: Record<NonNullable<AdaptiveMotifSlot["source"]>, string> = {
  exact: "text-[#FBBF24]",
  user_game: "text-sky-300",
  related: "text-violet-300",
  practice_bank: "text-[#94A3B8]",
};

export function AdaptiveMotifProgressCard({
  plan,
  activeSlotNumber,
  solvedSlotNumbers,
  onSelectSlot,
}: AdaptiveMotifProgressCardProps) {
  const availableSlotCount = 1 + plan.availableDrillCount;
  const completedCount = plan.slots.filter(
    (s) => s.available && solvedSlotNumbers.has(s.slotNumber),
  ).length;
  const activeSlot =
    plan.slots.find((s) => s.slotNumber === activeSlotNumber) ?? plan.slots[0];

  const footerText =
    plan.availableDrillCount < 3
      ? `${plan.availableDrillCount} of 3 matching ${plan.motifLabel} drills available — no unrelated blunders substituted.`
      : activeSlot.slotNumber > 1 && activeSlot.sourceLabel
        ? `Practicing ${activeSlot.label} (${activeSlot.sourceLabel}) · Return to 1. Exact anytime.`
        : `Solve Step 1 first, then reinforce ${plan.motifLabel} across Drills 1–3.`;

  return (
    <div data-testid="adaptive-motif-progress-card" className="min-w-0">
      <VyuhamCard className="min-w-0 p-2.5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h3
            data-testid="adaptive-motif-header"
            title={`${plan.ratioLabel} Adaptive Motif Progress · ${plan.motifLabel}`}
            className="min-w-0 truncate text-[11px] font-bold uppercase tracking-wider text-[#FBBF24]"
          >
            <span>{plan.ratioLabel} Adaptive Motif Progress</span>
            <span className="font-semibold normal-case tracking-normal text-[#E2E8F0]">
              {" "}
              · {plan.motifLabel}
            </span>
          </h3>
          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[10px] tabular-nums">
            <span
              data-testid="adaptive-motif-elo-badge"
              title={`Adaptive motif rating (${plan.targetElo} Elo · +45 on clean solve / -35 on retry · ${plan.targetPlies}-ply target)`}
              className="rounded border border-[#334155] bg-[#0F172A]/85 px-1.5 py-px font-semibold text-[#E2E8F0]"
            >
              {plan.targetElo}
              {plan.lastEloDelta !== null && (
                <span
                  className={
                    plan.lastEloDelta >= 0
                      ? "ml-1 text-emerald-300"
                      : "ml-1 text-rose-300"
                  }
                >
                  {plan.lastEloDelta >= 0
                    ? `+${plan.lastEloDelta}`
                    : plan.lastEloDelta}
                </span>
              )}
              {plan.targetPlies > 2 && (
                <span className="ml-1 text-[#FBBF24]">
                  +{plan.targetPlies}p
                </span>
              )}
            </span>
            <span className="text-[#94A3B8]">
              {completedCount > 0
                ? `${completedCount}/${availableSlotCount}`
                : `Step ${activeSlotNumber}`}
            </span>
          </div>
        </div>

        <div
          data-testid="adaptive-motif-chips"
          className="mt-1.5 grid min-w-0 grid-cols-4 gap-1.5"
        >
          {plan.slots.map((slot) => {
            const isActive = slot.slotNumber === activeSlotNumber;
            const isSolved = slot.available && solvedSlotNumbers.has(slot.slotNumber);
            const isDrillSlot = slot.slotNumber > 1;

            const toneClass = !slot.available
              ? "cursor-not-allowed border-dashed border-[#334155]/70 bg-[#0F172A]/40 text-[#64748B]"
              : isSolved
                ? isActive
                  ? "border-emerald-400 bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/35"
                  : "border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:border-emerald-400"
                : isActive
                  ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#FBBF24] ring-1 ring-[#F59E0B]/30"
                  : "border-[#334155] bg-[#0F172A]/75 text-[#CBD5E1] hover:border-[#475569] hover:text-[#F8FAFC]";

            const subLabel = isDrillSlot
              ? slot.available
                ? slot.sourceLabel
                : "No match"
              : isSolved
                ? "Solved"
                : "Game";

            return (
              <button
                key={slot.slotNumber}
                type="button"
                disabled={!slot.available}
                aria-current={isActive ? "step" : undefined}
                title={slot.sourceTooltip}
                data-testid={`adaptive-motif-slot-${slot.slotNumber}`}
                data-source={slot.source ?? "unavailable"}
                onClick={() => {
                  if (slot.available) onSelectSlot(slot);
                }}
                className={`min-w-0 rounded-lg border px-1.5 py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${toneClass}`}
              >
                <span className="block truncate whitespace-nowrap text-[10px] font-semibold leading-tight">
                  {slot.label}
                </span>
                <span
                  className={`mt-0.5 block truncate whitespace-nowrap text-[9px] font-medium leading-tight ${
                    !slot.available
                      ? "text-[#64748B]"
                      : isSolved
                        ? "text-emerald-300/90"
                        : slot.source
                          ? SOURCE_BADGE_CLASS[slot.source]
                          : "text-[#94A3B8]"
                  }`}
                >
                  {subLabel}
                </span>
              </button>
            );
          })}
        </div>

        <p
          title={footerText}
          className="mt-1.5 truncate text-[11px] text-[#94A3B8]"
        >
          {footerText}
        </p>
      </VyuhamCard>
    </div>
  );
}
