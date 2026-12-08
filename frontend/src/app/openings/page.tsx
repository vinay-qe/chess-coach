"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { AppShell } from "@/components/shell/AppShell";
import { formatFigurineSan, toDests } from "@/lib/chess/workbench";
import {
  OPENINGS_EVENT,
  SYNC_EVENT,
  bumpOpeningMastery,
  loadOpeningMastery,
  type OpeningMasteryNode,
} from "@/lib/training/hub";

interface DrillStep {
  fenBefore: string;
  fenAfter: string;
  san: string;
  uci: string;
  ply: number;
}

function parseOpeningSteps(pgn: string): DrillStep[] {
  const parsed = new Chess();
  parsed.loadPgn(pgn);
  const history = parsed.history({ verbose: true });
  const replay = new Chess(DEFAULT_POSITION);
  const steps: DrillStep[] = [];
  history.forEach((m, idx) => {
    const before = replay.fen();
    replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    steps.push({
      fenBefore: before,
      fenAfter: replay.fen(),
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ""}`,
      ply: idx + 1,
    });
  });
  return steps;
}

export default function OpeningTreePage() {
  const [nodes, setNodes] = useState<OpeningMasteryNode[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [firstTryHits, setFirstTryHits] = useState(0);
  const [stepMissed, setStepMissed] = useState(false);
  const [hintSquare, setHintSquare] = useState<Key | null>(null);
  const [feedback, setFeedback] = useState<string>(
    "Play both sides of the repertoire line on the board to raise your mastery toward 85% Gold.",
  );
  const [syncToken, setSyncToken] = useState(0);

  const selectOpeningNode = useCallback((node: OpeningMasteryNode) => {
    if (node.locked) return;
    setSelectedId(node.id);
    setStepIdx(0);
    setFirstTryHits(0);
    setStepMissed(false);
    setHintSquare(null);
    setFeedback(
      `Drilling ${node.eco} ${node.name} — play move 1 on the board.`,
    );
    setSyncToken((t) => t + 1);
  }, []);

  useEffect(() => {
    function refreshNodes(preserveSelection: boolean) {
      const list = loadOpeningMastery();
      setNodes(list);
      const params = new URLSearchParams(window.location.search);
      const reqId = params.get("node");
      if (preserveSelection) {
        setSelectedId((prev) => {
          if (prev && list.some((n) => n.id === prev && !n.locked)) {
            return prev;
          }
          const fallback = list.find((n) => !n.locked) ?? list[0];
          return fallback ? fallback.id : null;
        });
        return;
      }
      const target =
        list.find((n) => n.id === reqId && !n.locked) ??
        list.find((n) => !n.locked) ??
        list[0];
      if (target) selectOpeningNode(target);
    }

    const timer = window.setTimeout(() => refreshNodes(false), 0);
    const onExternalUpdate = () => refreshNodes(true);
    window.addEventListener(SYNC_EVENT, onExternalUpdate);
    window.addEventListener(OPENINGS_EVENT, onExternalUpdate);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(SYNC_EVENT, onExternalUpdate);
      window.removeEventListener(OPENINGS_EVENT, onExternalUpdate);
    };
  }, [selectOpeningNode]);

  const activeNode = useMemo(
    () =>
      (selectedId ? nodes.find((n) => n.id === selectedId) : null) ??
      nodes.find((n) => !n.locked) ??
      nodes[0] ??
      null,
    [nodes, selectedId],
  );

  const steps = useMemo(
    () => (activeNode ? parseOpeningSteps(activeNode.keyLinePgn) : []),
    [activeNode],
  );

  const isCompleted = steps.length > 0 && stepIdx >= steps.length;
  const currentFen = isCompleted
    ? steps[steps.length - 1].fenAfter
    : (steps[stepIdx]?.fenBefore ?? DEFAULT_POSITION);

  const derived = useMemo(() => {
    const chess = new Chess(currentFen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    return {
      turnColor,
      inCheck: chess.inCheck(),
      dests: isCompleted ? new Map<Key, Key[]>() : toDests(chess),
    };
  }, [currentFen, isCompleted]);

  const autoShapes: DrawShape[] = useMemo(() => {
    if (!hintSquare || isCompleted) return [];
    return [{ orig: hintSquare, brush: "blue" }];
  }, [hintSquare, isCompleted]);

  const handleMove = useCallback(
    (orig: Key, dest: Key) => {
      if (!activeNode || isCompleted) return;
      const expected = steps[stepIdx];
      if (!expected) return;

      const uci = `${orig}${dest}`;
      if (expected.uci.startsWith(uci)) {
        const nextHits = stepMissed ? firstTryHits : firstTryHits + 1;
        const nextStep = stepIdx + 1;
        setFirstTryHits(nextHits);
        setStepMissed(false);
        setHintSquare(null);
        setStepIdx(nextStep);

        if (nextStep >= steps.length) {
          const pct = Math.round((nextHits / Math.max(1, steps.length)) * 100);
          const updated = bumpOpeningMastery(activeNode.id, pct);
          setNodes(updated);
          setFeedback(
            pct >= 85
              ? `★ ${pct}% Gold Mastery achieved! Gate progress updated.`
              : `Line complete at ${pct}% accuracy — reach 85% for Tournament Gold.`,
          );
        } else {
          setFeedback(
            `✓ ${formatFigurineSan(expected.san)} — play ply ${nextStep + 1} of ${steps.length}.`,
          );
        }
        return;
      }

      setStepMissed(true);
      setSyncToken((t) => t + 1);
      setFeedback("Off-repertoire move — try again or click Hint.");
    },
    [activeNode, firstTryHits, isCompleted, stepIdx, stepMissed, steps],
  );

  const progressPct =
    steps.length > 0 ? Math.round((stepIdx / steps.length) * 100) : 0;

  return (
    <AppShell
      section="openings"
      breadcrumb="Opening Tree"
      subBreadcrumb={activeNode?.name}
    >
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B0F1A]">
              Gated Opening Tree &amp; Lichess Studies
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Master each gate to 85%+ Tournament Gold to unlock deeper branches, or drill full multi-chapter Lichess studies.
            </p>
          </div>
          <Link
            href="/studies"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#3730A3]"
          >
            Lichess Studies →
          </Link>
        </div>

        {nodes.length === 0 ? (
          <section className="rounded-2xl border border-slate-200/90 bg-white px-6 py-14 text-center shadow-2xs">
            <h2 className="text-lg font-bold text-[#0B0F1A]">
              No opening repertoire gates built yet
            </h2>
            <p className="mx-auto mt-1.5 max-w-lg text-sm leading-relaxed text-slate-500">
              Your gated opening tree is generated dynamically from your synced Lichess games, imported Lichess studies, and recorded OTB scoresheets — with zero pre-filled lines.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/studies"
                className="rounded-xl bg-[#4338CA] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#3730A3]"
              >
                Import Lichess Study →
              </Link>
              <Link
                href="/games"
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                View Games &amp; Scoresheets
              </Link>
            </div>
          </section>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-12">
            {/* Left: Gated Repertoire Tree List */}
            <section className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs lg:col-span-5">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400">
                Repertoire Gates
              </h2>
              {nodes.map((node) => {
                const active = activeNode?.id === node.id;
                const isGold = !node.locked && node.masteryPct >= 85;
                return (
                  <button
                    key={node.id}
                    type="button"
                    disabled={node.locked}
                    onClick={() => selectOpeningNode(node)}
                    className={`w-full rounded-2xl border p-4 text-left transition-all ${
                      node.locked
                        ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-65"
                        : active
                          ? "border-[#4338CA] bg-indigo-50/40 shadow-2xs"
                          : "border-slate-200 hover:border-indigo-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                        {node.eco} · {node.color}
                      </span>
                      {node.locked ? (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          Locked · Gate {node.gate}
                        </span>
                      ) : isGold ? (
                        <span className="rounded-full bg-[#F59E0B]/20 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900 ring-1 ring-[#F59E0B]/50">
                          ★ {node.masteryPct}% Gold
                        </span>
                      ) : (
                        <span className="font-mono text-xs font-bold text-[#4338CA]">
                          {node.masteryPct}%
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm font-bold text-slate-900">
                      {node.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {node.unlockRequirement ?? node.gateTitle}
                    </p>
                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${
                          node.locked
                            ? "bg-slate-300"
                            : isGold
                              ? "bg-[#F59E0B]"
                              : "bg-[#4338CA]"
                        }`}
                        style={{ width: `${node.masteryPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </section>

            {/* Right: Interactive Chessground Opening Gate Driller */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:p-6 lg:col-span-7">
              {activeNode && (
                <>
                  <div className="mx-auto mb-3 max-w-[540px]">
                    <div className="mb-1 flex items-center justify-between text-xs font-semibold">
                      <span className="text-slate-700">
                        {activeNode.eco} · {activeNode.name}
                      </span>
                      <span className="font-mono text-[#4338CA]">
                        {stepIdx} / {steps.length} plies ({progressPct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[#4338CA] transition-all duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="mx-auto w-full max-w-[540px]">
                    <ChessgroundBoard
                      fen={currentFen}
                      orientation={activeNode.color}
                      turnColor={derived.turnColor}
                      dests={derived.dests}
                      inCheck={derived.inCheck}
                      theme="indigo"
                      autoShapes={autoShapes}
                      syncToken={syncToken}
                      onMove={handleMove}
                    />
                  </div>

                  <div className="mx-auto mt-4 max-w-[540px] space-y-3">
                    <div className="rounded-xl bg-indigo-50/60 px-3.5 py-2.5 text-xs font-medium text-slate-800 ring-1 ring-indigo-200/70">
                      {feedback}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isCompleted}
                          onClick={() => {
                            const exp = steps[stepIdx];
                            if (exp) {
                              setHintSquare(exp.uci.slice(0, 2) as Key);
                              setStepMissed(true);
                            }
                          }}
                          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Hint
                        </button>
                        <button
                          type="button"
                          onClick={() => selectOpeningNode(activeNode)}
                          className="rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3730A3]"
                        >
                          Restart Gate Drill
                        </button>
                      </div>

                      {activeNode.studyId && (
                        <Link
                          href="/studies"
                          className="text-xs font-semibold text-[#4338CA] hover:underline"
                        >
                          Open full Lichess study ({activeNode.studyId}) →
                        </Link>
                      )}
                    </div>
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </AppShell>
  );
}
