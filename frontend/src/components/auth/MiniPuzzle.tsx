"use client";

import { useCallback, useMemo, useState } from "react";
import { Chess } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { toDests } from "@/lib/chess/workbench";

const PUZZLE_FEN = "r3k3/p4ppp/8/1N6/2P5/8/5PPP/6K1 w - - 0 1";

const SOLVED_SHAPES: DrawShape[] = [
  { orig: "c7", dest: "e8", brush: "green" },
  { orig: "c7", dest: "a8", brush: "green" },
];

export function MiniPuzzle() {
  const [fen, setFen] = useState(PUZZLE_FEN);
  const [solved, setSolved] = useState(false);
  const [miss, setMiss] = useState(false);
  const [syncToken, setSyncToken] = useState(0);

  const derived = useMemo(() => {
    const chess = new Chess(fen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    return {
      turnColor,
      inCheck: chess.inCheck(),
      dests: solved ? new Map<Key, Key[]>() : toDests(chess),
    };
  }, [fen, solved]);

  const handleMove = useCallback((orig: Key, dest: Key) => {
    if (orig === "b5" && dest === "c7") {
      const chess = new Chess(PUZZLE_FEN);
      chess.move({ from: "b5", to: "c7" });
      setFen(chess.fen());
      setSolved(true);
      setMiss(false);
      return;
    }
    setMiss(true);
    setSyncToken((t) => t + 1);
  }, []);

  function reset() {
    setFen(PUZZLE_FEN);
    setSolved(false);
    setMiss(false);
    setSyncToken((t) => t + 1);
  }

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 shadow-2xl backdrop-blur-md">
      <div className="mb-3.5 flex items-center justify-between">
        <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300">
          Warm-up Tactic · White to move
        </span>
        <button
          type="button"
          onClick={reset}
          className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
        >
          Reset
        </button>
      </div>

      {/* Generous full-scale 8x8 Chessground board so every piece has full tournament size */}
      <div className="mx-auto w-full max-w-[336px]">
        <ChessgroundBoard
          fen={fen}
          orientation="white"
          turnColor={derived.turnColor}
          dests={derived.dests}
          lastMove={solved ? ["b5", "c7"] : undefined}
          inCheck={derived.inCheck}
          theme="green"
          frameless
          autoShapes={solved ? SOLVED_SHAPES : []}
          syncToken={syncToken}
          onMove={handleMove}
        />
      </div>

      <div
        className="mt-4 rounded-xl bg-slate-950/75 px-3.5 py-2.5 text-xs leading-relaxed text-slate-300"
        aria-live="polite"
      >
        {solved ? (
          <p>
            <span className="font-semibold text-emerald-400">1. Nc7+ Royal Fork!</span> Checks the
            Black King on e8 and wins the Rook on a8.
          </p>
        ) : miss ? (
          <p className="text-amber-300">
            Not quite — jump the <span className="font-semibold">b5 knight</span> to the square
            that checks e8 and attacks a8 together.
          </p>
        ) : (
          <p>
            Drag or click the <span className="font-semibold text-emerald-400">knight on b5</span>{" "}
            to play the royal fork.
          </p>
        )}
      </div>
    </div>
  );
}
