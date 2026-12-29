"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import {
  BYOK_PROVIDER_PRESETS,
  clearByokSettings,
  isGuestDemoCookieEnabled,
  loadByokSettings,
  saveByokSettings,
  type ByokProviderId,
  type ByokSettings,
} from "@/lib/aow/byokStorage";
import { useIsClient } from "@/lib/clientHydration";
import {
  buildCoachConsentInviteUrl,
  buildCoachConsentMailtoUrl,
} from "@/lib/coach/coachWorkspace";
import {
  deletePlayerCoachConsentInCloud,
  fetchPlayerCoachConsentsFromCloud,
  upsertPlayerCoachConsentInCloud,
} from "@/lib/coach/coachConsentCloud";
import {
  emitProfileUpdated,
  getDefaultAccountSettings,
  loadAccountSettings,
  saveAccountSettings,
  type AccountSettingsState,
  type CoachAccessScope,
  type CoachConsentRecord,
  type PrimaryChessPlatform,
  type UserAccountRole,
} from "@/lib/settings/accountSettings";
import {
  clearAccountDataPreservingTraining,
  exportPortableBackupJson,
  exportPortableGamesPgn,
  exportPublicSettingsJson,
  importPortableBackupJson,
  importPublicSettingsJson,
} from "@/lib/settings/portableBackup";
import { createClient } from "@/lib/supabase/client";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SYNC_EVENT,
  loadCachedLichessSync,
  runLiveLichessSync,
} from "@/lib/training/hub";

type SettingsTabId = "account" | "accounts" | "agent" | "coach" | "backup";

const SETTINGS_TABS: readonly {
  id: SettingsTabId;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: "account",
    label: "Account & Role",
    shortLabel: "Account",
    description: "Display name, email & player/coach role",
  },
  {
    id: "accounts",
    label: "Linked Chess Accounts",
    shortLabel: "Accounts",
    description: "Lichess, Chess.com & default handle",
  },
  {
    id: "agent",
    label: "AI / Agent & BYOK",
    shortLabel: "AI & BYOK",
    description: "Mozilla Otari, BYOK key & OAW manifests",
  },
  {
    id: "coach",
    label: "Coach Access & Consent",
    shortLabel: "Coaches",
    description: "Approve or revoke coach data access",
  },
  {
    id: "backup",
    label: "Portable Backup & Reset",
    shortLabel: "Backup",
    description: "Export/restore JSON & PGN, public settings & account reset",
  },
];

const SHELL_PROFILE_KEY = "vyuham.shellProfile.v1";

function parseTabParam(raw: string | null): SettingsTabId {
  if (raw === "accounts" || raw === "agent" || raw === "coach" || raw === "backup") {
    return raw;
  }
  return "account";
}

function SettingsTabSync({
  onTabChange,
  onInviteCoach,
}: {
  onTabChange: (tab: SettingsTabId) => void;
  onInviteCoach?: (invite: { name: string; email: string; coachId?: string }) => void;
}) {
  const sp = useSearchParams();
  const tab = parseTabParam(sp.get("tab"));
  const inviteCoach = sp.get("inviteCoach")?.trim() ?? "";
  const inviteEmail = sp.get("inviteEmail")?.trim() ?? "";
  const coachId = sp.get("coachId")?.trim() ?? "";
  useEffect(() => {
    onTabChange(tab);
  }, [onTabChange, tab]);
  useEffect(() => {
    if (onInviteCoach && (inviteCoach || inviteEmail)) {
      onInviteCoach({
        name: inviteCoach,
        email: inviteEmail,
        coachId: coachId || undefined,
      });
    }
  }, [coachId, inviteCoach, inviteEmail, onInviteCoach]);
  return null;
}

