"use client";

import type { Sm2Quality, Sm2State } from "@/lib/training/sm2";

const DB_NAME = "vyuham_offline_v1";
const DB_VERSION = 2;

export const OPENING_NODES_STORE = "opening_nodes";
export const DRILL_EVENTS_STORE = "drill_events";
export const SCOUT_WATCHLIST_STORE = "scout_watchlist";
export const MUTATION_QUEUE_STORE = "mutation_queue";
export const OTB_BLOBS_STORE = "otb_blobs";
export const GAMES_LEDGER_STORE = "games_ledger";
export const MISTAKE_PUZZLES_STORE = "mistake_puzzles";

export type OfflineSyncState = "staged" | "queued" | "committed";

export interface OfflineMutationRecord {
  id: string;
  seq: number;
  kind: "otb_game" | "study_upsert" | "otb_photo";
  payload: unknown;
  status: OfflineSyncState;
  createdAt: string;
  attempts: number;
  nextRetryAt?: string;
  lastError?: string;
}

export interface StagedOtbBlob {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  stagedAt: string;
}

export interface CachedOpeningRecord {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  gate: 1 | 2 | 3;
  sourceGames: number;
  keyLinePgn: string;
  studyId?: string;
  isWarmupSaved?: boolean;
  canonicalSource?: "study" | "master_mainline" | "warmup";
  verifiedCleanGames?: number;
  verifiedOtbGames?: number;
  verifiedOnlineGames?: number;
  stepComments?: Record<number, string>;
  stepNags?: Record<number, string>;
  deviationWarnings?: Record<number, Record<string, string>>;
  sm2: Sm2State;
  /** Per-gate SM-2 state (`g1`/`g2`/`g3`) so unlocked gates survive localStorage eviction. */
  gateSm2?: Partial<Record<"g1" | "g2" | "g3", Sm2State>>;
  cachedAt: string;
}

export interface OfflineDrillEvent {
  eventId: string;
  nodeId: string;
  eco: string;
  openingName: string;
  color: "white" | "black";
  pgnLine: string;
  terminalFen: string;
  ply: number;
  accuracyPct: number;
  quality: Sm2Quality;
  sm2: Sm2State;
  /** Optional active gate and per-gate SM-2 snapshot (`g1`/`g2`/`g3`) for cloud sync. */
  gate?: 1 | 2 | 3;
  gateSm2?: Partial<Record<"g1" | "g2" | "g3", Sm2State>>;
  completedAt: string;
  /** 0 = pending cloud sync, 1 = synced to Supabase */
  synced: 0 | 1;
}

