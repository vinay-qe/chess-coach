import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeBackoffMs,
  replayFifoQueue,
  type QueuedMutation,
} from "./offlineSync.ts";

describe("Offline FIFO Mutation Queue (TC-PWA-03)", () => {
  it("replays offline OTB scoresheets strictly in FIFO sequence order", async () => {
    const executed: string[] = [];
    const queue: QueuedMutation<{ title: string }>[] = [
      {
        id: "m-2",
        seq: 2,
        kind: "otb_game",
        payload: { title: "Round 2" },
        status: "staged",
        createdAt: "2026-12-18T14:00:00Z",
        attempts: 0,
      },
      {
        id: "m-1",
        seq: 1,
        kind: "otb_game",
        payload: { title: "Round 1" },
        status: "staged",
        createdAt: "2026-12-18T10:00:00Z",
        attempts: 0,
      },
    ];

    const res = await replayFifoQueue(queue, async (item) => {
      executed.push(item.payload.title);
    });

    assert.deepEqual(executed, ["Round 1", "Round 2"]);
    assert.deepEqual(res.committedIds, ["m-1", "m-2"]);
    assert.equal(res.failedId, null);
    assert.ok(res.updated.every((m) => m.status === "committed"));
  });

  it("halts FIFO replay and schedules exponential backoff when head mutation fails", async () => {
    const executed: string[] = [];
    const queue: QueuedMutation<{ title: string }>[] = [
      {
        id: "m-1",
        seq: 1,
        kind: "otb_game",
        payload: { title: "Round 1" },
        status: "staged",
        createdAt: "2026-12-18T10:00:00Z",
        attempts: 0,
      },
      {
        id: "m-2",
        seq: 2,
        kind: "otb_game",
        payload: { title: "Round 2" },
        status: "staged",
        createdAt: "2026-12-18T14:00:00Z",
        attempts: 0,
      },
    ];

    const now = Date.parse("2026-12-18T15:00:00Z");
    const res = await replayFifoQueue(
      queue,
      async (item) => {
        executed.push(item.id);
        throw new Error("503 Offline");
      },
      now,
    );

    // Must NOT execute m-2 while m-1 failed
    assert.deepEqual(executed, ["m-1"]);
    assert.equal(res.failedId, "m-1");
    assert.equal(res.updated[0].status, "queued");
    assert.equal(res.updated[0].attempts, 1);
    assert.equal(res.updated[0].lastError, "503 Offline");
    assert.ok(res.updated[0].nextRetryAt);
    assert.equal(res.updated[1].status, "staged");
  });

  it("caps exponential backoff at 60 seconds", () => {
    assert.equal(computeBackoffMs(1), 2000);
    assert.equal(computeBackoffMs(2), 4000);
    assert.equal(computeBackoffMs(3), 8000);
    assert.equal(computeBackoffMs(10), 60000);
  });

  it("keeps failed study_upsert queued with lastError instead of marking it committed", async () => {
    const queue: QueuedMutation<{ name: string; local_id: string }>[] = [
      {
        id: "m-study-1",
        seq: 1,
        kind: "study_upsert",
        payload: { name: "Memorial Swiss", local_id: "lichess:AbCd1234" },
        status: "queued",
        createdAt: "2026-12-29T12:00:00Z",
        attempts: 0,
        dedupeKey: "AbCd1234",
      },
    ];

    const now = Date.parse("2026-12-29T12:05:00Z");
    const res = await replayFifoQueue(
      queue,
      async () => {
        throw new Error('relation "public.studies" does not exist');
      },
      now,
    );

    assert.deepEqual(res.committedIds, []);
    assert.equal(res.failedId, "m-study-1");
    assert.equal(res.updated[0].status, "queued");
    assert.equal(res.updated[0].attempts, 1);
    assert.equal(
      res.updated[0].lastError,
      'relation "public.studies" does not exist',
    );
  });
});
