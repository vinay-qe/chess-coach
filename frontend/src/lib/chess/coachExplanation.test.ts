import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import {
  buildStudioCoachCard,
  detectPositionFeature,
  formatMistakeDiagnosis,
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
