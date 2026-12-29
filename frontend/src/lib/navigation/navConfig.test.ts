import test from "node:test";
import assert from "node:assert/strict";
import { COACH_NAV, VYUHAM_NAV, isSubItemActive, resolveNavBreadcrumb } from "./navConfig.ts";

test("VYUHAM_NAV exposes 8 unique top-level routes including Learn and Games", () => {
  assert.equal(VYUHAM_NAV.length, 8);
  const ids = VYUHAM_NAV.map((item) => item.id);
  assert.deepEqual(ids, [
    "dashboard",
    "openings",
    "mistakes",
    "learn",
    "prep",
    "studies",
    "studio",
    "games",
  ]);
  assert.equal(new Set(ids).size, ids.length);

  const subIds: string[] = [];
  for (const item of VYUHAM_NAV) {
    for (const child of item.children ?? []) {
      subIds.push(child.id);
    }
  }
  assert.equal(new Set(subIds).size, subIds.length, "All submenu IDs must be unique");
});

test("VYUHAM_NAV preserves canonical deep-link URL contracts", () => {
  const allSubHrefs = VYUHAM_NAV.flatMap((i) => (i.children ?? []).map((c) => c.href));
  for (const required of [
    "/mistakes?mode=adaptive",
    "/mistakes?mode=threat-lab",
    "/mistakes?mode=endurance",
    "/mistakes?view=dna",
    "/openings?mode=drill",
    "/openings?mode=spar",
    "/learn?tab=endgame",
    "/learn?tab=calc",
    "/learn?tab=gate0",
    "/learn/vision",
    "/studies?mode=drill",
    "/openings?tab=pinned",
    "/import",
  ]) {
    assert.ok(allSubHrefs.includes(required), `Missing required submenu href: ${required}`);
  }
  const prepItem = VYUHAM_NAV.find((item) => item.id === "prep");
  assert.ok(prepItem, "Expected prep nav item");
  assert.equal(prepItem.children?.length ?? 0, 0, "Prep should have no redundant cache submenu");
});

test("isSubItemActive distinguishes base routes from parameterized submenu routes", () => {
  assert.equal(isSubItemActive("/mistakes", "/mistakes", ""), true);
  assert.equal(isSubItemActive("/mistakes", "/mistakes", "mode=adaptive"), false);
  assert.equal(isSubItemActive("/mistakes?mode=adaptive", "/mistakes", "mode=adaptive"), true);
  assert.equal(isSubItemActive("/mistakes", "/mistakes", "mode=threat-lab"), false);
  assert.equal(isSubItemActive("/mistakes", "/mistakes", "view=dna"), false);
  assert.equal(isSubItemActive("/mistakes?mode=threat-lab", "/mistakes", "?mode=threat-lab"), true);
  assert.equal(isSubItemActive("/mistakes?view=dna", "/mistakes", "view=dna"), true);
  assert.equal(isSubItemActive("/mistakes?mode=endurance", "/mistakes", "mode=endurance&source=online"), true);

  assert.equal(isSubItemActive("/studies", "/studies", ""), true);
  assert.equal(isSubItemActive("/studies", "/studies", "mode=drill"), false);
  assert.equal(isSubItemActive("/studies?mode=drill", "/studies", "mode=drill"), true);

  assert.equal(isSubItemActive("/openings", "/openings", ""), true);
  assert.equal(isSubItemActive("/openings", "/openings", "mode=drill"), false);
  assert.equal(isSubItemActive("/openings", "/openings", "mode=spar"), false);
  assert.equal(isSubItemActive("/openings?tab=pinned", "/openings", "tab=pinned"), true);
  assert.equal(isSubItemActive("/openings?mode=drill", "/openings", "mode=drill"), true);
  assert.equal(isSubItemActive("/openings?mode=spar", "/openings", "mode=spar"), true);
  assert.equal(isSubItemActive("/openings?tab=pinned", "/studies", "tab=pinned"), false);

  assert.equal(isSubItemActive("/learn", "/learn", ""), true);
  assert.equal(isSubItemActive("/learn", "/learn", "tab=endgame"), false);
  assert.equal(isSubItemActive("/learn?tab=endgame", "/learn", "tab=endgame"), true);
  assert.equal(isSubItemActive("/learn?tab=calc", "/learn", "tab=calc"), true);
  assert.equal(isSubItemActive("/learn?tab=gate0", "/learn", "tab=gate0"), true);
  assert.equal(isSubItemActive("/learn?tab=calc", "/learn", "tab=endgame"), false);
  assert.equal(isSubItemActive("/learn/vision", "/learn/vision", ""), true);
});

test("resolveNavBreadcrumb maps /mistakes and /openings modes and views to exact segments", () => {
  assert.deepEqual(
    resolveNavBreadcrumb("mistakes", "/mistakes", "", "B20 · 10. Qf3??"),
    [
      { label: "Mistakes", href: "/mistakes" },
      { label: "Queue & Due Drills", href: "/mistakes" },
      { label: "B20 · 10. Qf3??" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("mistakes", "/mistakes", "mode=adaptive"),
    [
      { label: "Mistakes", href: "/mistakes" },
      { label: "Adaptive Drills (1:3)", href: "/mistakes?mode=adaptive" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("mistakes", "/mistakes", "mode=threat-lab"),
    [
      { label: "Mistakes", href: "/mistakes" },
      { label: "Threat Lab (6-Step)", href: "/mistakes?mode=threat-lab" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("mistakes", "/mistakes", "mode=endurance"),
    [
      { label: "Mistakes", href: "/mistakes" },
      { label: "Endurance 90s", href: "/mistakes?mode=endurance" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("mistakes", "/mistakes", "view=dna"),
    [
      { label: "Mistakes", href: "/mistakes" },
      { label: "Blunder DNA & Calibration", href: "/mistakes?view=dna" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("openings", "/openings", "mode=drill"),
    [
      { label: "Openings", href: "/openings" },
      { label: "Memory Drills — SM-2", href: "/openings?mode=drill" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("openings", "/openings", "mode=spar"),
    [
      { label: "Openings", href: "/openings" },
      { label: "Player vs. Bot", href: "/openings?mode=spar" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("openings", "/openings", "tab=pinned"),
    [
      { label: "Openings", href: "/openings" },
      { label: "Pinned Repertoire", href: "/openings?tab=pinned" },
    ],
  );
});

test("COACH_NAV exposes 7 concise items without Settings and resolves Coach breadcrumbs", () => {
  assert.deepEqual(
    COACH_NAV.map((item) => item.shortLabel),
    ["Dashboard", "Roster", "Mistakes", "Repertoires", "Prep", "Lessons", "Games"],
  );
  assert.equal(
    COACH_NAV.some((item) => item.href.includes("/settings") || /settings/i.test(item.label)),
    false,
  );
  assert.deepEqual(
    resolveNavBreadcrumb("coach-roster", "/coach", "tab=roster&filter=pending"),
    [
      { label: "Roster", href: "/coach?tab=roster" },
      { label: "Pending & Revoked", href: "/coach?tab=roster&filter=pending" },
    ],
  );
  assert.deepEqual(
    resolveNavBreadcrumb("coach-mistakes", "/coach", "tab=mistakes&panel=assign"),
    [
      { label: "Mistakes", href: "/coach?tab=mistakes" },
      { label: "Assign Custom Drill Queue", href: "/coach?tab=mistakes&panel=assign" },
    ],
  );
});

