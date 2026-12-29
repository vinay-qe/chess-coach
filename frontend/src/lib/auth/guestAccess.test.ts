import assert from "node:assert/strict";
import test from "node:test";
import {
  getLockedFeatureLabel,
  getLockedSectionKeyForPath,
  isGuestAllowedHref,
  isGuestAllowedPath,
} from "./guestAccess.ts";

test("isGuestAllowedPath allows local training & analysis routes", () => {
  for (const path of [
    "/studio",
    "/studio/abc",
    "/openings",
    "/learn",
    "/learn/vision",
    "/prep",
    "/import",
    "/settings",
    "/coach",
  ]) {
    assert.equal(isGuestAllowedPath(path), true, `Expected allowed: ${path}`);
  }
});

test("isGuestAllowedHref handles query strings and hashes", () => {
  assert.equal(isGuestAllowedHref("/openings?mode=drill"), true);
  assert.equal(isGuestAllowedHref("/settings?tab=agent#byok"), true);
  assert.equal(isGuestAllowedHref("/mistakes?mode=threat-lab"), false);
  assert.equal(isGuestAllowedHref("/studies?mode=drill"), false);
});

test("isGuestAllowedPath locks synced personal account routes", () => {
  for (const path of [
    "/",
    "/dashboard",
    "/mistakes",
    "/mistakes/123",
    "/studies",
    "/games",
  ]) {
    assert.equal(isGuestAllowedPath(path), false, `Expected locked: ${path}`);
  }
});

test("getLockedSectionKeyForPath and getLockedFeatureLabel map routes cleanly", () => {
  assert.equal(getLockedSectionKeyForPath("/dashboard"), "dashboard");
  assert.equal(getLockedSectionKeyForPath("/mistakes?view=dna"), "mistakes");
  assert.equal(getLockedSectionKeyForPath("/studies"), "studies");
  assert.equal(getLockedSectionKeyForPath("/games/1"), "games");
  assert.equal(getLockedSectionKeyForPath("/"), "account");

  assert.equal(getLockedFeatureLabel("dashboard"), "Dashboard");
  assert.equal(getLockedFeatureLabel("mistakes"), "Mistake Queue");
  assert.equal(getLockedFeatureLabel("studies"), "Studies");
  assert.equal(getLockedFeatureLabel("games"), "Games Ledger");
  assert.equal(getLockedFeatureLabel("/mistakes"), "Mistake Queue");
  assert.equal(getLockedFeatureLabel("account"), "this feature");
});