function formatSyncTimestamp(iso?: string | null): string {
  if (!iso) return "Not synced yet";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Not synced yet";
  const diffMin = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60_000));
  if (diffMin < 1) return "Synced just now";
  if (diffMin < 60) return `Last synced ${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `Last synced ${hrs}h ago`;
  return `Last synced ${d.toISOString().slice(0, 10)}`;
}

export default function SettingsPage() {
  const isClient = useIsClient();
  const [activeTab, setActiveTab] = useState<SettingsTabId>("account");

  // Read localStorage defaults safely after hydration via useMemo (no sync setState in effect)
  const initialLocal = useMemo(() => {
    if (!isClient) {
      return {
        account: getDefaultAccountSettings(),
        byok: loadByokSettings(),
        displayName: "",
        email: "",
        lichessHandle: "",
        lastSyncedAt: null as string | null,
      };
    }
    const syncCache = loadCachedLichessSync();
    let cachedName = "";
    let cachedEmail = "";
    let cachedLichess = syncCache?.username ?? "";
    try {
      const raw = window.localStorage.getItem(SHELL_PROFILE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          displayName?: string;
          email?: string | null;
          lichessHandle?: string;
        };
        if (parsed.displayName) cachedName = parsed.displayName;
        if (parsed.email) cachedEmail = parsed.email;
        if (parsed.lichessHandle) cachedLichess = parsed.lichessHandle;
      }
    } catch {
      // ignore
    }
    return {
      account: loadAccountSettings(),
      byok: loadByokSettings(),
      displayName: cachedName,
      email: cachedEmail,
      lichessHandle: cachedLichess,
      lastSyncedAt: syncCache?.synced_at ?? null,
    };
  }, [isClient]);

  // Account & profile fields (overrides over hydrated local defaults)
  const [userId, setUserId] = useState<string | null>(null);
  const [emailOverride, setEmail] = useState<string | undefined>(undefined);
  const [displayNameOverride, setDisplayName] = useState<string | undefined>(undefined);
  const [lichessHandleOverride, setLichessHandle] = useState<string | undefined>(undefined);
  const [chesscomHandle, setChesscomHandle] = useState<string>("");
  const [lastSyncedAtOverride, setLastSyncedAt] = useState<string | null | undefined>(undefined);
  const [accountStateOverride, setAccountStateOverride] = useState<AccountSettingsState | undefined>(undefined);

  // BYOK state
  const [byokOverride, setByokOverride] = useState<ByokSettings | undefined>(undefined);
  const [showApiKey, setShowApiKey] = useState(false);

  const email = emailOverride ?? initialLocal.email;
  const displayName = displayNameOverride ?? initialLocal.displayName;
  const lichessHandle = lichessHandleOverride ?? initialLocal.lichessHandle;
  const lastSyncedAt = lastSyncedAtOverride !== undefined ? lastSyncedAtOverride : initialLocal.lastSyncedAt;
  const accountState = accountStateOverride ?? initialLocal.account;
  const byok = byokOverride ?? initialLocal.byok;

  const setAccountState = useCallback(
    (updater: AccountSettingsState | ((prev: AccountSettingsState) => AccountSettingsState)) => {
      setAccountStateOverride((prev) => {
        const base = prev ?? initialLocal.account;
        return typeof updater === "function" ? updater(base) : updater;
      });
    },
    [initialLocal.account],
  );
  const setByok = useCallback(
    (updater: ByokSettings | ((prev: ByokSettings) => ByokSettings)) => {
      setByokOverride((prev) => {
        const base = prev ?? initialLocal.byok;
        return typeof updater === "function" ? updater(base) : updater;
      });
    },
    [initialLocal.byok],
  );

  // Coach form state
  const [coachName, setCoachName] = useState("");
  const [coachEmail, setCoachEmail] = useState("");
  const [invitedCoachId, setInvitedCoachId] = useState<string | null>(null);
  const [inviteStudentEmail, setInviteStudentEmail] = useState("");
  const [coachScope, setCoachScope] = useState<CoachAccessScope>("full");

  // Notices & busy flags
  const [savingAccount, setSavingAccount] = useState(false);
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [confirmClearAccount, setConfirmClearAccount] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "info" | "warn";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isClient) return;
    const demoMode =
      isGuestDemoCookieEnabled() ||
      new URLSearchParams(window.location.search).get("demo") === "1";
    if (demoMode) return;

    let active = true;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!active || !user) return;
        setUserId(user.id);
        setEmail(user.email ?? "");
        const md = user.user_metadata ?? {};
        const metadataRole: UserAccountRole =
          md.account_role === "coach" ? "coach" : "player";
        let nextDisplay =
          (typeof md.display_name === "string" && md.display_name.trim()) ||
          (user.email ? user.email.split("@")[0] : "");
        let nextLichess =
          typeof md.lichess_username === "string"
            ? md.lichess_username.trim()
            : "";
        let nextChesscom =
          typeof md.chesscom_username === "string"
            ? md.chesscom_username.trim()
            : "";

        const { data: profileRow } = await supabase
          .from("profiles")
          .select("display_name, lichess_handles, chesscom_handles")
          .eq("user_id", user.id)
          .maybeSingle();
        if (!active) return;
        if (profileRow?.display_name) nextDisplay = profileRow.display_name;
        if (
          Array.isArray(profileRow?.lichess_handles) &&
          profileRow.lichess_handles[0]
        ) {
          nextLichess = profileRow.lichess_handles[0];
        }
        if (
          Array.isArray(profileRow?.chesscom_handles) &&
          profileRow.chesscom_handles[0]
        ) {
          nextChesscom = profileRow.chesscom_handles[0];
        }

        if (nextDisplay) setDisplayName(nextDisplay);
        if (nextLichess) setLichessHandle(nextLichess);
        if (nextChesscom) setChesscomHandle(nextChesscom);

        const cloudConsents = await fetchPlayerCoachConsentsFromCloud(user.id);
        if (!active) return;
        setAccountState((prev) => {
          const nextRole =
            metadataRole === "coach" ? "coach" : prev.role;
          const nextCoaches =
            cloudConsents !== null
              ? cloudConsents
              : prev.coaches;
          const merged: AccountSettingsState = {
            ...prev,
            role: nextRole,
            coaches: nextCoaches,
          };
          saveAccountSettings(merged);
          return merged;
        });
      } catch {
        // Offline or unconfigured Supabase — keep local values
      }
    })();

    return () => {
      active = false;
    };
  }, [isClient, setAccountState]);

  const selectTab = useCallback((tab: SettingsTabId) => {
    setActiveTab(tab);
    setNotice(null);
    if (typeof window !== "undefined") {
      const nextUrl = tab === "account" ? "/settings" : `/settings?tab=${tab}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  const persistShellProfile = (nextDisplay: string, nextLichess: string) => {
    try {
      window.localStorage.setItem(
        SHELL_PROFILE_KEY,
        JSON.stringify({
          displayName: nextDisplay,
          email: email || null,
          lichessHandle: nextLichess,
        }),
      );
    } catch {
      // ignore
    }
    emitProfileUpdated();
  };

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    setSavingAccount(true);
    setNotice(null);
    const cleanName = displayName.trim();
    const nextState: AccountSettingsState = {
      ...accountState,
      role: accountState.role,
    };
    saveAccountSettings(nextState);
    persistShellProfile(cleanName, lichessHandle.trim());

    try {
      if (userId) {
        const supabase = createClient();
        await Promise.allSettled([
          supabase.auth.updateUser({
            data: {
              display_name: cleanName,
              account_role: accountState.role,
            },
          }),
          supabase.from("profiles").upsert(
            {
              user_id: userId,
              display_name: cleanName || null,
            },
            { onConflict: "user_id" },
          ),
        ]);
      }
      setNotice({
        tone: "ok",
        text: userId
          ? "Profile and role saved."
          : "Profile and role saved locally on this device.",
      });
    } catch {
      setNotice({
        tone: "warn",
        text: "Saved locally; cloud update will retry when connected.",
      });
    } finally {
      setSavingAccount(false);
    }
  }

  async function handleSaveAndSyncAccounts(e: React.FormEvent) {
    e.preventDefault();
    setSyncingAccounts(true);
    setNotice(null);
    const cleanLichess = lichessHandle.trim();
    const cleanChesscom = chesscomHandle.trim();

    saveAccountSettings(accountState);
    persistShellProfile(displayName.trim(), cleanLichess);

    try {
      if (userId) {
        const supabase = createClient();
        await Promise.allSettled([
          supabase.auth.updateUser({
            data: {
              lichess_username: cleanLichess,
              chesscom_username: cleanChesscom,
              primary_platform: accountState.primaryPlatform,
            },
          }),
          supabase.from("profiles").upsert(
            {
              user_id: userId,
              display_name: displayName.trim() || null,
              lichess_handles: cleanLichess ? [cleanLichess] : [],
              chesscom_handles: cleanChesscom ? [cleanChesscom] : [],
            },
            { onConflict: "user_id" },
          ),
        ]);
      }

      if (cleanLichess) {
        const fresh = await runLiveLichessSync(cleanLichess, { force: true });
        setLastSyncedAt(fresh.synced_at);
        emitProfileUpdated();
        setNotice({
          tone: "ok",
          text: `Saved handles and synced @${fresh.username}.`,
        });
      } else {
        setNotice({
          tone: "ok",
          text: "Saved linked chess account preferences.",
        });
      }
    } catch (err) {
      setNotice({
        tone: "warn",
        text:
          err instanceof Error
            ? `Handles saved, but Lichess sync returned an error: ${err.message}`
            : "Handles saved, but live sync failed.",
      });
    } finally {
      setSyncingAccounts(false);
    }
  }

  function handleProviderChange(providerId: ByokProviderId) {
    const preset = BYOK_PROVIDER_PRESETS[providerId];
    setByok((prev) => ({
      ...prev,
      provider: providerId,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
    }));
  }

  function handleSaveByok(e: React.FormEvent) {
    e.preventDefault();
    saveByokSettings(byok);
    setNotice({
      tone: "ok",
      text: `Saved BYOK settings for ${BYOK_PROVIDER_PRESETS[byok.provider].label} locally in your browser.`,
    });
  }

  function handleClearByok() {
    clearByokSettings();
    const fresh = loadByokSettings();
    setByok(fresh);
    setNotice({
      tone: "info",
      text: "Cleared local BYOK API key and reset to defaults.",
    });
  }

  async function handleAddCoach(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = coachName.trim();
    const cleanEmail = coachEmail.trim();
    if (!cleanName || !cleanEmail) {
      setNotice({
        tone: "warn",
        text: "Enter both a coach name and email address.",
      });
      return;
    }
    const newCoach: CoachConsentRecord = {
      id: `coach-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      coachUserId: invitedCoachId,
      name: cleanName,
      email: cleanEmail.toLowerCase(),
      scope: coachScope,
      status: "approved",
      updatedAt: new Date().toISOString(),
    };
    const next: AccountSettingsState = {
      ...accountState,
      coaches: [
        newCoach,
        ...accountState.coaches.filter(
          (c) => c.email.trim().toLowerCase() !== cleanEmail.toLowerCase(),
        ),
      ],
    };
    setAccountState(next);
    saveAccountSettings(next);
    emitProfileUpdated();
    setCoachName("");
    setCoachEmail("");
    setInvitedCoachId(null);

    if (userId) {
      const res = await upsertPlayerCoachConsentInCloud({
        studentUserId: userId,
        studentDisplayName: displayName || email || "Player",
        coachUserId: newCoach.coachUserId,
        coachName: newCoach.name,
        coachEmail: newCoach.email,
        scope: newCoach.scope,
        status: "approved",
      });
      if (res.ok && res.record) {
        setAccountState((prev) => {
          const synced: AccountSettingsState = {
            ...prev,
            coaches: prev.coaches.map((c) =>
              c.email.trim().toLowerCase() === res.record!.email.trim().toLowerCase()
                ? res.record!
                : c,
            ),
          };
          saveAccountSettings(synced);
          return synced;
        });
      }
      setNotice({
        tone: res.ok ? "ok" : "warn",
        text: res.ok
          ? `Granted ${coachScope === "full" ? "Full" : "Games Only"} access to ${cleanName}.`
          : `Saved locally; cloud consent sync failed (${res.error ?? "retry later"}).`,
      });
    } else {
      setNotice({
        tone: "ok",
        text: `Granted ${coachScope === "full" ? "Full" : "Games Only"} access to ${cleanName} (saved locally).`,
      });
    }
  }

  async function handleUpdateCoachStatus(
    id: string,
    status: CoachConsentRecord["status"],
  ) {
    const target = accountState.coaches.find((c) => c.id === id);
    const next: AccountSettingsState = {
      ...accountState,
      coaches: accountState.coaches.map((c) =>
        c.id === id
          ? { ...c, status, updatedAt: new Date().toISOString() }
          : c,
      ),
    };
    setAccountState(next);
    saveAccountSettings(next);
    emitProfileUpdated();

    if (userId && target) {
      const res = await upsertPlayerCoachConsentInCloud({
        studentUserId: userId,
        studentDisplayName: displayName || email || "Player",
        coachUserId: target.coachUserId,
        coachName: target.name,
        coachEmail: target.email,
        scope: target.scope,
        status,
      });
      setNotice({
        tone: res.ok ? "ok" : "warn",
        text: res.ok
          ? status === "revoked"
            ? `Revoked access for ${target.name}.`
            : `Approved access for ${target.name}.`
          : `Updated locally; cloud sync failed (${res.error ?? "retry later"}).`,
      });
    }
  }

  async function handleRemoveCoach(id: string) {
    const target = accountState.coaches.find((c) => c.id === id);
    const next: AccountSettingsState = {
      ...accountState,
      coaches: accountState.coaches.filter((c) => c.id !== id),
    };
    setAccountState(next);
    saveAccountSettings(next);
    emitProfileUpdated();
    if (userId && target) {
      await deletePlayerCoachConsentInCloud(userId, target.email);
    }
  }

  const handleInviteCoach = useCallback(
    (invite: { name: string; email: string; coachId?: string }) => {
      if (invite.name) setCoachName(invite.name);
      if (invite.email) setCoachEmail(invite.email);
      if (invite.coachId) setInvitedCoachId(invite.coachId);
      setActiveTab("coach");
      setNotice({
        tone: "ok",
        text: `Invite received from ${invite.name || invite.email}. Review the access scope below and click Grant Access to approve.`,
      });
    },
    [],
  );

  const isCoachRole = accountState.role === "coach";
  const roleAwareTabs = useMemo(
    () =>
      SETTINGS_TABS.map((t) =>
        t.id === "coach" && isCoachRole
          ? {
              ...t,
              label: "Student Consent & Invites",
              shortLabel: "Invites",
              description: "Share consent link & view student access",
            }
          : t,
      ),
    [isCoachRole],
  );

  const coachInviteUrl = useMemo(() => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://vyuham.app";
    return buildCoachConsentInviteUrl({
      origin,
      coachName: displayName || "Coach",
      coachEmail: email || "",
      coachId: userId,
    });
  }, [displayName, email, userId]);

  const coachInviteMailto = useMemo(
    () =>
      buildCoachConsentMailtoUrl({
        studentEmail: inviteStudentEmail,
        coachName: displayName || "Your Coach",
        inviteUrl: coachInviteUrl,
      }),
    [coachInviteUrl, displayName, inviteStudentEmail],
  );

  const activeTabMeta = useMemo(
    () => roleAwareTabs.find((t) => t.id === activeTab) ?? roleAwareTabs[0],
    [activeTab, roleAwareTabs],
  );

  return (
    <AppShell
      section="dashboard"
      breadcrumb="Account & Settings"
      breadcrumbSegments={[
        { label: "Account & Settings", href: "/settings" },
        { label: activeTabMeta.label },
      ]}
    >
      <Suspense fallback={null}>
        <SettingsTabSync
          onTabChange={setActiveTab}
          onInviteCoach={handleInviteCoach}
        />
      </Suspense>

      <main className="mx-auto min-w-0 max-w-5xl space-y-5 overflow-x-clip px-4 py-6 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">
              Account &amp; Settings
            </h1>
            <p className="mt-1 text-sm text-[#94A3B8]">
              {isCoachRole
                ? "Manage your coach role, student consent link, linked handles, and BYOK keys."
                : "Manage your role, linked chess handles, BYOK agent keys, and coach access."}
            </p>
          </div>
          <span
            data-testid="settings-open-beta-badge"
            className="shrink-0 whitespace-nowrap rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FBBF24]"
          >
            Open Beta · Unlimited
          </span>
        </div>

        <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
          {/* Left Tab Navigation */}
          <nav
            aria-label="Settings sections"
            className="flex flex-row gap-1.5 overflow-x-auto rounded-2xl border border-[#334155] bg-[#1E293B] p-2 lg:flex-col lg:overflow-visible"
          >
            {roleAwareTabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`settings-tab-${t.id}`}
                  onClick={() => selectTab(t.id)}
                  className={`shrink-0 rounded-xl px-3 py-2 text-left transition-colors ${
                    active
                      ? "bg-[#F59E0B] text-[#0F172A]"
                      : "text-[#CBD5E1] hover:bg-[#334155]/70 hover:text-[#F8FAFC]"
                  }`}
                >
                  <span className="block whitespace-nowrap text-xs font-bold">
                    <span className="lg:hidden">{t.shortLabel}</span>
                    <span className="hidden lg:inline">{t.label}</span>
                  </span>
                  <span
                    className={`mt-0.5 hidden text-[10px] lg:block ${
                      active ? "text-[#0F172A]/80" : "text-[#94A3B8]"
                    }`}
                  >
                    {t.description}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Right Panel */}
          <section className="min-w-0 rounded-2xl border border-[#334155] bg-[#1E293B] p-5 shadow-2xs sm:p-6">
            {notice && (
              <div
                data-testid="settings-notice"
                className={`mb-4 rounded-xl border px-3.5 py-2 text-xs font-medium ${
                  notice.tone === "ok"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : notice.tone === "warn"
                      ? "border-amber-500/40 bg-amber-950/35 text-amber-200"
                      : "border-[#F59E0B]/35 bg-[#0F172A] text-[#CBD5E1]"
                }`}
              >
                {notice.text}
              </div>
            )}

            {activeTab === "account" && (
              <form
                onSubmit={handleSaveAccount}
                data-testid="settings-panel-account"
                className="space-y-4"
              >
                <div>
                  <h2 className="text-base font-bold text-[#F8FAFC]">
                    Account &amp; Role
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Choose how Vyuham tailors your training workspace without crowding the sign-in screen.
                  </p>
                </div>

                <div
                  data-testid="settings-open-beta-callout"
                  className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-emerald-100"
                >
                  <strong className="font-semibold text-emerald-300">Open Beta</strong> — All registered accounts include full, unlimited access to Stockfish 19, Maia (1100–2200), training labs, and any BYOK AI model with no subscription required.
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="settings-display-name"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Display Name
                    </label>
                    <input
                      id="settings-display-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your display name"
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-email"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Email
                    </label>
                    <input
                      id="settings-email"
                      type="email"
                      value={email}
                      readOnly
                      placeholder="Guest Demo (no email)"
                      className="w-full cursor-not-allowed rounded-xl border border-[#334155] bg-[#0F172A]/60 px-3 py-2 text-sm text-[#94A3B8] sm:text-xs"
                    />
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-semibold text-[#E2E8F0]">
                    Workspace Role
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {(
                      [
                        {
                          id: "player" as UserAccountRole,
                          title: "Player",
                          desc: "Opening gates, Mistake Queue, Threat Lab & OTB review.",
                        },
                        {
                          id: "coach" as UserAccountRole,
                          title: "Coach",
                          desc: "Prepare shared studies, review student queues & Blunder DNA.",
                        },
                      ] as const
                    ).map((opt) => {
                      const selected = accountState.role === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`settings-role-${opt.id}`}
                          aria-pressed={selected}
                          onClick={() =>
                            setAccountState((prev) => ({
                              ...prev,
                              role: opt.id,
                            }))
                          }
                          className={`rounded-xl border p-3.5 text-left transition-colors ${
                            selected
                              ? "border-[#F59E0B] bg-[#F59E0B]/12 text-[#F8FAFC]"
                              : "border-[#334155] bg-[#0F172A]/70 text-[#CBD5E1] hover:border-[#475569]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold">{opt.title}</span>
                            {selected && (
                              <span className="rounded-full bg-[#F59E0B] px-2 py-0.5 text-[10px] font-bold text-[#0F172A]">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] text-[#94A3B8]">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border border-[#334155] bg-[#0F172A]/70 p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#E2E8F0]">
                        Show Foundation (Gate 0)
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[#94A3B8]">
                        Gate 0 Socratic Track is shown automatically for players rated under 1200. Enable this toggle to show it in Learn &amp; Labs and primary navigation for 1200+ or Guest Mode.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={accountState.showGate0Foundation}
                      aria-label="Show Foundation (Gate 0)"
                      data-testid="settings-toggle-gate0"
                      onClick={() => {
                        const nextVal = !accountState.showGate0Foundation;
                        const nextState: AccountSettingsState = {
                          ...accountState,
                          showGate0Foundation: nextVal,
                        };
                        setAccountState(nextState);
                        saveAccountSettings(nextState);
                        emitProfileUpdated();
                        setNotice({
                          tone: "ok",
                          text: nextVal
                            ? "Gate 0 Socratic Track enabled in Learn & Labs and primary navigation."
                            : "Gate 0 Socratic Track hidden for 1200+ and Guest Mode.",
                        });
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                        accountState.showGate0Foundation
                          ? "border-[#F59E0B] bg-[#F59E0B]"
                          : "border-[#475569] bg-[#1E293B]"
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-[#0F172A] shadow transition-transform ${
                          accountState.showGate0Foundation
                            ? "translate-x-6"
                            : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="flex justify-end border-t border-[#334155]/70 pt-3">
                  <button
                    type="submit"
                    data-testid="settings-save-account-btn"
                    disabled={savingAccount}
                    className="min-h-[38px] rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706] disabled:opacity-60"
                  >
                    {savingAccount ? "Saving…" : "Save Profile"}
                  </button>
                </div>
              </form>
            )}

            {activeTab === "accounts" && (
              <form
                onSubmit={handleSaveAndSyncAccounts}
                data-testid="settings-panel-accounts"
                className="space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#F8FAFC]">
                      Linked Chess Accounts
                    </h2>
                    <p className="mt-0.5 text-xs text-[#94A3B8]">
                      Connect, switch, or re-sync your external chess handles and choose your default profile.
                    </p>
                  </div>
                  <a
                    href="/api/auth/lichess/start?next=/settings?tab=accounts"
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-3 py-1.5 text-xs font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                  >
                    Secure Lichess OAuth ↗
                  </a>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="settings-lichess-handle"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Lichess Handle
                    </label>
                    <input
                      id="settings-lichess-handle"
                      type="text"
                      value={lichessHandle}
                      onChange={(e) => setLichessHandle(e.target.value)}
                      placeholder="Lichess username"
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                    />
                    <p className="mt-1 text-[11px] text-[#94A3B8]">
                      {formatSyncTimestamp(lastSyncedAt)}
                    </p>
                  </div>
                  <div>
                    <label
                      htmlFor="settings-chesscom-handle"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Chess.com Handle (optional)
                    </label>
                    <input
                      id="settings-chesscom-handle"
                      type="text"
                      value={chesscomHandle}
                      onChange={(e) => setChesscomHandle(e.target.value)}
                      placeholder="Chess.com username"
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                    />
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-semibold text-[#E2E8F0]">
                    Primary Default Platform
                  </p>
                  <div className="inline-flex rounded-xl border border-[#334155] bg-[#0F172A] p-1">
                    {(["lichess", "chesscom"] as PrimaryChessPlatform[]).map(
                      (platform) => {
                        const selected = accountState.primaryPlatform === platform;
                        return (
                          <button
                            key={platform}
                            type="button"
                            onClick={() =>
                              setAccountState((prev) => ({
                                ...prev,
                                primaryPlatform: platform,
                              }))
                            }
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                              selected
                                ? "bg-[#F59E0B] text-[#0F172A]"
                                : "text-[#CBD5E1] hover:text-[#F8FAFC]"
                            }`}
                          >
                            {platform === "lichess" ? "Lichess" : "Chess.com"}
                          </button>
                        );
                      },
                    )}
                  </div>
                </div>

                <div className="flex justify-end border-t border-[#334155]/70 pt-3">
                  <button
                    type="submit"
                    disabled={syncingAccounts}
                    className="min-h-[38px] rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706] disabled:opacity-60"
                  >
                    {syncingAccounts ? "Syncing…" : "Save & Re-Sync"}
                  </button>
                </div>
              </form>
            )}

            {activeTab === "agent" && (
              <form
                onSubmit={handleSaveByok}
                data-testid="settings-panel-agent"
                className="space-y-4"
              >
                <div>
                  <h2 className="text-base font-bold text-[#F8FAFC]">
                    AI / Agent &amp; BYOK Settings
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Bring your own API key for Open Agentic Web coaching and Vision OCR scoresheet reading. Keys are stored only in this browser&apos;s localStorage.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="settings-byok-provider"
                    className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                  >
                    Provider Preset
                  </label>
                  <select
                    id="settings-byok-provider"
                    data-testid="settings-byok-provider"
                    value={byok.provider}
                    onChange={(e) =>
                      handleProviderChange(e.target.value as ByokProviderId)
                    }
                    className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-sm font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  >
                    {Object.values(BYOK_PROVIDER_PRESETS).map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    {BYOK_PROVIDER_PRESETS[byok.provider].keyHint}
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="settings-byok-baseurl"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Base URL
                    </label>
                    <input
                      id="settings-byok-baseurl"
                      type="url"
                      value={byok.baseUrl}
                      onChange={(e) =>
                        setByok((prev) => ({ ...prev, baseUrl: e.target.value }))
                      }
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-byok-model"
                      className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                    >
                      Model
                    </label>
                    <input
                      id="settings-byok-model"
                      type="text"
                      value={byok.model}
                      onChange={(e) =>
                        setByok((prev) => ({ ...prev, model: e.target.value }))
                      }
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="settings-byok-key"
                    className="mb-1 block text-xs font-semibold text-[#E2E8F0]"
                  >
                    API Key
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="settings-byok-key"
                      type={showApiKey ? "text" : "password"}
                      value={byok.apiKey}
                      onChange={(e) =>
                        setByok((prev) => ({ ...prev, apiKey: e.target.value }))
                      }
                      placeholder="Paste provider API key (kept local)"
                      className="min-w-0 flex-1 rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 font-mono text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((v) => !v)}
                      className="shrink-0 rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs font-semibold text-[#CBD5E1] hover:bg-[#334155]"
                    >
                      {showApiKey ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-[#334155] bg-[#0F172A]/70 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Open Agentic Web Manifests
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                    <a
                      href="/nsdeploy.json"
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 font-mono text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      nsdeploy.json ↗
                    </a>
                    <a
                      href="/agent-manifest.json"
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 font-mono text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      agent-manifest.json ↗
                    </a>
                    <a
                      href="/vyuham_coach.network.json"
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 font-mono text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      vyuham_coach.network.json ↗
                    </a>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#334155]/70 pt-3">
                  <button
                    type="button"
                    onClick={handleClearByok}
                    className="min-h-[38px] rounded-xl border border-[#334155] bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-[#CBD5E1] hover:border-rose-500/50 hover:text-rose-300"
                  >
                    Clear Key
                  </button>
                  <button
                    type="submit"
                    data-testid="settings-save-byok-btn"
                    className="min-h-[38px] rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                  >
                    Save Key
                  </button>
                </div>
              </form>
            )}

            {activeTab === "coach" && isCoachRole && (
              <div data-testid="settings-panel-coach-invites" className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-[#F8FAFC]">
                    Student Consent &amp; Invites
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Share your personal consent link with students. Players approve or revoke access from their own{" "}
                    <strong className="text-[#E2E8F0]">Settings → Coach Access &amp; Consent</strong> page.
                  </p>
                </div>

                <div className="space-y-3 rounded-xl border border-[#F59E0B]/35 bg-[#0F172A]/80 p-4">
                  <div className="space-y-1">
                    <label
                      htmlFor="coach-invite-url-readonly"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-[#FBBF24]"
                    >
                      Your Consent Invite Link
                    </label>
                    <input
                      id="coach-invite-url-readonly"
                      type="text"
                      readOnly
                      value={coachInviteUrl}
                      aria-label="Personal coach consent invite URL"
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full min-w-0 rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 font-mono text-[11px] text-[#F8FAFC]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="coach-invite-student-email"
                      className="block text-xs font-medium text-[#CBD5E1]"
                    >
                      Student email <span className="text-[#94A3B8]">(optional, for email button)</span>
                    </label>
                    <input
                      id="coach-invite-student-email"
                      type="email"
                      value={inviteStudentEmail}
                      onChange={(e) => setInviteStudentEmail(e.target.value)}
                      placeholder="student@example.com"
                      className="w-full min-w-0 rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="settings-copy-consent-link-btn"
                      onClick={() => {
                        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
                          void navigator.clipboard
                            .writeText(coachInviteUrl)
                            .then(() =>
                              setNotice({
                                tone: "ok",
                                text: "Consent invite link copied to clipboard.",
                              }),
                            )
                            .catch(() =>
                              setNotice({
                                tone: "info",
                                text: "Select and copy the consent link above to share.",
                              }),
                            );
                        } else {
                          setNotice({
                            tone: "info",
                            text: "Select and copy the consent link above to share.",
                          });
                        }
                      }}
                      className="min-h-[38px] rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                    >
                      Copy Consent Link
                    </button>
                    <a
                      href={coachInviteMailto}
                      data-testid="settings-send-consent-email-link"
                      className="inline-flex min-h-[38px] items-center rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      Send via Email
                    </a>
                    <Link
                      href="/coach?tab=roster"
                      className="inline-flex min-h-[38px] items-center rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      Open Coach Roster →
                    </Link>
                  </div>
                </div>

                <div className="rounded-xl border border-[#334155] bg-[#0F172A]/60 p-3.5 text-xs leading-relaxed text-[#CBD5E1]">
                  <p className="font-semibold text-[#F8FAFC]">How players grant access:</p>
                  <ol className="mt-1.5 list-inside list-decimal space-y-1 text-[#94A3B8]">
                    <li>Player opens your consent link and signs in to their Player account.</li>
                    <li>Your name, email, and ID are pre-filled under <strong className="text-[#E2E8F0]">Coach Access &amp; Consent</strong>.</li>
                    <li>They choose <strong className="text-[#E2E8F0]">Full</strong> or <strong className="text-[#E2E8F0]">Games Only</strong> and click <strong className="text-[#E2E8F0]">Grant Access</strong>.</li>
                    <li>Players can click <strong className="text-[#E2E8F0]">Revoke</strong> anytime to immediately hide their data.</li>
                  </ol>
                </div>
              </div>
            )}

            {activeTab === "coach" && !isCoachRole && (
              <div data-testid="settings-panel-coach" className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-[#F8FAFC]">
                    Coach Access &amp; Consent
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Control which coaches can view your games, Mistake Queue, and Blunder DNA.
                  </p>
                </div>

                <form
                  onSubmit={handleAddCoach}
                  className="grid min-w-0 grid-cols-1 gap-2.5 rounded-xl border border-[#334155] bg-[#0F172A]/75 p-3.5 sm:grid-cols-2"
                >
                  <input
                    type="text"
                    data-testid="settings-coach-name-input"
                    value={coachName}
                    onChange={(e) => setCoachName(e.target.value)}
                    placeholder="Coach name"
                    className="w-full min-w-0 rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <input
                    type="email"
                    data-testid="settings-coach-email-input"
                    value={coachEmail}
                    onChange={(e) => setCoachEmail(e.target.value)}
                    placeholder="coach@example.com"
                    className="w-full min-w-0 rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <select
                    value={coachScope}
                    onChange={(e) =>
                      setCoachScope(e.target.value as CoachAccessScope)
                    }
                    aria-label="Coach access scope"
                    className="w-full min-w-0 rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  >
                    <option value="full">Full (Games, Mistakes &amp; DNA)</option>
                    <option value="games_only">Games Only</option>
                  </select>
                  <button
                    type="submit"
                    data-testid="settings-add-coach-btn"
                    className="w-full min-w-0 rounded-xl bg-[#F59E0B] px-3 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                  >
                    Grant Access
                  </button>
                </form>

                {accountState.coaches.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/40 p-5 text-center text-xs text-[#94A3B8]">
                    No coaches linked yet. Add a coach above to share training insights.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {accountState.coaches.map((coach) => (
                      <div
                        key={coach.id}
                        data-testid="settings-coach-row"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-[#F8FAFC]">
                              {coach.name}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                coach.status === "approved"
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : coach.status === "revoked"
                                    ? "bg-rose-500/15 text-rose-300"
                                    : "bg-[#F59E0B]/15 text-[#FBBF24]"
                              }`}
                            >
                              {coach.status === "approved"
                                ? "Active"
                                : coach.status === "revoked"
                                  ? "Revoked"
                                  : "Pending"}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                            {coach.email} ·{" "}
                            {coach.scope === "full"
                              ? "Games, Mistakes & Blunder DNA"
                              : "Games Only"}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {coach.status === "approved" ? (
                            <button
                              type="button"
                              data-testid="settings-coach-revoke-btn"
                              onClick={() =>
                                handleUpdateCoachStatus(coach.id, "revoked")
                              }
                              className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-900/45"
                            >
                              Revoke
                            </button>
                          ) : (
                            <button
                              type="button"
                              data-testid="settings-coach-approve-btn"
                              onClick={() =>
                                handleUpdateCoachStatus(coach.id, "approved")
                              }
                              className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                            >
                              Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveCoach(coach.id)}
                            className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-rose-500/50 hover:text-rose-300"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "backup" && (
              <div
                data-testid="settings-panel-backup"
                className="space-y-4"
              >
                <div>
                  <h2 className="text-base font-bold text-[#F8FAFC]">
                    Portable Backup &amp; Account Reset
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Export or restore your full training history, share non-secret preferences, or reset account credentials without losing games, SM-2 intervals, or Motif Elo.
                  </p>
                </div>

                {/* 1. Training & Games Backup (JSON / PGN) */}
                <div className="space-y-3 rounded-xl border border-[#334155] bg-[#0F172A]/70 p-4">
                  <div>
                    <h3 className="text-sm font-bold text-[#F8FAFC]">
                      1. Training &amp; Games Backup (JSON / PGN)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                      Includes studies, OTB/bot sparring games, synced games, SM-2 opening progress, Motif Elo, solved metadata, Blunder DNA logs, and lab progress. API keys and auth tokens are never included.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="settings-export-training-json"
                      onClick={() => {
                        const content = exportPortableBackupJson();
                        const blob = new Blob([content], { type: "application/json" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `vyuham-training-backup-${new Date().toISOString().slice(0, 10)}.json`;
                        a.click();
                        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                        setNotice({
                          tone: "ok",
                          text: "Exported portable training backup (JSON, zero secrets).",
                        });
                      }}
                      className="rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                    >
                      Export Training JSON
                    </button>
                    <button
                      type="button"
                      data-testid="settings-export-games-pgn"
                      onClick={() => {
                        const pgn = exportPortableGamesPgn();
                        if (!pgn.trim()) {
                          setNotice({
                            tone: "info",
                            text: "No saved OTB, sparring, synced, or study games found to export yet.",
                          });
                          return;
                        }
                        const blob = new Blob([pgn], { type: "application/x-chess-pgn" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `vyuham-games-${new Date().toISOString().slice(0, 10)}.pgn`;
                        a.click();
                        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                        setNotice({
                          tone: "ok",
                          text: "Exported single-file PGN backup of your games and studies.",
                        });
                      }}
                      className="rounded-xl border border-[#475569] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      Export Games PGN
                    </button>
                    <label className="cursor-pointer rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]">
                      Restore Training JSON
                      <input
                        type="file"
                        accept="application/json,.json"
                        data-testid="settings-import-training-json"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          void file.text().then((raw) => {
                            const res = importPortableBackupJson(raw);
                            if (!res.ok) {
                              setNotice({
                                tone: "warn",
                                text: res.error ?? "Backup restore failed.",
                              });
                              return;
                            }
                            window.dispatchEvent(new CustomEvent(SYNC_EVENT));
                            window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
                            window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
                            emitProfileUpdated();
                            setNotice({
                              tone: "ok",
                              text: `Restored ${res.restoredKeys.length} training data entries cleanly.`,
                            });
                          });
                        }}
                      />
                    </label>
                  </div>
                </div>

                {/* 2. Public Settings Backup (Strictly Secret-Free) */}
                <div className="space-y-3 rounded-xl border border-[#334155] bg-[#0F172A]/70 p-4">
                  <div>
                    <h3 className="text-sm font-bold text-[#F8FAFC]">
                      2. Public Settings Backup (No Tokens / API Keys)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                      Separate portable file containing only theme, role, Gate 0 visibility, configured openings, and OTB config. BYOK API keys, OAuth tokens, and Supabase credentials are strictly stripped.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="settings-export-public-settings"
                      onClick={() => {
                        const content = exportPublicSettingsJson();
                        const blob = new Blob([content], { type: "application/json" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `vyuham-public-settings-${new Date().toISOString().slice(0, 10)}.json`;
                        a.click();
                        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                        setNotice({
                          tone: "ok",
                          text: "Exported public settings JSON (tokens & API keys strictly excluded).",
                        });
                      }}
                      className="rounded-xl border border-[#475569] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      Export Public Settings
                    </button>
                    <label className="cursor-pointer rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]">
                      Restore Public Settings
                      <input
                        type="file"
                        accept="application/json,.json"
                        data-testid="settings-import-public-settings"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          void file.text().then((raw) => {
                            const res = importPublicSettingsJson(raw);
                            if (!res.ok) {
                              setNotice({
                                tone: "warn",
                                text: res.error ?? "Settings import failed.",
                              });
                              return;
                            }
                            setAccountState(loadAccountSettings());
                            emitProfileUpdated();
                            setNotice({
                              tone: "ok",
                              text: `Applied ${res.restoredKeys.length} public setting entries safely.`,
                            });
                          });
                        }}
                      />
                    </label>
                  </div>
                </div>

                {/* 3. Clear Account Data (Preserves Training History) */}
                <div className="space-y-3 rounded-xl border border-rose-500/35 bg-rose-950/20 p-4">
                  <div>
                    <h3 className="text-sm font-bold text-rose-200">
                      3. Clear Account Data (Keep Training History)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-rose-100/80">
                      Removes local profile identity, coach consent preferences, BYOK API keys, and sync status tokens while preserving your games, studies, SM-2 intervals, and Motif Elo.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!confirmClearAccount ? (
                      <button
                        type="button"
                        data-testid="settings-clear-account-btn"
                        onClick={() => setConfirmClearAccount(true)}
                        className="rounded-xl border border-rose-500/50 bg-rose-500/15 px-3.5 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/25"
                      >
                        Clear Account Data
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          data-testid="settings-clear-account-confirm-btn"
                          onClick={() => {
                            const res = clearAccountDataPreservingTraining();
                            setConfirmClearAccount(false);
                            setEmail("");
                            setDisplayName("");
                            setLichessHandle("");
                            setChesscomHandle("");
                            setAccountState(getDefaultAccountSettings());
                            setByok(loadByokSettings());
                            emitProfileUpdated();
                            setNotice({
                              tone: "ok",
                              text: `Cleared ${res.clearedKeys.length} account/key entries and preserved ${res.preservedTrainingCount} training history entries.`,
                            });
                          }}
                          className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500"
                        >
                          Confirm Reset (Keep Training)
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearAccount(false)}
                          className="rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs font-semibold text-[#CBD5E1]"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
    </AppShell>
  );
}
