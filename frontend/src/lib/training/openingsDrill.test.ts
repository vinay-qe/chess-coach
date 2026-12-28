import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildOpeningSelectionUrl,
  filterDueSm2Nodes,
  findNextScheduledDueAt,
} from "./openingsDrill.ts";

describe("buildOpeningSelectionUrl", () => {
  it("preserves mode=drill when switching from D01 to C44 inside Memory Drills", () => {
    const next = buildOpeningSelectionUrl("?mode=drill&node=d01", "c44", "drill");
    assert.equal(next, "/openings?mode=drill&node=c44");
  });

  it("preserves mode=spar and elo when switching inside Sparring Lab", () => {
    const next = buildOpeningSelectionUrl("?mode=spar&elo=1500", "c44", "spar");
    assert.equal(next, "/openings?mode=spar&elo=1500&node=c44");
  });

  it("strips warm-up query params while preserving mode=drill", () => {
    const next = buildOpeningSelectionUrl(
      "?eco=C50&moves=e4+e5&color=white&mode=drill",
      "c44",
      "drill",
    );
    assert.equal(next, "/openings?mode=drill&node=c44");
  });

  it("preserves tab=pinned when switching inside Pinned Repertoire", () => {
    const next = buildOpeningSelectionUrl("?tab=pinned", "c44", "pinned");
    assert.equal(next, "/openings?tab=pinned&node=c44");
  });

  it("returns clean /openings?node=... in Opening Tree & Gates", () => {
    assert.equal(buildOpeningSelectionUrl("", "c44", "tree"), "/openings?node=c44");
    assert.equal(
      buildOpeningSelectionUrl("?mode=drill&node=d01", "c44", "tree"),
      "/openings?node=c44",
    );
  });

  it("preserves existing URL params when viewMode is omitted", () => {
    assert.equal(
      buildOpeningSelectionUrl("?mode=drill&node=d01", "c44"),
      "/openings?mode=drill&node=c44",
    );
  });
});

describe("filterDueSm2Nodes", () => {
  it("returns only unlocked nodes currently due under SM-2", () => {
    const sample = [
      { id: "d01", locked: false, isDue: true },
      { id: "c44", locked: false, isDue: true },
      { id: "b12", locked: false, isDue: false },
      { id: "e60", locked: true, isDue: true },
    ];
    const due = filterDueSm2Nodes(sample);
    assert.deepEqual(
      due.map((n) => n.id),
      ["d01", "c44"],
    );
  });
});

describe("findNextScheduledDueAt", () => {
  it("returns the earliest valid dueAt among unlocked non-due nodes", () => {
    const sample = [
      { id: "locked", locked: true, isDue: false, dueAt: "2026-12-29T00:00:00.000Z" },
      { id: "due", locked: false, isDue: true, dueAt: "2026-12-28T00:00:00.000Z" },
      { id: "later", locked: false, isDue: false, dueAt: "2027-01-05T00:00:00.000Z" },
      { id: "soonest", locked: false, isDue: false, dueAt: "2027-01-02T00:00:00.000Z" },
    ];
    assert.equal(findNextScheduledDueAt(sample), "2027-01-02T00:00:00.000Z");
  });

  it("returns null when no unlocked non-due nodes have valid timestamps", () => {
    assert.equal(
      findNextScheduledDueAt([{ id: "d01", locked: false, isDue: true, dueAt: "2026-12-28T00:00:00.000Z" }]),
      null,
    );
  });
});
