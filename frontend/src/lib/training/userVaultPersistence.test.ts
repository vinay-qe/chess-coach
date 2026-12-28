import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LAST_ACTIVE_USER_KEY,
  STUDIES_VAULT_KEY,
  STUDY_RESULTS_VAULT_KEY,
  USER_VAULT_PREFIX,
  getLastActiveUserId,
  restoreUserLocalStateFromVault,
  snapshotUserLocalStateWithKeys,
} from "./userVault.ts";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const TEST_KEYS = [
  STUDIES_VAULT_KEY,
  STUDY_RESULTS_VAULT_KEY,
  "chess_coach_study_drill_v1",
  "aichess_otb_ratings_v1",
  "vyuham_configured_openings_v1",
  "aichess_solved_mistakes_v1",
  "vyuham_personal_trap_vault_v1",
  "vyuham_endurance_metrics_v1",
] as const;

function clearActiveKeys(storage: Storage): void {
  for (const key of TEST_KEYS) {
    storage.removeItem(key);
  }
}

describe("Per-User Local Vault Persistence", () => {
  it("snapshots User A state, leaves active storage empty for Guest Demo, and restores User A completely", () => {
    const storage = new MemoryStorage();
    const userAStudies = [
      { local_id: "s1", lichess_study_id: "study-a1", name: "Italian Notes", chapters: [{ index: 0 }] },
    ];
    storage.setItem(STUDIES_VAULT_KEY, JSON.stringify(userAStudies));
    storage.setItem("aichess_otb_ratings_v1", JSON.stringify({ federation: "FIDE", rating: 1750 }));
    storage.setItem("vyuham_configured_openings_v1", JSON.stringify(["C54:w", "B20:b"]));
    storage.setItem("aichess_solved_mistakes_v1", JSON.stringify(["m-1", "m-2"]));
    storage.setItem("vyuham_personal_trap_vault_v1", JSON.stringify({ version: 1, traps: { t1: {} } }));
    storage.setItem("vyuham_endurance_metrics_v1", JSON.stringify([{ id: "r1", solved: true }]));

    const saved = snapshotUserLocalStateWithKeys(TEST_KEYS, "user-a", storage);
    assert.equal(saved, true);
    assert.equal(getLastActiveUserId(storage), "user-a");

    // Simulate Guest Demo clearing all active session keys
    clearActiveKeys(storage);
    for (const k of TEST_KEYS) {
      assert.equal(storage.getItem(k), null, `Active key ${k} must be cleared in Guest Demo`);
    }
    assert.ok(storage.getItem(`${USER_VAULT_PREFIX}user-a`));

    // Simulate returning to User A
    const restored = restoreUserLocalStateFromVault("user-a", storage);
    assert.equal(restored.studiesRestored, 1);
    assert.ok(restored.restoredKeys.includes(STUDIES_VAULT_KEY));
    assert.deepEqual(JSON.parse(storage.getItem(STUDIES_VAULT_KEY) ?? "[]"), userAStudies);
    assert.deepEqual(
      JSON.parse(storage.getItem("aichess_otb_ratings_v1") ?? "{}"),
      { federation: "FIDE", rating: 1750 },
    );
    assert.deepEqual(
      JSON.parse(storage.getItem("vyuham_configured_openings_v1") ?? "[]"),
      ["C54:w", "B20:b"],
    );
    assert.deepEqual(
      JSON.parse(storage.getItem("aichess_solved_mistakes_v1") ?? "[]"),
      ["m-1", "m-2"],
    );
  });

  it("never leaks User A vault data to User B", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      STUDIES_VAULT_KEY,
      JSON.stringify([{ local_id: "a1", lichess_study_id: "alpha", name: "Alpha Study" }]),
    );
    snapshotUserLocalStateWithKeys(TEST_KEYS, "user-a", storage);
    clearActiveKeys(storage);

    const restoredB = restoreUserLocalStateFromVault("user-b", storage);
    assert.equal(restoredB.studiesRestored, 0);
    assert.deepEqual(restoredB.restoredKeys, []);
    assert.equal(storage.getItem(STUDIES_VAULT_KEY), null);
    assert.equal(storage.getItem(LAST_ACTIVE_USER_KEY), "user-b");
  });

  it("does not overwrite a populated vault when snapshot is called from an empty Guest Demo session", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      STUDIES_VAULT_KEY,
      JSON.stringify([{ local_id: "a1", lichess_study_id: "alpha", name: "Alpha Study" }]),
    );
    snapshotUserLocalStateWithKeys(TEST_KEYS, "user-a", storage);
    clearActiveKeys(storage);

    // Calling snapshot again while active storage is empty must preserve existing vault
    const secondSaved = snapshotUserLocalStateWithKeys(TEST_KEYS, "user-a", storage);
    assert.equal(secondSaved, false);

    const restored = restoreUserLocalStateFromVault("user-a", storage);
    assert.equal(restored.studiesRestored, 1);
    const parsed = JSON.parse(storage.getItem(STUDIES_VAULT_KEY) ?? "[]");
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].lichess_study_id, "alpha");
  });

  it("union-merges active and vaulted studies without duplicating or losing either", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      STUDIES_VAULT_KEY,
      JSON.stringify([
        { local_id: "a1", lichess_study_id: "shared-id", name: "Shared Study" },
        { local_id: "a2", lichess_study_id: "vault-only", name: "Vault Only Study" },
      ]),
    );
    snapshotUserLocalStateWithKeys(TEST_KEYS, "user-a", storage);

    // Active storage has the shared study plus a newly imported study
    storage.setItem(
      STUDIES_VAULT_KEY,
      JSON.stringify([
        { local_id: "a1-new", lichess_study_id: "shared-id", name: "Shared Study (Active)" },
        { local_id: "n1", lichess_study_id: "active-only", name: "Active Only Study" },
      ]),
    );

    const restored = restoreUserLocalStateFromVault("user-a", storage);
    assert.equal(restored.studiesRestored, 1);
    const merged = JSON.parse(storage.getItem(STUDIES_VAULT_KEY) ?? "[]") as Array<{
      lichess_study_id: string;
      name: string;
    }>;
    assert.equal(merged.length, 3);
    assert.deepEqual(
      merged.map((s) => s.lichess_study_id).sort(),
      ["active-only", "shared-id", "vault-only"],
    );
    assert.equal(
      merged.find((s) => s.lichess_study_id === "shared-id")?.name,
      "Shared Study (Active)",
    );
  });

  it("LWW-merges active and vaulted study chapter result overrides on restore", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      STUDY_RESULTS_VAULT_KEY,
      JSON.stringify({
        "s1::c1": { result: "1-0", updatedAt: "2026-12-28T10:00:00.000Z" },
        "s1::c2": { result: "0-1", updatedAt: "2026-12-28T12:00:00.000Z" },
      }),
    );
    snapshotUserLocalStateWithKeys(TEST_KEYS, "user-a", storage);

    // Active has newer edit on c1, older edit on c2, and brand-new c3
    storage.setItem(
      STUDY_RESULTS_VAULT_KEY,
      JSON.stringify({
        "s1::c1": { result: "1/2-1/2", updatedAt: "2026-12-28T11:00:00.000Z" },
        "s1::c2": { result: "1-0", updatedAt: "2026-12-28T09:00:00.000Z" },
        "s1::c3": { result: "1-0", updatedAt: "2026-12-28T11:30:00.000Z" },
      }),
    );

    const restored = restoreUserLocalStateFromVault("user-a", storage);
    assert.ok(restored.restoredKeys.includes(STUDY_RESULTS_VAULT_KEY));
    const merged = JSON.parse(storage.getItem(STUDY_RESULTS_VAULT_KEY) ?? "{}") as Record<
      string,
      { result: string; updatedAt: string }
    >;
    assert.equal(merged["s1::c1"].result, "1/2-1/2");
    assert.equal(merged["s1::c2"].result, "0-1");
    assert.equal(merged["s1::c3"].result, "1-0");
  });
});
