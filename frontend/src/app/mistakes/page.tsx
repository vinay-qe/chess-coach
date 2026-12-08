"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import {
  ChessgroundBoard,
  type BoardTheme,
} from "@/components/board/ChessgroundBoard";
import { AppShell } from "@/components/shell/AppShell";
import { formatFigurineSan, toDests } from "@/lib/chess/workbench";
import {
  getMistakeQueue,
  markMistakeSolved,
  resetSolvedMistakes,
  type MistakePuzzleItem,
} from "@/lib/training/hub";

export default function MistakeQueuePage() {
  const [items, setItems] = useState<MistakePuzzleItem[]>([]);
  const [activeId, setActiveId] = useState<string>("m-g2-17");
  const [boardFen, setBoardFen] = useState<string>(
    "r2q1k1r/pp3p1p/4bp2/bB1pp3/8/2PP1N1P/PP2QPP1/2KR3R w - - 1 17",
  );
  const [status, setStatus] = useState<"prompt" | "miss" | "solved">("prompt");
  const [hintOn, setHintOn] = useState(false);
  const [syncToken, setSyncToken] = useState(0);
  const [theme] = useState<BoardTheme>("indigo");

  const selectItem = useCallback((item: MistakePuzzleItem) => {
    setActiveId(item.id);
    setBoardFen(item.fen);
    setStatus("prompt");
    setHintOn(false);
    setSyncToken((t) => t + 1);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const list = getMistakeQueue();
      setItems(list);
      const params = new URLSearchParams(window.location.search);
      const requestedId = params.get("id");
      const target =
        list.find((m) => m.id === requestedId) ??
        list.find((m) => !m.solved) ??
        list[0];
      if (target) selectItem(target);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectItem]);

  const current = useMemo(
    () => items.find((m) => m.id === activeId) ?? items[0] ?? null,
    [activeId, items],
  );

  const derived = useMemo(() => {
    const chess = new Chess(boardFen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    return {
      turnColor,
      inCheck: chess.inCheck(),
      dests: status === "solved" ? new Map<Key, Key[]>() : toDests(chess),
    };
  }, [boardFen, status]);

  const autoShapes: DrawShape[] = useMemo(() => {
    if (!current) return [];
    const shapes: DrawShape[] = [];
    // Show the mistake originally played in red
    if (current.playedUci.length >= 4 && status !== "solved") {
      shapes.push({
        orig: current.playedUci.slice(0, 2) as Key,
        dest: current.playedUci.slice(2, 4) as Key,
        brush: "red",
      });
    }
    if (hintOn && status !== "solved" && current.acceptedUci[0]) {
      shapes.push({
        orig: current.acceptedUci[0].slice(0, 2) as Key,
        brush: "blue",
      });
    }
    if (status === "solved" && current.acceptedUci[0]) {
      shapes.push({
        orig: current.acceptedUci[0].slice(0, 2) as Key,
        dest: current.acceptedUci[0].slice(2, 4) as Key,
        brush: "green",
      });
    }
    return shapes;
  }, [current, hintOn, status]);

  const handleMove = useCallback(
    (orig: Key, dest: Key) => {
      if (!current) return;
      const uci = `${orig}${dest}`;
      if (current.acceptedUci.includes(uci)) {
        const chess = new Chess(current.fen);
        chess.move({ from: orig, to: dest });
        setBoardFen(chess.fen());
        setStatus("solved");
        setHintOn(false);
        markMistakeSolved(current.id);
        setItems(getMistakeQueue());
        return;
      }
      setStatus("miss");
      setSyncToken((t) => t + 1);
    },
    [current],
  );

  const unresolvedCount = items.filter((m) => !m.solved).length;

  return (
    <AppShell
      section="mistakes"
      breadcrumb="Mistake Queue"
      subBreadcrumb={current?.opening}
    >
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B0F1A]">
              Mistake-to-Puzzle Conversion Queue
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Red arrows show the mistake played in @NagunV&apos;s game — play the stronger move on the board.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 ring-1 ring-[#F59E0B]/40">
              {unresolvedCount} remaining
            </span>
            <button
              type="button"
              onClick={() => {
                resetSolvedMistakes();
                const fresh = getMistakeQueue();
                setItems(fresh);
                if (fresh[0]) selectItem(fresh[0]);
              }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Reset Queue
            </button>
          </div>
        </div>

        {current && (
          <div className="grid items-start gap-6 lg:grid-cols-12">
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:p-6 lg:col-span-7">
              <div className="mx-auto mb-3 flex max-w-[540px] items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  {current.sourceGame}
                </span>
                <span className="rounded-md bg-rose-50 px-2.5 py-1 font-mono text-xs font-semibold text-rose-700">
                  Avoid {formatFigurineSan(current.playedSan)}
                </span>
              </div>

              <div className="mx-auto w-full max-w-[540px]">
                <ChessgroundBoard
                  fen={boardFen}
                  orientation={current.sideToMove}
                  turnColor={derived.turnColor}
                  dests={derived.dests}
                  inCheck={derived.inCheck}
                  theme={theme}
                  autoShapes={autoShapes}
                  syncToken={syncToken}
                  onMove={handleMove}
                />
              </div>

              <div className="mx-auto mt-4 flex max-w-[540px] flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={status === "solved"}
                    onClick={() => setHintOn(true)}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Hint
                  </button>
                  <button
                    type="button"
                    onClick={() => selectItem(current)}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Retry Position
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const idx = items.findIndex((m) => m.id === current.id);
                    const next =
                      items.find((m, i) => i > idx && !m.solved) ??
                      items[(idx + 1) % items.length];
                    if (next) selectItem(next);
                  }}
                  className="rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3730A3]"
                >
                  Next Mistake →
                </button>
              </div>
            </section>

            <section className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-6 lg:col-span-5">
              {/* Coaching Feedback Banner */}
              <div
                role="status"
                aria-live="polite"
                className={`rounded-2xl p-4 text-xs leading-relaxed ${
                  status === "solved"
                    ? "bg-emerald-50 text-emerald-950 ring-1 ring-emerald-200"
                    : status === "miss"
                      ? "bg-amber-50 text-amber-950 ring-1 ring-[#F59E0B]/50"
                      : "bg-indigo-50/70 text-slate-800 ring-1 ring-indigo-200/70"
                }`}
              >
                {status === "solved" ? (
                  <>
                    <p className="mb-1 text-sm font-bold text-emerald-900">
                      ✓ Solved — {formatFigurineSan(current.bestSan)}
                    </p>
                    <p>{current.coachExplanation}</p>
                  </>
                ) : status === "miss" ? (
                  <p className="font-medium">
                    Not the best continuation here — avoid the red arrow ({formatFigurineSan(current.playedSan)}) and find the stabilizing move (or click Hint).
                  </p>
                ) : (
                  <p>
                    <strong>{current.sideToMove === "white" ? "White" : "Black"} to move:</strong>{" "}
                    In {current.sourceGame}, playing{" "}
                    <span className="font-semibold text-rose-700">
                      {formatFigurineSan(current.playedSan)}
                    </span>{" "}
                    shifted the evaluation ({current.evalBeforeAfter}). Find the stronger move.
                  </p>
                )}
              </div>

              {/* Queue List */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  All Queued Leaks ({items.length})
                </p>
                {items.map((m) => {
                  const active = m.id === current.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => selectItem(m)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left text-xs transition-all ${
                        active
                          ? "border-[#4338CA] bg-indigo-50/40"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold text-slate-900">
                          {m.eco} · {m.opening}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {m.sourceGame} · Played {formatFigurineSan(m.playedSan)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          m.solved
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {m.solved ? "Solved" : m.severity}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>
    </AppShell>
  );
}
