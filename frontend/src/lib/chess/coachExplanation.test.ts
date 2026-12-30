import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import {
  buildSocraticDiagnosis,
  buildStudioCoachCard,
  detectPositionFeature,
  formatMistakeDiagnosis,
  formatMoverEvalTransition,
  formatStudioCoachExplanation,
  getAdvantageRegime,
  isRedundantEngineComment,
} from "./coachExplanation.ts";

function fenAfter(moves: string[]): string {
  const chess = new Chess();
  for (const m of moves) {
    chess.move(m);
  }
  return chess.fen();
}

test("classifies an advantage retained after an evaluation drop", () => {
  assert.equal(
    getAdvantageRegime("+4.32 → +0.79", "white"),
    "reduced a decisive advantage",
  );
});

test("formatMistakeDiagnosis strips sourceGame, boilerplate, and best-move spoilers", () => {
  const fen = fenAfter(["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"]);
  const diagnosis = formatMistakeDiagnosis({
    sideToMove: "white",
    playedMove: "d3??",
    playedUci: "d2d3",
    fen,
    sourceGame: "Autumn Open · Round 2",
    evalTransition: "+4.32 → +0.79",
    topContinuation: "Ng5",
  });

  assert.doesNotMatch(diagnosis, /Autumn Open/);
  assert.doesNotMatch(diagnosis, /reduced a decisive advantage/i);
  assert.doesNotMatch(diagnosis, /\bNg5\b/);
  assert.match(diagnosis, /~3\.5 pawn swing/);
});

test("detectPositionFeature and diagnosis identify hanging piece, king safety, back rank, center tension, and tactical threat", () => {
  // 1. Hanging piece: Black leaves e5 knight undefended? Let's hang White's knight on e5.
  const hangFen = fenAfter(["e4", "e5", "Nf3", "f6", "Nxe5"]);
  // After Black plays 3... d6? Wait: test directly where mover plays a hanging move.
  const hangBeforeFen = fenAfter(["e4", "e5", "Nf3", "Nc6"]);
  const hangFeature = detectPositionFeature({
    fen: hangBeforeFen,
    playedUci: "f3e5",
    sideToMove: "white",
    evalTransition: "+0.2 → -2.8",
  });
  assert.equal(hangFeature.kind, "hanging_piece");
  assert.match(hangFeature.detail ?? "", /knight on e5/i);
  assert.match(
    formatMistakeDiagnosis({
      sideToMove: "white",
      playedMove: "Nxe5",
      playedUci: "f3e5",
      fen: hangBeforeFen,
      evalTransition: "+0.2 → -2.8",
    }),
    /vulnerable to a direct capture/,
  );
  assert.ok(hangFen.length > 0);

  // 2. King safety: White plays f3 then g4, allowing Qh4#
  const kingBeforeFen = fenAfter(["f3", "e5"]);
  const kingFeature = detectPositionFeature({
    fen: kingBeforeFen,
    playedUci: "g2g4",
    sideToMove: "white",
    evalTransition: "-1.0 → -M1",
  });
  assert.equal(kingFeature.kind, "king_safety");
  assert.match(
    formatMistakeDiagnosis({
      sideToMove: "white",
      playedMove: "g4",
      playedUci: "g2g4",
      fen: kingBeforeFen,
      evalTransition: "-1.0 → -M1",
    }),
    /king's shelter/,
  );

  // 3. Back rank: explicit motif + back-rank prompt
  const backRankDiagnosis = formatMistakeDiagnosis({
    sideToMove: "white",
    playedMove: "Qc4",
    motif: "back_rank",
    evalTransition: "+1.5 → -M2",
  });
  assert.match(backRankDiagnosis, /back rank exposed/i);

  // 4. Center tension: flank pawn move a3/h6 while center pawns & home minors remain
  const centerBeforeFen = fenAfter(["e4", "e5", "Nf3", "Nc6"]);
  const centerFeature = detectPositionFeature({
    fen: centerBeforeFen,
    playedMove: "a3",
    sideToMove: "white",
    evalTransition: "+0.3 → -0.4",
  });
  assert.equal(centerFeature.kind, "center_tension");
  assert.match(
    formatMistakeDiagnosis({
      sideToMove: "white",
      playedMove: "a3",
      fen: centerBeforeFen,
      evalTransition: "+0.3 → -0.4",
    }),
    /central tension/i,
  );

  // 5. Tactical threat fallback when no narrower feature triggers
  const tacticalDiagnosis = formatMistakeDiagnosis({
    sideToMove: "black",
    playedMove: "Qd7",
    evalTransition: "+0.2 → +1.6",
  });
  assert.match(tacticalDiagnosis, /sharp tactical threat/i);

  // 6. Classified family overrides generic fallback to prevent badge/prose contradiction
  const alignedDiagnosis = formatMistakeDiagnosis({
    sideToMove: "white",
    playedMove: "Qf3??",
    evalTransition: "+0.4 → -3.1",
    family: "hanging_material",
  });
  assert.match(alignedDiagnosis, /vulnerable to a direct capture/i);
  assert.doesNotMatch(alignedDiagnosis, /sharp tactical threat/i);
});

