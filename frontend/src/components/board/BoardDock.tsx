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

const SWATCHES: { id: BoardTheme; label: string; colorClass: string }[] = [
  { id: "indigo", label: "Royal Slate", colorClass: "bg-[#55628a]" },
  { id: "green", label: "Tournament Green", colorClass: "bg-[#739552]" },
  { id: "brown", label: "Warm Walnut", colorClass: "bg-[#a67856]" },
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
    "inline-flex h-9 w-10 items-center justify-center text-slate-700 transition-colors hover:bg-indigo-50 hover:text-[#4338CA] active:bg-indigo-100 disabled:pointer-events-none disabled:opacity-30";
  const iconBtn =
    "inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 transition-colors hover:bg-slate-200/70 hover:text-slate-950 disabled:pointer-events-none disabled:opacity-30";

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-slate-50 px-2.5 py-1.5">
      {/* Segmented Transport Controls */}
      <div className="inline-flex items-center divide-x divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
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
      <div className="flex items-center gap-1.5">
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
          className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-stone-200/70 hover:text-slate-900"
        >
          Clear arrows
        </button>

        {onCopyFen && (
          <button
            id="copy-fen-btn"
            type="button"
            onClick={onCopyFen}
            title="Copy current FEN position"
            className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-stone-200/70 hover:text-slate-900"
          >
            FEN
          </button>
        )}

        <div className="ml-1 flex items-center gap-1.5 border-l border-stone-300/70 pl-2.5">
          {SWATCHES.map((sw) => (
            <button
              key={sw.id}
              type="button"
              onClick={() => onSelectTheme(sw.id)}
              title={sw.label}
              aria-label={sw.label}
              className={`h-4 w-4 rounded-full transition-transform ${sw.colorClass} ${
                theme === sw.id
                  ? "scale-125 ring-2 ring-slate-900 ring-offset-2 ring-offset-stone-100"
                  : "opacity-65 hover:opacity-100"
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
