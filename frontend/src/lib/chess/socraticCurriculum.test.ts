import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import {
  buildGate0Lessons,
  computeGate0MasterySummary,
  createEmptyGate0Progress,
  recordGate0LessonCompleted,
  resetGate0Progress,
  validateSocraticMoveExecution,
  validateSocraticStepAnswer,
} from "./socraticCurriculum.ts";

test("socraticCurriculum source contains zero hardcoded FEN literals", () => {
  const filePath = fileURLToPath(new URL("./socraticCurriculum.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  const fenRegex = /\b[prnbqkPRNBQK1-8]{1,8}(?:\/[prnbqkPRNBQK1-8]{1,8}){7}\s+[wb]/;
  assert.equal(fenRegex.test(src), false, "Must not contain hardcoded FEN literals");
});

test("socraticCurriculum source contains no dead draft variables", () => {
  const filePath = fileURLToPath(new URL("./socraticCurriculum.ts", import.meta.url));
  const src = readFileSync(filePath, "utf8");
  for (const deadToken of ["l2Pos", "l2Clean", "l2Loose", "l3Pos", "void l2", "void l3"]) {
    assert.equal(src.includes(deadToken), false, `Unexpected dead token remaining: ${deadToken}`);
  }
});

test("all 5 Gate 0 lessons construct legal positions with legal solution moves and acceptedUcis", () => {
  const lessons = buildGate0Lessons();
  assert.equal(lessons.length, 5);

  for (const lesson of lessons) {
    const chess = new Chess(lesson.fen);
    assert.equal(chess.isGameOver(), false, `${lesson.id} should not already be over`);
    assert.equal(lesson.steps.length, 4, `${lesson.id} must have 4 Socratic question steps`);

    const moved = chess.move(lesson.solutionSan);
    assert.ok(moved, `${lesson.id} solution ${lesson.solutionSan} must be legal`);
    const uci = `${moved.from}${moved.to}${moved.promotion ?? ""}`;
    assert.equal(uci, lesson.solutionUci);
    assert.ok(lesson.acceptedUcis.includes(lesson.solutionUci), `${lesson.id} acceptedUcis must include solutionUci`);

    for (const altUci of lesson.acceptedUcis) {
      const altChess = new Chess(lesson.fen);
      const altMove = altChess.move({
        from: altUci.slice(0, 2),
        to: altUci.slice(2, 4),
        promotion: altUci.slice(4, 5) || undefined,
      });
      assert.ok(altMove, `${lesson.id} acceptedUci ${altUci} must be legal`);
    }
  }
});

test("Lesson 4 accepts both Re1 and Qe2 in Step 3 and Step 5 while rejecting Rxd8+", () => {
  const pinLesson = buildGate0Lessons().find((l) => l.id === "gate0-absolute-pin");
  assert.ok(pinLesson);
  assert.deepEqual(pinLesson.acceptedUcis, ["d1e1", "c2e2"]);

  assert.equal(validateSocraticStepAnswer(pinLesson, 3, "a").correct, true);
  assert.equal(validateSocraticStepAnswer(pinLesson, 3, "c").correct, true);
  assert.equal(validateSocraticStepAnswer(pinLesson, 3, "b").correct, false);

  const re1 = validateSocraticMoveExecution(pinLesson, "d1", "e1");
  assert.equal(re1.correct, true);
  assert.equal(re1.playedSan, "Re1");

  const qe2 = validateSocraticMoveExecution(pinLesson, "c2", "e2");
  assert.equal(qe2.correct, true);
  assert.equal(qe2.playedSan, "Qe2");

  const rxd8 = validateSocraticMoveExecution(pinLesson, "d1", "d8");
  assert.equal(rxd8.correct, false);
});

test("Lesson 3 Royal Fork uses explicit Nc7+ SAN notation", () => {
  const forkLesson = buildGate0Lessons().find((l) => l.id === "gate0-royal-fork");
  assert.ok(forkLesson);
  const step1 = forkLesson.steps[0];
  const optA = step1.options.find((o) => o.id === "a");
  assert.ok(optA);
  assert.ok(optA.label.startsWith("Nc7+"), `Expected Nc7+ label, got: ${optA.label}`);
  assert.ok(optA.feedback.includes("Nc7+"), `Expected Nc7+ feedback, got: ${optA.feedback}`);
});

test("step answer validation provides accurate correct/incorrect feedback", () => {
  const lessons = buildGate0Lessons();
  const lesson1 = lessons[0];

  const wrong = validateSocraticStepAnswer(lesson1, 1, "b");
  assert.equal(wrong.correct, false);
  assert.ok(wrong.feedback.length > 0);

  const right = validateSocraticStepAnswer(lesson1, 1, lesson1.steps[0].correctOptionId);
  assert.equal(right.correct, true);
  assert.ok(right.feedback.length > 0);
});

test("step 5 move execution accepts exact solution and rejects wrong moves", () => {
  const lessons = buildGate0Lessons();
  const backRank = lessons.find((l) => l.id === "gate0-back-rank-mate");
  assert.ok(backRank);

  const wrong = validateSocraticMoveExecution(backRank, "b2", "b3");
  assert.equal(wrong.correct, false);
  assert.equal(wrong.playedSan, "b3");

  const ok = validateSocraticMoveExecution(backRank, "d1", "d8");
  assert.equal(ok.correct, true);
  assert.equal(ok.playedSan, "Rd8#");
  assert.equal(new Chess(ok.nextFen).isCheckmate(), true);
});

test("Gate 0 progress tracking calculates mastery percentages and resets cleanly", () => {
  const p0 = createEmptyGate0Progress();
  assert.deepEqual(computeGate0MasterySummary(p0, 5), { completed: 0, total: 5, pct: 0 });

  const p1 = recordGate0LessonCompleted("gate0-center-tempo", 1, p0);
  const p2 = recordGate0LessonCompleted("gate0-undefended-piece", 0, p1);
  assert.deepEqual(computeGate0MasterySummary(p2, 5), { completed: 2, total: 5, pct: 40 });

  const cleared = resetGate0Progress();
  assert.deepEqual(computeGate0MasterySummary(cleared, 5), { completed: 0, total: 5, pct: 0 });
});
