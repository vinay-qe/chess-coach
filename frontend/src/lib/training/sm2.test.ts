import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MS_PER_DAY,
  SM2_DEFAULT_EASE_FACTOR,
  SM2_MIN_EASE_FACTOR,
  accuracyToSm2Quality,
  computeSm2Review,
  createDefaultSm2State,
  formatDueLabel,
  isNodeDue,
  mergeSm2StateLww,
  normalizeSm2State,
} from "./sm2.ts";

describe("SM-2 Spaced Repetition Scheduler", () => {
  const T0 = Date.parse("2026-12-10T12:00:00.000Z");

  it("follows 1d -> 6d -> round(prev * EF) schedule on passing reviews", () => {
    const r1 = computeSm2Review(null, 100, { avgResponseMs: 1800, nowMs: T0 });
    assert.equal(r1.quality, 5);
    assert.equal(r1.passed, true);
    assert.equal(r1.next.repetitions, 1);
    assert.equal(r1.next.intervalDays, 1);
    assert.equal(r1.next.easeFactor, 2.6);
    assert.equal(r1.next.drilledCount, 1);
    assert.equal(r1.next.correctCount, 1);
    assert.equal(r1.next.dueAt, new Date(T0 + 1 * MS_PER_DAY).toISOString());

    const r2 = computeSm2Review(r1.next, 90, {
      avgResponseMs: 2500,
      nowMs: T0 + 1 * MS_PER_DAY,
    });
    assert.equal(r2.quality, 4);
    assert.equal(r2.next.repetitions, 2);
    assert.equal(r2.next.intervalDays, 6);
    assert.equal(r2.next.easeFactor, 2.6);

    const r3 = computeSm2Review(r2.next, 100, {
      avgResponseMs: 2000,
      nowMs: T0 + 7 * MS_PER_DAY,
    });
    assert.equal(r3.quality, 5);
    assert.equal(r3.next.repetitions, 3);
    assert.equal(r3.next.easeFactor, 2.7);
    assert.equal(r3.next.intervalDays, Math.round(6 * 2.7));
  });

  it("never allows easeFactor to drop below 1.30 even after repeated failures", () => {
    let state = createDefaultSm2State(new Date(T0).toISOString());
    for (let i = 0; i < 20; i++) {
      const outcome = computeSm2Review(state, 0, {
        nowMs: T0 + i * MS_PER_DAY,
      });
      assert.equal(outcome.quality, 0);
      assert.equal(outcome.passed, false);
      assert.equal(outcome.next.repetitions, 0);
      assert.equal(outcome.next.intervalDays, 1);
      assert.ok(
        outcome.next.easeFactor >= SM2_MIN_EASE_FACTOR,
        `EF dropped below ${SM2_MIN_EASE_FACTOR}: ${outcome.next.easeFactor}`,
      );
      state = outcome.next;
    }
    assert.equal(state.easeFactor, SM2_MIN_EASE_FACTOR);
    assert.equal(state.drilledCount, 20);
    assert.equal(state.correctCount, 0);
  });

  it("penalizes hesitant recall (>9s/move) on 95%+ accuracy to q=4", () => {
    assert.equal(accuracyToSm2Quality(100, 2000), 5);
    assert.equal(accuracyToSm2Quality(100, 12000), 4);
    assert.equal(accuracyToSm2Quality(85, 1000), 4);
    assert.equal(accuracyToSm2Quality(72, 1000), 3);
    assert.equal(accuracyToSm2Quality(55, 1000), 2);
    assert.equal(accuracyToSm2Quality(30, 1000), 1);
    assert.equal(accuracyToSm2Quality(10, 1000), 0);
  });

  it("resets repetition streak on failed review while keeping bestPct", () => {
    const pass1 = computeSm2Review(null, 95, { nowMs: T0 }).next;
    const pass2 = computeSm2Review(pass1, 90, {
      nowMs: T0 + 1 * MS_PER_DAY,
    }).next;
    assert.equal(pass2.repetitions, 2);
    assert.equal(pass2.intervalDays, 6);

    const fail = computeSm2Review(pass2, 40, {
      nowMs: T0 + 7 * MS_PER_DAY,
    });
    assert.equal(fail.passed, false);
    assert.equal(fail.next.repetitions, 0);
    assert.equal(fail.next.intervalDays, 1);
    assert.equal(fail.next.bestPct, 95);
    assert.equal(fail.next.lastAccuracyPct, 40);
  });

  it("normalizes legacy pre-4.1A localStorage progress safely", () => {
    const norm = normalizeSm2State(
      { bestPct: 88, drilledCount: 2 },
      new Date(T0).toISOString(),
    );
    assert.equal(norm.easeFactor, SM2_DEFAULT_EASE_FACTOR);
    assert.equal(norm.bestPct, 88);
    assert.equal(norm.drilledCount, 2);
    assert.equal(isNodeDue(norm, T0 + 1000), true);
  });

  it("formats due labels accurately across new, due, hours, and days", () => {
    const fresh = createDefaultSm2State(new Date(T0).toISOString());
    assert.deepEqual(formatDueLabel(fresh, T0), {
      label: "Unstarted",
      isDue: true,
    });

    const reviewed = computeSm2Review(fresh, 100, { nowMs: T0 }).next;
    assert.equal(isNodeDue(reviewed, T0 + 1000), false);
    assert.equal(formatDueLabel(reviewed, T0 + 1000).label, "Due in 1d");
    assert.equal(
      formatDueLabel(reviewed, T0 + 12 * 3_600_000).label,
      "Due in 12h",
    );
    assert.equal(isNodeDue(reviewed, T0 + MS_PER_DAY + 1000), true);
    assert.deepEqual(formatDueLabel(reviewed, T0 + MS_PER_DAY + 1000), {
      label: "Due now",
      isDue: true,
    });
  });

  it("resolves offline/cloud conflicts with LWW while preserving peak mastery", () => {
    const older = computeSm2Review(null, 95, { nowMs: T0 }).next;
    const newer = computeSm2Review(null, 75, { nowMs: T0 + 5000 }).next;
    const merged = mergeSm2StateLww(older, newer);
    assert.ok(merged);
    assert.equal(merged.updatedAt, newer.updatedAt);
    assert.equal(merged.lastAccuracyPct, 75);
    assert.equal(merged.bestPct, 95);
  });

  it("never lets a newer unstarted default state overwrite drilled SM-2 interval, EF, repetitions, or dueAt", () => {
    const first = computeSm2Review(null, 100, { nowMs: T0 }).next;
    const second = computeSm2Review(first, 90, {
      nowMs: T0 + 1 * MS_PER_DAY,
    }).next;
    const newerUnstarted = createDefaultSm2State(
      new Date(T0 + 5 * MS_PER_DAY).toISOString(),
    );

    const mergedLocalWins = mergeSm2StateLww(second, newerUnstarted);
    assert.ok(mergedLocalWins);
    assert.equal(mergedLocalWins.intervalDays, second.intervalDays);
    assert.equal(mergedLocalWins.easeFactor, second.easeFactor);
    assert.equal(mergedLocalWins.repetitions, second.repetitions);
    assert.equal(mergedLocalWins.dueAt, second.dueAt);
    assert.equal(mergedLocalWins.lastDrilledAt, second.lastDrilledAt);
    assert.equal(mergedLocalWins.bestPct, second.bestPct);

    const mergedRemoteWins = mergeSm2StateLww(newerUnstarted, second);
    assert.ok(mergedRemoteWins);
    assert.equal(mergedRemoteWins.intervalDays, second.intervalDays);
    assert.equal(mergedRemoteWins.easeFactor, second.easeFactor);
    assert.equal(mergedRemoteWins.repetitions, second.repetitions);
    assert.equal(mergedRemoteWins.dueAt, second.dueAt);
    assert.equal(mergedRemoteWins.lastDrilledAt, second.lastDrilledAt);
    assert.equal(mergedRemoteWins.bestPct, second.bestPct);
  });
});
