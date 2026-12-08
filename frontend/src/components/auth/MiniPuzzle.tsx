"use client";

import { useState } from "react";

// Full 8x8 chessboard: files a-h (col 0..7), ranks 8-1 (row 0..7).
// FEN: r3k3/p4ppp/8/1N6/2P5/8/5PPP/6K1 w - - 0 1 — White plays 1. Nc7+ forking e8 and a8.
const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"];
const SIZE = 8;

type Coord = { r: number; c: number };
type StaticPiece = { r: number; c: number; color: "w" | "b"; glyph: string };

const KNIGHT_START: Coord = { r: 3, c: 1 }; // b5
const TARGET: Coord = { r: 1, c: 2 }; // c7
const BLACK_ROOK: Coord = { r: 0, c: 0 }; // a8
const BLACK_KING: Coord = { r: 0, c: 4 }; // e8

const STATIC_PIECES: StaticPiece[] = [
  { r: 0, c: 0, color: "b", glyph: "♜" }, // a8
  { r: 0, c: 4, color: "b", glyph: "♚" }, // e8
  { r: 1, c: 0, color: "b", glyph: "♟" }, // a7
  { r: 1, c: 5, color: "b", glyph: "♟" }, // f7
  { r: 1, c: 6, color: "b", glyph: "♟" }, // g7
  { r: 1, c: 7, color: "b", glyph: "♟" }, // h7
  { r: 4, c: 2, color: "w", glyph: "♟" }, // c4
  { r: 6, c: 5, color: "w", glyph: "♟" }, // f2
  { r: 6, c: 6, color: "w", glyph: "♟" }, // g2
  { r: 6, c: 7, color: "w", glyph: "♟" }, // h2
  { r: 7, c: 6, color: "w", glyph: "♚" }, // g1
];

const same = (a: Coord, b: Coord) => a.r === b.r && a.c === b.c;

const isKnightStep = (from: Coord, to: Coord) => {
  const dr = Math.abs(from.r - to.r);
  const dc = Math.abs(from.c - to.c);
  return (dr === 1 && dc === 2) || (dr === 2 && dc === 1);
};

export function MiniPuzzle() {
  const [knight, setKnight] = useState<Coord>(KNIGHT_START);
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
        <div className="sm:col-span-7">
          <div
            className="mx-auto grid aspect-square w-full max-w-[264px] select-none grid-cols-8 overflow-hidden rounded-xl border-2 border-slate-700 shadow-inner"
            role="group"
            aria-label="8x8 chess puzzle board"
          >
            {Array.from({ length: SIZE * SIZE }, (_, i) => {
              const r = Math.floor(i / SIZE);
              const c = i % SIZE;
              const pos = { r, c };
              const light = (r + c) % 2 === 0;
              const isKnight = same(pos, knight);
              const staticPiece = isKnight
                ? undefined
                : STATIC_PIECES.find((p) => p.r === r && p.c === c);
              const pieceColor = isKnight ? "w" : staticPiece?.color;
              const glyph = isKnight ? "♞" : (staticPiece?.glyph ?? "");

              const isLegalKnightDest =
                selected &&
                !solved &&
                isKnightStep(knight, pos) &&
                staticPiece?.color !== "w";

              const highlighted =
                solved &&
                (same(pos, TARGET) || same(pos, BLACK_ROOK) || same(pos, BLACK_KING));

              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => click(r, c)}
                  aria-label={`${FILES[c]}${RANKS[r]}`}
                  className={`relative flex aspect-square items-center justify-center text-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    light ? "bg-slate-200" : "bg-slate-500"
                  } ${highlighted ? "!bg-emerald-500/65" : ""} ${
                    selected && isKnight ? "!bg-emerald-400/45 ring-2 ring-inset ring-emerald-400" : ""
                  }`}
                >
                  {c === 0 && (
                    <span
                      className={`pointer-events-none absolute left-0.5 top-0 font-mono text-[8px] font-bold leading-none ${
                        light ? "text-slate-600" : "text-slate-200"
                      }`}
                    >
                      {RANKS[r]}
                    </span>
                  )}
                  {r === SIZE - 1 && (
                    <span
                      className={`pointer-events-none absolute bottom-0 right-0.5 font-mono text-[8px] font-bold leading-none ${
                        light ? "text-slate-600" : "text-slate-200"
                      }`}
                    >
                      {FILES[c]}
                    </span>
                  )}
                  {isLegalKnightDest && !glyph && (
                    <span className="pointer-events-none absolute h-2.5 w-2.5 rounded-full bg-emerald-600/75" />
                  )}
                  {isLegalKnightDest && glyph && (
                    <span className="pointer-events-none absolute inset-0.5 rounded-full ring-2 ring-inset ring-emerald-500/85" />
                  )}
                  {glyph && (
                    <span
                      className={`pointer-events-none select-none leading-none ${
                        pieceColor === "w"
                          ? "text-white [-webkit-text-stroke:1.2px_#0f172a] drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]"
                          : "text-slate-950 drop-shadow-[0_1px_0_rgba(255,255,255,0.35)]"
                      }`}
                    >
                      {glyph}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-3 sm:col-span-5">
          <div
            className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-xs leading-relaxed text-slate-300"
            aria-live="polite"
          >
            {solved ? (
              <p>
                <span className="font-semibold text-emerald-400">1. Nc7+ fork!</span> Checks the
                king on e8 and wins the rook on a8.
              </p>
            ) : miss ? (
              <p className="text-amber-300">
                Not that square — find the jump that checks e8 and attacks a8 at once.
              </p>
            ) : (
              <p>
                Click the <span className="font-medium text-emerald-400">white knight on b5</span>,
                then play the royal fork.
              </p>
            )}
          </div>
          <p className="flex items-center gap-2 text-[11px] text-slate-400">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Interactive 8×8 preview.
          </p>
        </div>
      </div>
    </div>
  );
}
