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
  const navBtn =
    "flex h-8 w-full items-center justify-center text-[#E2E8F0] transition-colors hover:bg-[#334155] hover:text-[#FBBF24] active:bg-[#475569] disabled:pointer-events-none disabled:opacity-30";
  const iconBtn =
    "inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC] disabled:pointer-events-none disabled:opacity-30";

  return (
    <div
      data-testid="board-dock"
      className="mt-2 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[#334155] bg-slate-900/80 px-2.5 py-1.5 sm:flex-nowrap"
    >
      {/* Segmented Transport Controls */}
      <div
        data-testid="board-dock-transport"
        className="grid w-full grid-cols-4 divide-x divide-[#334155] overflow-hidden rounded-lg border border-[#334155] bg-[#1E293B] sm:w-auto sm:min-w-[136px] sm:flex-1"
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
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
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
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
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
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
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
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="16.6" y="5" width="2.4" height="14" rx="1" />
            <path d="M5.5 5.8a1 1 0 0 1 1.58-.81l8.4 6.2a1 1 0 0 1 0 1.62l-8.4 6.2a1 1 0 0 1-1.58-.81V5.8Z" />
          </svg>
        </button>
      </div>

      {/* Board Utility Actions & Palette Swatches */}
      <div className="flex w-full shrink-0 items-center justify-between gap-1 sm:w-auto sm:justify-end">
        <button
          type="button"
          onClick={onFlip}
          title="Flip orientation (F)"
          aria-label="Flip board"
          className={iconBtn}
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4 4 4m6 0v12m0 0 4-4m-4 4-4-4" />
          </svg>
        </button>

        <button
          id="clear-arrows-btn"
          type="button"
          onClick={onClearArrows}
          title="Clear drawn arrows (right-drag on board to draw)"
          className="whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
        >
          Clear arrows
        </button>

        {onCopyFen && (
          <button
            id="copy-fen-btn"
            type="button"
            onClick={onCopyFen}
            title="Copy current FEN position"
            className="whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
          >
            FEN
          </button>
        )}

        <div className="ml-0.5 flex items-center gap-1.5 border-l border-[#334155] pl-2">
          {SWATCHES.map((sw) => (
            <button
              key={sw.id}
              type="button"
              onClick={() => onSelectTheme(sw.id)}
              title={`Board theme: ${sw.label}`}
              aria-label={`Board theme: ${sw.label}`}
              className={`group relative h-3.5 w-3.5 rounded-full transition-transform ${sw.colorClass} ${
                theme === sw.id
                  ? "scale-125 ring-2 ring-[#F59E0B] ring-offset-2 ring-offset-[#0F172A]"
                  : "opacity-65 hover:opacity-100"
              }`}
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md border border-[#334155] bg-[#0B0F1A] px-2 py-0.5 text-[10px] font-semibold text-[#F8FAFC] opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              >
                {sw.shortLabel}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