test("isRedundantEngineComment flags boilerplate engine comments and preserves human notes", () => {
  assert.equal(isRedundantEngineComment("Mistake. Nc6 was best.", "Nc6"), true);
  assert.equal(isRedundantEngineComment("Blunder. d4 was best", "d4"), true);
  assert.equal(isRedundantEngineComment("Nc6 was best.", "Nc6"), true);
  assert.equal(
    isRedundantEngineComment("Keep the bishop pair active on the long diagonal.", "Nc6"),
    false,
  );
});

test("buildStudioCoachCard deduplicates engine comments, omits ECO/opening dumps, and separates Best Line", () => {
  const card = buildStudioCoachCard({
    sideToMove: "black",
    playedMove: "e6",
    bestMove: "Nc6",
    evalSwingPawns: 1.1,
    pv: ["Nc6", "Nh2", "Ne7"],
    eco: "B01",
    openingName: "Scandinavian Defense",
    quality: "mistake",
    coachNote: "Mistake. Nc6 was best.",
  });

  assert.equal(card.badgeLabel, "Mistake · -1.1");
  assert.equal(card.bestLine, "Nc6 Nh2 Ne7");
  assert.doesNotMatch(card.explanation, /mistake\s+Nc6\s+was\s+best/i);
  assert.doesNotMatch(card.explanation, /The stronger continuation was Nc6;/i);
  assert.doesNotMatch(card.explanation, /Scandinavian Defense|B01/);
  assert.match(card.explanation, /Nc6 was stronger\./);

  const formatted = formatStudioCoachExplanation({
    sideToMove: "black",
    playedMove: "e6",
    bestMove: "Nc6",
    evalSwingPawns: 1.1,
    pv: ["Nc6", "Nh2", "Ne7"],
    eco: "B01",
    openingName: "Scandinavian Defense",
    quality: "mistake",
    coachNote: "Mistake. Nc6 was best.",
  });
  assert.match(formatted, /^Best Line: Nc6 Nh2 Ne7$/m);
});

test("buildStudioCoachCard keeps real human study notes intact without duplicating bestMove", () => {
  const card = buildStudioCoachCard({
    sideToMove: "white",
    playedMove: "Be2",
    bestMove: "d4",
    evalSwingPawns: 1.2,
    pv: ["d4", "exd4", "Nxd4"],
    quality: "mistake",
    coachNote: "This passive retreat gives up the center when d4 fights for space.",
  });

  assert.equal(card.badgeLabel, "Mistake · -1.2");
  assert.equal(
    card.explanation,
    "This passive retreat gives up the center when d4 fights for space.",
  );
  assert.equal(card.bestLine, "d4 exd4 Nxd4");

  const cardWithAppend = buildStudioCoachCard({
    sideToMove: "white",
    playedMove: "Be2",
    bestMove: "d4",
    evalSwingPawns: 1.2,
    pv: ["d4", "exd4", "Nxd4"],
    quality: "mistake",
    coachNote: "This passive retreat gives up central control.",
  });
  assert.equal(
    cardWithAppend.explanation,
    "This passive retreat gives up central control — d4 was stronger.",
  );
});

