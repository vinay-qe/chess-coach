import type { StoredStudy } from "../chess/studies.ts";
import type { SavedWorkbenchGame } from "../chess/workbench.ts";
import type { LichessSyncPayload } from "../training/hub.ts";

export const TRAINING_BACKUP_KEYS = [
  "chess_coach_studies_v1",
  "vyuham_study_chapter_results_v1",
  "chess_coach_study_drill_v1",
  "chess_coach_workbench_games_v1",
  "aichess_lichess_sync_v2",
  "aichess_otb_rating_v2",
  "aichess_solved_mistakes_v2",
  "aichess_opening_mastery_v1",
  "aichess_opening_progress_v2",
  "vyuham_configured_openings_v1",
  "vyuham_saved_warmups_v1",
  "vyuham_wasm_extracted_mistakes_v1",
  "vyuham_mistake_solve_meta_v1",
  "vyuham_recent_transfer_ids_v1",
  "vyuham_motif_elo_v1",
  "vyuham_react_coach_v1",
  "vyuham_personal_trap_vault_v1",
  "vyuham_endurance_metrics_v1",
  "vyuham_gate0_curriculum_v1",
  "vyuham_endgame_lab_v1",
  "vyuham_vision_lab_v1",
  "vyuham_threat_lab_log_v1",
] as const;

export const PUBLIC_SETTINGS_KEYS = [
  "vyuham.accountSettings.v1",
  "vyuham.boardTheme.v1",
  "vyuham_configured_openings_v1",
  "aichess_otb_rating_v2",
] as const;

export const ACCOUNT_IDENTITY_ONLY_KEYS = [
  "vyuham.shellProfile.v1",
  "vyuham.accountSettings.v1",
  "vyuham.aow.byok.v1",
  "vyuham_last_active_user_id_v1",
  "vyuham_sync_health_v1",
  "vyuham_sync_status_v1",
  "aichess_lichess_cooldown_v1",
] as const;

const FORBIDDEN_KEY_PATTERN =
  /byok|apikey|api_key|secret|token|password|credential|oauth|sb-|supabase\.auth/i;

export function isForbiddenSecretKey(key: string): boolean {
  return FORBIDDEN_KEY_PATTERN.test(key);
}

function getStorage(override?: Storage): Storage | null {
  if (override) return override;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function stripSecretFieldsDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretFieldsDeep(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isForbiddenSecretKey(k)) continue;
      out[k] = stripSecretFieldsDeep(v);
    }
    return out;
  }
  return value;
}

export interface PortableTrainingBackup {
  kind: "vyuham-training-backup";
  version: 1;
  exportedAt: string;
  entries: Record<string, string>;
}

export interface PortablePublicSettingsBackup {
  kind: "vyuham-public-settings";
  version: 1;
  exportedAt: string;
  settings: Record<string, unknown>;
}

export function exportPortableBackupJson(storageOverride?: Storage): string {
  const storage = getStorage(storageOverride);
  const entries: Record<string, string> = {};
  if (storage) {
    for (const key of TRAINING_BACKUP_KEYS) {
      if (isForbiddenSecretKey(key)) continue;
      const val = storage.getItem(key);
      if (val !== null) entries[key] = val;
    }
  }
  const payload: PortableTrainingBackup = {
    kind: "vyuham-training-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
  };
  return JSON.stringify(payload, null, 2);
}

export function importPortableBackupJson(
  rawJson: string,
  storageOverride?: Storage,
): { ok: boolean; restoredKeys: string[]; error?: string } {
  const storage = getStorage(storageOverride);
  if (!storage) return { ok: false, restoredKeys: [], error: "Storage unavailable" };
  try {
    const parsed = JSON.parse(rawJson) as Partial<PortableTrainingBackup>;
    if (
      !parsed ||
      parsed.kind !== "vyuham-training-backup" ||
      !parsed.entries ||
      typeof parsed.entries !== "object"
    ) {
      return {
        ok: false,
        restoredKeys: [],
        error: "Invalid training backup format (expected vyuham-training-backup).",
      };
    }
    const allowed = new Set<string>(TRAINING_BACKUP_KEYS);
    const restoredKeys: string[] = [];
    for (const [key, val] of Object.entries(parsed.entries)) {
      if (!allowed.has(key) || isForbiddenSecretKey(key)) continue;
      if (typeof val !== "string") continue;
      storage.setItem(key, val);
      restoredKeys.push(key);
    }
    return { ok: true, restoredKeys };
  } catch (err) {
    return {
      ok: false,
      restoredKeys: [],
      error: err instanceof Error ? err.message : "Could not parse backup JSON",
    };
  }
}

