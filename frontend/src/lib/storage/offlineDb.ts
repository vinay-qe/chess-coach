"use client";

import type { Sm2Quality, Sm2State } from "@/lib/training/sm2";

const DB_NAME = "vyuham_offline_v1";
const DB_VERSION = 1;

export const OPENING_NODES_STORE = "opening_nodes";
export const DRILL_EVENTS_STORE = "drill_events";
export const SCOUT_WATCHLIST_STORE = "scout_watchlist";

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
  sm2: Sm2State;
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
}> {
  const db = await openOfflineDb();
  if (!db) return { openingCount: 0, pendingSyncCount: 0 };
  try {
    const tx = db.transaction(
      [OPENING_NODES_STORE, DRILL_EVENTS_STORE],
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
    return { openingCount, pendingSyncCount };
  } catch {
    return { openingCount: 0, pendingSyncCount: 0 };
  }
}
