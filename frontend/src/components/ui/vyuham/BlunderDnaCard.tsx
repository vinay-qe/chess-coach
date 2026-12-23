"use client";

import {
  SEVERITY_TIER_META,
  SEVERITY_TIER_ORDER,
  type BlunderDnaReport,
} from "@/lib/chess/blunderTaxonomy";

export interface BlunderDnaCardProps {
  report: BlunderDnaReport;
  compact?: boolean;
  className?: string;
}

const CALIBRATION_BADGE_CLASS: Record<
  BlunderDnaReport["calibrationBadge"],
  string
> = {
  "Forcing Discipline":
    "border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FBBF24]",
  "Quiet Pace": "border-sky-500/40 bg-sky-500/15 text-sky-300",
  Calibrated: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
};

/**
 * Executive Slate "Blunder DNA" widget (Task 1.5).
 * Displays the 9-family top root causes, 4-tier severity ladder,
 * Hope Chess sub-type split, decision calibration badge, and primary Micro-Fix.
 */
export function BlunderDnaCard({
  report,
  compact = false,
  className = "",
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
      data-testid="blunder-dna-card"
      aria-label="Blunder DNA root-cause breakdown"
      className={`rounded-2xl border border-[#334155] bg-[#1E293B] text-[#F8FAFC] shadow-[0_4px_6px_-1px_rgba(0,0,0,0.28)] ${
        compact ? "space-y-2.5 p-3" : "space-y-4 p-4 sm:p-5"
      } ${className}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3
            className={`font-bold tracking-tight text-[#F8FAFC] ${
              compact ? "text-xs" : "text-sm sm:text-base"
            }`}
          >
            Blunder DNA ({report.scopeLabel})
          </h3>
          <p
            className={`mt-0.5 text-[#94A3B8] ${
              compact ? "text-[10px]" : "text-xs"
            }`}
          >
            {report.sampleSize > 0
              ? `${report.sampleSize} classified mistake${report.sampleSize === 1 ? "" : "s"} · 9-family root-cause taxonomy`
              : "No classified mistakes yet — sync games or import studies"}
          </p>
        </div>

        <span
          data-testid="blunder-dna-calibration"
          title={report.calibrationNote}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold whitespace-nowrap ${
            compact ? "text-[10px]" : "text-[11px]"
          } ${CALIBRATION_BADGE_CLASS[report.calibrationBadge]}`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          <span>Decision Calibration: {report.calibrationBadge}</span>
        </span>
      </div>

      {/* 4-Tier Severity Ladder */}
      <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]">
            4-Tier Severity Ladder
          </span>
          <span className="font-mono text-[10px] text-[#94A3B8]">
            {report.sampleSize} total
          </span>
        </div>

        <div className="mb-2 flex h-2 w-full overflow-hidden rounded-full bg-[#1E293B]">
          {SEVERITY_TIER_ORDER.map((tier) => {
            const count = report.severityLadder[tier] ?? 0;
            if (count === 0) return null;
            const pct = (count / totalSeverity) * 100;
            return (
              <div
                key={tier}
                title={`${SEVERITY_TIER_META[tier].label}: ${count}`}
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
            return (
              <div
                key={tier}
                className="flex items-center justify-between gap-1 rounded-lg border border-[#334155]/70 bg-[#1E293B]/60 px-2 py-1"
              >
                <span className="truncate text-[10px] font-medium text-[#CBD5E1]">
                  {compact ? meta.shortLabel : meta.label}
                </span>
                <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-[#F8FAFC]">
                  {count}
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
        <div
          className={`space-y-2 ${compact ? "" : "lg:col-span-2"}`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            Top Mistake Families
          </p>
          {report.topFamilies.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-3 py-3 text-xs text-[#94A3B8]">
              Sync recent games to surface your top recurring blunder families.
            </p>
          ) : (
            <div className="space-y-2">
              {report.topFamilies.map((fam, idx) => (
                <div
                  key={fam.family}
                  className="rounded-xl border border-[#334155]/80 bg-[#0F172A]/75 px-3 py-2"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 truncate font-semibold text-[#F8FAFC]">
                      {idx + 1}. {fam.label}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#FBBF24]">
                      {fam.count} ({fam.sharePct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                    <div
                      className="h-full rounded-full bg-[#F59E0B] transition-all"
                      style={{ width: `${Math.max(4, fam.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Hope Chess Sub-Type Split + Calibration Note */}
        <div className="flex flex-col justify-between gap-2 rounded-xl border border-[#334155]/80 bg-[#0F172A]/75 p-3">
          <div>
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]">
              Hope Chess Split
            </p>
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#CBD5E1]">Trap-Based</span>
                <span className="rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#FBBF24]">
                  {trapCount}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#CBD5E1]">Overpressing</span>
                <span className="rounded-full border border-orange-500/35 bg-orange-500/10 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-orange-300">
                  {overpressCount}
                </span>
              </div>
            </div>
            {trapCount === 0 && overpressCount === 0 && (
              <p className="mt-1.5 text-[10px] text-[#94A3B8]">
                0 detected in this sample.
              </p>
            )}
          </div>
          {!compact && (
            <p className="border-t border-[#334155] pt-2 text-[11px] leading-relaxed text-[#CBD5E1]">
              {report.calibrationNote}
            </p>
          )}
        </div>
      </div>

      {/* Primary Micro-Fix Prescription */}
      <div
        data-testid="blunder-dna-microfix"
        className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs leading-relaxed text-[#F8FAFC]"
      >
        <span className="mr-1.5 font-bold uppercase tracking-wider text-[#FBBF24]">
          Micro-Fix:
        </span>
        <span className="text-[#CBD5E1]">{report.primaryMicroFix}</span>
      </div>
    </section>
  );
}