export function exportPortableGamesPgn(storageOverride?: Storage): string {
  const storage = getStorage(storageOverride);
  if (!storage) return "";
  const blocks: string[] = [];

  try {
    const wbRaw = storage.getItem("chess_coach_workbench_games_v1");
    if (wbRaw) {
      const wbGames = JSON.parse(wbRaw) as SavedWorkbenchGame[];
      if (Array.isArray(wbGames)) {
        for (const g of wbGames) {
          if (g?.pgn?.trim()) blocks.push(g.pgn.trim());
        }
      }
    }
  } catch {
    // skip invalid workbench json
  }

  try {
    const syncRaw = storage.getItem("aichess_lichess_sync_v2");
    if (syncRaw) {
      const syncData = JSON.parse(syncRaw) as LichessSyncPayload;
      for (const g of syncData?.recent_games ?? []) {
        if (g?.pgn?.trim()) blocks.push(g.pgn.trim());
      }
    }
  } catch {
    // skip invalid sync json
  }

  try {
    const stRaw = storage.getItem("chess_coach_studies_v1");
    if (stRaw) {
      const studies = JSON.parse(stRaw) as StoredStudy[];
      if (Array.isArray(studies)) {
        for (const st of studies) {
          for (const ch of st?.chapters ?? []) {
            if (ch?.pgn?.trim()) blocks.push(ch.pgn.trim());
          }
        }
      }
    }
  } catch {
    // skip invalid studies json
  }

  return blocks.join("\n\n");
}

/**
 * Exports ONLY non-secret public settings (UI theme, role/platform preference,
 * Gate 0 toggle, configured openings, OTB config). Strictly strips tokens/API keys.
 */
export function exportPublicSettingsJson(storageOverride?: Storage): string {
  const storage = getStorage(storageOverride);
  const settings: Record<string, unknown> = {};
  if (storage) {
    for (const key of PUBLIC_SETTINGS_KEYS) {
      if (isForbiddenSecretKey(key)) continue;
      const raw = storage.getItem(key);
      if (raw === null) continue;
      try {
        settings[key] = stripSecretFieldsDeep(JSON.parse(raw));
      } catch {
        settings[key] = raw;
      }
    }
  }
  const payload: PortablePublicSettingsBackup = {
    kind: "vyuham-public-settings",
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
  };
  return JSON.stringify(payload, null, 2);
}

export function importPublicSettingsJson(
  rawJson: string,
  storageOverride?: Storage,
): { ok: boolean; restoredKeys: string[]; error?: string } {
  const storage = getStorage(storageOverride);
  if (!storage) return { ok: false, restoredKeys: [], error: "Storage unavailable" };
  try {
    const parsed = JSON.parse(rawJson) as Partial<PortablePublicSettingsBackup>;
    if (
      !parsed ||
      parsed.kind !== "vyuham-public-settings" ||
      !parsed.settings ||
      typeof parsed.settings !== "object"
    ) {
      return {
        ok: false,
        restoredKeys: [],
        error: "Invalid public settings format (expected vyuham-public-settings).",
      };
    }
    const allowed = new Set<string>(PUBLIC_SETTINGS_KEYS);
    const restoredKeys: string[] = [];
    for (const [key, val] of Object.entries(parsed.settings)) {
      if (!allowed.has(key) || isForbiddenSecretKey(key)) continue;
      const sanitized = stripSecretFieldsDeep(val);
      storage.setItem(
        key,
        typeof sanitized === "string" ? sanitized : JSON.stringify(sanitized),
      );
      restoredKeys.push(key);
    }
    return { ok: true, restoredKeys };
  } catch (err) {
    return {
      ok: false,
      restoredKeys: [],
      error: err instanceof Error ? err.message : "Could not parse settings JSON",
    };
  }
}

/**
 * Clears account identity, BYOK keys, and sync-session state while preserving
 * all local training history (games, studies, SM-2 progress, Motif Elo, drills).
 */
export function clearAccountDataPreservingTraining(
  storageOverride?: Storage,
): { clearedKeys: string[]; preservedTrainingCount: number } {
  const storage = getStorage(storageOverride);
  if (!storage) return { clearedKeys: [], preservedTrainingCount: 0 };

  const clearedKeys: string[] = [];
  for (const key of ACCOUNT_IDENTITY_ONLY_KEYS) {
    if (storage.getItem(key) !== null) {
      storage.removeItem(key);
      clearedKeys.push(key);
    }
  }

  let preservedTrainingCount = 0;
  for (const key of TRAINING_BACKUP_KEYS) {
    if (storage.getItem(key) !== null) {
      preservedTrainingCount += 1;
    }
  }

  return { clearedKeys, preservedTrainingCount };
}
