"use client";

import type { BoardTheme } from "@/components/board/ChessgroundBoard";

interface BoardDockProps {
  canBack: boolean;
  canForward: boolean;
  onFirst: () => void;
  onPrev: () => void;
  onNext: () => void;
  onLast: () => void;
  onFlip: () => void;
  onClearArrows: () => void;
  onCopyFen?: () => void;
  theme: BoardTheme;
  onSelectTheme: (theme: BoardTheme) => void;
}

const SWATCHES: { id: BoardTheme; label: string; shortLabel: string; colorClass: string }[] = [
  { id: "indigo", label: "Royal Slate", shortLabel: "Slate", colorClass: "bg-[#55628a]" },
  { id: "green", label: "Tournament Green", shortLabel: "Forest", colorClass: "bg-[#739552]" },
  { id: "brown", label: "Warm Walnut", shortLabel: "Walnut", colorClass: "bg-[#a67856]" },
];

export function BoardDock({
  canBack,
  canForward,
  onFirst,
  onPrev,
  onNext,
  onLast,
  onFlip,
  onClearArrows,
  onCopyFen,
  theme,
  onSelectTheme,
}: BoardDockProps) {
  const hasFen = Boolean(onCopyFen);
  const navBtn =
    "flex h-7 w-full items-center justify-center text-[#E2E8F0] transition-colors hover:bg-[#334155] hover:text-[#FBBF24] active:bg-[#475569] disabled:pointer-events-none disabled:opacity-30";
  const iconBtn =
    "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC] disabled:pointer-events-none disabled:opacity-30";

  return (
    <div className="@container mt-1.5 w-full">
      <div
        data-testid="board-dock"
        className={`flex w-full flex-wrap items-center justify-between gap-1 rounded-xl border border-[#334155] bg-slate-900/80 px-1.5 py-1 ${
          hasFen ? "@[304px]:flex-nowrap" : "@[264px]:flex-nowrap"
        }`}
      >
        {/* Segmented Transport Controls */}
        <div
          data-testid="board-dock-transport"
          className={`grid w-full grid-cols-4 divide-x divide-[#334155] overflow-hidden rounded-lg border border-[#334155] bg-[#1E293B] ${
            hasFen
              ? "@[304px]:w-auto @[304px]:min-w-[88px] @[304px]:flex-1"
              : "@[264px]:w-auto @[264px]:min-w-[88px] @[264px]:flex-1"
          }`}
        >
          <button
            id="ply-first-btn"
            type="button"
            disabled={!canBack}
            onClick={onFirst}
            title="First move (Home)"
            aria-label="Start of line"
            className={navBtn}
          >
            <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="5" y="5" width="2.4" height="14" rx="1" />
              <path d="M18.5 5.8a1 1 0 0 0-1.58-.81l-8.4 6.2a1 1 0 0 0 0 1.62l8.4 6.2a1 1 0 0 0 1.58-.81V5.8Z" />
            </svg>
          </button>
          <button
            id="ply-prev-btn"
            type="button"
            disabled={!canBack}
            onClick={onPrev}
            title="Previous move (←)"
            aria-label="Previous move"
            className={navBtn}
          >
            <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M16.2 5.7a1 1 0 0 0-1.6-.8l-8 6.3a1 1 0 0 0 0 1.6l8 6.3a1 1 0 0 0 1.6-.8V5.7Z" />
            </svg>
          </button>
          <button
            id="ply-next-btn"
            type="button"
            disabled={!canForward}
            onClick={onNext}
            title="Next move (→)"
            aria-label="Next move"
            className={navBtn}
          >
            <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7.8 5.7a1 1 0 0 1 1.6-.8l8 6.3a1 1 0 0 1 0 1.6l-8 6.3a1 1 0 0 1-1.6-.8V5.7Z" />
            </svg>
          </button>
          <button
            id="ply-last-btn"
            type="button"
            disabled={!canForward}
            onClick={onLast}
            title="Last move (End)"
            aria-label="End of line"
            className={navBtn}
          >
            <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="16.6" y="5" width="2.4" height="14" rx="1" />
              <path d="M5.5 5.8a1 1 0 0 1 1.58-.81l8.4 6.2a1 1 0 0 1 0 1.62l-8.4 6.2a1 1 0 0 1-1.58-.81V5.8Z" />
            </svg>
          </button>
        </div>

        {/* Board Utility Actions & Palette Swatches */}
        <div
          className={`flex w-full min-w-0 shrink-0 items-center justify-between gap-0.5 ${
            hasFen
              ? "@[304px]:w-auto @[304px]:justify-end"
              : "@[264px]:w-auto @[264px]:justify-end"
          }`}
        >
          <button
            type="button"
            onClick={onFlip}
            title="Flip orientation (F)"
            aria-label="Flip board"
            className={iconBtn}
          >
            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4 4 4m6 0v12m0 0 4-4m-4 4-4-4" />
            </svg>
          </button>

          <button
            id="clear-arrows-btn"
            type="button"
            onClick={onClearArrows}
            aria-label="Clear arrows"
            title="Clear drawn arrows (right-drag on board to draw)"
            className="whitespace-nowrap rounded-lg px-1.5 py-1 text-[11px] font-medium text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
          >
            {hasFen ? (
              <>
                <span className="hidden @[396px]:inline">Clear arrows</span>
                <span className="@[396px]:hidden">Clear</span>
              </>
            ) : (
              <>
                <span className="hidden @[360px]:inline">Clear arrows</span>
                <span className="@[360px]:hidden">Clear</span>
              </>
            )}
          </button>

          {onCopyFen && (
            <button
              id="copy-fen-btn"
              type="button"
              onClick={onCopyFen}
              title="Copy current FEN position"
              className="whitespace-nowrap rounded-lg px-1.5 py-1 text-[11px] font-medium text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
            >
              FEN
            </button>
          )}

          <div
            data-testid="board-theme-swatches"
            className="ml-0.5 flex shrink-0 items-center gap-1 border-l border-[#334155] pl-1.5"
          >
            {SWATCHES.map((sw, idx) => (
              <button
                key={sw.id}
                type="button"
                data-testid={`board-theme-swatch-${sw.id}`}
                onClick={() => onSelectTheme(sw.id)}
                title={`Board theme: ${sw.label}`}
                aria-label={`Board theme: ${sw.label}`}
                aria-pressed={theme === sw.id}
                className={`group relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                  theme === sw.id
                    ? "border-[#F59E0B] bg-[#0F172A]"
                    : "border-transparent opacity-70 hover:opacity-100"
                }`}
              >
                <span className={`h-3 w-3 rounded-full ${sw.colorClass}`} />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute bottom-full z-30 mb-2 whitespace-nowrap rounded-md border border-[#334155] bg-[#0B0F1A] px-2 py-0.5 text-[10px] font-semibold text-[#F8FAFC] opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${
                    idx === SWATCHES.length - 1
                      ? "right-0"
                      : idx === 0
                        ? "left-0"
                        : "left-1/2 -translate-x-1/2"
                  }`}
                >
                  {sw.shortLabel}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
