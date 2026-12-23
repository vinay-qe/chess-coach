import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  looksLikeGameOrStudyTitle,
  resolveOpeningInfo,
} from "./openingResolver.ts";

describe("openingResolver", () => {
  it("resolves Italian Game: Giuoco Pianissimo from moves when ECO is C50 and title is a study string", () => {
    const result = resolveOpeningInfo({
      eco: "C50",
      openingName: "Club Log · Player A VS Player B Nov/5/2026",
      movesSan: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3"],
    });
    assert.equal(result.eco, "C50");
    assert.equal(result.name, "Italian Game: Giuoco Pianissimo");
    assert.equal(result.isDetected, true);
  });

  it("refines a generic Opening header with a more specific variation from actual moves", () => {
    const result = resolveOpeningInfo({
      eco: "C50",
      openingName: "Italian Game",
      movesSan: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "Nf6"],
    });
    assert.equal(result.eco, "C50");
    assert.equal(result.name, "Italian Game: Giuoco Pianissimo");
    assert.equal(result.isDetected, true);
  });

  it("preserves an explicit valid PGN Opening header", () => {
    const result = resolveOpeningInfo({
      eco: "B13",
      openingName: "Caro-Kann Defense: Exchange Variation",
      movesSan: ["e4", "c6", "d4", "d5", "exd5", "cxd5"],
    });
    assert.equal(result.eco, "B13");
    assert.equal(result.name, "Caro-Kann Defense: Exchange Variation");
    assert.equal(result.isDetected, true);
  });

  it("falls back to ECO code name when moves are absent or unmatched", () => {
    const result = resolveOpeningInfo({
      eco: "c50",
      openingName: "Tournament · Round 3 vs Opponent",
      movesSan: [],
    });
    assert.equal(result.eco, "C50");
    assert.equal(result.name, "Italian Game");
    assert.equal(result.isDetected, true);
  });

  it("returns Starting Position for an empty board without ECO", () => {
    const result = resolveOpeningInfo({
      eco: "",
      openingName: "",
      movesSan: [],
    });
    assert.equal(result.eco, "");
    assert.equal(result.name, "Starting Position");
    assert.equal(result.isDetected, false);
  });

  it("flags study/game titles correctly", () => {
    assert.equal(looksLikeGameOrStudyTitle("Club Log · Alpha VS Beta Nov/5/2026"), true);
    assert.equal(looksLikeGameOrStudyTitle("Alpha vs. Beta"), true);
    assert.equal(looksLikeGameOrStudyTitle("Analysis Scratchpad"), true);
    assert.equal(looksLikeGameOrStudyTitle("Italian Game: Giuoco Pianissimo"), false);
  });
});
