import test from "node:test";
import assert from "node:assert/strict";
import {
  parseOcrScoresheetResponse,
  sanitizeOcrMoveSequence,
} from "./scoresheetOcr.ts";

test("sanitizeOcrMoveSequence parses clean moves, strips fences/headers, and normalizes castling zeros", () => {
  const raw = `
\`\`\`pgn
[Event "Club Open"]
1. e4 e5
2. Nf3 Nc6 3. Bb5 a6
4. Ba4 Nf6 5. 0-0 Be7 6. d3 0-0 1-0
\`\`\`
`;
  const result = sanitizeOcrMoveSequence(raw);
  assert.equal(result.flaggedToken, null);
  assert.equal(result.validSanMoves.length, 12);
  assert.equal(
    result.validPgn,
    "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. d3 O-O",
  );
});

test("sanitizeOcrMoveSequence returns longest legal prefix and flags first invalid token", () => {
  const raw = "1. d4 d5 2. c4 e6 3. Nf3?? Zx9 4. Nc3";
  const result = sanitizeOcrMoveSequence(raw);
  assert.deepEqual(result.validSanMoves, ["d4", "d5", "c4", "e6", "Nf3"]);
  assert.equal(result.validPgn, "1. d4 d5 2. c4 e6 3. Nf3");
  assert.equal(result.flaggedToken, "Zx9");
});

test("sanitizeOcrMoveSequence handles empty input gracefully", () => {
  const result = sanitizeOcrMoveSequence("   ");
  assert.deepEqual(result, {
    validPgn: "",
    validSanMoves: [],
    flaggedToken: null,
  });
});

test("parseOcrScoresheetResponse parses fenced JSON metadata, half-point draw, and castling", () => {
  const raw = `\`\`\`json
{
  "white": "Player Alpha",
  "black": "Player Beta",
  "result": "½-½",
  "event": "Autumn Open Rd 2",
  "moves": "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. 0-0 Nf6"
}
\`\`\``;
  const parsed = parseOcrScoresheetResponse(raw);
  assert.equal(parsed.white, "Player Alpha");
  assert.equal(parsed.black, "Player Beta");
  assert.equal(parsed.result, "1/2-1/2");
  assert.equal(parsed.event, "Autumn Open Rd 2");
  assert.equal(parsed.validPgn, "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6");
  assert.equal(parsed.flaggedToken, null);
});

test("parseOcrScoresheetResponse falls back to PGN headers and strips placeholder names", () => {
  const raw = `[Event "Weekend Swiss"]
[White "Player One"]
[Black "TBD"]
[Result "1-0"]

1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 1-0`;
  const parsed = parseOcrScoresheetResponse(raw);
  assert.equal(parsed.white, "Player One");
  assert.equal(parsed.black, null);
  assert.equal(parsed.result, "1-0");
  assert.equal(parsed.event, "Weekend Swiss");
  assert.equal(parsed.validPgn, "1. d4 Nf6 2. c4 g6 3. Nc3 Bg7");
});

test("parseOcrScoresheetResponse parses labeled header lines and infers trailing result", () => {
  const raw = `Event: Club Championship
White: Alex Chen
Black: Unknown
1. e4 c5 2. Nf3 d6 3. d4 cxd4 0-1`;
  const parsed = parseOcrScoresheetResponse(raw);
  assert.equal(parsed.event, "Club Championship");
  assert.equal(parsed.white, "Alex Chen");
  assert.equal(parsed.black, null);
  assert.equal(parsed.result, "0-1");
  assert.equal(parsed.validPgn, "1. e4 c5 2. Nf3 d6 3. d4 cxd4");
});
