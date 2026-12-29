export const USER_VAULT_PREFIX = "vyuham_user_vault_v2::";
export const LEGACY_USER_VAULT_PREFIX = "vyuham_user_vault_v1::";
export const LAST_ACTIVE_USER_KEY = "vyuham_last_active_user_id_v1";
export const STUDIES_VAULT_KEY = "chess_coach_studies_v1";
export const STUDY_RESULTS_VAULT_KEY = "vyuham_study_chapter_results_v1";

export interface UserVaultRecord {
  version: 1;
  userId: string;
  savedAt: string;
  entries: Record<string, string>;
}

function getBrowserStorage(override?: Storage): Storage | null {
  if (override) return override;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isEmptyJsonValue(raw: string | null): boolean {
  if (raw === null) return true;
  const trimmed = raw.trim();
  return trimmed === "" || trimmed === "[]" || trimmed === "{}" || trimmed === "null";
}

function studyDedupKey(study: Record<string, unknown>): string | null {
  const lichessId =
    typeof study.lichess_study_id === "string" && study.lichess_study_id.trim()
      ? study.lichess_study_id.trim()
      : "";
  if (lichessId) return lichessId;
  const localId =
    typeof study.local_id === "string" && study.local_id.trim()
      ? study.local_id.trim()
      : "";
  return localId || null;
}

function mergeStudiesJson(activeRaw: string | null, vaultedRaw: string): {
  mergedRaw: string;
  addedCount: number;
  totalCount: number;
} {
  let activeArr: Array<Record<string, unknown>> = [];
  let vaultedArr: Array<Record<string, unknown>> = [];

  try {
    const parsedActive = activeRaw ? JSON.parse(activeRaw) : [];
    if (Array.isArray(parsedActive)) {
      activeArr = parsedActive.filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === "object"),
      );
    }
  } catch {
    activeArr = [];
  }

  try {
    const parsedVault = JSON.parse(vaultedRaw);
    if (Array.isArray(parsedVault)) {
      vaultedArr = parsedVault.filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === "object"),
      );
    }
  } catch {
    vaultedArr = [];
  }

  const seen = new Set<string>();
  const merged: Array<Record<string, unknown>> = [];

  for (const st of activeArr) {
    const key = studyDedupKey(st);
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    merged.push(st);
  }

  let addedCount = 0;
  for (const st of vaultedArr) {
    const key = studyDedupKey(st);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(st);
    addedCount += 1;
  }

  return {
    mergedRaw: JSON.stringify(merged),
    addedCount,
    totalCount: merged.length,
  };
}