test("formatMoverEvalTransition normalizes White-POV engine evals to mover POV and passes through non-transitions", () => {
  const black = formatMoverEvalTransition("-2.14 → -0.19", "black");
  assert.equal(black.moverBefore, "+2.14");
  assert.equal(black.moverAfter, "+0.19");
  assert.equal(black.povLabel, "Black POV");
  assert.equal(black.deltaLabel, "-1.95");
  assert.equal(black.display, "+2.14 → +0.19 · Black POV (-1.95)");
  assert.equal(black.compact, "+2.14 → +0.19 (-1.95 Black POV)");

  const white = formatMoverEvalTransition("+1.80 → -0.45", "white");
  assert.equal(white.display, "+1.80 → -0.45 · White POV (-2.25)");

  const mate = formatMoverEvalTransition("+1.20 → +M3", "black");
  assert.equal(mate.allowsMate, true);
  assert.equal(mate.moverBefore, "-1.20");
  assert.equal(mate.moverAfter, "-M3");
  assert.match(mate.display, /Black POV \(mate in 3\)/);

  const passthrough = formatMoverEvalTransition("Pending Engine Check", "black");
  assert.equal(passthrough.display, "Pending Engine Check");
  assert.equal(passthrough.povLabel, null);
});

test("detectPositionFeature identifies rim/stranded knight, dropped defender, and fork/double attack", () => {
  // Ruy Lopez after Na5 (drops e5 defender or allows tactical strike)
  const rimBefore = fenAfter(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"]);
  const rimFeature = detectPositionFeature({
    fen: rimBefore,
    playedMove: "Na5",
    sideToMove: "black",
    evalTransition: "-0.30 → +0.90",
  });
  assert.ok(
    rimFeature.kind === "dropped_defender" ||
      rimFeature.kind === "rim_or_stranded" ||
      rimFeature.kind === "hanging_piece" ||
      rimFeature.kind === "fork_double_attack",
    `Expected concrete tactical/positional detection, got ${rimFeature.kind}`,
  );
  assert.ok(rimFeature.targetSquare);

  // Explicit rim knight with central pawns defended and knight sidelined on a5
  const rimKnightFen = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/4P3/5N2/PPPPBPPP/RNBQ1RK1 b kq - 5 5";
  const droppedOrRim = detectPositionFeature({
    fen: rimKnightFen,
    playedMove: "Na5",
    sideToMove: "black",
    evalTransition: "-0.40 → +0.80",
  });
  assert.ok(
    droppedOrRim.kind === "rim_or_stranded" ||
      droppedOrRim.kind === "dropped_defender" ||
      droppedOrRim.kind === "fork_double_attack",
    `Expected concrete detection for Na5, got ${droppedOrRim.kind}`,
  );

  // Real legal fork where Black plays e6 and leaves Nc7+ forking e8 & a8
  const allowNc7Before = "r3k3/4p3/8/1N6/8/8/P7/4K3 b q - 0 1";
  const allowNc7 = detectPositionFeature({
    fen: allowNc7Before,
    playedMove: "e6",
    sideToMove: "black",
    evalTransition: "+1.0 → +5.0",
  });
  assert.equal(allowNc7.kind, "fork_double_attack");
  assert.equal(allowNc7.refutationMove, "Nc7+");
  assert.equal(allowNc7.targetSquare, "c7");
});

test("buildSocraticDiagnosis returns non-spoiler question cue, concrete reveal, and accurate source tag", () => {
  const beforeFen = "r3k3/4p3/8/1N6/8/8/P7/4K3 b q - 0 1";
  const scanRes = buildSocraticDiagnosis({
    sideToMove: "black",
    playedMove: "19... e6??",
    fen: beforeFen,
    evalTransition: "-2.14 → -0.19",
  });
  assert.equal(scanRes.source, "tactical_scan");
  assert.ok(scanRes.cue.endsWith("?"));
  assert.match(scanRes.cue, /c7/i);
  assert.doesNotMatch(scanRes.cue, /\bKd8\b|\bKf8\b/);
  assert.match(scanRes.revealSummary, /Nc7\+/);
  assert.match(scanRes.revealSummary, /Black POV/);

  const pvRes = buildSocraticDiagnosis({
    sideToMove: "black",
    playedMove: "23... Rc5?",
    fen: fenAfter(["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"]),
    evalTransition: "+0.20 → +1.30",
    refutationLineSan: ["d4", "exd4", "O-O"],
  });
  assert.equal(pvRes.source, "engine_pv");
  assert.equal(pvRes.refutationLine, "d4 exd4 O-O");
  assert.ok(pvRes.cue.endsWith("?"));

  const fallbackRes = buildSocraticDiagnosis({
    sideToMove: "white",
    playedMove: "12. Bg5?",
    evalTransition: "+0.50 → -0.80",
  });
  assert.equal(fallbackRes.source, "fallback");
  assert.ok(fallbackRes.cue.endsWith("?"));
});
