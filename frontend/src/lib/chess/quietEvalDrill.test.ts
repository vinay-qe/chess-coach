import test from "node:test";
import assert from "node:assert/strict";
import {
  cpToEvalSymbol,
  extractQuietCandidateMoves,
  gradeEvalSymbolGuess,
  isQuietEvalRecommendedForRating,
} from "./quietEvalDrill.ts";

test("extractQuietCandidateMoves excludes checks and captures strictly", () => {
  const fen = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5";
  const res = extractQuietCandidateMoves(fen);
  assert.ok(res.forcingCount > 0);
  assert.ok(res.quietMoves.length > 0);
  assert.equal(res.quietMoves.length + res.forcingCount, res.totalLegalCount);
  assert.ok(res.quietMoves.every((m) => !m.san.includes("x") && !m.san.includes("+") && !m.san.includes("#")));
});

test("cpToEvalSymbol and gradeEvalSymbolGuess classify symbols accurately", () => {
  assert.equal(cpToEvalSymbol(320), "+-");
  assert.equal(cpToEvalSymbol(120), "+");
  assert.equal(cpToEvalSymbol(10), "=");
  assert.equal(cpToEvalSymbol(-110), "-");
  assert.equal(cpToEvalSymbol(-400), "-+");

  assert.equal(gradeEvalSymbolGuess("+", 120).exact, true);
  assert.equal(gradeEvalSymbolGuess("=", 120).close, true);
  assert.equal(gradeEvalSymbolGuess("-+", 300).exact, false);
  assert.equal(gradeEvalSymbolGuess("-+", 300).close, false);
});

test("isQuietEvalRecommendedForRating gates at >=1600", () => {
  assert.equal(isQuietEvalRecommendedForRating(null), false);
  assert.equal(isQuietEvalRecommendedForRating(1500), false);
  assert.equal(isQuietEvalRecommendedForRating(1600), true);
  assert.equal(isQuietEvalRecommendedForRating(1950), true);
});
