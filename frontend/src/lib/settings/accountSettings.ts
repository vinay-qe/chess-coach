"use client";

export type UserAccountRole = "player" | "coach";
export type PrimaryChessPlatform = "lichess" | "chesscom";
export type CoachAccessScope = "full" | "games_only";
export type CoachConsentStatus = "approved" | "pending" | "revoked";

export interface CoachConsentRecord {
  id: string;
  coachUserId?: string | null;
  name: string;
  email: string;
  scope: CoachAccessScope;
  status: CoachConsentStatus;
  updatedAt: string;
}

export interface AccountSettingsState {
  role: UserAccountRole;
  primaryPlatform: PrimaryChessPlatform;
  coaches: CoachConsentRecord[];
  showGate0Foundation: boolean;
}

export const ACCOUNT_SETTINGS_STORAGE_KEY = "vyuham.accountSettings.v1";
export const PROFILE_UPDATED_EVENT = "vyuham:profile-updated";

export function getDefaultAccountSettings(): AccountSettingsState {
  return {
    role: "player",
    primaryPlatform: "lichess",
    coaches: [],
    showGate0Foundation: false,
  };
}

export function loadAccountSettings(): AccountSettingsState {
  const fallback = getDefaultAccountSettings();
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(ACCOUNT_SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AccountSettingsState>;
    const role: UserAccountRole = parsed.role === "coach" ? "coach" : "player";
    const primaryPlatform: PrimaryChessPlatform =
      parsed.primaryPlatform === "chesscom" ? "chesscom" : "lichess";
    const coaches: CoachConsentRecord[] = Array.isArray(parsed.coaches)
      ? parsed.coaches
          .filter(
            (c): c is CoachConsentRecord =>
              Boolean(c) &&
              typeof c.id === "string" &&
              typeof c.name === "string" &&
              typeof c.email === "string",
          )
          .map((c) => ({
            id: c.id,
            name: c.name.trim(),
            email: c.email.trim(),
            scope: c.scope === "games_only" ? "games_only" : "full",
            status:
              c.status === "pending" || c.status === "revoked"
                ? c.status
                : "approved",
            updatedAt:
              typeof c.updatedAt === "string" && c.updatedAt
                ? c.updatedAt
                : new Date().toISOString(),
          }))
      : [];
    const showGate0Foundation = parsed.showGate0Foundation === true;
    return { role, primaryPlatform, coaches, showGate0Foundation };
  } catch {
    return fallback;
  }
}

export function saveAccountSettings(next: AccountSettingsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      ACCOUNT_SETTINGS_STORAGE_KEY,
      JSON.stringify(next),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function emitProfileUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PROFILE_UPDATED_EVENT));
}

export const ACTIVE_VIEW_MODE_STORAGE_KEY = "vyuham.activeViewMode.v1";

export function loadActiveViewMode(): UserAccountRole | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_VIEW_MODE_STORAGE_KEY);
    if (raw === "coach" || raw === "player") return raw;
    return null;
  } catch {
    return null;
  }
}

export function saveActiveViewMode(mode: UserAccountRole | null): void {
  if (typeof window === "undefined") return;
  try {
    if (mode === null) {
      window.localStorage.removeItem(ACTIVE_VIEW_MODE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ACTIVE_VIEW_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // ignore storage quota errors
  }
}

