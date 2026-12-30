/**
 * Deterministic FIFO Offline Mutation Queue & Reconnect Replay Worker.
 *
 * Pure queue engine (`replayFifoQueue`) is unit-testable in Node without browser APIs,
 * while browser helpers persist mutations in IndexedDB (`mutation_queue`) with
 * localStorage fallback and emit `SYNC_QUEUE_EVENT` for explicit UI badges:
 * - Local Only (`staged`)
 * - Pending Sync (`queued`)
 * - Cloud Synced (`committed`)
 */

export type SyncStateKind = "staged" | "queued" | "committed";

export interface QueuedMutation<T = unknown> {
  id: string;
  seq: number;
  kind: "otb_game" | "study_upsert" | "otb_photo";
  payload: T;
  status: SyncStateKind;
  createdAt: string;
  attempts: number;
  nextRetryAt?: string;
  lastError?: string;
  dedupeKey?: string;
}

export const SYNC_QUEUE_EVENT = "vyuham:sync-queue";
const QUEUE_STORAGE_KEY = "vyuham_mutation_queue_v1";
const SEQ_STORAGE_KEY = "vyuham_mutation_seq_v1";

/** Exponential backoff in ms: 2s, 4s, 8s, 16s, capped at 60s. */
export function computeBackoffMs(attempts: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, attempts - 1));
}

/**
 * Pure FIFO replay engine (used by both the browser worker and unit tests).
 * Replays pending mutations strictly in ascending `seq` order.
 * Stops advancing on transient failure so FIFO ordering is never violated.
 */
export async function replayFifoQueue<T>(
  items: QueuedMutation<T>[],
  executor: (item: QueuedMutation<T>) => Promise<void>,
  nowMs = Date.now(),
): Promise<{
  updated: QueuedMutation<T>[];
  committedIds: string[];
  failedId: string | null;
}> {
  const ordered = [...items].sort((a, b) => a.seq - b.seq);
  const committedIds: string[] = [];
  let failedId: string | null = null;
  const updated: QueuedMutation<T>[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    if (item.status === "committed") {
      updated.push(item);
      continue;
    }
    if (failedId !== null) {
      // Preserve strict FIFO ordering: keep remaining items queued behind head failure
      updated.push(item);
      continue;
    }
    if (item.nextRetryAt && Date.parse(item.nextRetryAt) > nowMs) {
      failedId = item.id;
      updated.push(item);
      continue;
    }

    try {
      await executor(item);
      committedIds.push(item.id);
      updated.push({
        ...item,
        status: "committed",
        lastError: undefined,
        nextRetryAt: undefined,
      });
    } catch (err) {
      const nextAttempts = item.attempts + 1;
      const delayMs = computeBackoffMs(nextAttempts);
      failedId = item.id;
      updated.push({
        ...item,
        status: "queued",
        attempts: nextAttempts,
        nextRetryAt: new Date(nowMs + delayMs).toISOString(),
        lastError: err instanceof Error ? err.message : "Sync failed",
      });
    }
  }

  return { updated, committedIds, failedId };
}

function readQueueLocal(): QueuedMutation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedMutation[]) : [];
  } catch {
    return [];
  }
}

function writeQueueLocal(items: QueuedMutation[]): void {
  if (typeof window === "undefined") return;
  try {
    // Retain uncommitted items + last 20 committed receipts for audit visibility
    const pending = items.filter((m) => m.status !== "committed");
    const committed = items
      .filter((m) => m.status === "committed")
      .slice(-20);
    window.localStorage.setItem(
      QUEUE_STORAGE_KEY,
      JSON.stringify([...committed, ...pending]),
    );
  } catch {
    // ignore quota errors
  }
}

function nextSeq(): number {
  if (typeof window === "undefined") return Date.now();
  try {
    const cur = Number.parseInt(
      window.localStorage.getItem(SEQ_STORAGE_KEY) ?? "0",
      10,
    );
    const next = (Number.isFinite(cur) ? cur : 0) + 1;
    window.localStorage.setItem(SEQ_STORAGE_KEY, String(next));
    return next;
  } catch {
    return Date.now();
  }
}

