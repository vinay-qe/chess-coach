"use client";

import { StatusPill } from "./VyuhamPrimitives";

export interface ExecutiveKpiBarProps {
  fideRating: number | null;
  domesticFedLabel?: "CFC" | "USCF" | "ECF" | null;
  domesticRating: number | null;
  tpr30d: number | null;
  lichessRating: number | null;
  lichessProg?: number;
  chesscomRating?: number | null;
  tierLabel?: string;
  onEditOtb?: () => void;
}

/**
 * Country-Aware Executive KPI Strip (UX Spec §4 / Wireframe 03).
 * Desktop: single unified glass capsule bar.
 * Mobile: horizontally swipeable pill strip with snap physics.
 */
export function ExecutiveKpiBar({
  fideRating,
  domesticFedLabel = "CFC",
  domesticRating,
  tpr30d,
  lichessRating,
  lichessProg = 0,
  chesscomRating = null,
  tierLabel = "Tournament Ready",
  onEditOtb,
}: ExecutiveKpiBarProps) {
  return (
    <section
      aria-label="Executive ratings KPI strip"
      className="rounded-2xl border border-[#334155] bg-[#1E293B]/90 px-3 py-2.5 shadow-[0_4px_6px_-1px_rgba(0,0,0,0.3)] sm:px-5"
    >
      <div className="no-scrollbar flex items-center gap-3 overflow-x-auto snap-x sm:justify-between sm:gap-4">
        <div className="flex shrink-0 items-center divide-x divide-[#334155] text-xs sm:text-sm">
          {/* FIDE Capsule (Always rendered per UX Spec §4.1) */}
          <button
            type="button"
            onClick={onEditOtb}
            title="Click to link or update FIDE / OTB ID"
            className="snap-start flex items-center gap-1.5 pr-3.5 text-left transition-colors hover:text-[#FBBF24] sm:pr-5"
          >
            <span className="text-[#94A3B8]">FIDE:</span>
            <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
              {fideRating ?? "Unrated"}
            </span>
          </button>

          {/* Conditional Domestic Federation Capsule (CA->CFC, US->USCF, GB->ECF) */}
          {domesticFedLabel && (
            <button
              type="button"
              onClick={onEditOtb}
              title={`Click to link or update ${domesticFedLabel} ID`}
              className="snap-start flex items-center gap-1.5 px-3.5 text-left transition-colors hover:text-[#FBBF24] sm:px-5"
            >
              <span className="text-[#94A3B8]">{domesticFedLabel}:</span>
              <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
                {domesticRating ?? "Set ID"}
              </span>
            </button>
          )}

          {/* Performance Rating (30d) */}
          <div className="snap-start flex items-center gap-1.5 px-3.5 sm:px-5">
            <span className="text-[#94A3B8]">Performance Rating (30d):</span>
            <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
              {tpr30d ?? "—"}
            </span>
          </div>

          {/* Lichess */}
          <div className="snap-start flex items-center gap-1.5 px-3.5 sm:px-5">
            <span
              className="inline-block h-2 w-2 rounded-full bg-emerald-400"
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
          <div className="snap-start flex items-center gap-1.5 pl-3.5 sm:pl-5">
            <span
              className="inline-block h-2 w-2 rounded-full bg-lime-400"
              aria-hidden="true"
            />
            <span className="text-[#94A3B8]">Chess.com:</span>
            <span className="font-mono font-bold tabular-nums text-[#F8FAFC]">
              {chesscomRating ?? "—"}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {onEditOtb && (
            <button
              type="button"
              onClick={onEditOtb}
              className="rounded-lg border border-[#334155] bg-[#0F172A]/80 px-2.5 py-1 text-[11px] font-semibold text-[#94A3B8] transition-colors hover:border-[#475569] hover:text-[#F8FAFC]"
            >
              Edit OTB
            </button>
          )}
          <StatusPill tone="gold">{tierLabel}</StatusPill>
        </div>
      </div>
    </section>
  );
}
