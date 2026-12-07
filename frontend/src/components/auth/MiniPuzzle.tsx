"use client";

import { useState } from "react";

// 5x5 corner of the board: files a-e, ranks 8-4. Row 0 is rank 8, column 0 is file a.
// Black rook a8, black king e8, white knight b5. Nc7+ forks both (c7 attacks a8 and e8).
const FILES = ["a", "b", "c", "d", "e"];
const RANKS = ["8", "7", "6", "5", "4"];
const SIZE = 5;
const KNIGHT_START = { r: 3, c: 1 }; // b5
const TARGET = { r: 1, c: 2 }; // c7
const ROOK = { r: 0, c: 0 }; // a8
const KING = { r: 0, c: 4 }; // e8

const same = (a: { r: number; c: number }, b: { r: number; c: number }) =>
  a.r === b.r && a.c === b.c;

export function MiniPuzzle() {
  const [knight, setKnight] = useState(KNIGHT_START);
  const [selected, setSelected] = useState(false);
  const [solved, setSolved] = useState(false);
  const [miss, setMiss] = useState(false);

  function reset() {
    setKnight(KNIGHT_START);
    setSelected(false);
    setSolved(false);
    setMiss(false);
  }

  function click(r: number, c: number) {
    if (solved) return;
    const pos = { r, c };
    if (same(pos, knight)) {
      setSelected((s) => !s);
      setMiss(false);
    } else if (selected && same(pos, TARGET)) {
      setKnight(TARGET);
      setSelected(false);
      setSolved(true);
      setMiss(false);
    } else if (selected) {
      setMiss(true);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/90 p-5 shadow-2xl backdrop-blur-md">
      <div className="mb-4 flex items-center justify-between">
        <span className="rounded-md border border-emerald-500/25 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-400">
          Sample tactic · White to move
        </span>
        <button
          type="button"
          onClick={reset}
          className="rounded-lg px-2 py-1 text-xs text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
        >
          Reset
        </button>
      </div>

      <div className="grid items-center gap-5 sm:grid-cols-12">
        <div className="sm:col-span-6">
          <div
            className="mx-auto grid aspect-square w-full max-w-[220px] select-none grid-cols-5 overflow-hidden rounded-xl border-2 border-slate-700"
            role="group"
            aria-label="Mini chess puzzle board"
          >
            {Array.from({ length: SIZE * SIZE }, (_, i) => {
              const r = Math.floor(i / SIZE);
              const c = i % SIZE;
              const pos = { r, c };
              const light = (r + c) % 2 === 0;
              const isKnight = same(pos, knight);
              const glyph = same(pos, ROOK) ? "♜" : same(pos, KING) ? "♚" : isKnight ? "♘" : "";
              const highlighted =
                solved && (same(pos, TARGET) || same(pos, ROOK) || same(pos, KING));
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => click(r, c)}
                  aria-label={`${FILES[c]}${RANKS[r]}`}
                  className={`relative flex items-center justify-center text-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    light ? "bg-slate-200" : "bg-slate-600"
                  } ${highlighted ? "!bg-emerald-500/60" : ""} ${
                    selected && isKnight ? "ring-2 ring-inset ring-emerald-400" : ""
                  }`}
                >
                  {c === 0 && (
                    <span
                      className={`absolute left-1 top-0.5 font-mono text-[9px] font-bold ${light ? "text-slate-500" : "text-slate-300"}`}
                    >
                      {RANKS[r]}
                    </span>
                  )}
                  {r === SIZE - 1 && (
                    <span
                      className={`absolute bottom-0.5 right-1 font-mono text-[9px] font-bold ${light ? "text-slate-500" : "text-slate-300"}`}
                    >
                      {FILES[c]}
                    </span>
                  )}
                  {selected && !solved && same(pos, TARGET) && (
                    <span className="absolute h-3.5 w-3.5 animate-pulse rounded-full bg-emerald-500/80 ring-4 ring-emerald-400/30" />
                  )}
                  <span
                    className={`leading-none ${
                      isKnight
                        ? "text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]"
                        : "text-slate-950"
                    }`}
                  >
                    {glyph}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-3 sm:col-span-6">
          <div
            className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-xs leading-relaxed text-slate-300"
            aria-live="polite"
          >
            {solved ? (
              <p>
                <span className="font-semibold text-emerald-400">Nc7+ fork!</span> The knight checks
                the king and attacks the rook on a8.
              </p>
            ) : miss ? (
              <p className="text-amber-300">
                Not that square. Look for one that attacks both the king and the rook.
              </p>
            ) : (
              <p>
                Click the <span className="font-medium text-emerald-400">white knight ♘</span>, then
                play it to the square that forks the king and the rook.
              </p>
            )}
          </div>
          <p className="flex items-center gap-2 text-[11px] text-slate-400">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Interactive preview. Try the move.
          </p>
        </div>
      </div>
    </div>
  );
}
