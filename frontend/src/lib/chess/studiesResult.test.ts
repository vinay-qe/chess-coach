import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractPgnResult, updatePgnResultHeader } from "./studies.ts";

describe("extractPgnResult", () => {
  it("returns * for empty, missing header, or [Result \"*\"]", () => {
    assert.equal(extractPgnResult(""), "*");
    assert.equal(extractPgnResult(null), "*");
    assert.equal(extractPgnResult(undefined), "*");
    assert.equal(extractPgnResult("1. e4 e5 2. Nf3 Nc6"), "*");
    assert.equal(
      extractPgnResult('[Event "Study"]\n[Result "*"]\n\n1. e4 e5 *'),
      "*",
    );
  });

  it("extracts trailing decisive results when header is missing or *", () => {
    assert.equal(extractPgnResult("1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0"), "1-0");
    assert.equal(extractPgnResult('[Result "*"]\n\n1. f3 e5 2. g4 Qh4# 0-1'), "0-1");
    assert.equal(extractPgnResult("1. e4 e5 1/2-1/2"), "1/2-1/2");
    assert.equal(extractPgnResult("1. e4 e5 ½-½"), "1/2-1/2");
  });

  it("normalizes unicode draw header values", () => {
    assert.equal(
      extractPgnResult('[Event "Match"]\n[Result "½-½"]\n\n1. d4 d5'),
      "1/2-1/2",
    );
  });

  it("round-trips updates via updatePgnResultHeader (* -> 1-0 -> 1/2-1/2 -> *)", () => {
    const base = '[Event "Notebook"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *';
    assert.equal(extractPgnResult(base), "*");

    const whiteWin = updatePgnResultHeader(base, "1-0");
    assert.equal(extractPgnResult(whiteWin), "1-0");
    assert.match(whiteWin, /\[Result "1-0"\]/);
    assert.match(whiteWin, /1-0$/);

    const draw = updatePgnResultHeader(whiteWin, "1/2-1/2");
    assert.equal(extractPgnResult(draw), "1/2-1/2");
    assert.match(draw, /\[Result "1\/2-1\/2"\]/);
    assert.match(draw, /1\/2-1\/2$/);

    const unset = updatePgnResultHeader(draw, "*");
    assert.equal(extractPgnResult(unset), "*");
    assert.match(unset, /\[Result "\*"\]/);
    assert.match(unset, /\*$/);
  });

  it("clears trailing unicode ½-½ when resetting result to *", () => {
    const unicodeDraw = '[Event "Match"]\n[Result "½-½"]\n\n1. d4 d5 ½-½';
    const reset = updatePgnResultHeader(unicodeDraw, "*");
    assert.equal(extractPgnResult(reset), "*");
    assert.match(reset, /\[Result "\*"\]/);
    assert.doesNotMatch(reset, /½-½/);
    assert.match(reset, /\*$/);
  });
});
