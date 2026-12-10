import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildWarmupUrl,
  parseWarmupQuery,
  tokenizeMoveParam,
  type WarmupMatchCandidate,
} from "./warmupParser.ts";

describe("Warm-Up URL Parser (?eco=&moves=)", () => {
  const sampleRepertoire: WarmupMatchCandidate[] = [
    {
      id: "op-c50-italian-game-white",
      eco: "C50",
      name: "Italian Game",
      color: "white",
      keyLinePgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5",
    },
    {
      id: "op-b90-sicilian-najdorf-black",
      eco: "B90",
      name: "Sicilian Defense: Najdorf",
      color: "black",
      keyLinePgn: "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6",
    },
  ];

  it("returns none when neither eco nor moves is present", () => {
    const res = parseWarmupQuery("?node=op-c50-italian-game-white");
    assert.equal(res.kind, "none");
  });

  it("tokenizes SAN, numbered PGN, comma, underscore, and UCI formats", () => {
    assert.deepEqual(tokenizeMoveParam("1. e4 e5 2. Nf3 Nc6 3. Bc4"), [
      "e4",
      "e5",
      "Nf3",
      "Nc6",
      "Bc4",
    ]);
    assert.deepEqual(tokenizeMoveParam("e4,c5,Nf3,d6"), [
      "e4",
      "c5",
      "Nf3",
      "d6",
    ]);
    assert.deepEqual(tokenizeMoveParam("e4_e5_Nf3_Nc6"), [
      "e4",
      "e5",
      "Nf3",
      "Nc6",
    ]);
  });

  it("parses space-separated SAN moves and matches existing repertoire node", () => {
    const res = parseWarmupQuery(
      "?eco=C50&moves=e4+e5+Nf3+Nc6+Bc4+Bc5&opponent=HartHouseR3",
      sampleRepertoire,
    );
    assert.equal(res.kind, "ok");
    if (res.kind !== "ok") return;
    assert.equal(res.spec.eco, "C50");
    assert.equal(res.spec.name, "Italian Game");
    assert.equal(res.spec.color, "white");
    assert.equal(res.spec.opponent, "HartHouseR3");
    assert.equal(res.spec.matchedNodeId, "op-c50-italian-game-white");
    assert.deepEqual(res.spec.movesSan, ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]);
  });

  it("parses UCI moves and custom ad-hoc branches with zero local repertoire", () => {
    const res = parseWarmupQuery(
      "?eco=D30&moves=d2d4+d7d5+c2c4+e7e6&color=black&name=QGD+Prep",
      [],
    );
    assert.equal(res.kind, "ok");
    if (res.kind !== "ok") return;
    assert.equal(res.spec.eco, "D30");
    assert.equal(res.spec.name, "QGD Prep");
    assert.equal(res.spec.color, "black");
    assert.deepEqual(res.spec.movesSan, ["d4", "d5", "c4", "e6"]);
    assert.equal(res.spec.matchedNodeId, undefined);
  });

  it("matches ?eco= without ?moves= against existing repertoire nodes", () => {
    const res = parseWarmupQuery("?eco=b90", sampleRepertoire);
    assert.equal(res.kind, "ok");
    if (res.kind !== "ok") return;
    assert.equal(res.spec.id, "op-b90-sicilian-najdorf-black");
    assert.equal(res.spec.color, "black");
    assert.equal(res.spec.movesSan.length, 10);
  });

  it("rejects illegal moves deterministically with ply number", () => {
    const res = parseWarmupQuery("?eco=C50&moves=e4+e5+Ke2+Qxh1");
    assert.equal(res.kind, "error");
    if (res.kind !== "error") return;
    assert.match(res.message, /Qxh1/);
    assert.match(res.message, /ply 4/);
  });

  it("round-trips through buildWarmupUrl cleanly", () => {
    const url = buildWarmupUrl({
      eco: "B90",
      moves: ["e4", "c5", "Nf3", "d6"],
      color: "black",
      name: "Najdorf Warm-Up",
      opponent: "IM_Rival",
    });
    const qs = url.slice(url.indexOf("?"));
    const parsed = parseWarmupQuery(qs);
    assert.equal(parsed.kind, "ok");
    if (parsed.kind !== "ok") return;
    assert.equal(parsed.spec.eco, "B90");
    assert.equal(parsed.spec.color, "black");
    assert.equal(parsed.spec.name, "Najdorf Warm-Up");
    assert.equal(parsed.spec.opponent, "IM_Rival");
    assert.deepEqual(parsed.spec.movesSan, ["e4", "c5", "Nf3", "d6"]);
  });
});