export function setLastActiveUserId(
  userId: string | null,
  storageOverride?: Storage,
): void {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return;
  try {
    if (userId && userId.trim()) {
      storage.setItem(LAST_ACTIVE_USER_KEY, userId.trim());
    } else {
      storage.removeItem(LAST_ACTIVE_USER_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getLastActiveUserId(storageOverride?: Storage): string | null {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return null;
  try {
    const val = storage.getItem(LAST_ACTIVE_USER_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function readUserVault(
  userId: string,
  storage: Storage,
): UserVaultRecord | null {
  try {
    const raw = storage.getItem(`${USER_VAULT_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserVaultRecord>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.entries ||
      typeof parsed.entries !== "object"
    ) {
      return null;
    }
    return {
      version: 1,
      userId,
      savedAt:
        typeof parsed.savedAt === "string"
          ? parsed.savedAt
          : new Date().toISOString(),
      entries: parsed.entries as Record<string, string>,
    };
  } catch {
    return null;
  }
}

/** Removes all legacy v1 per-user vaults that may have been cross-contaminated across accounts. */
export function purgeLegacyUserVaults(storageOverride?: Storage): void {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(LEGACY_USER_VAULT_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Snapshot all non-empty user-scoped localStorage keys into a durable per-user vault.
 * By default, merges into any existing vault so an empty active session (e.g. Guest Demo)
 * never overwrites a real user's saved studies or worked-out details.
 */
export function snapshotUserLocalStateWithKeys(
  keys: readonly string[],
  userId?: string | null,
  storageOverride?: Storage,
  options?: { overwriteAll?: boolean },
): boolean {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return false;
  const currentOwner = getLastActiveUserId(storage);
  const explicitTarget = userId && userId.trim() ? userId.trim() : null;
  const targetId = explicitTarget || currentOwner;
  if (!targetId) return false;
  if (explicitTarget && currentOwner && currentOwner !== targetId) {
    return false;
  }

  const existingVault = readUserVault(targetId, storage);
  const currentEntries: Record<string, string> = {};
  let hasAnyNonEmpty = false;

  try {
    for (const key of keys) {
      const val = storage.getItem(key);
      if (val !== null) {
        if (!isEmptyJsonValue(val)) {
          hasAnyNonEmpty = true;
        }
        currentEntries[key] = val;
      }
    }

    if (!options?.overwriteAll && !hasAnyNonEmpty && existingVault) {
      return false;
    }

    let nextEntries: Record<string, string>;
    if (options?.overwriteAll) {
      nextEntries = currentEntries;
    } else {
      nextEntries = { ...(existingVault?.entries ?? {}) };
      for (const [key, val] of Object.entries(currentEntries)) {
        if (!isEmptyJsonValue(val) || !(key in nextEntries)) {
          nextEntries[key] = val;
        }
      }
    }

    const record: UserVaultRecord = {
      version: 1,
      userId: targetId,
      savedAt: new Date().toISOString(),
      entries: nextEntries,
    };
    storage.setItem(`${USER_VAULT_PREFIX}${targetId}`, JSON.stringify(record));
    storage.setItem(LAST_ACTIVE_USER_KEY, targetId);
    return true;
  } catch {
    return false;
  }
}

function mergeStudyResultOverridesJson(
  activeRaw: string | null,
  vaultedRaw: string,
): { mergedRaw: string; changed: boolean } {
  const parse = (raw: string | null): Record<string, { result: string; updatedAt: string }> => {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, { result: string; updatedAt: string }>)
        : {};
    } catch {
      return {};
    }
  };
  const active = parse(activeRaw);
  const vaulted = parse(vaultedRaw);
  const merged: Record<string, { result: string; updatedAt: string }> = { ...active };
  let changed = false;

  for (const [k, vEntry] of Object.entries(vaulted)) {
    if (!vEntry || typeof vEntry !== "object" || typeof vEntry.updatedAt !== "string") {
      continue;
    }
    const aEntry = active[k];
    if (!aEntry) {
      merged[k] = vEntry;
      changed = true;
      continue;
    }
    const aTs = Date.parse(aEntry.updatedAt || "") || 0;
    const vTs = Date.parse(vEntry.updatedAt || "") || 0;
    if (vTs > aTs) {
      merged[k] = vEntry;
      changed = true;
    }
  }
  return { mergedRaw: JSON.stringify(merged), changed };
}

/**
 * Restore a user's durable vault back into active localStorage keys.
 * Union-merges `chess_coach_studies_v1` and LWW-merges `vyuham_study_chapter_results_v1`
 * so neither active nor vaulted studies or result edits are lost.
 */
export function restoreUserLocalStateFromVault(
  userId: string,
  storageOverride?: Storage,
): { restoredKeys: string[]; studiesRestored: number } {
  const storage = getBrowserStorage(storageOverride);
  const cleanId = userId?.trim();
  if (!storage || !cleanId) {
    return { restoredKeys: [], studiesRestored: 0 };
  }

  setLastActiveUserId(cleanId, storage);
  const vault = readUserVault(cleanId, storage);
  if (!vault) {
    return { restoredKeys: [], studiesRestored: 0 };
  }

  const restoredKeys: string[] = [];
  let studiesRestored = 0;

  try {
    for (const [key, vaultedRaw] of Object.entries(vault.entries)) {
      if (typeof vaultedRaw !== "string") continue;
      if (key === STUDIES_VAULT_KEY) {
        const activeRaw = storage.getItem(key);
        const { mergedRaw, addedCount } = mergeStudiesJson(activeRaw, vaultedRaw);
        if (addedCount > 0 || (isEmptyJsonValue(activeRaw) && !isEmptyJsonValue(mergedRaw))) {
          storage.setItem(key, mergedRaw);
          restoredKeys.push(key);
          studiesRestored = addedCount;
        }
        continue;
      }

      if (key === STUDY_RESULTS_VAULT_KEY) {
        const activeRaw = storage.getItem(key);
        const { mergedRaw, changed } = mergeStudyResultOverridesJson(activeRaw, vaultedRaw);
        if (changed || (isEmptyJsonValue(activeRaw) && !isEmptyJsonValue(mergedRaw))) {
          storage.setItem(key, mergedRaw);
          restoredKeys.push(key);
        }
        continue;
      }

      const activeRaw = storage.getItem(key);
      if (isEmptyJsonValue(activeRaw) && !isEmptyJsonValue(vaultedRaw)) {
        storage.setItem(key, vaultedRaw);
        restoredKeys.push(key);
      }
    }
  } catch {
    // ignore storage errors
  }

  return { restoredKeys, studiesRestored };
}

/**
 * Transitions active localStorage ownership to `nextUserId`.
 * Purges legacy v1 vaults, snapshots the outgoing owner's durable keys if known,
 * wipes all active session keys, and assigns ownership to `nextUserId`.
 */
export function switchSessionOwnerWithKeys(
  nextUserId: string,
  keys: readonly string[],
  vaultKeys: readonly string[],
  storageOverride?: Storage,
): { switched: boolean; previousUserId: string | null } {
  const storage = getBrowserStorage(storageOverride);
  const cleanId = nextUserId?.trim();
  if (!storage || !cleanId) {
    return { switched: false, previousUserId: null };
  }

  purgeLegacyUserVaults(storage);
  const prevOwner = getLastActiveUserId(storage);
  if (prevOwner === cleanId) {
    return { switched: false, previousUserId: prevOwner };
  }

  if (prevOwner) {
    snapshotUserLocalStateWithKeys(vaultKeys, prevOwner, storage);
  }

  try {
    for (const key of keys) {
      storage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }

  setLastActiveUserId(cleanId, storage);
  return { switched: true, previousUserId: prevOwner };
}

