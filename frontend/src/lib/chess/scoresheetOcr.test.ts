import test from "node:test";
import assert from "node:assert/strict";
import {
  applyOcrCandidateFix,
  dropOcrTokenAt,
  extractScoresheetMovesWithFallback,
  parseOcrScoresheetResponse,
  parseRawLocalOcrText,
  sanitizeOcrMoveSequence,
  tokenizeOcrMoves,
  validateAndRepairOcrTokens,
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
  assert.equal(parsed.review.redCount, 0);
  assert.equal(parsed.review.amberCount, 1);
  assert.equal(parsed.review.greenCount, 7);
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

test("validateAndRepairOcrTokens marks clean sequence all Green", () => {
  const state = validateAndRepairOcrTokens(tokenizeOcrMoves("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6"));
  assert.equal(state.greenCount, 6);
  assert.equal(state.amberCount, 0);
  assert.equal(state.redCount, 0);
  assert.equal(state.firstIssueIndex, null);
  assert.deepEqual(state.remainingRawTokens, []);
});

test("validateAndRepairOcrTokens auto-repairs Amber shorthands (dc -> dxc5, 0-0 -> O-O) and ambiguous Nd7", () => {
  // dc shorthand -> dxc5
  const capState = validateAndRepairOcrTokens(tokenizeOcrMoves("1. d4 c5 2. dc e6"));
  assert.equal(capState.plies[2].status, "amber");
  assert.equal(capState.plies[2].san, "dxc5");
  assert.deepEqual(capState.plies[2].candidates, ["dxc5"]);
  assert.equal(capState.plies[3].status, "green");
  assert.equal(capState.redCount, 0);

  // Castling 0-0 -> O-O auto-repair
  const castleState = validateAndRepairOcrTokens(
    tokenizeOcrMoves("1. e4 e5 2. Nf3 Nc6 3. d4 Nf6 4. Nc3 Bb4 5. Bd3 d6 6. 0-0 0-0"),
  );
  assert.equal(castleState.plies[10].status, "amber");
  assert.equal(castleState.plies[10].san, "O-O");
  assert.equal(castleState.plies[11].status, "amber");
  assert.equal(castleState.plies[11].san, "O-O");
  assert.equal(castleState.redCount, 0);

  // True two-knight ambiguity: both f8 and f6 knights can reach d7
  const nd7Ambig = validateAndRepairOcrTokens(
    tokenizeOcrMoves("1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Nf3 c6 5. e3 Nbd7 6. Bd3 Be7 7. O-O O-O 8. b3 Re8 9. Bb2 Nf8 10. e4 Nd7"),
  );
  assert.equal(nd7Ambig.plies[19].status, "amber");
  assert.ok(nd7Ambig.plies[19].candidates.length >= 2);
  assert.equal(nd7Ambig.redCount, 0);
});

test("validateAndRepairOcrTokens flags illegal Rd7 as Red with Nd7 ranked #1 and cascades on tap", () => {
  const tokens = tokenizeOcrMoves(
    "1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Rd7 5. Nf3 Ngf6 6. Bd3 Nxe4 7. Bxe4 Nf6 8. Bd3 Bg4 9. 0-0",
  );
  const state = validateAndRepairOcrTokens(tokens);
  assert.equal(state.redCount, 1);
  assert.equal(state.firstIssueIndex, 7);
  const redPly = state.plies[7];
  assert.equal(redPly.status, "red");
  assert.equal(redPly.rawToken, "Rd7");
  assert.equal(redPly.candidates[0], "Nd7");
  assert.equal(state.remainingRawTokens.length, 9);

  const fixed = applyOcrCandidateFix(state, 7, redPly.candidates[0]);
  assert.equal(fixed.redCount, 0);
  assert.equal(fixed.amberCount, 1);
  assert.equal(fixed.greenCount, 16);
  assert.equal(fixed.validSanMoves.length, 17);
  assert.equal(fixed.plies[7].san, "Nd7");
  assert.equal(fixed.plies[16].san, "O-O");
  assert.equal(fixed.plies[16].status, "amber");
});

test("dropOcrTokenAt removes a stray smudge token and cascades validation", () => {
  const tokens = tokenizeOcrMoves("1. e4 e5 2. Nf3 15 Nc6 3. Bb5 a6");
  const initial = validateAndRepairOcrTokens(tokens);
  assert.equal(initial.redCount, 1);
  assert.equal(initial.plies[3].rawToken, "15");

  const fixed = dropOcrTokenAt(initial, 3);
  assert.equal(fixed.redCount, 0);
  assert.equal(fixed.amberCount, 0);
  assert.equal(fixed.greenCount, 6);
  assert.equal(fixed.validPgn, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6");
});

test("parseRawLocalOcrText cleans noisy Tesseract output with borders, headers, and OCR quirks", () => {
  const raw = `
Event: Autumn Swiss Rd 3
White: Player North
Black: Player South
Result: 1-0
| No | White | Black |
| 1  | e4    | eS    |
| 2.Nf3 | Nc6 |
| 3  | Bb5   | a6    |
| 4  | Ba4   | Nf6   |
| 5  | 0-0   | Be7   |
Signature: Player North 1-0
`;
  const parsed = parseRawLocalOcrText(raw);
  assert.equal(parsed.event, "Autumn Swiss Rd 3");
  assert.equal(parsed.white, "Player North");
  assert.equal(parsed.black, "Player South");
  assert.equal(parsed.result, "1-0");
  assert.equal(parsed.review.redCount, 0);
  assert.equal(parsed.review.amberCount, 1);
  assert.equal(parsed.review.greenCount, 9);
  assert.equal(
    parsed.validPgn,
    "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7",
  );
});

test("extractScoresheetMovesWithFallback cascades BYOK -> server -> local OCR", async () => {
  const dataUrl = "data:image/jpeg;base64,QUJD";

  // 1. BYOK succeeds directly without hitting server or local OCR
  let serverCalled = false;
  let localCalled = false;
  const byokRes = await extractScoresheetMovesWithFallback({
    imageDataUrl: dataUrl,
    byok: {
      provider: "openai",
      baseUrl: "https://example.test/v1",
      model: "gpt-4o-mini",
      apiKey: "sk-test",
    },
    fetchImpl: (async () => {
      serverCalled = true;
      return new Response("no", { status: 503 });
    }) as typeof fetch,
    localOcrRunner: async () => {
      localCalled = true;
      return "";
    },
  }).catch(() => null);
  // Real fetch inside extractScoresheetMovesWithByok will reject in offline test,
  // so verify graceful fallback down to local OCR when BYOK fails & server returns 503!
  assert.ok(byokRes !== null);
  assert.equal(serverCalled, true);
  assert.equal(localCalled, true);
  assert.equal(byokRes.engine, "local");

  // 2. Hosted server succeeds when no BYOK key is set
  const serverRes = await extractScoresheetMovesWithFallback({
    imageDataUrl: dataUrl,
    byok: {
      provider: "otari_global",
      baseUrl: "https://example.test/v1",
      model: "m",
      apiKey: "",
    },
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          provider: "gemini",
          rawText: '{"white":"P1","black":"P2","result":"*","event":"Club","moves":"1. d4 d5 2. c4 e6"}',
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch,
    localOcrRunner: async () => {
      throw new Error("Should not hit local OCR when server succeeds");
    },
  });
  assert.equal(serverRes.engine, "server");
  assert.equal(serverRes.engineLabel, "Hosted Vision (gemini)");
  assert.equal(serverRes.validPgn, "1. d4 d5 2. c4 e6");

  // 3. Server 503 / 429 automatically falls back to local OCR
  for (const status of [503, 429]) {
    const code = status === 503 ? "NO_SERVER_KEY" : "RATE_LIMITED";
    const localRes = await extractScoresheetMovesWithFallback({
      imageDataUrl: dataUrl,
      byok: null,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ code, error: "fallback" }), {
          status,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch,
      localOcrRunner: async () => "1. e4 e5 2. Nf3 Nc6",
    });
    assert.equal(localRes.engine, "local");
    assert.equal(localRes.engineLabel, "Offline Browser OCR");
    assert.equal(localRes.validPgn, "1. e4 e5 2. Nf3 Nc6");
    assert.equal(localRes.fallbackReason, "fallback");
  }
});

test("validateAndRepairOcrTokens keeps all extracted moves visible and highlights downstream suspect tokens", () => {
  const tokens = tokenizeOcrMoves(
    "1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Rd7 5. Nf3 Ngf6 6. Bd3 Nxe4 7. Bxe4 Nf6 8. Bd3 Bg4 9. 0-0",
  );
  const state = validateAndRepairOcrTokens(tokens);
  assert.equal(state.plies.length, tokens.length);
  assert.equal(state.redCount, 1);
  assert.equal(state.queuedCount, 9);
  assert.equal(state.suspectCount, 0);
  assert.equal(state.ambiguousCount, 1);
  assert.equal(state.plies[7].status, "red");
  assert.equal(state.plies[8].status, "queued");
  assert.equal(state.plies[16].status, "queued");
  assert.equal(state.plies[16].san, "O-O");

  // Downstream garbled token (e.g. Ncé6) should be highlighted as suspect immediately
  const noisyTokens = tokenizeOcrMoves(
    "1. e4 eb 2. Nf3 Ncé6 3. Bb5 a6 4. Ba4 Nf6",
  );
  const noisyState = validateAndRepairOcrTokens(noisyTokens);
  assert.equal(noisyState.plies.length, noisyTokens.length);
  assert.equal(noisyState.plies[1].status, "red");
  assert.equal(noisyState.plies[1].rawToken, "eb");
  assert.equal(noisyState.plies[2].status, "queued");
  assert.equal(noisyState.plies[3].status, "suspect");
  assert.equal(noisyState.plies[3].rawToken, "Ncé6");
  assert.ok(noisyState.suspectCount >= 1);
  assert.ok(noisyState.ambiguousCount >= 2);

  // Fixing downstream suspect FIRST preserves rawTokens, then fixing upstream Red cascades all to Green
  const fixedDownstream = applyOcrCandidateFix(noisyState, 3, "Nc6");
  assert.equal(fixedDownstream.plies[3].rawToken, "Nc6");
  assert.equal(fixedDownstream.plies[1].status, "red");
  const fixedAll = applyOcrCandidateFix(fixedDownstream, 1, "e5");
  assert.equal(fixedAll.redCount, 0);
  assert.equal(fixedAll.suspectCount, 0);
  assert.equal(fixedAll.queuedCount, 0);
  assert.equal(fixedAll.greenCount, 8);
  assert.equal(fixedAll.validPgn, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6");
});
