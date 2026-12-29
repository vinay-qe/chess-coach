import test from "node:test";
import assert from "node:assert/strict";
import {
  clearAccountDataPreservingTraining,
  exportPortableBackupJson,
  exportPortableGamesPgn,
  exportPublicSettingsJson,
  importPortableBackupJson,
  importPublicSettingsJson,
} from "./portableBackup.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

test("portable training backup round-trips games, SM-2, and Motif Elo while excluding BYOK secrets", () => {
  const src = makeMemoryStorage();
  src.setItem("vyuham_motif_elo_v1", JSON.stringify({ hanging_material: { rating: 1640 } }));
  src.setItem("aichess_opening_progress_v2", JSON.stringify({ "C54:g1": { intervalDays: 6 } }));
  src.setItem(
    "chess_coach_workbench_games_v1",
    JSON.stringify([{ id: "wb1", pgn: '[Event "Test"]\n\n1. e4 e5 *' }]),
  );
  src.setItem("vyuham.aow.byok.v1", JSON.stringify({ apiKey: "sk-SECRET-123" }));

  const json = exportPortableBackupJson(src);
  assert.ok(!json.includes("sk-SECRET-123"));

  const pgn = exportPortableGamesPgn(src);
  assert.ok(pgn.includes('[Event "Test"]'));

  const dst = makeMemoryStorage();
  const res = importPortableBackupJson(json, dst);
  assert.equal(res.ok, true);
  assert.ok(dst.getItem("vyuham_motif_elo_v1")?.includes("1640"));
  assert.ok(dst.getItem("aichess_opening_progress_v2")?.includes("intervalDays"));
  assert.equal(dst.getItem("vyuham.aow.byok.v1"), null);
});

test("public settings export/import strictly excludes tokens, apiKeys, and BYOK", () => {
  const src = makeMemoryStorage();
  src.setItem("vyuham.boardTheme.v1", "brown");
  src.setItem(
    "vyuham.accountSettings.v1",
    JSON.stringify({
      role: "player",
      primaryPlatform: "lichess",
      coaches: [],
      showGate0Foundation: false,
      apiKey: "should-strip",
      oauthToken: "tok-strip",
    }),
  );
  src.setItem("vyuham.aow.byok.v1", JSON.stringify({ apiKey: "sk-TOP-SECRET" }));

  const raw = exportPublicSettingsJson(src);
  assert.ok(!raw.includes("sk-TOP-SECRET"));
  assert.ok(!raw.includes("should-strip"));
  assert.ok(!raw.includes("tok-strip"));

  const dst = makeMemoryStorage();
  const res = importPublicSettingsJson(raw, dst);
  assert.equal(res.ok, true);
  assert.equal(dst.getItem("vyuham.boardTheme.v1"), "brown");
  assert.equal(dst.getItem("vyuham.aow.byok.v1"), null);
});

test("clearAccountDataPreservingTraining removes identity/secrets and preserves training history", () => {
  const storage = makeMemoryStorage();
  storage.setItem("vyuham.shellProfile.v1", '{"displayName":"Vinay"}');
  storage.setItem("vyuham.aow.byok.v1", '{"apiKey":"sk-123"}');
  storage.setItem("vyuham_motif_elo_v1", '{"fork":{"rating":1700}}');
  storage.setItem("chess_coach_workbench_games_v1", '[{"id":"g1"}]');

  const res = clearAccountDataPreservingTraining(storage);
  assert.ok(res.clearedKeys.includes("vyuham.shellProfile.v1"));
  assert.ok(res.clearedKeys.includes("vyuham.aow.byok.v1"));
  assert.equal(storage.getItem("vyuham.shellProfile.v1"), null);
  assert.equal(storage.getItem("vyuham.aow.byok.v1"), null);
  assert.ok(storage.getItem("vyuham_motif_elo_v1")?.includes("1700"));
  assert.ok(storage.getItem("chess_coach_workbench_games_v1")?.includes("g1"));
  assert.ok(res.preservedTrainingCount >= 2);
});
