"use client";

import { StatusPill } from "./VyuhamPrimitives";
import {
  getFederationProfileUrl,
  type DomesticFederation,
  type OtbFederation,
} from "@/lib/training/federation";

export interface ExecutiveKpiBarProps {
  fideRating: number | null;
  domesticFedLabel?: DomesticFederation | null;
  domesticRating: number | null;
  countryCode?: string | null;
  activeFederation?: OtbFederation | null;
  fideId?: string | null;
  domesticId?: string | null;
  membershipActive?: boolean;
  tpr30d: number | null;
  lichessRating: number | null;
  lichessProg?: number;
  chesscomRating?: number | null;
  blunderRateLabel?: string | null;
  blunderRateTooltip?: string | null;
  flaggedMovesCount?: number;
  tierLabel?: string;
  onEditOtb?: () => void;
}

/**
 * Country-Aware Executive KPI Strip (UX Spec §4 / Wireframe 03 / Task 1.3).
 * Desktop: single unified glass capsule bar.
 * Mobile: horizontally swipeable pill strip with snap physics.
 */
export function ExecutiveKpiBar({
  fideRating,
  domesticFedLabel = null,
  domesticRating,
  countryCode = null,
  activeFederation = null,
  fideId = null,
  domesticId = null,
  membershipActive = false,
  tpr30d,
  lichessRating,
  lichessProg = 0,
  chesscomRating = null,
  blunderRateLabel = null,
  blunderRateTooltip = null,
  flaggedMovesCount,
  tierLabel = "Tournament Ready",
  onEditOtb,
}: ExecutiveKpiBarProps) {
  const fideProfileUrl = getFederationProfileUrl("FIDE", fideId);
  const domesticProfileUrl =
    domesticFedLabel && domesticId
      ? getFederationProfileUrl(domesticFedLabel, domesticId)
      : null;
  const fideActive = activeFederation === "FIDE";
  const domesticActive =
    domesticFedLabel !== null && activeFederation === domesticFedLabel;

  return (
    <section
      aria-label="Executive ratings KPI strip"
      data-country-code={countryCode ?? "INTL"}
      className="rounded-2xl border border-[#334155] bg-[#1E293B]/90 px-3.5 py-2.5 shadow-[0_4px_6px_-1px_rgba(0,0,0,0.3)] sm:px-4"
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4 sm:gap-y-2">
        <div className="no-scrollbar flex items-center gap-x-3 gap-y-1.5 overflow-x-auto snap-x text-xs sm:flex-wrap sm:overflow-visible xl:text-[13px]">
          {/* FIDE Capsule (Always rendered per UX Spec §4.1) */}
          <div className="snap-start flex shrink-0 items-center gap-1 whitespace-nowrap pr-3 border-r border-[#334155] xl:pr-4">
            <button
              type="button"
              onClick={onEditOtb}
              title="Click to link or update FIDE / OTB ID"
              className={`flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-left transition-colors hover:text-[#FBBF24] ${
                fideActive
                  ? "border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24]"
                  : "text-[#F8FAFC]"
              }`}
            >
              <span className={fideActive ? "text-[#FBBF24]" : "text-[#94A3B8]"}>
                FIDE:
              </span>
              <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
                {fideRating ?? "Unrated"}
              </span>
              {fideActive && membershipActive && (
                <span
                  data-testid="kpi-fed-active-badge"
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-1.5 py-px text-[9px] font-bold text-emerald-300"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  Active
                </span>
              )}
            </button>
            {fideProfileUrl && (
              <a
                href={fideProfileUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open official FIDE profile"
                title="Open official FIDE profile"
                className="rounded px-1 py-0.5 text-[11px] font-semibold text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#FBBF24]"
              >
                ↗
              </a>
            )}
          </div>

          {/* Conditional Domestic Federation Capsule (CA->CFC, US->USCF, GB->ECF) */}
          {domesticFedLabel && (
            <div
              data-testid="kpi-domestic-fed"
              className="snap-start flex shrink-0 items-center gap-1 whitespace-nowrap pr-3 border-r border-[#334155] xl:pr-4"
            >
              <button
                type="button"
                onClick={onEditOtb}
                title={`Click to link or update ${domesticFedLabel} ID`}
                className={`flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-left transition-colors hover:text-[#FBBF24] ${
                  domesticActive
                    ? "border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24]"
                    : "text-[#F8FAFC]"
                }`}
              >
                <span
                  className={domesticActive ? "text-[#FBBF24]" : "text-[#94A3B8]"}
                >
                  {domesticFedLabel}:
                </span>
                <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
                  {domesticRating ?? "Set ID"}
                </span>
                {domesticActive && membershipActive && (
                  <span
                    data-testid="kpi-fed-active-badge"
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-1.5 py-px text-[9px] font-bold text-emerald-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                    Active
                  </span>
                )}
              </button>
              {domesticProfileUrl && (
                <a
                  href={domesticProfileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open official ${domesticFedLabel} profile`}
                  title={`Open official ${domesticFedLabel} profile`}
                  className="rounded px-1 py-0.5 text-[11px] font-semibold text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#FBBF24]"
                >
                  ↗
                </a>
              )}
            </div>
          )}

          {/* Performance Rating (30d) */}
          <div className="snap-start flex shrink-0 items-center gap-1.5 whitespace-nowrap pr-3 border-r border-[#334155] xl:pr-4">
            <span className="text-[#94A3B8]">
              <span className="2xl:hidden">TPR:</span>
              <span className="hidden 2xl:inline">Performance Rating (30d):</span>
            </span>
            <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
              {tpr30d ?? "—"}
            </span>
          </div>

          {/* Lichess */}
          <div className="snap-start flex shrink-0 items-center gap-1.5 whitespace-nowrap pr-3 border-r border-[#334155] xl:pr-4">
            <span
              className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400"
              aria-hidden="true"
            />
            <span className="text-[#94A3B8]">Lichess:</span>
            <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
              {lichessRating ?? "—"}
            </span>
            {lichessProg !== 0 && (
              <span
                className={`font-mono text-[11px] font-semibold tabular-nums ${
                  lichessProg > 0 ? "text-emerald-400" : "text-[#F87171]"
                }`}
              >
                {lichessProg > 0 ? `+${lichessProg}` : lichessProg}
              </span>
            )}
          </div>

          {/* Chess.com */}
          <div className="snap-start flex shrink-0 items-center gap-1.5 whitespace-nowrap pr-3 border-r border-[#334155] xl:pr-4">
            <span
              className="inline-block h-2 w-2 shrink-0 rounded-full bg-lime-400"
              aria-hidden="true"
            />
            <span className="text-[#94A3B8]">Chess.com:</span>
            <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
              {chesscomRating ?? "—"}
            </span>
          </div>

          {blunderRateLabel && (
            <div
              data-testid="kpi-blunder-rate"
              title={blunderRateTooltip ?? undefined}
              className={`snap-start flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2.5 py-0.5 text-[11px] ${
                blunderRateTooltip ? "cursor-help" : ""
              }`}
            >
              <span className="font-semibold text-[#FBBF24]">
                Blunder Rate: {blunderRateLabel}
              </span>
            </div>
          )}

          {typeof flaggedMovesCount === "number" && (
            <div className="snap-start flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-[#CBD5E1]">
              <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
                {flaggedMovesCount}
              </span>
              <span>Flagged</span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#334155]/70 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
          {onEditOtb && (
            <button
              type="button"
              onClick={onEditOtb}
              className="whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A]/80 px-2.5 py-1 text-[11px] font-semibold text-[#94A3B8] transition-colors hover:border-[#475569] hover:text-[#F8FAFC]"
            >
              Edit OTB
            </button>
          )}
          <StatusPill tone="gold" className="whitespace-nowrap sm:hidden">
            {tierLabel}
          </StatusPill>
        </div>
      </div>
    </section>
  );
}
