import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatToolSummary } from "./formatToolSummary.ts";

describe("AOW Tool Summary Formatter", () => {
  it("formats Stockfish cp and mate evaluations cleanly", () => {
    const cpSummary = formatToolSummary("website_evaluate_fen", {
      ok: true,
      depth: 8,
      score: { cp: 42, source: "stockfish" },
      bestMoveUci: "g1f3",
      topLines: [{ rank: 1, depth: 8, pvSan: ["Nf3", "Nc6", "d4"] }],
    });
    assert.equal(cpSummary.headline, "Eval: +0.42 · Best move: Nf3 (depth 8)");
    assert.equal(cpSummary.detail?.includes("Top line: Nf3 Nc6 d4"), true);

    const mateSummary = formatToolSummary("website_evaluate_fen", {
      ok: true,
      depth: 12,
      score: { mate: -3, source: "stockfish" },
      bestMoveUci: "d8h4",
      topLines: [],
    });
    assert.equal(mateSummary.headline, "Eval: -M3 · Best move: d8h4 (depth 12)");
  });

  it("formats spoiler-protected mistake queue summaries without revealing best moves", () => {
    const res = formatToolSummary("website_get_mistake_queue", {
      total: 12,
      items: [
        {
          eco: "B13",
          openingName: "Caro-Kann Exchange",
          playedMove: "Bxa2",
          severity: "blunder",
        },
      ],
    });
    assert.equal(res.headline, "12 unsolved mistakes queued (spoiler-protected)");
    assert.equal(res.detail, "B13 Caro-Kann Exchange · played Bxa2 (blunder)");

    const empty = formatToolSummary("website_get_mistake_queue", { total: 0, items: [] });
    assert.equal(empty.headline, "No unsolved mistakes queued yet.");
  });

  it("formats repertoire gate, public profile, and cancelled/approved write actions", () => {
    const rep = formatToolSummary("website_get_repertoire_line", {
      total: 5,
      dueCount: 2,
      nodes: [{ eco: "C45", name: "Scotch Game", gate: 1, masteryPct: 80 }],
    });
    assert.equal(rep.headline, "5 repertoire lines · 2 due for review");
    assert.equal(rep.detail, "C45 Scotch Game (Gate 1 · 80%)");

    const scout = formatToolSummary("website_scout_profile", {
      ok: true,
      platform: "lichess",
      username: "demo_player",
      gamesPlayed: 1200,
      ratings: { rapid: 1750, blitz: 1620 },
      profileUrl: "https://lichess.org/@/demo_player",
    });
    assert.equal(scout.headline, "@demo_player (Lichess) · Rapid 1750, Blitz 1620");

    const cancelled = formatToolSummary("website_load_study_fen", { status: "cancelled" });
    assert.equal(cancelled.headline, "Write cancelled");

    const staged = formatToolSummary("website_load_study_fen", {
      ok: true,
      staged: true,
      title: "Agent Staged Starting Position",
      orientation: "white",
    });
    assert.equal(staged.headline, 'Staged "Agent Staged Starting Position" in Analysis Studio');

    const recorded = formatToolSummary("website_record_drill_result", {
      recorded: true,
      openingName: "Scotch Game",
      accuracyPct: 92,
      nextIntervalDays: 6,
      easeFactor: 2.5,
    });
    assert.equal(recorded.headline, "Recorded 92% for Scotch Game");
    assert.equal(recorded.detail, "Next review in 6d · EF 2.50");
  });
});
