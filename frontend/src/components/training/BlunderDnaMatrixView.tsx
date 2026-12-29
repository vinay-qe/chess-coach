"use client";

import { useMemo, useState } from "react";
import type { Square } from "chess.js";
import { BlunderHeatmapBoard } from "@/components/training/BlunderHeatmapBoard";
import {
  BLUNDER_DNA_TOOLTIPS,
  HOPE_CHESS_LABELS,
  MISTAKE_FAMILY_LABELS,
  ROOT_CAUSE_TAGS,
  SEVERITY_TIER_META,
  SEVERITY_TIER_ORDER,
  buildBlunderDnaReport,
  type BlunderClassificationResult,
  type CalibrationBadgeKind,
  type MistakeFamily,
  type SeverityTier,
} from "@/lib/chess/blunderTaxonomy";
import type { MistakePuzzleItem } from "@/lib/training/hub";

const CALIBRATION_BADGE_CLASS: Record<CalibrationBadgeKind, string> = {
  "Forcing Discipline":
    "border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FBBF24]",
  "Quiet Pace": "border-sky-500/40 bg-sky-500/15 text-sky-300",
  Calibrated: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  "No Clock Data": "border-[#475569] bg-[#0F172A] text-[#CBD5E1]",
  "Low Sample": "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#FCD34D]",
};

interface BlunderDnaMatrixViewProps {
  items: MistakePuzzleItem[];
  classificationsById: Map<string, BlunderClassificationResult>;
  onBackToQueue: () => void;
  onDrillSlice: (opts: {
    family?: MistakeFamily;
    severityTier?: SeverityTier;
    square?: Square;
  }) => void;
  onOpenDeficitProfile?: () => void;
  deficitCount?: number;
}

const ALL_FAMILIES = Object.keys(MISTAKE_FAMILY_LABELS) as MistakeFamily[];

const FALLBACK_MICRO_FIX: Record<MistakeFamily, string> = {
  hanging_material: "Before every move, run a 3-second undefended-piece scan for both sides.",
  one_move_tactical: "Check forcing checks, captures, and threats (CCT) before touching a piece.",
  calculation_collapse: "Verify your opponent's strongest defensive reply at the end of every line.",
  missed_opponent_threat: "Ask: 'What did my opponent's last move just threaten or uncover?'",
  king_safety: "Prioritize castling and luft before launching flank attacks.",
  opening_time_loss: "Develop minor pieces to active squares once per tempo before moving a piece twice.",
  endgame_technique: "Activate your king immediately once queens leave the board.",
  time_trouble: "Reserve a 5-second blunder check even with under 2 minutes remaining.",
  psychological: "After any missed tactic, take one breath and reset to objective threats.",
};

