"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import { useIsClient } from "@/lib/clientHydration";
import { ImportScanModal } from "@/components/modals/ImportScanModal";
import { CommandSearchModal } from "@/components/shell/CommandSearchModal";
import { DesktopNavMenu } from "@/components/shell/DesktopNavMenu";
import { AgentDrawer } from "@/components/aow/AgentDrawer";
import { mountVyuhamSiteActionsBridge } from "@/lib/aow/siteActionsBridge";
import { CrownedKingEmblem } from "@/components/brand/CrownedKing";
import { InstallPwaBanner } from "@/components/ui/InstallPwaBanner";
import {
  COACH_NAV,
  VYUHAM_NAV,
  type BreadcrumbSegment,
  type NavSection,
  type NavSubItem,
} from "@/lib/navigation/navConfig";
import {
  MISTAKES_EVENT,
  SYNC_EVENT,
  clearCachedLichessSync,
  clearUserSessionLocalCache,
  getLichessCooldownRemainingSec,
  getLastActiveUserId,
  getMistakeQueue,
  loadCachedLichessSync,
  loadOtbConfig,
  restoreUserLocalState,
  runLiveLichessSync,
  saveSyncHealth,
  setStudioHandoff,
  switchActiveSessionUser,
  type LichessSyncPayload,
} from "@/lib/training/hub";
import { partitionMistakeQueue } from "@/lib/training/mistakeQueueGating";
import {
  disableGuestDemoCookie,
  enableGuestDemoCookie,
  isGuestDemoCookieEnabled,
} from "@/lib/aow/byokStorage";
import {
  getLockedFeatureLabel,
  isGuestAllowedHref,
} from "@/lib/auth/guestAccess";
import {
  persistPlayerTrainingTelemetryToCloud,
  replayPendingCloudMutations,
  resetCloudSyncCooldown,
  syncUserCloudState,
} from "@/lib/training/cloudSync";
import {
  PROFILE_UPDATED_EVENT,
  emitProfileUpdated,
  loadAccountSettings,
  loadActiveViewMode,
  saveAccountSettings,
  saveActiveViewMode,
  type UserAccountRole,
} from "@/lib/settings/accountSettings";
import {
  resolvePlayerEstimatedRating,
  shouldShowGate0Track,
} from "@/lib/training/learnGating";
import { clearAllOfflineDbStores, deleteOtbPhotoBlob } from "@/lib/storage/offlineDb";
import {
  SYNC_QUEUE_EVENT,
  getSyncQueueSummary,
  listPendingOfflineMutations,
  removeOfflineMutation,
  type QueuedMutation,
  type SyncStateKind,
} from "@/lib/storage/offlineSync";

export type { NavSection };

export type BackendConnectionState =
  | { kind: "loading" }
  | { kind: "offline" }
  | { kind: "ok"; id: string; email: string | null }
  | { kind: "error"; message: string };

interface AppShellProps {
  section: NavSection;
  breadcrumb: string;
  subBreadcrumb?: string;
  /** Optional multi-segment breadcrumb derived from VYUHAM_NAV / COACH_NAV + query params. */
  breadcrumbSegments?: BreadcrumbSegment[];
  /** Explicit shell role mode; defaults from pathname (/coach) or persisted accountSettings.role. */
  mode?: UserAccountRole;
  /** Unified Coach context bar rendered inside the top header bar (student selector, toggle, metrics, export). */
  coachContextBar?: ReactNode;
  /** "dark" renders the Wireframe Executive Slate canvas; "alabaster" preserves legacy light pages awaiting Phase 2. */
  surface?: "dark" | "alabaster";
  children: ReactNode;
}

const SHELL_PROFILE_KEY = "vyuham.shellProfile.v1";

interface CachedShellProfile {
  userId?: string | null;
  displayName: string;
  email: string | null;
  lichessHandle: string;
}

function loadCachedShellProfile(): CachedShellProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SHELL_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedShellProfile>;
    return {
      userId: typeof parsed.userId === "string" ? parsed.userId : null,
      displayName: typeof parsed.displayName === "string" ? parsed.displayName : "",
      email: typeof parsed.email === "string" ? parsed.email : null,
      lichessHandle:
        typeof parsed.lichessHandle === "string" ? parsed.lichessHandle : "",
    };
  } catch {
    return null;
  }
}

function saveCachedShellProfile(profile: CachedShellProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SHELL_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage quota failures
  }
}

function clearCachedShellProfile(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SHELL_PROFILE_KEY);
  } catch {
    // ignore
  }
}

function formatShortSyncAge(iso?: string): string {
  if (!iso) return "not synced";
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000),
  );
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function formatSyncTooltip(iso?: string, handle?: string): string {
  const acct = handle ? `Lichess (@${handle})` : "Lichess";
  if (!iso) return `${acct} · Not synced yet · Offline Ready — Click to manage linked accounts`;
  return `${acct} · Last synced ${formatShortSyncAge(iso)} · Offline Ready — Click to manage linked accounts`;
}

const SHELL_CACHE_TTL_MS = 60_000;
let cachedBackendState: BackendConnectionState | null = null;
let cachedBackendCheckedAt = 0;
let cachedProfileCheckedAt = 0;
let cachedUserId: string | null = null;
let cachedChesscomHandle = "";

