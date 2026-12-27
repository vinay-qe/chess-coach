"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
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
import { createClient } from "@/lib/supabase/client";
import {
  loadCachedLichessSync,
  runLiveLichessSync,
} from "@/lib/training/hub";

type SettingsTabId = "account" | "accounts" | "billing" | "agent" | "coach";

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
    id: "billing",
    label: "Subscription & Billing",
    shortLabel: "Billing",
    description: "Plan tier, seats & Stripe portal",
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
];

const SHELL_PROFILE_KEY = "vyuham.shellProfile.v1";

function parseTabParam(raw: string | null): SettingsTabId {
  if (
    raw === "accounts" ||
    raw === "billing" ||
    raw === "agent" ||
    raw === "coach"
  ) {
    return raw;
  }
  return "account";
}

function SettingsTabSync({
  onTabChange,
}: {
  onTabChange: (tab: SettingsTabId) => void;
}) {
  const sp = useSearchParams();
  const tab = parseTabParam(sp.get("tab"));
  useEffect(() => {
    onTabChange(tab);
  }, [onTabChange, tab]);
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
  const [coachScope, setCoachScope] = useState<CoachAccessScope>("full");

  // Notices & busy flags
  const [savingAccount, setSavingAccount] = useState(false);
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "info" | "warn";
    text: string;
  } | null>(null);
  const [billingNotice, setBillingNotice] = useState(false);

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
      } catch {
        // Offline or unconfigured Supabase — keep local values
      }
    })();

    return () => {
      active = false;
    };
  }, [isClient]);

  const selectTab = useCallback((tab: SettingsTabId) => {
    setActiveTab(tab);
    setNotice(null);
    setBillingNotice(false);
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

  function handleAddCoach(e: React.FormEvent) {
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
      name: cleanName,
      email: cleanEmail,
      scope: coachScope,
      status: "approved",
      updatedAt: new Date().toISOString(),
    };
    const next: AccountSettingsState = {
      ...accountState,
      coaches: [newCoach, ...accountState.coaches],
    };
    setAccountState(next);
    saveAccountSettings(next);
    setCoachName("");
    setCoachEmail("");
    setNotice({
      tone: "ok",
      text: `Granted ${coachScope === "full" ? "Full" : "Games Only"} access to ${cleanName}.`,
    });
  }

  function handleUpdateCoachStatus(
    id: string,
    status: CoachConsentRecord["status"],
  ) {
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
  }

  function handleRemoveCoach(id: string) {
    const next: AccountSettingsState = {
      ...accountState,
      coaches: accountState.coaches.filter((c) => c.id !== id),
    };
    setAccountState(next);
    saveAccountSettings(next);
  }

  const activeTabMeta = useMemo(
    () => SETTINGS_TABS.find((t) => t.id === activeTab) ?? SETTINGS_TABS[0],
    [activeTab],
  );

  const planSummary = useMemo(() => {
    if (accountState.planTier === "free") {
      return { label: "Free", desc: "Core drills, manual PGN import & local Stockfish analysis." };
    }
    if (accountState.planTier === "coach") {
      return { label: "Coach", desc: "Multi-student oversight, shared studies & Blunder DNA review." };
    }
    return { label: "Pro Tier", desc: "Full Mistake Queue, SM-2 Opening Gates, Threat Lab & Offline Sync." };
  }, [accountState.planTier]);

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
        <SettingsTabSync onTabChange={setActiveTab} />
      </Suspense>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">
              Account &amp; Settings
            </h1>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Manage your role, linked chess handles, subscription, BYOK agent keys, and coach access.
            </p>
          </div>
          <span className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FBBF24]">
            {planSummary.label}
          </span>
        </div>

        <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
          {/* Left Tab Navigation */}
          <nav
            aria-label="Settings sections"
            className="flex flex-row gap-1.5 overflow-x-auto rounded-2xl border border-[#334155] bg-[#1E293B] p-2 lg:flex-col lg:overflow-visible"
          >
            {SETTINGS_TABS.map((t) => {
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

            {activeTab === "billing" && (
              <div data-testid="settings-panel-billing" className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-[#F8FAFC]">
                    Subscription &amp; Billing
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Review your current access tier and seat allocation.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#F59E0B]/35 bg-[#0F172A]/80 p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                      Current Plan
                    </p>
                    <p className="mt-1 text-lg font-bold text-[#FBBF24]">
                      {planSummary.label}
                    </p>
                    <p className="mt-1 text-xs text-[#CBD5E1]">
                      {planSummary.desc}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                      Active Seats
                    </p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-[#F8FAFC]">
                      {accountState.seatCount}
                    </p>
                    <p className="mt-1 text-xs text-[#94A3B8]">
                      Individual beta workspace included at no charge during preview.
                    </p>
                  </div>
                </div>

                {billingNotice && (
                  <p className="rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3.5 py-2 text-xs text-[#FDE68A]">
                    Stripe Customer Portal will activate once paid billing launches after the beta preview. Your current plan remains active with zero interruption.
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#334155]/70 pt-3">
                  <span className="text-[11px] text-[#94A3B8]">
                    Supported tiers: Free · Pro Tier · Coach
                  </span>
                  <button
                    type="button"
                    onClick={() => setBillingNotice(true)}
                    className="min-h-[38px] rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-4 py-2 text-xs font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                  >
                    Manage Billing / Stripe Portal
                  </button>
                </div>
              </div>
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

            {activeTab === "coach" && (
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
                  className="grid gap-2.5 rounded-xl border border-[#334155] bg-[#0F172A]/75 p-3.5 sm:grid-cols-4"
                >
                  <input
                    type="text"
                    data-testid="settings-coach-name-input"
                    value={coachName}
                    onChange={(e) => setCoachName(e.target.value)}
                    placeholder="Coach name"
                    className="rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <input
                    type="email"
                    data-testid="settings-coach-email-input"
                    value={coachEmail}
                    onChange={(e) => setCoachEmail(e.target.value)}
                    placeholder="coach@example.com"
                    className="rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <select
                    value={coachScope}
                    onChange={(e) =>
                      setCoachScope(e.target.value as CoachAccessScope)
                    }
                    aria-label="Coach access scope"
                    className="rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  >
                    <option value="full">Full (Games, Mistakes &amp; DNA)</option>
                    <option value="games_only">Games Only</option>
                  </select>
                  <button
                    type="submit"
                    data-testid="settings-add-coach-btn"
                    className="rounded-xl bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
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
                              {coach.status}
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
          </section>
        </div>
      </main>
    </AppShell>
  );
}
