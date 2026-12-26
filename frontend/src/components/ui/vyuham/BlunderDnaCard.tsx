"use client";

import Link from "next/link";
import {
  BLUNDER_DNA_TOOLTIPS,
  SEVERITY_TIER_META,
  SEVERITY_TIER_ORDER,
  buildMistakesDrillHref,
  type BlunderDnaControl,
  type BlunderDnaFilters,
  type BlunderDnaReport,
  type BlunderDnaSide,
  type BlunderDnaWindow,
  type CalibrationBadgeKind,
} from "@/lib/chess/blunderTaxonomy";

export type ResolvedBlunderDnaFilters = Required<
  Pick<BlunderDnaFilters, "window" | "side" | "timeControl">
>;

export interface BlunderDnaCardProps {
  report: BlunderDnaReport;
  compact?: boolean;
  className?: string;
  filters?: ResolvedBlunderDnaFilters;
  onFiltersChange?: (next: ResolvedBlunderDnaFilters) => void;
  syncStale?: {
    isStale: boolean;
    reason?: string | null;
    lastSyncedAt?: string | null;
  };
  threatLabFooter?: {
    totalSessions: number;
    blundersPrevented: number;
    preventionRatePct: number;
    unsolvedTrapCount?: number;
  };
  defaultWindow?: BlunderDnaWindow;
}

const CALIBRATION_BADGE_CLASS: Record<CalibrationBadgeKind, string> = {
  "Forcing Discipline":
    "border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FBBF24]",
  "Quiet Pace": "border-sky-500/40 bg-sky-500/15 text-sky-300",
  Calibrated: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  "No Clock Data": "border-[#475569] bg-[#0F172A] text-[#CBD5E1]",
  "Low Sample": "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#FCD34D]",
};

const WINDOW_OPTIONS: Array<{ id: BlunderDnaWindow; label: string }> = [
  { id: "last5", label: "Last 5" },
  { id: "last10", label: "Last 10" },
  { id: "last30d", label: "Last 30d" },
  { id: "otb", label: "OTB only" },
  { id: "all", label: "All" },
];

const SIDE_OPTIONS: Array<{ id: BlunderDnaSide; label: string }> = [
  { id: "both", label: "Both" },
  { id: "white", label: "White" },
  { id: "black", label: "Black" },
];

const CONTROL_OPTIONS: Array<{ id: BlunderDnaControl; label: string }> = [
  { id: "all", label: "All Formats" },
  { id: "otb_classical_rapid", label: "OTB · Classical/Rapid" },
  { id: "online_blitz", label: "Online Blitz" },
];