export function AppShell({
  section,
  breadcrumb,
  subBreadcrumb,
  breadcrumbSegments,
  mode,
  coachContextBar,
  surface = "dark",
  children,
}: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const isClient = useIsClient();
  const [roleOverride, setRoleOverride] = useState<UserAccountRole | undefined>(undefined);
  const [activeViewModeOverride, setActiveViewModeOverride] = useState<UserAccountRole | null | undefined>(undefined);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [navPendingPath, setNavPendingPath] = useState<string | null>(null);
  const navPending = navPendingPath !== null && navPendingPath !== pathname;

  useEffect(() => {
    if (!navPendingPath) return;
    const timer = window.setTimeout(() => setNavPendingPath(null), 6000);
    return () => window.clearTimeout(timer);
  }, [navPendingPath]);

  const [expandedMobileGroups, setExpandedMobileGroups] = useState<Partial<Record<NavSection, boolean>>>(
    () => ({ [section]: true }),
  );
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [localTick, setLocalTick] = useState(0);

  const [userIdOverride, setUserIdOverride] = useState<string | null | undefined>(undefined);
  const [displayNameOverride, setDisplayNameOverride] = useState<string | undefined>(undefined);
  const [emailOverride, setEmailOverride] = useState<string | null | undefined>(undefined);
  const [profileLoadedOverride, setProfileLoadedOverride] = useState<boolean | undefined>(undefined);
  const [handleOverride, setHandleOverride] = useState<string | undefined>(undefined);
  const [handleEditorOpen, setHandleEditorOpen] = useState(false);
  const [handleDraft, setHandleDraft] = useState("");
  const [chesscomDraft, setChesscomDraft] = useState("");

  const [isOnlineOverride, setIsOnlineOverride] = useState<boolean | undefined>(undefined);
  const [backendStateOverride, setBackendStateOverride] = useState<BackendConnectionState | undefined>(undefined);
  const [syncDataOverride, setSyncDataOverride] = useState<LichessSyncPayload | null | undefined>(undefined);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [offlineQueueModalOpen, setOfflineQueueModalOpen] = useState(false);
  const [queueSyncBusy, setQueueSyncBusy] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [agentDrawerOpen, setAgentDrawerOpen] = useState(false);
  const [guestGateFeature, setGuestGateFeature] = useState<string | null>(null);

  const initialLocal = useMemo(() => {
    void localTick;
    if (!isClient) {
      return {
        hasCachedProfile: false,
        displayName: "",
        email: null as string | null,
        lichessHandle: "",
        syncData: null as LichessSyncPayload | null,
        mistakeCount: 0,
        queueSummary: { pendingCount: 0, state: "committed" as SyncStateKind },
        pendingQueueItems: [] as QueuedMutation[],
        backendState: null as BackendConnectionState | null,
        userId: null as string | null,
        isOnline: true,
      };
    }
    const queueSummary = getSyncQueueSummary();
    const pendingQueueItems = listPendingOfflineMutations();
    if (
      isGuestDemoCookieEnabled() ||
      new URLSearchParams(window.location.search).get("demo") === "1"
    ) {
      return {
        hasCachedProfile: false,
        displayName: "Guest",
        email: null as string | null,
        lichessHandle: "",
        syncData: null as LichessSyncPayload | null,
        mistakeCount: 0,
        queueSummary,
        pendingQueueItems,
        backendState: cachedBackendState,
        userId: null as string | null,
        isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
      };
    }
    const cachedProfile = loadCachedShellProfile();
    const cachedSync = loadCachedLichessSync();
    return {
      hasCachedProfile: Boolean(cachedProfile),
      displayName: cachedProfile?.displayName ?? "",
      email: cachedProfile?.email ?? null,
      lichessHandle: cachedProfile?.lichessHandle || cachedSync?.username || "",
      syncData: cachedSync,
      mistakeCount: partitionMistakeQueue(getMistakeQueue({ onlyMine: true, impactGatedOnly: true })).dueItems.length,
      queueSummary,
      pendingQueueItems,
      backendState: cachedBackendState,
      userId: cachedUserId,
      isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
    };
  }, [isClient, localTick]);

  const userId = userIdOverride !== undefined ? userIdOverride : initialLocal.userId;
  const isGuestMode =
    isClient &&
    !userId &&
    (isGuestDemoCookieEnabled() ||
      (typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).get("demo") === "1"));

  useEffect(() => {
    if (!isGuestMode || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const lockedKey = url.searchParams.get("locked");
    if (!lockedKey) return;
    url.searchParams.delete("locked");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    const label = getLockedFeatureLabel(lockedKey);
    const timer = window.setTimeout(() => setGuestGateFeature(label), 0);
    return () => window.clearTimeout(timer);
  }, [isGuestMode, pathname]);

  const handleMobileNavClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>, href: string, label?: string) => {
      setMobileDrawerOpen(false);
      if (isGuestMode && !isGuestAllowedHref(href)) {
        e.preventDefault();
        setGuestGateFeature(label || getLockedFeatureLabel(href));
        return;
      }
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const targetPath = href.split("?")[0] || "/";
      if (targetPath === pathname) {
        e.preventDefault();
        window.history.pushState(null, "", href);
        return;
      }
      setNavPendingPath(targetPath);
    },
    [isGuestMode, pathname],
  );
  const displayName =
    displayNameOverride !== undefined ? displayNameOverride : initialLocal.displayName;
  const email = emailOverride !== undefined ? emailOverride : initialLocal.email;
  const lichessHandle =
    handleOverride !== undefined ? handleOverride : initialLocal.lichessHandle;
  const syncData =
    syncDataOverride !== undefined ? syncDataOverride : initialLocal.syncData;
  const mistakeCount = initialLocal.mistakeCount;
  const queueSummary = initialLocal.queueSummary;
  const pendingQueueItems = initialLocal.pendingQueueItems;
  const isOnline = isOnlineOverride !== undefined ? isOnlineOverride : initialLocal.isOnline;
  const profileLoaded =
    profileLoadedOverride !== undefined
      ? profileLoadedOverride
      : isClient && (initialLocal.hasCachedProfile || Boolean(initialLocal.syncData));
  const backendState: BackendConnectionState =
    backendStateOverride ??
    initialLocal.backendState ??
    (!isOnline ? { kind: "offline" } : { kind: "loading" });

  useEffect(() => {
    mountVyuhamSiteActionsBridge({
      onNavigate: (href) => router.push(href),
    });
  }, [router]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdkOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!profileMenuRef.current?.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [profileMenuOpen]);

  const refreshMistakeBadge = useCallback(() => {
    setLocalTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      const onlineNow =
        typeof navigator !== "undefined" ? navigator.onLine : true;
      if (!onlineNow) {
        if (active) {
          setIsOnlineOverride(false);
          setProfileLoadedOverride(true);
          setBackendStateOverride({ kind: "offline" });
        }
        return;
      }

      const needsMeCheck =
        !cachedBackendState ||
        cachedBackendState.kind !== "ok" ||
        Date.now() - cachedBackendCheckedAt > SHELL_CACHE_TTL_MS;

      if (needsMeCheck) {
        apiFetch<{ id: string; email: string | null }>("/me")
          .then((me) => {
            const next: BackendConnectionState = { kind: "ok", ...me };
            cachedBackendState = next;
            cachedBackendCheckedAt = Date.now();
            if (active) setBackendStateOverride(next);
          })
          .catch((e: Error) => {
            const next: BackendConnectionState =
              typeof navigator !== "undefined" && !navigator.onLine
                ? { kind: "offline" }
                : { kind: "error", message: e.message };
            cachedBackendState = next;
            cachedBackendCheckedAt = Date.now();
            if (active) setBackendStateOverride(next);
          });
      }

      const explicitDemoParam =
        new URLSearchParams(window.location.search).get("demo") === "1";
      if (explicitDemoParam) {
        enableGuestDemoCookie();
        cachedUserId = null;
        cachedChesscomHandle = "";
        cachedProfileCheckedAt = 0;
        clearCachedShellProfile();
        clearCachedLichessSync();
        if (active) {
          setDisplayNameOverride("Guest");
          setHandleOverride("");
          setSyncDataOverride(null);
          setEmailOverride(null);
          setUserIdOverride(null);
          setProfileLoadedOverride(true);
        }
        return;
      }

      const cachedProfile = loadCachedShellProfile();
      const cached = loadCachedLichessSync();
      const needsProfileCheck =
        isGuestDemoCookieEnabled() ||
        !cachedProfileCheckedAt ||
        Date.now() - cachedProfileCheckedAt > SHELL_CACHE_TTL_MS ||
        !cachedProfile ||
        !cachedProfile.userId ||
        cachedProfile.userId !== cachedUserId ||
        cachedProfile.userId !== getLastActiveUserId();

      if (!needsProfileCheck && cachedProfile) {
        if (cached && cachedProfile.lichessHandle) {
          const stale =
            cached.username.toLowerCase() !== cachedProfile.lichessHandle.toLowerCase() ||
            Date.now() - new Date(cached.synced_at).getTime() > 15 * 60 * 1000;
          if (!stale) return;
        } else {
          return;
        }
      }

      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!active) return;
        if (!user) {
          if (isGuestDemoCookieEnabled()) {
            cachedUserId = null;
            cachedChesscomHandle = "";
            clearCachedShellProfile();
            clearCachedLichessSync();
            setDisplayNameOverride("Guest");
            setHandleOverride("");
            setSyncDataOverride(null);
          }
          cachedProfileCheckedAt = Date.now();
          setProfileLoadedOverride(true);
          return;
        }
        disableGuestDemoCookie();

        const { switched } = await switchActiveSessionUser(user.id);
        if (!active) return;
        if (switched) {
          cachedChesscomHandle = "";
          resetCloudSyncCooldown();
          clearCachedShellProfile();
          setSyncDataOverride(null);
          setHandleOverride("");
          setDisplayNameOverride("");
        }
        cachedUserId = user.id;
        const restored = restoreUserLocalState(user.id);
        if (restored.restoredKeys.length > 0 && active) {
          refreshMistakeBadge();
          const restoredSync = loadCachedLichessSync();
          if (restoredSync) setSyncDataOverride(restoredSync);
        }
        setUserIdOverride(user.id);
        setEmailOverride(user.email ?? null);
        const md = user.user_metadata ?? {};
        const metadataRole: UserAccountRole =
          md.account_role === "coach" ? "coach" : "player";
        let resolvedName =
          (typeof md.display_name === "string" && md.display_name.trim()) ||
          (user.email ? user.email.split("@")[0] : "");
        let resolvedHandle =
          typeof md.lichess_username === "string"
            ? md.lichess_username.trim()
            : "";
        let resolvedChesscom =
          typeof md.chesscom_username === "string"
            ? md.chesscom_username.trim()
            : "";

        // Also check public.profiles if the table exists (including authoritative account_role)
        let profileRow: {
          display_name?: string | null;
          lichess_handles?: string[] | null;
          chesscom_handles?: string[] | null;
          account_role?: string | null;
        } | null = null;
        const primaryProfile = await supabase
          .from("profiles")
          .select("display_name, lichess_handles, chesscom_handles, account_role")
          .eq("user_id", user.id)
          .maybeSingle();
        if (!primaryProfile.error) {
          profileRow = primaryProfile.data;
        } else {
          const fallbackProfile = await supabase
            .from("profiles")
            .select("display_name, lichess_handles, chesscom_handles")
            .eq("user_id", user.id)
            .maybeSingle();
          profileRow = fallbackProfile.data;
        }

        if (!active) return;

        if (profileRow?.display_name) resolvedName = profileRow.display_name;
        if (Array.isArray(profileRow?.lichess_handles) && profileRow.lichess_handles[0]) {
          resolvedHandle = profileRow.lichess_handles[0];
        }
        if (Array.isArray(profileRow?.chesscom_handles) && profileRow.chesscom_handles[0]) {
          resolvedChesscom = profileRow.chesscom_handles[0];
        }

        const authoritativeRole: UserAccountRole =
          profileRow?.account_role === "coach" || profileRow?.account_role === "player"
            ? profileRow.account_role
            : metadataRole === "coach"
              ? "coach"
              : "player";
        const currentSettings = loadAccountSettings();
        if (currentSettings.role !== authoritativeRole) {
          saveAccountSettings({ ...currentSettings, role: authoritativeRole });
        }
        if (authoritativeRole !== "coach") {
          saveActiveViewMode(null);
          setActiveViewModeOverride(null);
        }
        setRoleOverride(authoritativeRole);

        cachedChesscomHandle = resolvedChesscom;
        cachedProfileCheckedAt = Date.now();
        setDisplayNameOverride(resolvedName);
        setHandleOverride(resolvedHandle);
        setHandleDraft(resolvedHandle);
        setChesscomDraft(resolvedChesscom);
        setProfileLoadedOverride(true);
        saveCachedShellProfile({
          userId: user.id,
          displayName: resolvedName,
          email: user.email ?? null,
          lichessHandle: resolvedHandle,
        });

        // Hydrate OTB (CFC/FIDE) ratings & Studies from Supabase on new devices
        void syncUserCloudState(user).then((res) => {
          if (active && (res.otbHydrated || res.studiesHydrated)) {
            refreshMistakeBadge();
          }
        });

        const latestCachedSync = loadCachedLichessSync();
        if (
          latestCachedSync &&
          resolvedHandle &&
          latestCachedSync.username.toLowerCase() === resolvedHandle.toLowerCase()
        ) {
          setSyncDataOverride(latestCachedSync);
        } else {
          if (latestCachedSync) {
            clearCachedLichessSync();
          }
          setSyncDataOverride(null);
        }

        if (resolvedHandle) {
          const stale =
            !latestCachedSync ||
            latestCachedSync.username.toLowerCase() !== resolvedHandle.toLowerCase() ||
            Date.now() - new Date(latestCachedSync.synced_at).getTime() > 15 * 60 * 1000;
          if (stale && getLichessCooldownRemainingSec() === 0) {
            setSyncing(true);
            try {
              const fresh = await runLiveLichessSync(resolvedHandle);
              void persistPlayerTrainingTelemetryToCloud(user, {
                isCoach: authoritativeRole === "coach",
              });
              if (active) {
                setSyncDataOverride(fresh);
                setSyncError(null);
                refreshMistakeBadge();
              }
            } catch (err) {
              if (active) {
                const msg = err instanceof Error ? err.message : "Sync failed";
                setSyncError(msg);
                saveSyncHealth({
                  status: "error",
                  message: msg,
                  updatedAt: new Date().toISOString(),
                  lastSyncedAt: cached?.synced_at ?? null,
                });
              }
            } finally {
              if (active) setSyncing(false);
            }
          }
        }
      } catch {
        if (active) setProfileLoadedOverride(true);
      }
    }

    void bootstrap();

    function onSyncEvent(e: Event) {
      const detail = (e as CustomEvent<LichessSyncPayload>).detail;
      if (detail) setSyncDataOverride(detail);
      setLocalTick((t) => t + 1);
    }
    function onMistakesEvent() {
      refreshMistakeBadge();
    }
    function onQueueEvent() {
      setLocalTick((t) => t + 1);
    }
    function onOnline() {
      setIsOnlineOverride(true);
      setSyncError(null);
      setLocalTick((t) => t + 1);
      void replayPendingCloudMutations(cachedUserId ?? undefined).then(() => {
        if (active) setLocalTick((t) => t + 1);
      });
      apiFetch<{ id: string; email: string | null }>("/me")
        .then((me) => {
          const next: BackendConnectionState = { kind: "ok", ...me };
          cachedBackendState = next;
          cachedBackendCheckedAt = Date.now();
          if (active) setBackendStateOverride(next);
        })
        .catch(() => {});
    }
    function onOffline() {
      setIsOnlineOverride(false);
      setBackendStateOverride({ kind: "offline" });
      setSyncError(null);
      saveSyncHealth({
        status: "offline",
        updatedAt: new Date().toISOString(),
      });
      setLocalTick((t) => t + 1);
    }

    function onProfileUpdated() {
      const updated = loadCachedShellProfile();
      if (updated) {
        setDisplayNameOverride(updated.displayName);
        setHandleOverride(updated.lichessHandle);
      }
      setRoleOverride(loadAccountSettings().role);
      setActiveViewModeOverride(loadActiveViewMode());
      const latestSync = loadCachedLichessSync();
      if (latestSync) setSyncDataOverride(latestSync);
      setLocalTick((t) => t + 1);
    }

    window.addEventListener(SYNC_EVENT, onSyncEvent);
    window.addEventListener(MISTAKES_EVENT, onMistakesEvent);
    window.addEventListener(SYNC_QUEUE_EVENT, onQueueEvent);
    window.addEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.removeEventListener(SYNC_EVENT, onSyncEvent);
      window.removeEventListener(MISTAKES_EVENT, onMistakesEvent);
      window.removeEventListener(SYNC_QUEUE_EVENT, onQueueEvent);
      window.removeEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [refreshMistakeBadge]);

  async function saveHandleAndSync(e: React.FormEvent) {
    e.preventDefault();
    const clean = handleDraft.trim();
    const cleanChesscom = chesscomDraft.trim();
    setSyncError(null);

    const supabase = createClient();
    await supabase.auth.updateUser({
      data: { lichess_username: clean, chesscom_username: cleanChesscom },
    });
    if (userId) {
      await supabase.from("profiles").upsert({
        user_id: userId,
        display_name: displayName || null,
        lichess_handles: clean ? [clean] : [],
        chesscom_handles: cleanChesscom ? [cleanChesscom] : [],
      });
    }

    cachedChesscomHandle = cleanChesscom;
    saveCachedShellProfile({
      displayName,
      email,
      lichessHandle: clean,
    });
    setHandleOverride(clean);
    setHandleEditorOpen(false);

    if (!clean) {
      clearCachedLichessSync();
      setSyncDataOverride(null);
      return;
    }

    setSyncing(true);
    try {
      const fresh = await runLiveLichessSync(clean);
      setSyncDataOverride(fresh);
      refreshMistakeBadge();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not sync Lichess handle";
      setSyncError(msg);
      saveSyncHealth({
        status: "error",
        message: msg,
        updatedAt: new Date().toISOString(),
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleManualSync() {
    if (!isOnline) return;
    if (!lichessHandle) {
      setHandleDraft(lichessHandle);
      setChesscomDraft(cachedChesscomHandle);
      setHandleEditorOpen(true);
      return;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      const fresh = await runLiveLichessSync(lichessHandle, { force: true });
      setSyncDataOverride(fresh);
      refreshMistakeBadge();
      try {
        const {
          data: { user },
        } = await createClient().auth.getUser();
        if (user) {
          const isCoachUser =
            user.user_metadata?.account_role === "coach" ||
            loadAccountSettings().role === "coach";
          void persistPlayerTrainingTelemetryToCloud(user, {
            isCoach: isCoachUser,
          });
        }
      } catch {
        // non-fatal
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sync error";
      setSyncError(msg);
      saveSyncHealth({
        status: "error",
        message: msg,
        updatedAt: new Date().toISOString(),
        lastSyncedAt: syncData?.synced_at ?? null,
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleSignOut() {
    const previousUserId = userId || cachedUserId || getLastActiveUserId();
    cachedBackendState = null;
    cachedBackendCheckedAt = 0;
    cachedProfileCheckedAt = 0;
    cachedUserId = null;
    cachedChesscomHandle = "";
    resetCloudSyncCooldown();
    clearCachedShellProfile();
    saveActiveViewMode(null);
    setRoleOverride(undefined);
    setActiveViewModeOverride(undefined);
    clearUserSessionLocalCache({ preserveForUserId: previousUserId, clearOwner: true });
    await clearAllOfflineDbStores();
    emitProfileUpdated();
    disableGuestDemoCookie();
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  function handleExitGuestToLogin() {
    setProfileMenuOpen(false);
    setMobileDrawerOpen(false);
    setHandleEditorOpen(false);
    setGuestGateFeature(null);
    disableGuestDemoCookie();
    router.push("/login");
  }

  const resolvedUserLabel = displayName || email || "";
  const initial = resolvedUserLabel
    ? resolvedUserLabel.trim().charAt(0).toUpperCase()
    : profileLoaded
      ? "P"
      : "";

  const navIcons: Record<NavSection, ReactNode> = {
    dashboard: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="7.5" height="7.5" rx="1.8" />
        <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8" />
        <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8" />
        <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8" />
      </svg>
    ),
    openings: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 3v12m0 0a3 3 0 1 0 3 3M6 15a3 3 0 0 1 3-3h6a3 3 0 0 0 3-3V6m0 0a2.25 2.25 0 1 0 0-4.5A2.25 2.25 0 0 0 18 6Z" />
      </svg>
    ),
    mistakes: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0 3.75h.008v.008H12v-.008ZM10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      </svg>
    ),
    learn: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4.26 10.147a60.438 60.438 0 0 0-.491 6.347A48.62 48.62 0 0 1 12 20.904a48.62 48.62 0 0 1 8.232-4.41 60.46 60.46 0 0 0-.491-6.347m-15.482 0a50.636 50.636 0 0 0-2.658-.813A59.906 59.906 0 0 1 12 3.493a59.903 59.903 0 0 1 10.399 5.84c-.896.248-1.783.52-2.658.814m-15.482 0A50.717 50.717 0 0 1 12 13.489a50.702 50.702 0 0 1 7.74-3.342" />
      </svg>
    ),
    prep: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="4" />
        <path strokeLinecap="round" d="M12 3v3m0 12v3M3 12h3m12 0h3" />
      </svg>
    ),
    studies: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" />
      </svg>
    ),
    studio: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2.5" />
        <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
      </svg>
    ),
    games: (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5.586a1 1 0 0 1 .707.293l5.414 5.414a1 1 0 0 1 .293.707V19a2 2 0 0 1-2 2Z" />
      </svg>
    ),
    "coach-dashboard": (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="7.5" height="7.5" rx="1.8" />
        <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8" />
        <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8" />
        <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8" />
      </svg>
    ),
    "coach-roster": (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1m18 0v-1a3.5 3.5 0 0 0-2.5-3.35M15 7a3.5 3.5 0 1 1 0 7m-6-3a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" />
      </svg>
    ),
    "coach-mistakes": (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0 3.75h.008v.008H12v-.008ZM10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      </svg>
    ),
    "coach-repertoires": (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" />
      </svg>
    ),
    "coach-prep": (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="4" />
        <path strokeLinecap="round" d="M12 3v3m0 12v3M3 12h3m12 0h3" />
      </svg>
    ),
    "coach-lessons": (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2Z" />
      </svg>
    ),
    "coach-games": (
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5.586a1 1 0 0 1 .707.293l5.414 5.414a1 1 0 0 1 .293.707V19a2 2 0 0 1-2 2Z" />
      </svg>
    ),
  };

  const accountRole: UserAccountRole = useMemo(() => {
    void localTick;
    if (roleOverride) return roleOverride;
    if (!isClient) return "player";
    return loadAccountSettings().role;
  }, [isClient, localTick, roleOverride]);

  const isCoachAccount = accountRole === "coach";
  const activeViewMode: UserAccountRole = useMemo(() => {
    void localTick;
    if (!isCoachAccount) return "player";
    if (activeViewModeOverride) return activeViewModeOverride;
    if (!isClient) return "coach";
    return loadActiveViewMode() ?? "coach";
  }, [activeViewModeOverride, isClient, isCoachAccount, localTick]);

  const isCoachMode =
    mode === "coach" ||
    (mode === undefined &&
      (Boolean(pathname?.startsWith("/coach")) ||
        (isCoachAccount && activeViewMode === "coach")));

  const handleSwitchRole = useCallback(
    (nextView: UserAccountRole) => {
      if (!isCoachAccount && nextView === "coach") return;
      saveActiveViewMode(nextView);
      setActiveViewModeOverride(nextView);
      emitProfileUpdated();
      setProfileMenuOpen(false);
      setMobileDrawerOpen(false);
      if (nextView === "coach") {
        router.push(isGuestMode ? "/coach?demo=1" : "/coach");
      } else {
        router.push(isGuestMode ? "/studio?demo=1" : "/dashboard");
      }
    },
    [isCoachAccount, isGuestMode, router],
  );

  const showGate0Nav = useMemo(() => {
    void localTick;
    if (!isClient) return false;
    const settings = loadAccountSettings();
    const otb = loadOtbConfig();
    const estimatedRating = resolvePlayerEstimatedRating(syncData, otb);
    return shouldShowGate0Track({
      estimatedRating,
      isGuestMode,
      showGate0Foundation: settings.showGate0Foundation,
    });
  }, [isClient, isGuestMode, localTick, syncData]);

  const activeNavConfig = isCoachMode ? COACH_NAV : VYUHAM_NAV;
  const navItems: {
    id: NavSection;
    href: string;
    label: string;
    shortLabel: string;
    badge?: number;
    children?: readonly NavSubItem[];
    mobileBottomSlot?: "left" | "right";
    icon: ReactNode;
  }[] = activeNavConfig.map((item) => ({
    ...item,
    children: item.children?.filter((sub) => showGate0Nav || sub.id !== "learn-gate0"),
    badge:
      item.badgeKey === "mistakesDue" && mistakeCount > 0
        ? mistakeCount
        : undefined,
    icon: navIcons[item.id],
  }));

  const isDark = surface === "dark";
  const mobileLeftHubs = navItems.filter((n) => n.mobileBottomSlot === "left");
  const mobileRightHubs = navItems.filter((n) => n.mobileBottomSlot === "right");

  return (
    <div
      data-shell-mode={isCoachMode ? "coach" : "player"}
      className={`flex min-h-dvh flex-col md:flex-row ${
        isDark
          ? "vyuham-canvas text-[#F8FAFC]"
          : "bg-[#F8FAFC] text-[#0F172A]"
      }`}
    >
      {/* Tablet (72px Rail) & Desktop Left Sidebar — Player Mode only; Coach Mode uses full-width top navigation */}
      {!isCoachMode && (
      <aside
        className={`hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:flex xl:hidden md:flex-col md:justify-between md:border-r md:border-[#1E293B] md:bg-[#0B1222] md:py-5 md:text-[#94A3B8] md:transition-[width] md:duration-200 ${
          sidebarCollapsed
            ? "md:w-[72px] md:px-2 xl:w-[76px] xl:px-2.5"
            : "md:w-[72px] md:px-2 xl:w-60 xl:px-3.5"
        }`}
      >
        <div className="space-y-6">
          <div className="flex items-center justify-center gap-2 px-1 xl:justify-between">
            <Link
              href={isGuestMode ? "/studio" : "/dashboard"}
              className="flex min-w-0 items-center gap-2.5"
              title="Vyuham Chess — Structured Chess Mastery"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#F59E0B]/30 bg-[#1E293B] shadow-md shadow-black/40">
                <CrownedKingEmblem className="h-5 w-5" />
              </div>
              {!sidebarCollapsed && (
                <div className="hidden min-w-0 xl:block">
                  <p className="truncate text-[15px] font-extrabold tracking-wide text-[#F59E0B]">
                    VYUHAM
                  </p>
                  <p className="truncate text-[10px] font-medium text-[#94A3B8]">
                    Structured Chess Mastery
                  </p>
                </div>
              )}
            </Link>

            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(true)}
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
                className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] transition-colors hover:bg-[#1E293B] hover:text-[#F8FAFC] xl:flex"
              >
                <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
            )}
          </div>

          {sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="mx-auto hidden h-8 w-8 items-center justify-center rounded-lg border border-[#334155] bg-[#1E293B]/60 text-[#94A3B8] hover:text-[#F8FAFC] xl:flex"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          )}

          <nav aria-label="Primary navigation" className="space-y-1">
            {navItems.map((item) => {
              const active = section === item.id;
              const locked = isGuestMode && !isGuestAllowedHref(item.href);
              return (
                <Link
                  key={item.id}
                  id={`nav-${item.id}`}
                  href={item.href}
                  prefetch={locked ? false : undefined}
                  title={locked ? `Sign in to unlock ${item.label}` : item.label}
                  onClick={(e) => {
                    if (locked) {
                      e.preventDefault();
                      setGuestGateFeature(item.label);
                    }
                  }}
                  className={`relative flex w-full items-center justify-center rounded-xl px-2 py-2.5 text-[13px] font-medium transition-all ${
                    sidebarCollapsed
                      ? "xl:justify-center xl:px-2"
                      : "xl:justify-between xl:px-3"
                  } ${
                    active
                      ? "bg-[#F59E0B]/14 font-semibold text-[#FBBF24] ring-1 ring-[#F59E0B]/30"
                      : locked
                        ? "text-[#64748B] hover:bg-[#1E293B]/50 hover:text-[#CBD5E1]"
                        : "text-[#94A3B8] hover:bg-[#1E293B]/75 hover:text-[#F8FAFC]"
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-[#F59E0B]"
                    />
                  )}
                  <span className="flex items-center gap-2.5 truncate">
                    <span className={active ? "text-[#F59E0B]" : locked ? "text-[#64748B]" : "text-[#94A3B8]"}>
                      {item.icon}
                    </span>
                    {!sidebarCollapsed && (
                      <span className="hidden truncate xl:inline">{item.label}</span>
                    )}
                  </span>
                  {locked && (
                    <svg className="absolute right-1.5 top-1.5 h-2.5 w-2.5 text-[#64748B] xl:static xl:h-3 xl:w-3" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="4" y="11" width="16" height="10" rx="2" />
                      <path strokeLinecap="round" d="M8 11V7a4 4 0 0 1 8 0v4" />
                    </svg>
                  )}
                  {!locked && !sidebarCollapsed && item.badge !== undefined && (
                    <span
                      className={`hidden rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums xl:inline-flex ${
                        active
                          ? "bg-[#F59E0B] text-[#0F172A]"
                          : "bg-[#F59E0B]/20 text-[#FBBF24]"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Account Footer */}
        <div className="rounded-2xl border border-[#334155]/80 bg-[#1E293B]/65 p-2 xl:p-2.5">
          <div
            className={`flex flex-col items-center gap-2 ${
              sidebarCollapsed ? "" : "xl:flex-row xl:justify-between"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F59E0B]/20 text-xs font-bold text-[#FBBF24] ring-1 ring-[#F59E0B]/40">
                {initial}
                <span
                  title={
                    isGuestMode
                      ? "Guest Mode · Limited Access"
                      : backendState.kind === "ok"
                        ? "Connected · Offline Ready"
                        : backendState.kind === "offline"
                          ? "Offline Ready · Tournament Mode"
                          : backendState.kind === "loading"
                            ? "Connecting…"
                            : `Sync paused: ${backendState.message}`
                  }
                  className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0B1222] ${
                    isGuestMode
                      ? "bg-[#F59E0B]"
                      : backendState.kind === "ok"
                        ? "bg-[#10B981]"
                        : backendState.kind === "loading" ||
                            backendState.kind === "offline"
                          ? "bg-[#F59E0B]"
                          : "bg-[#EF4444]"
                  }`}
                />
              </div>
              {!sidebarCollapsed && (
                <div className="hidden min-w-0 xl:block">
                  {resolvedUserLabel ? (
                    <p className="truncate text-xs font-semibold text-[#F8FAFC]">
                      {resolvedUserLabel}
                    </p>
                  ) : !profileLoaded ? (
                    <div
                      aria-label="Loading profile"
                      className="my-0.5 h-3 w-20 animate-pulse rounded bg-[#334155]"
                    />
                  ) : (
                    <p className="truncate text-xs font-semibold text-[#F8FAFC]">
                      Player
                    </p>
                  )}
                  <p className="truncate text-[10px] text-[#94A3B8]">
                    {isGuestMode
                      ? "Limited Access · Local"
                      : isOnline
                        ? "Online · Offline Ready"
                        : "Offline Ready"}
                  </p>
                </div>
              )}
            </div>

            <button
              id="sign-out-btn"
              type="button"
              onClick={isGuestMode ? handleExitGuestToLogin : handleSignOut}
              title={isGuestMode ? "Sign In / Create Account" : "Sign out"}
              aria-label={isGuestMode ? "Sign In / Create Account" : "Sign out"}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#FBBF24]"
            >
              <svg
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9"
                />
              </svg>
            </button>
          </div>
        </div>
      </aside>
      )}

      {/* Main Column with Sticky Top Bar & Safe-Area Bottom Clearance (TC-UX-03) */}
      <div
        className={`flex min-h-dvh min-w-0 flex-1 flex-col overflow-x-clip transition-[padding] duration-200 md:pb-0 ${
          isCoachMode ? "md:pl-0" : "md:pl-[72px] xl:pl-0"
        }`}
      >
        <header
          className={`sticky top-0 z-40 overflow-visible border-b pt-[env(safe-area-inset-top)] backdrop-blur-md ${
            isDark
              ? "border-[#1E293B] bg-[#0F172A]/92"
              : "border-slate-200/80 bg-white/92"
          }`}
        >
          {navPending && (
            <div
              data-testid="nav-loading-bar"
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-[#F59E0B]/20"
            >
              <div className="h-full w-2/3 animate-pulse bg-[#F59E0B]" />
            </div>
          )}
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-2.5 sm:px-5 lg:px-6 xl:max-w-none xl:gap-2 xl:px-4 xl:py-0 2xl:gap-3 2xl:px-8">
            {/* Left: Mobile Brand + Breadcrumbs */}
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
              <Link
                href={isCoachMode ? (isGuestMode ? "/coach?demo=1" : "/coach") : isGuestMode ? "/studio" : "/dashboard"}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#F59E0B]/35 bg-[#1E293B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A] md:hidden"
                aria-label="Vyuham Chess Home"
              >
                <CrownedKingEmblem className="h-4 w-4" />
              </Link>

              <Link
                href={isCoachMode ? (isGuestMode ? "/coach?demo=1" : "/coach") : isGuestMode ? "/studio" : "/dashboard"}
                className={`shrink-0 items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A] 2xl:gap-2.5 ${
                  isCoachMode ? "hidden md:flex" : "hidden xl:flex"
                }`}
                title="Vyuham Chess — Structured Chess Mastery"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#F59E0B]/30 bg-[#1E293B] 2xl:h-9 2xl:w-9">
                  <CrownedKingEmblem className="h-4 w-4" />
                </span>
                <span className="leading-tight">
                  <span className="block text-[13px] font-extrabold tracking-wide text-[#F8FAFC] 2xl:text-sm">VYUHAM</span>
                  <span className="hidden text-[10px] text-[#94A3B8] 2xl:block">Structured Chess Mastery</span>
                </span>
              </Link>

              <Suspense
                fallback={
                  <div className="ml-1.5 hidden h-9 w-[420px] shrink-0 xl:block" aria-hidden="true" />
                }
              >
                <DesktopNavMenu
                  section={section}
                  items={activeNavConfig}
                  mistakeCount={mistakeCount}
                  isGuestMode={isGuestMode}
                  showGate0Nav={showGate0Nav}
                  onLockedNavigate={(label) => setGuestGateFeature(label)}
                  onCrossRouteNavigate={(href) => setNavPendingPath(href.split("?")[0] || "/")}
                />
              </Suspense>

              <nav
                aria-label="Breadcrumb"
                className="hidden min-w-0 items-center gap-1.5 text-xs sm:flex sm:text-sm xl:hidden"
              >
                <Link
                  href={isGuestMode ? "/studio" : "/dashboard"}
                  className={`shrink-0 font-medium transition-colors max-[960px]:hidden ${
                    isDark
                      ? "text-[#94A3B8] hover:text-[#F8FAFC]"
                      : "text-slate-400 hover:text-slate-700"
                  }`}
                >
                  Training Hub
                </Link>
                <span
                  className={isDark ? "shrink-0 text-[#475569] max-[960px]:hidden" : "shrink-0 text-slate-300 max-[960px]:hidden"}
                  aria-hidden="true"
                >
                  /
                </span>
                {breadcrumbSegments && breadcrumbSegments.length > 0 ? (
                  breadcrumbSegments.map((seg, idx) => {
                    const isLast = idx === breadcrumbSegments.length - 1;
                    return (
                      <span key={`${seg.label}-${idx}`} className={`flex min-w-0 items-center gap-1.5${isLast ? "" : " max-[960px]:hidden"}`}>
                        {idx > 0 && (
                          <span
                            className={`hidden shrink-0 md:inline ${
                              isDark ? "text-[#475569]" : "text-slate-300"
                            }`}
                            aria-hidden="true"
                          >
                            /
                          </span>
                        )}
                        {!isLast && seg.href ? (
                          <Link
                            href={seg.href}
                            className={`shrink-0 font-medium transition-colors ${
                              idx > 0 ? "hidden md:inline " : ""
                            }${
                              isDark
                                ? "text-[#94A3B8] hover:text-[#F8FAFC]"
                                : "text-slate-500 hover:text-slate-800"
                            }`}
                          >
                            {seg.label}
                          </Link>
                        ) : (
                          <span
                            className={`min-w-0 truncate ${
                              idx > 0 ? "hidden md:inline " : ""
                            }${
                              isLast ? "font-semibold " : "font-medium "
                            }${
                              isDark ? (isLast ? "text-[#F8FAFC]" : "text-[#94A3B8]") : isLast ? "text-[#0F172A]" : "text-slate-500"
                            }`}
                          >
                            {seg.label}
                          </span>
                        )}
                      </span>
                    );
                  })
                ) : (
                  <>
                    <span
                      className={`min-w-0 truncate font-semibold ${
                        isDark ? "text-[#F8FAFC]" : "text-[#0F172A]"
                      }`}
                    >
                      {breadcrumb}
                    </span>
                    {subBreadcrumb && (
                      <>
                        <span
                          className={`hidden shrink-0 md:inline ${
                            isDark ? "text-[#475569]" : "text-slate-300"
                          }`}
                          aria-hidden="true"
                        >
                          /
                        </span>
                        <span
                          className={`hidden min-w-0 truncate text-xs font-medium md:inline ${
                            isDark ? "text-[#94A3B8]" : "text-slate-500"
                          }`}
                        >
                          {subBreadcrumb}
                        </span>
                      </>
                    )}
                  </>
                )}
              </nav>
            </div>

            {/* Right: Cmd+K Search + Sync State + Linked Handle + Gold Scan CTA + Profile Menu + Mobile Menu */}
            <div className="relative flex shrink-0 items-center gap-1.5 2xl:gap-2">
              <button
                id="global-cmdk-btn"
                type="button"
                onClick={() => setCmdkOpen(true)}
                title="Quick Search & Jump (⌘K) — hubs, openings, studies, games"
                aria-label="Quick search hubs, openings, studies, or games"
                className={`hidden min-h-[34px] items-center justify-center gap-1.5 rounded-xl border px-2 py-1 text-xs font-medium max-lg:min-h-[44px] max-lg:min-w-[44px] md:inline-flex transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A] 2xl:px-2.5 ${
                  isDark
                    ? "border-[#334155] bg-[#1E293B] text-[#94A3B8] hover:border-[#F59E0B]/50 hover:text-[#F8FAFC]"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300"
                }`}
              >
                <svg className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path strokeLinecap="round" d="m20 20-3.5-3.5" />
                </svg>
                <span className="hidden min-[1440px]:inline">Search</span>
                <kbd className="hidden rounded border border-[#475569] bg-[#0F172A] px-1 font-mono text-[10px] text-[#CBD5E1] lg:inline-flex">
                  ⌘K
                </kbd>
              </button>

              <button
                id="agent-drawer-btn"
                data-testid="agent-drawer-btn"
                type="button"
                onClick={() => setAgentDrawerOpen(true)}
                title="Open AI Agent Coach (Open Agentic Web / BYOK)"
                aria-label="Open AI Agent Coach"
                className={`hidden min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2 py-1 text-[11.5px] font-semibold max-lg:min-h-[44px] md:inline-flex transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A] 2xl:px-2.5 2xl:text-xs ${
                  isDark
                    ? "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FBBF24] hover:bg-[#F59E0B]/20"
                    : "border-indigo-300 bg-indigo-50 text-[#4338CA] hover:bg-indigo-100"
                }`}
              >
                <svg className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v3m0 12v3M3 12h3m12 0h3M6.3 6.3l2.1 2.1m7.2 7.2 2.1 2.1m0-11.4-2.1 2.1m-7.2 7.2-2.1 2.1" />
                </svg>
                <span>Agent</span>
              </button>

              {queueSummary.pendingCount > 0 && (
                <button
                  type="button"
                  data-testid="pending-sync-btn"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setHandleEditorOpen(false);
                    setOfflineQueueModalOpen(true);
                  }}
                  title="Offline items waiting locally on this device — click to inspect, open in Studio, sync, or remove."
                  className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    queueSummary.state === "queued"
                      ? "border-sky-400/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"
                      : "border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FBBF24] hover:bg-[#F59E0B]/25"
                  }`}
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      queueSummary.state === "queued"
                        ? "animate-pulse bg-sky-400"
                        : "bg-[#F59E0B]"
                    }`}
                  />
                  <span className="2xl:hidden">
                    {queueSummary.state === "queued"
                      ? `Sync (${queueSummary.pendingCount})`
                      : `Local (${queueSummary.pendingCount})`}
                  </span>
                  <span className="hidden 2xl:inline">
                    {queueSummary.state === "queued"
                      ? `Pending Sync (${queueSummary.pendingCount})`
                      : `Local Only (${queueSummary.pendingCount})`}
                  </span>
                </button>
              )}

              {!isOnline ? (
                <span
                  title="Offline Ready: cached Opening Drills, Opponent Watchlist, Studies, and Built-in Analysis Engine work without Wi-Fi."
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2.5 py-1.5 text-xs font-semibold text-[#FBBF24] sm:px-3"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#F59E0B]" />
                  <span className="sm:hidden">Offline</span>
                  <span className="hidden sm:inline">Offline Ready</span>
                </span>
              ) : !isClient || (!profileLoaded && !lichessHandle && !syncData) ? (
                <div
                  data-testid="shell-sync-skeleton"
                  className="h-9 w-36 animate-pulse rounded-full border border-[#334155]/60 bg-[#1E293B]/70"
                  aria-hidden="true"
                />
              ) : lichessHandle ? (
                <div
                  className={`flex items-center whitespace-nowrap rounded-full border text-[11.5px] transition-colors 2xl:text-xs ${
                    isDark
                      ? "border-[#334155] bg-[#1E293B] hover:border-[#475569]"
                      : "border-slate-200 bg-slate-50/90 hover:border-indigo-300"
                  }`}
                >
                  <button
                    id="lichess-sync-pill-btn"
                    type="button"
                    onClick={() => {
                      setHandleDraft(lichessHandle);
                      setProfileMenuOpen(false);
                      setMobileDrawerOpen(false);
                      setHandleEditorOpen((v) => !v);
                    }}
                    title={
                      syncing
                        ? "Syncing Lichess games…"
                        : syncError && syncData?.synced_at
                          ? `Live sync paused (${syncError}) · Using locally cached data from ${formatShortSyncAge(syncData.synced_at)} · Offline Ready`
                          : syncError
                            ? `Sync error: ${syncError}`
                            : formatSyncTooltip(
                                syncData?.synced_at,
                                syncData?.username ?? lichessHandle,
                              )
                    }
                    className="flex items-center gap-1.5 whitespace-nowrap rounded-l-full py-1 pl-2 pr-1.5 max-lg:min-h-[44px] max-md:min-w-[44px] max-md:justify-center 2xl:py-1.5 2xl:pl-3 2xl:pr-2"
                  >
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        syncing
                          ? "animate-pulse bg-amber-400"
                          : syncError && syncData?.synced_at
                            ? "bg-amber-400"
                            : syncError
                              ? "bg-rose-500"
                              : syncData
                                ? "bg-emerald-400"
                                : "bg-slate-400"
                      }`}
                    />
                    <svg
                      className={`hidden h-3.5 w-3.5 shrink-0 md:block ${
                        isDark ? "text-[#CBD5E1]" : "text-slate-600"
                      }`}
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M19 22H5v-2h14v2ZM17.16 8.26A6.5 6.5 0 0 0 12 3.5V2h-1.8l-.6 1.5C7.1 4.2 5.5 6.2 5.5 8.8c0 1.4.4 2.5 1.1 3.3L5 14l2.2 1.6c.4-.4.9-.8 1.5-1.1l1.1 2.5H8v2h10v-2h-1.3c-.4-2.1-.6-4.2-.2-6.1.3-1 .8-1.9.66-2.64Z" />
                    </svg>
                    <span className="sr-only">Lichess account</span>
                    <span
                      className={`hidden max-w-[6rem] shrink-0 truncate whitespace-nowrap font-semibold md:inline 2xl:max-w-[10rem] ${
                        isDark ? "text-[#F8FAFC]" : "text-slate-800"
                      }`}
                    >
                      @{syncData?.username ?? lichessHandle}
                    </span>
                    <span
                      className={`hidden min-[1440px]:inline ${
                        isDark ? "text-[#475569]" : "text-slate-400"
                      }`}
                      aria-hidden="true"
                    >
                      ·
                    </span>
                    <span
                      className={`hidden text-[11px] min-[1440px]:inline ${
                        isDark ? "text-[#94A3B8]" : "text-slate-500"
                      }`}
                    >
                      {syncing
                        ? "Syncing…"
                        : syncError && syncData?.synced_at
                          ? `Cached · ${formatShortSyncAge(syncData.synced_at)}`
                          : syncError
                            ? "Error"
                            : formatShortSyncAge(syncData?.synced_at)}
                    </span>
                  </button>
                  <span
                    className={`h-4 w-px ${isDark ? "bg-[#334155]" : "bg-slate-200"}`}
                    aria-hidden="true"
                  />
                  <button
                    id="sync-games-btn"
                    type="button"
                    disabled={syncing || !isOnline}
                    onClick={handleManualSync}
                    title="Sync Games"
                    aria-label="Sync Games"
                    className={`mr-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors disabled:opacity-60 max-lg:min-h-[44px] max-lg:min-w-[44px] 2xl:h-7 2xl:w-7 ${
                      isDark
                        ? "text-[#94A3B8] hover:bg-[#334155] hover:text-[#FBBF24]"
                        : "text-slate-500 hover:bg-indigo-50 hover:text-[#4338CA]"
                    }`}
                  >
                    <svg
                      className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.1"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 0 0 4.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 0 1-15.357-2m15.357 2H15"
                      />
                    </svg>
                  </button>
                </div>
              ) : isGuestMode ? (
                <button
                  type="button"
                  data-testid="guest-mode-sign-in-btn"
                  onClick={handleExitGuestToLogin}
                  title="Guest Mode (Limited Access) — click to sign in or create a free account"
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#F59E0B]/50 bg-[#F59E0B]/12 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20 2xl:px-3 2xl:text-xs"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#F59E0B]" aria-hidden="true" />
                  <span className="sm:hidden">Sign In</span>
                  <span className="hidden sm:inline">Guest Mode · Sign In</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setMobileDrawerOpen(false);
                    setHandleEditorOpen((v) => !v);
                  }}
                  className={`whitespace-nowrap rounded-xl border border-dashed px-2.5 py-1.5 text-xs font-semibold sm:px-3 ${
                    isDark
                      ? "border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#FBBF24] hover:bg-[#F59E0B]/20"
                      : "border-indigo-300 bg-indigo-50/60 text-[#4338CA] hover:bg-indigo-50"
                  }`}
                >
                  <span className="sm:hidden">Lichess</span>
                  <span className="hidden sm:inline">Connect Lichess</span>
                </button>
              )}

              {/* Role Toggle Pill (Coach accounts only, or Coach route preview) */}
              {isCoachMode ? (
                <button
                  type="button"
                  data-testid="coach-role-pill"
                  onClick={() => handleSwitchRole("player")}
                  title="Coach Mode active — click to switch to Player Mode"
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] max-lg:min-h-[44px]"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#F59E0B]" aria-hidden="true" />
                  <span>Coach</span>
                </button>
              ) : isCoachAccount ? (
                <button
                  type="button"
                  data-testid="coach-role-pill"
                  onClick={() => handleSwitchRole("coach")}
                  title="Switch to Coach View"
                  className="hidden min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#F59E0B]/40 bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/15 md:inline-flex"
                >
                  <span>Coach View</span>
                </button>
              ) : null}

              {/* Primary Tournament Gold CTA (#0F172A text on #F59E0B — 8.31:1 AAA) — Player Mode only */}
              {!isCoachMode && (
                <button
                  id="import-scan-cta-btn"
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="hidden min-h-[34px] items-center gap-1 whitespace-nowrap rounded-xl bg-[#F59E0B] max-lg:min-h-[44px] md:inline-flex px-2.5 py-1.5 text-[11.5px] font-bold text-[#0F172A] shadow-xs transition-colors hover:bg-[#D97706] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A] 2xl:min-h-[36px] 2xl:px-3.5 2xl:py-2 2xl:text-xs"
                >
                  <span className="2xl:hidden">+ Import OTB</span>
                  <span className="hidden 2xl:inline">+ Import / Scan OTB</span>
                </button>
              )}

              {/* Compact User Avatar / Profile Dropdown Menu (Desktop & Tablet) */}
              <div ref={profileMenuRef} className="relative hidden md:inline-flex">
                {!isClient || (!profileLoaded && !initial) ? (
                  <div
                    data-testid="shell-avatar-skeleton"
                    className="h-8 w-8 shrink-0 animate-pulse rounded-full border border-[#334155]/60 bg-[#1E293B]/70 2xl:h-9 2xl:w-9"
                    aria-hidden="true"
                  />
                ) : (
                  <button
                    id="profile-menu-btn"
                    type="button"
                    onClick={() => {
                      setHandleEditorOpen(false);
                      setMobileDrawerOpen(false);
                      setProfileMenuOpen((v) => !v);
                    }}
                    aria-label="Account menu"
                    aria-haspopup="menu"
                    aria-expanded={profileMenuOpen}
                    title={
                      isGuestMode
                        ? "Guest Mode · Limited Access"
                        : resolvedUserLabel
                          ? `${resolvedUserLabel} · ${isCoachMode ? "Coach Mode" : "Open Beta"}`
                          : "Account menu"
                    }
                    className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A] 2xl:h-9 2xl:w-9 ${
                      isDark
                        ? "border-[#334155] bg-[#1E293B] text-[#FBBF24] hover:border-[#F59E0B]/60"
                        : "border-slate-200 bg-slate-100 text-slate-800 hover:border-indigo-300"
                    }`}
                  >
                    <span>{initial}</span>
                    <span
                      aria-hidden="true"
                      className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ${
                        isDark ? "ring-[#0F172A]" : "ring-white"
                      } ${
                        isGuestMode
                          ? "bg-[#F59E0B]"
                          : backendState.kind === "ok"
                            ? "bg-[#10B981]"
                            : backendState.kind === "loading" ||
                                backendState.kind === "offline"
                              ? "bg-[#F59E0B]"
                              : "bg-[#EF4444]"
                      }`}
                    />
                  </button>
                )}

                {profileMenuOpen && (
                  <div
                    id="profile-menu-dropdown"
                    role="menu"
                    className="absolute right-0 top-12 z-40 w-64 rounded-2xl border border-[#334155] bg-[#1E293B] p-2 text-left text-[#F8FAFC] shadow-2xl"
                  >
                    <div className="px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-xs font-bold text-[#F8FAFC]">
                          {isGuestMode ? "Guest" : resolvedUserLabel || "Player"}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                          {isCoachMode ? "Coach Mode" : isGuestMode ? "Guest Mode" : "Open Beta"}
                        </span>
                      </div>
                      {isGuestMode ? (
                        <p className="mt-1 text-[11px] text-[#94A3B8]">
                          Limited Access · Local preview
                        </p>
                      ) : (
                        email && (
                          <p
                            data-testid="profile-menu-email"
                            className="mt-1 truncate text-[11px] text-[#94A3B8]"
                            title={email}
                          >
                            {email}
                          </p>
                        )
                      )}
                    </div>
                    <div className="my-1 border-t border-[#334155]" />
                    {isCoachAccount && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="profile-switch-role-btn"
                        onClick={() => handleSwitchRole(isCoachMode ? "player" : "coach")}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#FBBF24] transition-colors hover:bg-[#334155]"
                      >
                        <span className="truncate">
                          {isCoachMode ? "Switch to Player Mode" : "Switch to Coach Mode"}
                        </span>
                        <span className="shrink-0 text-[10px]">⇄</span>
                      </button>
                    )}
                    <Link
                      href="/settings"
                      role="menuitem"
                      data-testid="profile-settings-link"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#E2E8F0] transition-colors hover:bg-[#334155]"
                    >
                      <span className="truncate">Account &amp; Settings</span>
                      <span className="shrink-0 text-[10px] text-[#94A3B8]">→</span>
                    </Link>
                    {!isGuestMode && (
                      <Link
                        href="/settings?tab=accounts"
                        role="menuitem"
                        data-testid="profile-linked-accounts-link"
                        onClick={() => setProfileMenuOpen(false)}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#E2E8F0] transition-colors hover:bg-[#334155]"
                      >
                        <span className="truncate">Linked Chess Accounts</span>
                        {lichessHandle && (
                          <span className="shrink-0 truncate font-mono text-[10px] text-[#94A3B8]">
                            @{syncData?.username ?? lichessHandle}
                          </span>
                        )}
                      </Link>
                    )}
                    <div className="my-1 border-t border-[#334155]" />
                    {isGuestMode ? (
                      <button
                        id="desktop-sign-in-btn"
                        data-testid="profile-guest-signin-btn"
                        type="button"
                        role="menuitem"
                        onClick={handleExitGuestToLogin}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#FBBF24] transition-colors hover:bg-[#334155]"
                      >
                        <svg
                          className="h-4 w-4 shrink-0"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          viewBox="0 0 24 24"
                          aria-hidden="true"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3-3H9m6 0-3-3m3 3-3 3"
                          />
                        </svg>
                        <span>Sign In / Create Account</span>
                      </button>
                    ) : (
                      <button
                        id="desktop-sign-out-btn"
                        type="button"
                        role="menuitem"
                        onClick={handleSignOut}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#F87171] transition-colors hover:bg-[#334155]"
                      >
                        <svg
                          className="h-4 w-4 shrink-0"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          viewBox="0 0 24 24"
                          aria-hidden="true"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9"
                          />
                        </svg>
                        <span>Sign out</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Mobile / Tablet Navigation Drawer Button (hidden at xl+ desktop top nav) */}
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  setHandleEditorOpen(false);
                  setMobileDrawerOpen((v) => !v);
                }}
                aria-label="More sections"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border max-lg:h-11 max-lg:w-11 ${
                  isCoachMode ? "xl:hidden" : "md:hidden"
                } ${
                  isDark
                    ? "border-[#334155] bg-[#1E293B] text-[#F8FAFC]"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>

              {/* Inline Lichess & Chess.com Handle Config Popover */}
              {handleEditorOpen && (
                <form
                  onSubmit={saveHandleAndSync}
                  className="absolute right-0 top-12 z-40 w-[min(19rem,calc(100vw-1.5rem))] rounded-2xl border border-[#334155] bg-[#1E293B] p-4 text-[#F8FAFC] shadow-2xl"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="top-lichess-handle"
                      className="block text-xs font-bold text-[#F8FAFC]"
                    >
                      Linked Chess Accounts
                    </label>
                    <a
                      href="/api/auth/lichess/start?next=/dashboard"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-1 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25"
                    >
                      Secure Connection ↗
                    </a>
                  </div>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Link your Lichess &amp; Chess.com handles to sync ratings and games.
                  </p>
                  <input
                    id="top-lichess-handle"
                    type="text"
                    value={handleDraft}
                    onChange={(e) => setHandleDraft(e.target.value)}
                    placeholder="Lichess username"
                    autoFocus
                    className="mt-2.5 w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  />
                  <label
                    htmlFor="top-chesscom-handle"
                    className="mt-2.5 block text-[11px] font-semibold text-[#94A3B8]"
                  >
                    Chess.com Handle (optional)
                  </label>
                  <input
                    id="top-chesscom-handle"
                    type="text"
                    value={chesscomDraft}
                    onChange={(e) => setChesscomDraft(e.target.value)}
                    placeholder="Chess.com username"
                    className="mt-1 w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  />
                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setHandleEditorOpen(false)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                    >
                      Save &amp; Sync
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {coachContextBar ? (
            <div
              data-testid="coach-header-context-bar"
              className="border-t border-[#1E293B] bg-[#0B1222]/85 px-3 py-2 sm:px-5 lg:px-6 2xl:px-8"
            >
              {coachContextBar}
            </div>
          ) : (
            /* Desktop breadcrumb row (>=1280px) — navigation context only */
            <nav
              aria-label="Desktop breadcrumb"
              data-testid="desktop-breadcrumb"
              className={`hidden items-center gap-2 border-t px-8 py-2.5 text-sm xl:flex ${
                isDark ? "border-[#1E293B] bg-[#0B1222]/60" : "border-slate-200 bg-slate-50/90"
              }`}
            >
              <Link href={isCoachMode ? (isGuestMode ? "/coach?demo=1" : "/coach") : isGuestMode ? "/studio" : "/dashboard"} className="shrink-0 text-[#94A3B8] hover:text-[#F8FAFC]">
                {isCoachMode ? "Coach Hub" : "Training Hub"}
              </Link>
              {breadcrumbSegments && breadcrumbSegments.length > 0 ? (
                breadcrumbSegments.map((seg, idx) => {
                  const isLast = idx === breadcrumbSegments.length - 1;
                  return (
                    <span key={`${seg.label}-${idx}`} className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 text-[#475569]" aria-hidden="true">/</span>
                      {!isLast && seg.href ? (
                        <Link
                          href={seg.href}
                          className="shrink-0 text-[#94A3B8] transition-colors hover:text-[#F8FAFC]"
                        >
                          {seg.label}
                        </Link>
                      ) : (
                        <span
                          className={`min-w-0 truncate ${
                            isLast
                              ? "font-semibold text-[#F8FAFC]"
                              : "font-medium text-[#94A3B8]"
                          }`}
                        >
                          {seg.label}
                        </span>
                      )}
                    </span>
                  );
                })
              ) : (
                <>
                  <span className="text-[#475569]" aria-hidden="true">/</span>
                  <span className="font-semibold text-[#F8FAFC]">{breadcrumb}</span>
                  {subBreadcrumb && (
                    <>
                      <span className="text-[#475569]" aria-hidden="true">/</span>
                      <span className="min-w-0 truncate text-xs font-medium text-[#94A3B8]">{subBreadcrumb}</span>
                    </>
                  )}
                </>
              )}
            </nav>
          )}
        </header>

        <InstallPwaBanner />

        <div
          className={`flex-1${
            /^\/(games|studies|openings|mistakes|learn|settings|studio|coach)(\/|$)/.test(pathname ?? "")
              ? " touch-targets"
              : ""
          }`}
        >
          {children}
        </div>
      </div>

      {/* Mobile Sticky Bottom Navigation — 5 Hubs with Elevated Gold Scan OTB (UX Spec §5.1) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 items-center border-t border-[#334155] bg-[#0B1222]/96 px-2 pt-1.5 pb-[calc(0.45rem+env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
      >
        {mobileLeftHubs.map((item) => {
          const active = section === item.id;
          const locked = isGuestMode && !isGuestAllowedHref(item.href);
          return (
            <Link
              key={item.id}
              id={`mobile-nav-${item.id}`}
              href={item.href}
              prefetch={locked ? false : undefined}
              onClick={(e) => {
                if (locked) {
                  e.preventDefault();
                  setGuestGateFeature(item.label);
                }
              }}
              className={`relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold transition-colors ${
                active ? "text-[#F59E0B]" : locked ? "text-[#64748B]" : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {item.icon}
              <span>{item.shortLabel}</span>
              {locked && (
                <svg className="absolute right-2 top-1 h-2.5 w-2.5 text-[#64748B]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path strokeLinecap="round" d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              )}
            </Link>
          );
        })}

        {/* Aligned Central Gold Scan OTB Button (44px grid cell, zero vertical bleed) */}
        <Link
          href="/import"
          data-testid="mobile-scan-otb-link"
          aria-label="Scan OTB Scoresheet"
          className="relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl bg-[#F59E0B] px-1 py-1 text-[10px] font-bold text-[#0F172A] shadow-xs transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] active:scale-95"
        >
          <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.3" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 0 1 2-2h2l1.5-2h7L17 7h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
          <span className="leading-none">Scan OTB</span>
        </Link>

        {mobileRightHubs.map((item) => {
          const active = section === item.id;
          const locked = isGuestMode && !isGuestAllowedHref(item.href);
          return (
            <Link
              key={item.id}
              id={`mobile-nav-${item.id}`}
              href={item.href}
              prefetch={locked ? false : undefined}
              onClick={(e) => {
                if (locked) {
                  e.preventDefault();
                  setGuestGateFeature(item.label);
                }
              }}
              className={`relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold transition-colors ${
                active ? "text-[#F59E0B]" : locked ? "text-[#64748B]" : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {item.icon}
              <span>{item.shortLabel}</span>
              {locked ? (
                <svg className="absolute right-2 top-1 h-2.5 w-2.5 text-[#64748B]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path strokeLinecap="round" d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              ) : item.badge !== undefined ? (
                <span className="absolute right-1/2 top-0.5 translate-x-4 rounded-full bg-[#F59E0B] px-1.5 font-mono text-[9px] font-bold text-[#0F172A]">
                  {item.badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      {mobileDrawerOpen && (
        <>
          <div
            className={`fixed inset-0 z-40 bg-black/60 backdrop-blur-xs ${isCoachMode ? "xl:hidden" : "md:hidden"}`}
            aria-hidden="true"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation drawer"
            data-testid="mobile-nav-drawer"
            className={`fixed inset-y-0 right-0 z-50 flex w-72 max-w-[85vw] flex-col overflow-y-auto border-l border-[#334155] bg-[#0F172A] p-3 text-[#F8FAFC] shadow-2xl ${isCoachMode ? "xl:hidden" : "md:hidden"}`}
          >
            <div className="mb-2 flex items-center justify-between border-b border-[#1E293B] pb-2.5">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#FBBF24]">
                Navigation
              </span>
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#334155] bg-[#1E293B] text-[#CBD5E1] hover:text-[#F8FAFC] max-lg:h-11 max-lg:w-11"
              >
                ✕
              </button>
            </div>

            {/* Phone quick actions — Search, Agent & full sync details moved here from the header */}
            <div data-testid="drawer-quick-actions" className="mb-2 space-y-2 border-b border-[#1E293B] pb-2.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    setCmdkOpen(true);
                  }}
                  className="min-h-[44px] rounded-xl border border-[#334155] bg-[#1E293B] px-3 text-xs font-semibold text-[#CBD5E1] hover:text-[#F8FAFC]"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    setAgentDrawerOpen(true);
                  }}
                  className="min-h-[44px] rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 text-xs font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/20"
                >
                  Agent
                </button>
              </div>
              {lichessHandle && (
                <button
                  type="button"
                  onClick={() => {
                    setHandleDraft(lichessHandle);
                    setMobileDrawerOpen(false);
                    setHandleEditorOpen(true);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#1E293B] px-3 text-left text-xs"
                >
                  <span className="truncate font-semibold text-[#F8FAFC]">
                    @{syncData?.username ?? lichessHandle}
                  </span>
                  <span className="shrink-0 text-[11px] text-[#94A3B8]">
                    {syncing
                      ? "Syncing…"
                      : syncError && syncData?.synced_at
                        ? `Cached · ${formatShortSyncAge(syncData.synced_at)}`
                        : syncError
                          ? "Error"
                          : formatShortSyncAge(syncData?.synced_at)}
                  </span>
                </button>
              )}
            </div>

            <div className="flex-1 space-y-1">
              {navItems.map((item) => {
                const active = section === item.id;
                const locked = isGuestMode && !isGuestAllowedHref(item.href);
                const hasChildren = Boolean(item.children && item.children.length > 0);
                const isExpanded = Boolean(expandedMobileGroups[item.id]);

                if (!hasChildren) {
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      prefetch={locked ? false : undefined}
                      onClick={(e) => handleMobileNavClick(e, item.href, item.label)}
                      className={`flex min-h-[44px] items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-[#F59E0B]/15 text-[#FBBF24]"
                          : locked
                            ? "text-[#64748B] hover:bg-[#1E293B]/60 hover:text-[#CBD5E1]"
                            : "text-[#E2E8F0] hover:bg-[#1E293B]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        {item.icon}
                        <span>{item.label}</span>
                      </span>
                      {locked && (
                        <svg className="h-3.5 w-3.5 shrink-0 text-[#64748B]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                          <rect x="4" y="11" width="16" height="10" rx="2" />
                          <path strokeLinecap="round" d="M8 11V7a4 4 0 0 1 8 0v4" />
                        </svg>
                      )}
                    </Link>
                  );
                }

                return (
                  <div key={item.id} className="rounded-xl border border-[#1E293B] bg-[#1E293B]/40">
                    <div className="flex items-center">
                      <Link
                        href={item.href}
                        prefetch={locked ? false : undefined}
                        onClick={(e) => handleMobileNavClick(e, item.href, item.label)}
                        className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-l-xl px-3 py-2 text-xs font-semibold ${
                          active ? "text-[#FBBF24]" : locked ? "text-[#64748B]" : "text-[#E2E8F0]"
                        }`}
                      >
                        {item.icon}
                        <span className="truncate">{item.label}</span>
                        {locked ? (
                          <svg className="ml-auto h-3.5 w-3.5 shrink-0 text-[#64748B]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                            <rect x="4" y="11" width="16" height="10" rx="2" />
                            <path strokeLinecap="round" d="M8 11V7a4 4 0 0 1 8 0v4" />
                          </svg>
                        ) : item.badge !== undefined ? (
                          <span className="ml-auto rounded-full bg-[#F59E0B] px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#0F172A]">
                            {item.badge}
                          </span>
                        ) : null}
                      </Link>
                      <button
                        type="button"
                        data-testid={`mobile-accordion-${item.id}`}
                        aria-expanded={isExpanded}
                        aria-label={`Toggle ${item.label} submenu`}
                        onClick={() =>
                          setExpandedMobileGroups((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }))
                        }
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-r-xl text-[#94A3B8] hover:bg-[#334155]/60 hover:text-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
                      >
                        <svg
                          className={`h-4 w-4 transition-transform duration-200 ${isExpanded ? "rotate-180 text-[#FBBF24]" : ""}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          viewBox="0 0 24 24"
                          aria-hidden="true"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
                        </svg>
                      </button>
                    </div>
                    {isExpanded && (
                      <div className="space-y-0.5 border-t border-[#334155]/60 px-2 py-1.5">
                        {item.children?.map((sub) => {
                          const subLocked = isGuestMode && !isGuestAllowedHref(sub.href);
                          return (
                            <Link
                              key={sub.id}
                              href={sub.href}
                              prefetch={subLocked ? false : undefined}
                              onClick={(e) => handleMobileNavClick(e, sub.href, sub.label)}
                              className="flex min-h-[40px] flex-col justify-center rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[#334155]"
                            >
                              <span className="flex items-center justify-between gap-2 text-xs font-medium text-[#F8FAFC]">
                                <span className={subLocked ? "text-[#94A3B8]" : ""}>{sub.label}</span>
                                {subLocked && (
                                  <span className="rounded border border-[#475569] bg-[#0F172A] px-1 py-0.5 text-[9px] font-bold uppercase text-[#94A3B8]">
                                    Account
                                  </span>
                                )}
                              </span>
                              {sub.description && (
                                <span className="text-[10px] text-[#94A3B8]">
                                  {sub.description}
                                </span>
                              )}
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-3 space-y-1 border-t border-[#1E293B] pt-2">
              <Link
                href="/settings"
                onClick={(e) => handleMobileNavClick(e, "/settings")}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#E2E8F0] hover:bg-[#1E293B]"
              >
                <span>Account &amp; Settings</span>
                <span className="text-[11px] text-[#94A3B8]">→</span>
              </Link>
              {isGuestMode ? (
                <button
                  id="mobile-sign-in-btn"
                  type="button"
                  onClick={handleExitGuestToLogin}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#FBBF24] hover:bg-[#1E293B]"
                >
                  Sign In / Create Account
                </button>
              ) : (
                <button
                  id="mobile-sign-out-btn"
                  type="button"
                  onClick={handleSignOut}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#F87171] hover:bg-[#1E293B]"
                >
                  Sign Out
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {offlineQueueModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F1A]/75 p-3 backdrop-blur-xs sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOfflineQueueModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="offline-queue-title"
            data-testid="offline-queue-modal"
            className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-[#1E293B] shadow-2xl ring-1 ring-[#334155]"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#334155]/70 px-5 py-3.5">
              <div>
                <h2
                  id="offline-queue-title"
                  className="text-base font-bold text-[#F8FAFC]"
                >
                  Offline Sync Queue ({pendingQueueItems.length})
                </h2>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Staged locally on this device until transcribed/synced or removed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOfflineQueueModalOpen(false)}
                aria-label="Close offline queue modal"
                className="shrink-0 rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-3">
              {pendingQueueItems.length === 0 ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-center text-xs text-emerald-200">
                  All local items are synced or cleared.
                </div>
              ) : (
                pendingQueueItems.map((item) => {
                  const payload = (item.payload ?? {}) as {
                    blobId?: string;
                    fileName?: string;
                    title?: string;
                    name?: string;
                  };
                  const kindLabel =
                    item.kind === "otb_photo"
                      ? "OTB Photo"
                      : item.kind === "otb_game"
                        ? "OTB Game"
                        : "Study Update";
                  const itemLabel =
                    payload.fileName ||
                    payload.title ||
                    payload.name ||
                    `Queued item #${item.seq}`;
                  const ageLabel = formatShortSyncAge(item.createdAt);
                  return (
                    <div
                      key={item.id}
                      data-testid="offline-queue-item"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#334155] bg-[#0F172A]/85 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                              item.kind === "otb_photo"
                                ? "bg-[#F59E0B]/15 text-[#FBBF24]"
                                : item.kind === "otb_game"
                                  ? "bg-sky-500/15 text-sky-300"
                                  : "bg-emerald-500/15 text-emerald-300"
                            }`}
                          >
                            {kindLabel}
                          </span>
                          <span className="text-[10px] text-[#94A3B8]">
                            {item.status === "queued" ? "Pending Sync" : "Local Only"} · {ageLabel}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs font-semibold text-[#F8FAFC]">
                          {itemLabel}
                        </p>
                        {item.lastError && (
                          <p className="mt-0.5 text-[10px] text-amber-300">
                            Last error: {item.lastError}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.kind === "otb_photo" && payload.blobId && (
                          <button
                            type="button"
                            onClick={() => {
                              const hid = setStudioHandoff({
                                pgn: "",
                                title: payload.fileName || "OTB Scoresheet",
                                white: lichessHandle || displayName || "White",
                                black: "Opponent",
                                result: "*",
                                source: "otb",
                                photoBlobId: payload.blobId,
                                photoFileName: payload.fileName || "OTB Scoresheet",
                              });
                              setOfflineQueueModalOpen(false);
                              router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
                            }}
                            className="rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                          >
                            Open in Studio →
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="offline-queue-remove-btn"
                          onClick={() => {
                            removeOfflineMutation(item.id);
                            if (item.kind === "otb_photo" && payload.blobId) {
                              void deleteOtbPhotoBlob(payload.blobId);
                            }
                          }}
                          className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-rose-500/50 hover:text-rose-300"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#334155]/70 bg-[#1E293B] px-5 py-2.5">
              <button
                type="button"
                disabled={!isOnline || queueSyncBusy || pendingQueueItems.length === 0}
                onClick={async () => {
                  setQueueSyncBusy(true);
                  try {
                    await replayPendingCloudMutations(userId ?? undefined);
                    setLocalTick((t) => t + 1);
                  } finally {
                    setQueueSyncBusy(false);
                  }
                }}
                className="min-h-[36px] rounded-xl bg-[#F59E0B] px-3.5 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#D97706] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {queueSyncBusy ? "Syncing…" : "Sync Now"}
              </button>
              <button
                type="button"
                onClick={() => setOfflineQueueModalOpen(false)}
                className="min-h-[36px] rounded-xl border border-[#334155] bg-[#0F172A] px-3.5 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:bg-[#334155] hover:text-[#F8FAFC]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ImportScanModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        defaultPlayerName={lichessHandle || displayName}
      />
      <CommandSearchModal
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        isGuestMode={isGuestMode}
        onLockedNavigate={(label) => setGuestGateFeature(label)}
      />
      <AgentDrawer
        open={agentDrawerOpen}
        onClose={() => setAgentDrawerOpen(false)}
      />

      {guestGateFeature && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F1A]/75 p-3 backdrop-blur-xs sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGuestGateFeature(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="guest-upgrade-title"
            data-testid="guest-upgrade-modal"
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#334155] bg-[#1E293B] text-[#F8FAFC] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#334155]/70 px-5 py-4">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                  Guest Mode · Limited Access
                </span>
                <h2
                  id="guest-upgrade-title"
                  className="mt-2 text-base font-bold tracking-tight text-[#F8FAFC] sm:text-lg"
                >
                  Sign in to unlock {guestGateFeature}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                  Guest Mode lets you explore local training and engine tools right away. Create a free account to sync personal games, studies, and progress across devices.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setGuestGateFeature(null)}
                className="shrink-0 rounded-lg p-1.5 text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="grid gap-3 px-5 py-4 sm:grid-cols-2">
              <div className="rounded-xl border border-emerald-500/30 bg-[#0F172A]/75 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  Included in Guest Mode
                </p>
                <ul className="mt-2 space-y-1.5 text-xs text-[#E2E8F0]">
                  <li className="flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> Analysis Studio
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> Opening Repertoire &amp; Drills
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> Learn &amp; Labs
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> Tournament Prep
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> OTB Import
                  </li>
                </ul>
              </div>

              <div className="rounded-xl border border-[#F59E0B]/35 bg-[#0F172A]/75 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
                  Free with Account
                </p>
                <ul className="mt-2 space-y-1.5 text-xs text-[#E2E8F0]">
                  <li className="flex items-center gap-1.5">
                    <span className="text-[#FBBF24]">•</span> Personal Dashboard
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-[#FBBF24]">•</span> Mistake Queue &amp; Blunder DNA
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-[#FBBF24]">•</span> Lichess Studies Sync
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-[#FBBF24]">•</span> Games Ledger &amp; Cloud Backup
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#334155]/70 bg-[#0F172A]/50 px-5 py-3">
              <button
                type="button"
                data-testid="guest-modal-continue-btn"
                onClick={() => setGuestGateFeature(null)}
                className="min-h-[36px] rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-1.5 text-xs font-semibold text-[#CBD5E1] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
              >
                Continue as Guest
              </button>
              <button
                type="button"
                data-testid="guest-modal-signin-btn"
                onClick={handleExitGuestToLogin}
                className="min-h-[36px] rounded-xl bg-[#F59E0B] px-3.5 py-1.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
              >
                Sign In / Create Account →
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