export function getSyncQueueSummary(): {
  pendingCount: number;
  state: SyncStateKind;
} {
  const items = readQueueLocal();
  const pending = items.filter((m) => m.status !== "committed");
  if (pending.length === 0) {
    return { pendingCount: 0, state: "committed" };
  }
  const hasQueued = pending.some((m) => m.status === "queued");
  return {
    pendingCount: pending.length,
    state: hasQueued ? "queued" : "staged",
  };
}

/** Returns all uncommitted offline mutations sorted in ascending FIFO `seq` order. */
export function listPendingOfflineMutations(): QueuedMutation[] {
  return readQueueLocal()
    .filter((m) => m.status !== "committed")
    .sort((a, b) => a.seq - b.seq);
}

/** Removes a single offline mutation by id and notifies listeners. */
export function removeOfflineMutation(id: string): void {
  const all = readQueueLocal();
  const next = all.filter((m) => m.id !== id);
  if (next.length === all.length) return;
  writeQueueLocal(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT));
  }
}

/** Removes any pending `otb_photo` mutation associated with the given IndexedDB blob id. */
export function removeOfflineMutationByPhotoBlobId(blobId: string): void {
  if (!blobId) return;
  const all = readQueueLocal();
  const next = all.filter((m) => {
    if (m.status === "committed" || m.kind !== "otb_photo") return true;
    const payload = m.payload as { blobId?: string } | null;
    return payload?.blobId !== blobId;
  });
  if (next.length === all.length) return;
  writeQueueLocal(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT));
  }
}

/** Removes any pending `study_upsert` mutation matching the given study key (`lichess_study_id || local_id`). */
export function removeOfflineStudyMutation(studyKey: string): void {
  const cleanKey = studyKey.trim();
  if (!cleanKey) return;
  const all = readQueueLocal();
  const next = all.filter((m) => {
    if (m.status === "committed" || m.kind !== "study_upsert") return true;
    if (m.dedupeKey && m.dedupeKey === cleanKey) return false;
    const payload = m.payload as {
      lichess_study_id?: string | null;
      local_id?: string | null;
    } | null;
    const pKey = payload?.lichess_study_id?.trim() || payload?.local_id?.trim() || "";
    return pKey !== cleanKey;
  });
  if (next.length === all.length) return;
  writeQueueLocal(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT));
  }
}

export function enqueueOfflineMutation<T>(params: {
  kind: QueuedMutation<T>["kind"];
  payload: T;
  isOnline: boolean;
  lastError?: string;
  dedupeKey?: string;
}): QueuedMutation<T> {
  const all = readQueueLocal();
  const cleanDedupeKey = params.dedupeKey?.trim() || undefined;
  const existingIdx = cleanDedupeKey
    ? all.findIndex(
        (m) =>
          m.status !== "committed" &&
          m.kind === params.kind &&
          m.dedupeKey === cleanDedupeKey,
      )
    : -1;

  const record: QueuedMutation<T> = {
    id:
      existingIdx >= 0
        ? all[existingIdx].id
        : `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    seq: existingIdx >= 0 ? all[existingIdx].seq : nextSeq(),
    kind: params.kind,
    payload: params.payload,
    status: params.isOnline ? "queued" : "staged",
    createdAt: new Date().toISOString(),
    attempts: existingIdx >= 0 ? all[existingIdx].attempts : 0,
    ...(params.lastError ? { lastError: params.lastError } : {}),
    ...(cleanDedupeKey ? { dedupeKey: cleanDedupeKey } : {}),
  };

  const next =
    existingIdx >= 0
      ? all.map((m, idx) => (idx === existingIdx ? record : m))
      : [...all, record];
  writeQueueLocal(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT));
  }
  return record;
}

export async function flushOfflineMutationQueue(
  executor: (item: QueuedMutation) => Promise<void>,
): Promise<{ committed: number; remaining: number }> {
  const all = readQueueLocal();
  const pending = all.filter((m) => m.status !== "committed");
  if (pending.length === 0) return { committed: 0, remaining: 0 };

  const { updated, committedIds } = await replayFifoQueue(all, executor);
  writeQueueLocal(updated);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT));
  }
  const remaining = updated.filter((m) => m.status !== "committed").length;
  return { committed: committedIds.length, remaining };
}
