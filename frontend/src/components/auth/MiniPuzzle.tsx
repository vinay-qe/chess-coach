"use client";

import { useState } from "react";

// Standard 8x8 chessboard with White at the bottom:
// - Files a..h left-to-right (col 0..7)
// - Ranks 1..8 bottom-to-top (row 7 = rank 1 at bottom, row 0 = rank 8 at top)
// - a1 (bottom-left) is dark; h1 (bottom-right) and a8 (top-left) are light.
// Position (FEN): r3k3/p4ppp/8/1N6/2P5/8/5PPP/6K1 w - - 0 1 — 1. Nc7+ forks e8 and a8.
const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"];
const SIZE = 8;

type PieceKind = "K" | "R" | "N" | "P";
type Coord = { r: number; c: number };
type StaticPiece = { r: number; c: number; color: "w" | "b"; kind: PieceKind };

const KNIGHT_START: Coord = { r: 3, c: 1 }; // b5
const TARGET: Coord = { r: 1, c: 2 }; // c7
const BLACK_ROOK: Coord = { r: 0, c: 0 }; // a8
const BLACK_KING: Coord = { r: 0, c: 4 }; // e8

const STATIC_PIECES: StaticPiece[] = [
  { r: 0, c: 0, color: "b", kind: "R" }, // a8
  { r: 0, c: 4, color: "b", kind: "K" }, // e8
  { r: 1, c: 0, color: "b", kind: "P" }, // a7
  { r: 1, c: 5, color: "b", kind: "P" }, // f7
  { r: 1, c: 6, color: "b", kind: "P" }, // g7
  { r: 1, c: 7, color: "b", kind: "P" }, // h7
  { r: 4, c: 2, color: "w", kind: "P" }, // c4
  { r: 6, c: 5, color: "w", kind: "P" }, // f2
  { r: 6, c: 6, color: "w", kind: "P" }, // g2
  { r: 6, c: 7, color: "w", kind: "P" }, // h2
  { r: 7, c: 6, color: "w", kind: "K" }, // g1
];

const same = (a: Coord, b: Coord) => a.r === b.r && a.c === b.c;

const isKnightStep = (from: Coord, to: Coord) => {
  const dr = Math.abs(from.r - to.r);
  const dc = Math.abs(from.c - to.c);
  return (dr === 1 && dc === 2) || (dr === 2 && dc === 1);
};

function PieceSvg({ color, kind }: { color: "w" | "b"; kind: PieceKind }) {
  const fill = color === "w" ? "#ffffff" : "#1e293b";
  const stroke = color === "w" ? "#0f172a" : "#f8fafc";
  const detail = color === "w" ? "#0f172a" : "#cbd5e1";

  return (
    <svg viewBox="0 0 45 45" className="h-[78%] w-[78%] drop-shadow-xs" aria-hidden="true">
      {kind === "P" && (
        <path
          d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
          fill={fill}
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
      {kind === "R" && (
        <g fill={fill} stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM14 29.5v-13h17v13H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z" />
          <path d="M12 32l2-2.5h17l2 2.5H12zM11 14l3 2.5h17l3-2.5H11z" />
        </g>
      )}
      {kind === "N" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"
            fill={fill}
            stroke={stroke}
            strokeWidth="2"
          />
          <path
            d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3"
            fill={fill}
            stroke={stroke}
            strokeWidth="2"
          />
          <circle cx="15.5" cy="15.5" r="1.2" fill={detail} />
        </g>
      )}
      {kind === "K" && (
        <g fill={fill} stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 11.63V6M20 8h5" stroke={color === "w" ? stroke : "#f8fafc"} strokeWidth="2.2" />
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          <path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0" fill="none" stroke={detail} strokeWidth="1.4" />
        </g>
      )}
    </svg>
  );
}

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
            className="mx-auto grid aspect-square w-full max-w-[264px] select-none grid-cols-8 overflow-hidden rounded-md border-2 border-slate-700 shadow-inner"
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
              const piece = isKnight
                ? ({ color: "w", kind: "N" } as const)
                : staticPiece
                  ? ({ color: staticPiece.color, kind: staticPiece.kind } as const)
                  : null;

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
                  className={`relative flex aspect-square items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    light ? "bg-[#ebecd0]" : "bg-[#739552]"
                  } ${highlighted ? "!bg-emerald-400/80" : ""} ${
                    selected && isKnight ? "!bg-amber-300/85 ring-2 ring-inset ring-emerald-700" : ""
                  }`}
                >
                  {c === 0 && (
                    <span
                      className={`pointer-events-none absolute left-0.5 top-0.5 font-mono text-[8px] font-bold leading-none ${
                        light ? "text-[#739552]" : "text-[#ebecd0]"
                      }`}
                    >
                      {RANKS[r]}
                    </span>
                  )}
                  {r === SIZE - 1 && (
                    <span
                      className={`pointer-events-none absolute bottom-0.5 right-0.5 font-mono text-[8px] font-bold leading-none ${
                        light ? "text-[#739552]" : "text-[#ebecd0]"
                      }`}
                    >
                      {FILES[c]}
                    </span>
                  )}
                  {isLegalKnightDest && !piece && (
                    <span className="pointer-events-none absolute h-2.5 w-2.5 rounded-full bg-slate-900/35" />
                  )}
                  {isLegalKnightDest && piece && (
                    <span className="pointer-events-none absolute inset-0.5 rounded-full ring-2 ring-inset ring-slate-900/45" />
                  )}
                  {piece && <PieceSvg color={piece.color} kind={piece.kind} />}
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
            Interactive 8×8 board (a1 bottom-left → a8 top-left).
          </p>
        </div>
      </div>
    </div>
  );
}