function InfoTooltip({ text, label }: { text: string; label: string }) {
  return (
    <span className="group relative inline-flex shrink-0 items-center">
      <button
        type="button"
        aria-label={label}
        title={text}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[#475569] bg-[#1E293B] text-[9px] font-bold text-[#CBD5E1] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
      >
        ?
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-60 -translate-x-1/2 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-2 text-[11px] font-normal leading-snug text-[#F8FAFC] opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

/**
 * Executive Slate "Blunder DNA" widget (Task 1.5 refined).
 * Includes window/side/time-control filters, sample-size confidence guardrails,
 * stale-sync warning, interactive Mistakes drill-down, Hope Chess tooltips,
 * and actionable Micro-Fix CTA.
 */
export function BlunderDnaCard({
  report,
  compact = false,
  className = "",
  filters,
  onFiltersChange,
  syncStale,
  threatLabFooter,
  defaultWindow = "last10",
}: BlunderDnaCardProps) {
  const totalSeverity = Math.max(
    1,
    SEVERITY_TIER_ORDER.reduce(
      (sum, tier) => sum + (report.severityLadder[tier] ?? 0),
      0,
    ),
  );
  const trapCount = report.hopeChessCounts.hope_chess_trap_based ?? 0;
  const overpressCount = report.hopeChessCounts.hope_chess_overpressing ?? 0;

  return (
    <section
      id="blunder-dna"
      data-testid="blunder-dna-card"
      aria-label="Blunder DNA root-cause breakdown"
      className={`rounded-2xl border border-[#334155] bg-[#1E293B] text-[#F8FAFC] shadow-[0_4px_6px_-1px_rgba(0,0,0,0.28)] ${
        compact ? "space-y-2.5 p-3" : "space-y-3.5 p-4 sm:p-5"
      } ${className}`}
    >
      {/* Header: Title + Confidence + Stale Warning + Calibration */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              className={`font-bold tracking-tight text-[#F8FAFC] ${
                compact ? "text-xs" : "text-sm sm:text-base"
              }`}
            >
              Blunder DNA ({report.scopeLabel})
            </h3>

            {report.confidence === "low" && (
              <span
                data-testid="blunder-dna-confidence"
                title="Fewer than 5 classified mistakes in this slice — bars and ratios are softened until more games are synced."
                className="inline-flex items-center rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[#FCD34D]"
              >
                Low sample (n={report.sampleSize})
              </span>
            )}
            {report.confidence === "calibrated" && (
              <span
                data-testid="blunder-dna-confidence"
                className="inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-emerald-300"
              >
                Calibrated (n={report.sampleSize})
              </span>
            )}

            {syncStale?.isStale && (
              <span
                data-testid="blunder-dna-stale-warning"
                title={syncStale.reason ?? "Last Lichess sync failed"}
                className="inline-flex items-center gap-1 rounded-full border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200"
              >
                <span aria-hidden="true">⚠</span>
                <span>Stale data — sync failed</span>
              </span>
            )}
          </div>

          <p
            className={`mt-0.5 text-[#CBD5E1] ${
              compact ? "text-[10px]" : "text-xs"
            }`}
          >
            {report.sampleSize > 0
              ? `${report.sampleSize} classified mistake${report.sampleSize === 1 ? "" : "s"} · 9-family root-cause taxonomy`
              : "No classified mistakes match this window — widen filters or sync games"}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            data-testid="blunder-dna-calibration"
            title={report.calibrationNote}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold whitespace-nowrap ${
              compact ? "text-[10px]" : "text-[11px]"
            } ${CALIBRATION_BADGE_CLASS[report.calibrationBadge]}`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full bg-current"
              aria-hidden="true"
            />
            <span>{report.calibrationBadge}</span>
          </span>
          {!compact && (
            <InfoTooltip
              text={BLUNDER_DNA_TOOLTIPS.decisionCalibration}
              label="Decision Calibration definition"
            />
          )}
        </div>
      </div>

      {/* Filter Toolbar (Desktop & Mobile Dashboard view only) */}
      {!compact && filters && onFiltersChange && (
        <div
          data-testid="blunder-dna-filters"
          className="flex flex-wrap items-center gap-2 border-y border-[#334155]/80 py-2 text-[11px]"
        >
          <div
            role="group"
            aria-label="Sample window"
            className="flex flex-wrap items-center gap-1 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-0.5"
          >
            {WINDOW_OPTIONS.map((opt) => {
              const active = filters.window === opt.id;
              const isDefault = opt.id === "all" || opt.id === defaultWindow;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFiltersChange({ ...filters, window: opt.id })}
                  className={`rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    active
                      ? isDefault
                        ? "bg-[#334155] text-[#F8FAFC] ring-1 ring-[#475569]/60"
                        : "bg-[#F59E0B] text-[#0F172A]"
                      : "text-[#CBD5E1] hover:bg-[#1E293B] hover:text-[#F8FAFC]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="Player color"
            className="flex items-center gap-1 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-0.5"
          >
            {SIDE_OPTIONS.map((opt) => {
              const active = filters.side === opt.id;
              const isDefault = opt.id === "both";
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFiltersChange({ ...filters, side: opt.id })}
                  className={`rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    active
                      ? isDefault
                        ? "bg-[#334155] text-[#F8FAFC] ring-1 ring-[#475569]/60"
                        : "bg-[#F59E0B]/20 text-[#FBBF24] ring-1 ring-[#F59E0B]/50"
                      : "text-[#CBD5E1] hover:bg-[#1E293B] hover:text-[#F8FAFC]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="Time control format"
            className="flex flex-wrap items-center gap-1 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-0.5"
          >
            {CONTROL_OPTIONS.map((opt) => {
              const active = filters.timeControl === opt.id;
              const isDefault = opt.id === "all";
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    onFiltersChange({ ...filters, timeControl: opt.id })
                  }
                  className={`rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] ${
                    active
                      ? isDefault
                        ? "bg-[#334155] text-[#F8FAFC] ring-1 ring-[#475569]/60"
                        : "bg-[#F59E0B]/20 text-[#FBBF24] ring-1 ring-[#F59E0B]/50"
                      : "text-[#CBD5E1] hover:bg-[#1E293B] hover:text-[#F8FAFC]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 4-Tier Severity Ladder (Interactive Drill-Down + Muted Zero States) */}
      <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]">
            4-Tier Severity Ladder
          </span>
          <span className="font-mono text-[10px] tabular-nums text-[#CBD5E1]">
            {report.sampleSize} total
          </span>
        </div>

        <div
          className={`mb-2 flex h-2 w-full overflow-hidden rounded-full bg-[#1E293B] ${
            report.isLowSample ? "opacity-65" : ""
          }`}
        >
          {SEVERITY_TIER_ORDER.map((tier) => {
            const count = report.severityLadder[tier] ?? 0;
            if (count === 0) return null;
            const pct = (count / totalSeverity) * 100;
            return (
              <div
                key={tier}
                title={`${SEVERITY_TIER_META[tier].label} (${SEVERITY_TIER_META[tier].rangeLabel}): ${count}`}
                className={`h-full transition-all ${SEVERITY_TIER_META[tier].barClass}`}
                style={{ width: `${pct}%` }}
              />
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {SEVERITY_TIER_ORDER.map((tier) => {
            const meta = SEVERITY_TIER_META[tier];
            const count = report.severityLadder[tier] ?? 0;
            const href = buildMistakesDrillHref({
              severityTier: tier,
              side: report.sideApplied,
              window: report.windowApplied,
            });
            if (count > 0) {
              return (
                <Link
                  key={tier}
                  href={href}
                  data-testid={`severity-pill-${tier}`}
                  title={`${meta.label} (${meta.rangeLabel}) — click to drill in Mistakes`}
                  className="flex items-center justify-between gap-1 rounded-lg border border-[#475569] bg-[#1E293B] px-2.5 py-1.5 transition-colors hover:border-[#F59E0B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                >
                  <span className="truncate text-[10px] font-semibold text-[#F8FAFC]">
                    {compact ? meta.shortLabel : meta.label}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-[#FBBF24]">
                    {count}
                  </span>
                </Link>
              );
            }
            return (
              <div
                key={tier}
                data-testid={`severity-pill-${tier}`}
                title={`${meta.label} (${meta.rangeLabel}): 0`}
                className="flex items-center justify-between gap-1 rounded-lg border border-[#334155]/60 bg-[#0F172A]/60 px-2.5 py-1.5"
              >
                <span className="truncate text-[10px] font-medium text-[#94A3B8]">
                  {compact ? meta.shortLabel : meta.label}
                </span>
                <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-[#94A3B8]">
                  0
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Top 3 Mistake Families + Hope Chess Split */}
      <div
        className={`grid gap-3 ${compact ? "grid-cols-1" : "lg:grid-cols-3"}`}
      >
        <div className={`space-y-2 ${compact ? "" : "lg:col-span-2"}`}>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            Top Mistake Families
          </p>
          {report.topFamilies.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-3 py-3 text-xs text-[#CBD5E1]">
              No mistakes recorded for this slice. Try switching the window to{" "}
              <strong className="text-[#F8FAFC]">All</strong> or syncing recent games.
            </p>
          ) : (
            <div className="space-y-2">
              {report.topFamilies.map((fam, idx) => {
                const href = buildMistakesDrillHref({
                  family: fam.family,
                  side: report.sideApplied,
                  window: report.windowApplied,
                });
                const sevMeta = SEVERITY_TIER_META[fam.dominantSeverity];
                return (
                  <Link
                    key={fam.family}
                    href={href}
                    data-testid={`family-row-${fam.family}`}
                    className="block rounded-xl border border-[#334155]/90 bg-[#0F172A]/80 px-3 py-2 transition-colors hover:border-[#F59E0B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate font-semibold text-[#F8FAFC]">
                        {idx + 1}. {fam.label}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#FBBF24]">
                        {report.isLowSample
                          ? `${fam.count} of ${report.sampleSize}`
                          : `${fam.count} (${fam.sharePct}%)`}
                      </span>
                    </div>

                    {/* Multi-dimensional tags: Game Phase + Root Cause + Severity */}
                    <div className="mb-1.5 flex flex-wrap items-center gap-1 text-[10px]">
                      {fam.phases.map((p) => (
                        <span
                          key={p.phase}
                          className="rounded border border-[#334155] bg-[#1E293B] px-1.5 py-0.5 font-medium text-[#CBD5E1]"
                        >
                          {p.label}
                        </span>
                      ))}
                      <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-200">
                        {fam.rootCauseTag}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-semibold ${sevMeta.badgeClass}`}
                      >
                        {sevMeta.shortLabel}
                      </span>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                      <div
                        className={`h-full rounded-full transition-all ${
                          report.isLowSample ? "bg-[#F59E0B]/50" : "bg-[#F59E0B]"
                        }`}
                        style={{ width: `${Math.max(4, fam.sharePct)}%` }}
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Hope Chess Sub-Type Split + Aligned Calibration Note */}
        <div className="flex flex-col justify-between gap-2 rounded-xl border border-[#334155]/90 bg-[#0F172A]/80 p-3">
          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]">
              Hope Chess Split
            </p>
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                  <span>Trap-Based</span>
                  <InfoTooltip
                    text={BLUNDER_DNA_TOOLTIPS.trapBased}
                    label="Trap-Based Hope Chess threshold"
                  />
                </span>
                {trapCount > 0 ? (
                  <Link
                    href={buildMistakesDrillHref({
                      hope: "hope_chess_trap_based",
                      side: report.sideApplied,
                      window: report.windowApplied,
                    })}
                    className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#FBBF24] transition-colors hover:border-[#F59E0B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                  >
                    {trapCount}
                  </Link>
                ) : (
                  <span className="rounded-full border border-[#334155] bg-[#1E293B]/60 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#94A3B8]">
                    0
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                  <span>Overpressing</span>
                  <InfoTooltip
                    text={BLUNDER_DNA_TOOLTIPS.overpressing}
                    label="Overpressing Hope Chess threshold"
                  />
                </span>
                {overpressCount > 0 ? (
                  <Link
                    href={buildMistakesDrillHref({
                      hope: "hope_chess_overpressing",
                      side: report.sideApplied,
                      window: report.windowApplied,
                    })}
                    className="rounded-full border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-orange-300 transition-colors hover:border-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                  >
                    {overpressCount}
                  </Link>
                ) : (
                  <span className="rounded-full border border-[#334155] bg-[#1E293B]/60 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#94A3B8]">
                    0
                  </span>
                )}
              </div>
            </div>
            {trapCount === 0 && overpressCount === 0 && (
              <p className="mt-1.5 text-[10px] text-[#94A3B8]">
                None detected in this slice.
              </p>
            )}
          </div>

          {!compact && (
            <p
              data-testid="blunder-dna-calibration-note"
              className="border-t border-[#334155] pt-2 text-[11px] leading-relaxed text-[#CBD5E1]"
            >
              {report.calibrationNote}
            </p>
          )}
        </div>
      </div>

      {/* Primary Micro-Fix Prescription with Direct Workflow CTA */}
      <div
        data-testid="blunder-dna-microfix"
        className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs leading-relaxed text-[#F8FAFC] ${
          compact ? "flex-col items-stretch" : ""
        }`}
      >
        <p className="min-w-0 flex-1 text-[#CBD5E1]">
          <span className="mr-1.5 font-bold uppercase tracking-wider text-[#FBBF24]">
            Micro-Fix:
          </span>
          {report.primaryMicroFix}
        </p>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Link
            href={report.primaryAction.href}
            data-testid="blunder-dna-cta"
            className="inline-flex min-h-[32px] items-center rounded-lg bg-[#F59E0B] px-3 py-1 text-xs font-bold text-[#0F172A] whitespace-nowrap transition-colors hover:bg-[#D97706] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F8FAFC]"
          >
            {report.primaryAction.label}
          </Link>
          {!compact &&
            report.primaryAction.secondaryHref &&
            report.primaryAction.secondaryLabel && (
              <Link
                href={report.primaryAction.secondaryHref}
                className="inline-flex min-h-[32px] items-center rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] whitespace-nowrap transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
              >
                {report.primaryAction.secondaryLabel}
              </Link>
            )}
          {!compact &&
            threatLabFooter &&
            (threatLabFooter.unsolvedTrapCount ?? 0) === 0 &&
            threatLabFooter.totalSessions === 0 && (
              <Link
                href="/mistakes?mode=threat-lab"
                data-testid="open-threat-lab-link"
                className="inline-flex min-h-[32px] items-center rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] whitespace-nowrap transition-colors hover:border-[#F59E0B] hover:bg-[#F59E0B] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
              >
                Threat Lab →
              </Link>
            )}
        </div>
      </div>

      {/* Slim 1-Line Threat Lab Strip (shown only when uncompleted trap drills or sessions exist) */}
      {!compact &&
        threatLabFooter &&
        ((threatLabFooter.unsolvedTrapCount ?? 0) > 0 ||
          threatLabFooter.totalSessions > 0) && (
          <div
            data-testid="dashboard-threat-lab-strip"
            className="flex flex-wrap items-center justify-between gap-2 border-t border-[#334155]/80 pt-2.5 text-[11px]"
          >
            <p className="flex min-w-0 items-center gap-2 truncate text-[#CBD5E1]">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#F59E0B]"
                aria-hidden="true"
              />
              <span className="shrink-0 font-bold text-[#F8FAFC]">
                Threat Lab
              </span>
              <span className="truncate tabular-nums">
                {threatLabFooter.totalSessions > 0
                  ? `${threatLabFooter.blundersPrevented}/${threatLabFooter.totalSessions} blunders prevented (${threatLabFooter.preventionRatePct}%)`
                  : `${threatLabFooter.unsolvedTrapCount} trap drill${threatLabFooter.unsolvedTrapCount === 1 ? "" : "s"} awaiting 10s safety scan`}
              </span>
            </p>
            <Link
              href="/mistakes?mode=threat-lab"
              data-testid="open-threat-lab-link"
              className="inline-flex min-h-[28px] shrink-0 items-center rounded-lg border border-[#F59E0B]/45 bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] whitespace-nowrap transition-colors hover:bg-[#F59E0B] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
            >
              Open Threat Lab →
            </Link>
          </div>
        )}
    </section>
  );
}