export interface ScoutWatchlistEntry {
  id: string;
  opponentName: string;
  platform?: "lichess" | "chesscom" | "otb";
  payload: unknown;
  cachedAt: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OPENING_NODES_STORE)) {
          const store = db.createObjectStore(OPENING_NODES_STORE, {
            keyPath: "id",
          });
          store.createIndex("by_eco", "eco", { unique: false });
          store.createIndex("by_cachedAt", "cachedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(DRILL_EVENTS_STORE)) {
          const store = db.createObjectStore(DRILL_EVENTS_STORE, {
            keyPath: "eventId",
          });
          store.createIndex("by_synced", "synced", { unique: false });
          store.createIndex("by_completedAt", "completedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(SCOUT_WATCHLIST_STORE)) {
          const store = db.createObjectStore(SCOUT_WATCHLIST_STORE, {
            keyPath: "id",
          });
          store.createIndex("by_cachedAt", "cachedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(MUTATION_QUEUE_STORE)) {
          const store = db.createObjectStore(MUTATION_QUEUE_STORE, {
            keyPath: "id",
          });
          store.createIndex("by_seq", "seq", { unique: false });
          store.createIndex("by_status", "status", { unique: false });
        }
        if (!db.objectStoreNames.contains(OTB_BLOBS_STORE)) {
          db.createObjectStore(OTB_BLOBS_STORE, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(GAMES_LEDGER_STORE)) {
          db.createObjectStore(GAMES_LEDGER_STORE, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(MISTAKE_PUZZLES_STORE)) {
          db.createObjectStore(MISTAKE_PUZZLES_STORE, { keyPath: "id" });
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function reqResult<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

export async function putOpeningRecords(
  records: CachedOpeningRecord[],
): Promise<void> {
  if (records.length === 0) return;
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(OPENING_NODES_STORE, "readwrite");
    const store = tx.objectStore(OPENING_NODES_STORE);
    for (const rec of records) {
      store.put(rec);
    }
    await txDone(tx);
  } catch {
    // Graceful no-op on quota or private mode errors
  }
}

export async function deleteOpeningRecords(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(OPENING_NODES_STORE, "readwrite");
    const store = tx.objectStore(OPENING_NODES_STORE);
    for (const id of ids) {
      store.delete(id);
    }
    await txDone(tx);
  } catch {
    // Graceful no-op
  }
}

export async function getAllOpeningRecords(): Promise<CachedOpeningRecord[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  try {
    const tx = db.transaction(OPENING_NODES_STORE, "readonly");
    const rows = await reqResult(
      tx.objectStore(OPENING_NODES_STORE).getAll() as IDBRequest<
        CachedOpeningRecord[]
      >,
    );
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function getOpeningRecord(
  id: string,
): Promise<CachedOpeningRecord | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  try {
    const tx = db.transaction(OPENING_NODES_STORE, "readonly");
    const row = await reqResult(
      tx.objectStore(OPENING_NODES_STORE).get(id) as IDBRequest<
        CachedOpeningRecord | undefined
      >,
    );
    return row ?? null;
  } catch {
    return null;
  }
}

export async function appendDrillEvent(
  event: OfflineDrillEvent,
): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(DRILL_EVENTS_STORE, "readwrite");
    tx.objectStore(DRILL_EVENTS_STORE).put(event);
    await txDone(tx);
  } catch {
    // ignore
  }
}

export async function getPendingDrillEvents(): Promise<OfflineDrillEvent[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  try {
    const tx = db.transaction(DRILL_EVENTS_STORE, "readonly");
    const idx = tx.objectStore(DRILL_EVENTS_STORE).index("by_synced");
    const rows = await reqResult(
      idx.getAll(IDBKeyRange.only(0)) as IDBRequest<OfflineDrillEvent[]>,
    );
    return Array.isArray(rows)
      ? rows.sort((a, b) => a.completedAt.localeCompare(b.completedAt))
      : [];
  } catch {
    return [];
  }
}

export async function markDrillEventsSynced(
  eventIds: string[],
): Promise<void> {
  if (eventIds.length === 0) return;
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(DRILL_EVENTS_STORE, "readwrite");
    const store = tx.objectStore(DRILL_EVENTS_STORE);
    for (const id of eventIds) {
      const existing = await reqResult(
        store.get(id) as IDBRequest<OfflineDrillEvent | undefined>,
      );
      if (existing) {
        store.put({ ...existing, synced: 1 });
      }
    }
    await txDone(tx);
  } catch {
    // ignore
  }
}

export async function getOfflineCacheSummary(): Promise<{
  openingCount: number;
  pendingSyncCount: number;
  watchlistCount: number;
}> {
  const db = await openOfflineDb();
  if (!db) return { openingCount: 0, pendingSyncCount: 0, watchlistCount: 0 };
  try {
    const tx = db.transaction(
      [OPENING_NODES_STORE, DRILL_EVENTS_STORE, SCOUT_WATCHLIST_STORE],
      "readonly",
    );
    const openingCount = await reqResult(
      tx.objectStore(OPENING_NODES_STORE).count(),
    );
    const pendingSyncCount = await reqResult(
      tx
        .objectStore(DRILL_EVENTS_STORE)
        .index("by_synced")
        .count(IDBKeyRange.only(0)),
    );
    const watchlistCount = await reqResult(
      tx.objectStore(SCOUT_WATCHLIST_STORE).count(),
    );
    return { openingCount, pendingSyncCount, watchlistCount };
  } catch {
    return { openingCount: 0, pendingSyncCount: 0, watchlistCount: 0 };
  }
}

const WATCHLIST_FALLBACK_KEY = "vyuham_scout_watchlist_v1";

function readWatchlistFallback(): ScoutWatchlistEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(WATCHLIST_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScoutWatchlistEntry[]) : [];
  } catch {
    return [];
  }
}

function writeWatchlistFallback(entries: ScoutWatchlistEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WATCHLIST_FALLBACK_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
}

function mergeWatchlistEntries(
  idbRows: ScoutWatchlistEntry[],
  fallbackRows: ScoutWatchlistEntry[],
): ScoutWatchlistEntry[] {
  const merged = new Map<string, ScoutWatchlistEntry>();
  for (const row of idbRows) {
    if (row?.id) merged.set(row.id, row);
  }
  for (const fb of fallbackRows) {
    if (!fb?.id) continue;
    const prev = merged.get(fb.id);
    if (!prev || (fb.cachedAt ?? "").localeCompare(prev.cachedAt ?? "") >= 0) {
      merged.set(fb.id, fb);
    }
  }
  return Array.from(merged.values()).sort((a, b) =>
    (b.cachedAt ?? "").localeCompare(a.cachedAt ?? ""),
  );
}

export async function getAllScoutWatchlistEntries(): Promise<
  ScoutWatchlistEntry[]
