import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildOpeningSelectionUrl,
  filterDueSm2Nodes,
  filterEligibleSm2Nodes,
  findNextScheduledDueAt,
  getOpeningDrillStatus,
  hasPassedGate1,
  type MemoryDrillNodeLike,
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

function makeNode(
  id: string,
  overrides: Partial<MemoryDrillNodeLike> = {},
): MemoryDrillNodeLike & { id: string } {
  return {
    id,
    locked: false,
    isDue: false,
    dueAt: "2027-01-05T00:00:00.000Z",
    drilledCount: 0,
    masteryPct: 0,
    gate: 1,
    verifiedCleanGames: 0,
    ...overrides,
  };
}

describe("SM-2 Gate 1 eligibility & remediation", () => {
  const NOW = Date.parse("2026-12-28T12:00:00.000Z");

  it("excludes unstarted 0% lines from eligible and due SM-2 lists", () => {
    const unstarted = makeNode("b12", {
      isDue: true,
      drilledCount: 0,
      masteryPct: 0,
      verifiedCleanGames: 0,
    });
    assert.equal(hasPassedGate1(unstarted), false);
    assert.equal(getOpeningDrillStatus(unstarted, NOW).status, "unstarted");
    assert.equal(getOpeningDrillStatus(unstarted, NOW).badgeLabel, "Unstarted");
    assert.deepEqual(filterEligibleSm2Nodes([unstarted]), []);
    assert.deepEqual(filterDueSm2Nodes([unstarted]), []);
  });

  it("keeps started <85% lines in the due/remediation queue even with a future dueAt", () => {
    const c50 = makeNode("c50", {
      isDue: false,
      dueAt: "2027-01-02T00:00:00.000Z",
      drilledCount: 1,
      masteryPct: 60,
      gateProgress: { gate1Pct: 60, unlockedGates: [1] },
      verifiedCleanGames: 0,
    });
    const st = getOpeningDrillStatus(c50, NOW);
    assert.equal(st.status, "remediation_accuracy");
    assert.equal(st.eligible, true);
    assert.equal(st.inDueQueue, true);
    assert.equal(st.badgeLabel, "Needs 85% to clear G1");
    assert.deepEqual(
      filterDueSm2Nodes([c50]).map((n) => n.id),
      ["c50"],
    );
  });

  it("keeps Gate 1 passed (>=85%) lines with 0 clean games in the due queue", () => {
    const d01 = makeNode("d01", {
      isDue: false,
      dueAt: "2027-01-03T00:00:00.000Z",
      drilledCount: 2,
      masteryPct: 90,
      gate: 2,
      gateProgress: { gate1Pct: 90, unlockedGates: [1, 2] },
      verifiedCleanGames: 0,
    });
    const st = getOpeningDrillStatus(d01, NOW);
    assert.equal(st.status, "remediation_clean_game");
    assert.equal(st.eligible, true);
    assert.equal(st.inDueQueue, true);
    assert.equal(st.badgeLabel, "G1 passed · Needs 1 clean game");
    assert.deepEqual(
      filterDueSm2Nodes([d01]).map((n) => n.id),
      ["d01"],
    );
  });

  it("includes verified due lines and excludes verified scheduled lines", () => {
    const unstarted = makeNode("unstarted", { isDue: true });
    const locked = makeNode("locked", {
      locked: true,
      isDue: true,
      drilledCount: 2,
      masteryPct: 95,
      verifiedCleanGames: 2,
    });
    const verifiedDue = makeNode("c44", {
      isDue: true,
      drilledCount: 2,
      masteryPct: 95,
      gate: 2,
      gateProgress: { gate1Pct: 95, unlockedGates: [1, 2] },
      verifiedCleanGames: 1,
    });
    const verifiedScheduled = makeNode("c45", {
      isDue: false,
      dueAt: "2027-01-02T00:00:00.000Z",
      drilledCount: 3,
      masteryPct: 100,
      gate: 2,
      gateProgress: { gate1Pct: 100, unlockedGates: [1, 2] },
      verifiedCleanGames: 2,
    });

    assert.equal(getOpeningDrillStatus(verifiedDue, NOW).status, "due");
    assert.equal(getOpeningDrillStatus(verifiedDue, NOW).badgeLabel, "Due now");
    assert.equal(getOpeningDrillStatus(verifiedScheduled, NOW).status, "scheduled");
    assert.equal(getOpeningDrillStatus(verifiedScheduled, NOW).badgeLabel, "Due in 5d");

    const list = [unstarted, locked, verifiedDue, verifiedScheduled];
    assert.deepEqual(
      filterEligibleSm2Nodes(list).map((n) => n.id),
      ["c44", "c45"],
    );
    assert.deepEqual(
      filterDueSm2Nodes(list).map((n) => n.id),
      ["c44"],
    );
  });
});

describe("findNextScheduledDueAt", () => {
  it("returns the earliest valid dueAt among verified eligible non-due nodes", () => {
    const sample = [
      makeNode("locked", {
        locked: true,
        isDue: false,
        drilledCount: 1,
        masteryPct: 90,
        verifiedCleanGames: 1,
        dueAt: "2026-12-29T00:00:00.000Z",
      }),
      makeNode("remediation", {
        isDue: false,
        drilledCount: 1,
        masteryPct: 60,
        verifiedCleanGames: 0,
        dueAt: "2026-12-30T00:00:00.000Z",
      }),
      makeNode("due", {
        isDue: true,
        drilledCount: 2,
        masteryPct: 90,
        verifiedCleanGames: 1,
        dueAt: "2026-12-28T00:00:00.000Z",
      }),
      makeNode("later", {
        isDue: false,
        drilledCount: 2,
        masteryPct: 90,
        verifiedCleanGames: 1,
        dueAt: "2027-01-05T00:00:00.000Z",
      }),
      makeNode("soonest", {
        isDue: false,
        drilledCount: 2,
        masteryPct: 95,
        verifiedCleanGames: 2,
        dueAt: "2027-01-02T00:00:00.000Z",
      }),
    ];
    assert.equal(findNextScheduledDueAt(sample), "2027-01-02T00:00:00.000Z");
  });

  it("returns null when no verified eligible non-due nodes exist", () => {
    assert.equal(
      findNextScheduledDueAt([
        makeNode("d01", {
          isDue: true,
          drilledCount: 1,
          masteryPct: 90,
          verifiedCleanGames: 1,
        }),
      ]),
      null,
    );
  });
});