export function BlunderDnaMatrixView({
  items,
  classificationsById,
  onBackToQueue,
  onDrillSlice,
  onOpenDeficitProfile,
  deficitCount,
}: BlunderDnaMatrixViewProps) {
  const [severityFilter, setSeverityFilter] = useState<SeverityTier | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "online" | "study">("all");
  const [sideFilter, setSideFilter] = useState<"both" | "white" | "black">("both");
  const [showEmptyFamilies, setShowEmptyFamilies] = useState(false);
  const [inspectedZeroFamily, setInspectedZeroFamily] = useState<MistakeFamily | null>(null);

  const baseFiltered = useMemo(() => {
    return items.filter((item) => {
      if (sourceFilter !== "all" && item.sourceType !== sourceFilter) return false;
      if (sideFilter !== "both" && item.sideToMove !== sideFilter) return false;
      return true;
    });
  }, [items, sourceFilter, sideFilter]);

  const severityCounts = useMemo(() => {
    const counts: Record<SeverityTier, number> = {
      small_slip: 0,
      strategic_mistake: 0,
      clear_blunder: 0,
      decisive_collapse: 0,
    };
    for (const item of baseFiltered) {
      const cls = classificationsById.get(item.id);
      if (cls) counts[cls.severityTier] += 1;
    }
    return counts;
  }, [baseFiltered, classificationsById]);

  const filtered = useMemo(() => {
    if (severityFilter === "all") return baseFiltered;
    return baseFiltered.filter(
      (item) => classificationsById.get(item.id)?.severityTier === severityFilter,
    );
  }, [baseFiltered, classificationsById, severityFilter]);

  const calibrationReport = useMemo(
    () => buildBlunderDnaReport(filtered, undefined, { window: "all" }),
    [filtered],
  );

  const { familyCards, trapCount, overpressCount } = useMemo(() => {
    let traps = 0;
    let overpress = 0;
    const byFamily = new Map<
      MistakeFamily,
      {
        count: number;
        unsolved: number;
        severities: Record<SeverityTier, number>;
        sampleMicroFix: string | null;
      }
    >();

    for (const family of ALL_FAMILIES) {
      byFamily.set(family, {
        count: 0,
        unsolved: 0,
        severities: {
          small_slip: 0,
          strategic_mistake: 0,
          clear_blunder: 0,
          decisive_collapse: 0,
        },
        sampleMicroFix: null,
      });
    }

    for (const item of filtered) {
      const cls = classificationsById.get(item.id);
      if (!cls) continue;
      if (cls.hopeChessSubtype === "hope_chess_trap_based") traps += 1;
      if (cls.hopeChessSubtype === "hope_chess_overpressing") overpress += 1;
      const bucket = byFamily.get(cls.mistakeFamily);
      if (bucket) {
        bucket.count += 1;
        if (!item.solved) bucket.unsolved += 1;
        bucket.severities[cls.severityTier] += 1;
        if (!bucket.sampleMicroFix && cls.microFix) {
          bucket.sampleMicroFix = cls.microFix;
        }
      }
    }

    const total = filtered.length;
    const cards = ALL_FAMILIES.map((family) => {
      const bucket = byFamily.get(family)!;
      return {
        family,
        label: MISTAKE_FAMILY_LABELS[family],
        rootCause: ROOT_CAUSE_TAGS[family],
        count: bucket.count,
        unsolved: bucket.unsolved,
        sharePct: total > 0 ? Math.round((bucket.count / total) * 100) : 0,
        severities: bucket.severities,
        microFix: bucket.sampleMicroFix ?? FALLBACK_MICRO_FIX[family],
      };
    }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    return { familyCards: cards, trapCount: traps, overpressCount: overpress };
  }, [filtered, classificationsById]);

  const activeFamilyCards = useMemo(
    () => familyCards.filter((card) => card.count > 0),
    [familyCards],
  );
  const zeroFamilyCards = useMemo(
    () => familyCards.filter((card) => card.count === 0),
    [familyCards],
  );
  const visibleFamilyCards = showEmptyFamilies ? familyCards : activeFamilyCards;
  const inspectedZeroCard = inspectedZeroFamily
    ? zeroFamilyCards.find((card) => card.family === inspectedZeroFamily) ?? null
    : null;

  const hasFilters =
    severityFilter !== "all" || sourceFilter !== "all" || sideFilter !== "both";

  return (
    <section
      data-testid="mistakes-dna-matrix"
      data-layout="matrix"
      aria-label="Blunder DNA & Calibration Matrix"
      className="space-y-3"
    >
      {/* Matrix Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#334155] bg-[#1E293B] px-4 py-3.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base font-bold text-[#F8FAFC]">
              Blunder DNA &amp; Calibration
            </h1>
            <span className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#FBBF24]">
              {filtered.length} classified {filtered.length === 1 ? "mistake" : "mistakes"}
            </span>
            {filtered.length > 0 && filtered.length < 5 && (
              <span className="rounded-full border border-slate-500/40 bg-[#0F172A] px-2 py-0.5 text-[10px] font-semibold text-[#CBD5E1]">
                Low sample (n={filtered.length})
              </span>
            )}
          </div>
          <p className="text-xs text-[#94A3B8]">
            9-family root-cause taxonomy &amp; 4-tier severity calibration. Click any family to drill that slice in the Mistake Queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-[#334155] bg-[#0F172A] px-2.5 py-1.5 text-[11px] tabular-nums">
            <span
              title={HOPE_CHESS_LABELS.hope_chess_trap_based}
              className="text-[#CBD5E1]"
            >
              Trap-Based:{" "}
              <strong className={trapCount > 0 ? "font-mono text-[#FBBF24]" : "font-mono text-[#64748B]"}>
                {trapCount}
              </strong>
            </span>
            <span className="text-[#334155]" aria-hidden="true">|</span>
            <span
              title={HOPE_CHESS_LABELS.hope_chess_overpressing}
              className="text-[#CBD5E1]"
            >
              Overpressing:{" "}
              <strong className={overpressCount > 0 ? "font-mono text-orange-300" : "font-mono text-[#64748B]"}>
                {overpressCount}
              </strong>
            </span>
          </div>

          {onOpenDeficitProfile && (
            <button
              type="button"
              id="tactical-deficit-toggle"
              data-testid="dna-deficit-profile-btn"
              onClick={onOpenDeficitProfile}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
            >
              <span>Deficit Profile</span>
              {typeof deficitCount === "number" && (
                <span className="font-mono tabular-nums text-[#94A3B8]">
                  {deficitCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="dna-back-to-queue-btn"
            onClick={onBackToQueue}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
          >
            ← Back to Queue
          </button>
        </div>
      </div>

      {/* Decision Calibration Summary Strip (aligned with Dashboard BlunderDnaCard) */}
      <div
        data-testid="dna-decision-calibration-bar"
        className="space-y-1.5 rounded-2xl border border-[#334155] bg-[#1E293B]/90 px-4 py-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
              Decision Calibration
            </span>
            <span
              data-testid="dna-calibration-badge"
              title={BLUNDER_DNA_TOOLTIPS.decisionCalibration}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${CALIBRATION_BADGE_CLASS[calibrationReport.calibrationBadge]}`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
              <span>{calibrationReport.calibrationBadge}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
            <span className="rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-0.5 text-[#CBD5E1]">
              Over-Trusted Intuition:{" "}
              <strong className="font-mono text-[#FBBF24]">
                {calibrationReport.calibrationCounts.over_trusted_intuition}
              </strong>
            </span>
            <span className="rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-0.5 text-[#CBD5E1]">
              Over-Calculating:{" "}
              <strong className="font-mono text-sky-300">
                {calibrationReport.calibrationCounts.over_calculating}
              </strong>
            </span>
            <span className="rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-0.5 text-[#CBD5E1]">
              Calibrated:{" "}
              <strong className="font-mono text-emerald-300">
                {calibrationReport.calibrationCounts.calibrated}
              </strong>
            </span>
          </div>
        </div>
        <p
          data-testid="dna-calibration-note"
          className="text-[11px] leading-snug text-[#CBD5E1]"
        >
          {calibrationReport.calibrationNote}
        </p>
      </div>

      {/* Interactive 8x8 Blunder Heatmap */}
      <BlunderHeatmapBoard
        items={filtered}
        side={sideFilter}
        onSelectSquare={(square) => onDrillSlice({ square })}
      />

      {/* Severity, Source & Side Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#334155] bg-[#1E293B]/90 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Severity tier filter">
          <button
            type="button"
            data-testid="dna-severity-all"
            aria-pressed={severityFilter === "all"}
            onClick={() => setSeverityFilter("all")}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
              severityFilter === "all"
                ? "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FBBF24]"
                : "border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#475569]"
            }`}
          >
            All ({baseFiltered.length})
          </button>
          {SEVERITY_TIER_ORDER.map((tier) => {
            const meta = SEVERITY_TIER_META[tier];
            const count = severityCounts[tier];
            const active = severityFilter === tier;
            return (
              <button
                key={tier}
                type="button"
                data-testid={`dna-severity-${tier}`}
                aria-pressed={active}
                onClick={() => setSeverityFilter(active ? "all" : tier)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                  active
                    ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                    : count > 0
                      ? "border-[#334155] bg-[#0F172A] text-[#E2E8F0] hover:border-[#F59E0B]/50"
                      : "border-[#334155]/70 bg-[#0F172A]/60 text-[#64748B]"
                }`}
              >
                {meta.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {(
            [
              { id: "all", label: "All Sources" },
              { id: "online", label: "Online" },
              { id: "study", label: "Studies" },
            ] as const
          ).map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => setSourceFilter(src.id)}
              className={`rounded-lg border px-2 py-1 font-semibold transition-colors ${
                sourceFilter === src.id
                  ? "border-[#F59E0B]/60 bg-[#334155] text-[#F8FAFC]"
                  : "border-[#334155] bg-[#0F172A] text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {src.label}
            </button>
          ))}
          <span className="mx-0.5 text-[#334155]" aria-hidden="true">|</span>
          {(
            [
              { id: "both", label: "Both" },
              { id: "white", label: "White" },
              { id: "black", label: "Black" },
            ] as const
          ).map((sd) => (
            <button
              key={sd.id}
              type="button"
              onClick={() => setSideFilter(sd.id)}
              className={`rounded-lg border px-2 py-1 font-semibold transition-colors ${
                sideFilter === sd.id
                  ? "border-[#F59E0B]/60 bg-[#334155] text-[#F8FAFC]"
                  : "border-[#334155] bg-[#0F172A] text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {sd.label}
            </button>
          ))}
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSeverityFilter("all");
                setSourceFilter("all");
                setSideFilter("both");
              }}
              className="rounded-lg px-2 py-1 font-semibold text-[#FBBF24] hover:underline"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Full-Width Taxonomy Grid (Active-first by default) */}
      {visibleFamilyCards.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleFamilyCards.map((card) => {
            const active = card.count > 0;
            return (
              <article
                key={card.family}
                data-testid={`dna-family-card-${card.family}`}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition-colors ${
                  active
                    ? "border-[#334155] bg-[#1E293B] hover:border-[#F59E0B]/50"
                    : "border-[#1E293B] bg-[#1E293B]/55"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-block rounded-md border border-[#334155] bg-[#0F172A] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#94A3B8]">
                        {card.rootCause}
                      </span>
                      <h2
                        className={`mt-1.5 text-sm font-bold leading-snug ${
                          active ? "text-[#F8FAFC]" : "text-[#94A3B8]"
                        }`}
                      >
                        {card.label}
                      </h2>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p
                        className={`font-mono text-xl font-black leading-none ${
                          active ? "text-[#FBBF24]" : "text-[#475569]"
                        }`}
                      >
                        {card.count}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-[#94A3B8]">
                        {card.sharePct}% share
                      </p>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
                    <div
                      className={`h-full rounded-full transition-all ${
                        active ? "bg-[#F59E0B]" : "bg-[#334155]"
                      }`}
                      style={{ width: `${active ? Math.max(card.sharePct, 6) : 0}%` }}
                    />
                  </div>

                  {/* Severity Breakdown Chips */}
                  <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px]">
                    {SEVERITY_TIER_ORDER.map((tier) => {
                      const cnt = card.severities[tier];
                      if (cnt === 0) return null;
                      return (
                        <span
                          key={tier}
                          className={`rounded-full border px-1.5 py-0.5 font-semibold tabular-nums ${SEVERITY_TIER_META[tier].badgeClass}`}
                        >
                          {SEVERITY_TIER_META[tier].shortLabel}: {cnt}
                        </span>
                      );
                    })}
                    {card.count === 0 && (
                      <span className="text-[11px] text-[#64748B]">
                        No mistakes in this slice
                      </span>
                    )}
                  </div>

                  <p className="mt-2.5 text-[11px] leading-relaxed text-[#CBD5E1]">
                    <span className="font-semibold text-[#FBBF24]">Micro-Fix: </span>
                    {card.microFix}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#334155]/70 pt-2.5">
                  <span className="font-mono text-[11px] tabular-nums text-[#94A3B8]">
                    {card.unsolved} due
                  </span>
                  <button
                    type="button"
                    disabled={!active}
                    data-testid={`dna-drill-${card.family}`}
                    onClick={() =>
                      onDrillSlice({
                        family: card.family,
                        severityTier: severityFilter === "all" ? undefined : severityFilter,
                      })
                    }
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                      active
                        ? "bg-[#F59E0B]/15 text-[#FBBF24] hover:bg-[#F59E0B] hover:text-[#0F172A]"
                        : "cursor-not-allowed border border-[#334155]/60 bg-[#0F172A]/60 text-[#475569]"
                    }`}
                  >
                    Drill Family →
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div
          data-testid="dna-empty-slice-card"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#334155] bg-[#1E293B] px-5 py-6"
        >
          <div className="space-y-0.5">
            <p className="text-sm font-bold text-[#F8FAFC]">
              No active mistake families in this slice
            </p>
            <p className="text-xs text-[#94A3B8]">
              Adjust your severity, source, or side filters — or expand all 9 taxonomy families to review Micro-Fix rules.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowEmptyFamilies(true)}
            className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-1.5 text-xs font-bold text-[#FBBF24] hover:bg-[#F59E0B]/20"
          >
            Show all 9
          </button>
        </div>
      )}

      {zeroFamilyCards.length > 0 && (
        <div
          data-testid="dna-zero-families-bar"
          className="rounded-2xl border border-[#334155] bg-[#1E293B]/75 px-4 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="shrink-0 font-semibold text-[#94A3B8]">
                {showEmptyFamilies
                  ? `Showing all 9 families (${zeroFamilyCards.length} with 0 mistakes in slice)`
                  : `${zeroFamilyCards.length} ${zeroFamilyCards.length === 1 ? "family" : "families"} with 0 mistakes in current slice:`}
              </span>
              {!showEmptyFamilies &&
                zeroFamilyCards.map((card) => {
                  const selected = inspectedZeroFamily === card.family;
                  return (
                    <button
                      key={card.family}
                      type="button"
                      data-testid={`dna-zero-pill-${card.family}`}
                      title={card.microFix}
                      onClick={() =>
                        setInspectedZeroFamily(selected ? null : card.family)
                      }
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        selected
                          ? "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FBBF24]"
                          : "border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#475569] hover:text-[#F8FAFC]"
                      }`}
                    >
                      {card.label}
                    </button>
                  );
                })}
            </div>
            <button
              type="button"
              data-testid="dna-toggle-empty-families"
              onClick={() => {
                setShowEmptyFamilies((prev) => !prev);
                setInspectedZeroFamily(null);
              }}
              className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B]/60 hover:bg-[#1E293B]"
            >
              {showEmptyFamilies ? "Hide empty" : "Show all 9"}
            </button>
          </div>
          {!showEmptyFamilies && inspectedZeroCard && (
            <p
              data-testid="dna-zero-microfix-preview"
              className="mt-2 border-t border-[#334155]/70 pt-2 text-[11px] leading-snug text-[#CBD5E1]"
            >
              <strong className="text-[#FBBF24]">
                {inspectedZeroCard.label} · Micro-Fix:
              </strong>{" "}
              {inspectedZeroCard.microFix}
              {inspectedZeroCard.family === "time_trouble" && (
                <span className="ml-1.5 text-[#94A3B8]">
                  (Note: 0 may reflect missing clock timestamps rather than zero time-trouble errors.)
                </span>
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