> {
  const fallbackRows = readWatchlistFallback();
  const db = await openOfflineDb();
  if (!db) {
    return mergeWatchlistEntries([], fallbackRows);
  }
  try {
    const tx = db.transaction(SCOUT_WATCHLIST_STORE, "readonly");
    const rows = await reqResult(
      tx
        .objectStore(SCOUT_WATCHLIST_STORE)
        .getAll() as IDBRequest<ScoutWatchlistEntry[]>,
    );
    const list = Array.isArray(rows) ? rows : [];
    return mergeWatchlistEntries(list, fallbackRows);
  } catch {
    return mergeWatchlistEntries([], fallbackRows);
  }
}

export async function putScoutWatchlistEntry(
  entry: ScoutWatchlistEntry,
  maxEntries = 8,
): Promise<ScoutWatchlistEntry[]> {
  const existing = await getAllScoutWatchlistEntries();
  const next = [entry, ...existing.filter((e) => e.id !== entry.id)].slice(
    0,
    maxEntries,
  );
  writeWatchlistFallback(next);

  const db = await openOfflineDb();
  if (db) {
    try {
      const tx = db.transaction(SCOUT_WATCHLIST_STORE, "readwrite");
      const store = tx.objectStore(SCOUT_WATCHLIST_STORE);
      store.clear();
      for (const item of next) {
        store.put(item);
      }
      await txDone(tx);
    } catch {
      // localStorage fallback already persisted
    }
  }
  return next;
}

export async function deleteScoutWatchlistEntry(
  id: string,
): Promise<ScoutWatchlistEntry[]> {
  const existing = await getAllScoutWatchlistEntries();
  const next = existing.filter((e) => e.id !== id);
  writeWatchlistFallback(next);

  const db = await openOfflineDb();
  if (db) {
    try {
      const tx = db.transaction(SCOUT_WATCHLIST_STORE, "readwrite");
      const store = tx.objectStore(SCOUT_WATCHLIST_STORE);
      store.clear();
      for (const item of next) {
        store.put(item);
      }
      await txDone(tx);
    } catch {
      // ignore
    }
  }
  return next;
}

/** Stages a captured OTB scoresheet image Blob locally in IndexedDB prior to OCR/validation. */
export async function stageOtbPhotoBlob(
  file: File,
): Promise<{ id: string; fileName: string; sizeBytes: number; stagedAt: string }> {
  const id = `otb-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const stagedAt = new Date().toISOString();
  const record: StagedOtbBlob = {
    id,
    fileName: file.name || "scoresheet.jpg",
    mimeType: file.type || "image/jpeg",
    sizeBytes: file.size,
    blob: file,
    stagedAt,
  };
  const db = await openOfflineDb();
  if (db) {
    try {
      const tx = db.transaction(OTB_BLOBS_STORE, "readwrite");
      tx.objectStore(OTB_BLOBS_STORE).put(record);
      await txDone(tx);
    } catch {
      // non-fatal if IDB unavailable
    }
  }
  return {
    id,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    stagedAt,
  };
}

/** Retrieves a staged OTB scoresheet image Blob from IndexedDB for Studio reference or OCR. */
export async function getOtbPhotoBlob(id: string): Promise<StagedOtbBlob | null> {
  if (!id) return null;
  const db = await openOfflineDb();
  if (!db) return null;
  try {
    const tx = db.transaction(OTB_BLOBS_STORE, "readonly");
    const req = tx.objectStore(OTB_BLOBS_STORE).get(id);
    const result = await new Promise<StagedOtbBlob | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as StagedOtbBlob | undefined);
      req.onerror = () => reject(req.error);
    });
    return result ?? null;
  } catch {
    return null;
  }
}

/** Deletes a staged OTB scoresheet image Blob from IndexedDB. */
export async function deleteOtbPhotoBlob(id: string): Promise<void> {
  if (!id) return;
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(OTB_BLOBS_STORE, "readwrite");
    tx.objectStore(OTB_BLOBS_STORE).delete(id);
    await txDone(tx);
  } catch {
    // Graceful no-op
  }
}

/** Wipes all user-scoped IndexedDB object stores and the watchlist localStorage fallback. */
export async function clearAllOfflineDbStores(): Promise<void> {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(WATCHLIST_FALLBACK_KEY);
    } catch {
      // ignore storage errors
    }
  }
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const storeNames = [
      OPENING_NODES_STORE,
      DRILL_EVENTS_STORE,
      SCOUT_WATCHLIST_STORE,
      MUTATION_QUEUE_STORE,
      OTB_BLOBS_STORE,
      GAMES_LEDGER_STORE,
      MISTAKE_PUZZLES_STORE,
    ].filter((name) => db.objectStoreNames.contains(name));
    if (storeNames.length === 0) return;
    const tx = db.transaction(storeNames, "readwrite");
    for (const name of storeNames) {
      tx.objectStore(name).clear();
    }
    await txDone(tx);
  } catch {
    // Graceful no-op on quota or private mode errors
  }
}

