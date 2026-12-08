"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import {
  ChessgroundBoard,
  type BoardTheme,
} from "@/components/board/ChessgroundBoard";
import { AppShell } from "@/components/shell/AppShell";
import { formatFigurineSan, toDests } from "@/lib/chess/workbench";
import {
  MISTAKES_EVENT,
  SYNC_EVENT,
  getMistakeQueue,
  markMistakeSolved,
  resetSolvedMistakes,
  type MistakePuzzleItem,
} from "@/lib/training/hub";

export default function MistakeQueuePage() {
  const [onlyMine, setOnlyMine] = useState(true);
  const [items, setItems] = useState<MistakePuzzleItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [boardFen, setBoardFen] = useState<string>(DEFAULT_POSITION);
  const [status, setStatus] = useState<"prompt" | "miss" | "solved">("prompt");
  const [hintOn, setHintOn] = useState(false);
  const [syncToken, setSyncToken] = useState(0);
  const [theme] = useState<BoardTheme>("indigo");

  const selectItem = useCallback((item: MistakePuzzleItem) => {
    setActiveId(item.id);
    setBoardFen(item.fen);
    setStatus(item.solved ? "solved" : "prompt");
    setHintOn(false);
    setSyncToken((t) => t + 1);
  }, []);

  useEffect(() => {
    function reload() {
      const list = getMistakeQueue({ onlyMine });
      setItems(list);
      const params = new URLSearchParams(window.location.search);
      const requestedId = params.get("id");
      const target =
        list.find((m) => m.id === requestedId) ??
        list.find((m) => !m.solved) ??
        list[0];
      if (target) {
        selectItem(target);
      } else {
        setActiveId(null);
      }
    }

    const timer = window.setTimeout(reload, 0);
    window.addEventListener(SYNC_EVENT, reload);
    window.addEventListener(MISTAKES_EVENT, reload);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(SYNC_EVENT, reload);
      window.removeEventListener(MISTAKES_EVENT, reload);
    };
  }, [onlyMine, selectItem]);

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
    if (current.playedUci.length >= 4 && status !== "solved") {
      shapes.push({
        orig: current.playedUci.slice(0, 2) as Key,
        dest: current.playedUci.slice(2, 4) as Key,
        brush: "red",
      });
    }
    if (hintOn && status !== "solved" && current.acceptedUci[0]?.length >= 4) {
      shapes.push({
        orig: current.acceptedUci[0].slice(0, 2) as Key,
        dest: current.acceptedUci[0].slice(2, 4) as Key,
        brush: "blue",
      });
    }
    if (status === "solved" && current.acceptedUci[0]?.length >= 4) {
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
      if (current.acceptedUci.some((a) => a.startsWith(uci))) {
        const chess = new Chess(current.fen);
        const promo = current.acceptedUci
          .find((a) => a.startsWith(uci))
          ?.slice(4, 5) as "q" | "r" | "b" | "n" | undefined;
        chess.move({ from: orig, to: dest, promotion: promo || "q" });
        setBoardFen(chess.fen());
        setStatus("solved");
        setHintOn(false);
        markMistakeSolved(current.id);
        setItems(getMistakeQueue({ onlyMine }));
        return;
      }
      setStatus("miss");
      setSyncToken((t) => t + 1);
    },
    [current, onlyMine],
  );

  const revealSolution = useCallback(() => {
    if (!current) return;
    const bestUci = current.acceptedUci[0];
    if (bestUci && bestUci.length >= 4) {
      try {
        const chess = new Chess(current.fen);
        const promo = bestUci.slice(4, 5) as "q" | "r" | "b" | "n" | undefined;
        chess.move({
          from: bestUci.slice(0, 2),
          to: bestUci.slice(2, 4),
          promotion: promo || "q",
        });
        setBoardFen(chess.fen());
      } catch {
        // keep current fen if move parse fails
      }
    }
    setStatus("solved");
    setHintOn(false);
    markMistakeSolved(current.id);
    setItems(getMistakeQueue({ onlyMine }));
  }, [current, onlyMine]);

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
              Red arrows show mistakes from your games &amp; studies — play the better move or reveal the solution to resolve.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setOnlyMine(true)}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  onlyMine
                    ? "bg-[#4338CA] text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                My Mistakes
              </button>
              <button
                type="button"
                onClick={() => setOnlyMine(false)}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  !onlyMine
                    ? "bg-[#4338CA] text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                All Players
              </button>
            </div>
            {items.length > 0 && (
              <>
                <span className="rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 ring-1 ring-[#F59E0B]/40">
                  {unresolvedCount} remaining
                </span>
                <button
                  type="button"
                  onClick={() => {
                    resetSolvedMistakes();
                    const fresh = getMistakeQueue({ onlyMine });
                    setItems(fresh);
                    if (fresh[0]) selectItem(fresh[0]);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Reset Progress
                </button>
              </>
            )}
          </div>
        </div>

        {!current ? (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
            <h2 className="text-base font-bold text-slate-900">
              No mistakes queued yet
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
              Sync your Lichess account in the top bar or import an annotated Lichess study to automatically extract blunders, mistakes, and inaccuracies into interactive puzzles.
            </p>
            <Link
              href="/studies"
              className="mt-4 inline-flex rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3730A3]"
            >
              Import Lichess Study →
            </Link>
          </section>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-12">
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:p-6 lg:col-span-7">
              <div className="mx-auto mb-3 flex max-w-[540px] items-center justify-between gap-2">
                <span className="truncate text-xs font-bold text-slate-800">
                  {current.sourceGame}
                </span>
                <span className="shrink-0 rounded-md bg-rose-50 px-2.5 py-1 font-mono text-xs font-semibold text-rose-700">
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
                <div className="flex flex-wrap items-center gap-2">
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
                    disabled={status === "solved"}
                    onClick={revealSolution}
                    className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-semibold text-[#4338CA] hover:bg-indigo-100 disabled:opacity-40"
                  >
                    Show Solution &amp; Resolve
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBoardFen(current.fen);
                      setStatus("prompt");
                      setHintOn(false);
                      setSyncToken((t) => t + 1);
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Retry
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
                      ✓ Resolved — Best: {formatFigurineSan(current.bestSan)}
                    </p>
                    <p className="whitespace-pre-line">
                      {current.coachExplanation}
                    </p>
                  </>
                ) : hintOn ? (
                  <p className="font-medium">
                    <strong>Hint:</strong> Follow the blue arrow — play{" "}
                    <span className="font-mono font-bold text-[#4338CA]">
                      {formatFigurineSan(current.bestSan)}
                    </span>{" "}
                    instead of {formatFigurineSan(current.playedSan)}.
                  </p>
                ) : status === "miss" ? (
                  <p className="font-medium">
                    Not the best continuation here — avoid the red arrow ({formatFigurineSan(current.playedSan)}) and try again, or click <strong>Hint</strong> / <strong>Show Solution &amp; Resolve</strong>.
                  </p>
                ) : (
                  <p>
                    <strong>
                      {current.sideToMove === "white" ? "White" : "Black"} to move:
                    </strong>{" "}
                    In {current.sourceGame}, playing{" "}
                    <span className="font-semibold text-rose-700">
                      {formatFigurineSan(current.playedSan)}
                    </span>{" "}
                    was flagged. Play the stronger move on the board to resolve.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Queued Leaks ({items.length})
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
