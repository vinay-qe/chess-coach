"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import { ImportScanModal } from "@/components/modals/ImportScanModal";
import { CrownedKingEmblem } from "@/components/brand/CrownedKing";
import { InstallPwaBanner } from "@/components/ui/InstallPwaBanner";
import {
  MISTAKES_EVENT,
  SYNC_EVENT,
  clearCachedLichessSync,
  getMistakeQueue,
  loadCachedLichessSync,
  runLiveLichessSync,
  type LichessSyncPayload,
} from "@/lib/training/hub";
import { syncUserCloudState } from "@/lib/training/cloudSync";

export type NavSection =
  | "dashboard"
  | "mistakes"
  | "openings"
  | "prep"
  | "studies"
  | "studio"
  | "games";

export type BackendConnectionState =
  | { kind: "loading" }
  | { kind: "offline" }
  | { kind: "ok"; id: string; email: string | null }
  | { kind: "error"; message: string };

interface AppShellProps {
  section: NavSection;
  breadcrumb: string;
  subBreadcrumb?: string;
  children: ReactNode;
}

function formatSyncAge(iso?: string): string {
  if (!iso) return "Not synced yet";
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000),
  );
  if (diffSec < 60) return "Synced just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Synced ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Synced ${hrs}h ago`;
}

export function AppShell({
  section,
  breadcrumb,
  subBreadcrumb,
  children,
}: AppShellProps) {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState<string | null>(null);
  const [lichessHandle, setLichessHandle] = useState("");
  const [handleEditorOpen, setHandleEditorOpen] = useState(false);
  const [handleDraft, setHandleDraft] = useState("");
  const [chesscomDraft, setChesscomDraft] = useState("");

  const [isOnline, setIsOnline] = useState(true);
  const [backendState, setBackendState] = useState<BackendConnectionState>({
    kind: "loading",
  });
  const [mistakeCount, setMistakeCount] = useState(0);
  const [syncData, setSyncData] = useState<LichessSyncPayload | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const refreshMistakeBadge = useCallback(() => {
    const unresolved = getMistakeQueue().filter((m) => !m.solved).length;
    setMistakeCount(unresolved);
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      const onlineNow =
        typeof navigator !== "undefined" ? navigator.onLine : true;
      setIsOnline(onlineNow);
      refreshMistakeBadge();
      const cached = loadCachedLichessSync();
      if (cached && active) {
        setSyncData(cached);
        setLichessHandle((prev) => prev || cached.username);
      }

      if (!onlineNow) {
        if (active) setBackendState({ kind: "offline" });
        return;
      }

      apiFetch<{ id: string; email: string | null }>("/me")
        .then((me) => {
          if (active) setBackendState({ kind: "ok", ...me });
        })
        .catch((e: Error) => {
          if (active) {
            setBackendState(
              typeof navigator !== "undefined" && !navigator.onLine
                ? { kind: "offline" }
                : { kind: "error", message: e.message },
            );
          }
        });

      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!active || !user) return;

      setUserId(user.id);
      setEmail(user.email ?? null);
      const md = user.user_metadata ?? {};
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

      // Also check public.profiles if the table exists
      const { data: profileRow } = await supabase
        .from("profiles")
        .select("display_name, lichess_handles, chesscom_handles")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!active) return;

      if (profileRow?.display_name) resolvedName = profileRow.display_name;
      if (Array.isArray(profileRow?.lichess_handles) && profileRow.lichess_handles[0]) {
        resolvedHandle = profileRow.lichess_handles[0];
      }
      if (Array.isArray(profileRow?.chesscom_handles) && profileRow.chesscom_handles[0]) {
        resolvedChesscom = profileRow.chesscom_handles[0];
      }

      setDisplayName(resolvedName);
      setLichessHandle(resolvedHandle);
      setHandleDraft(resolvedHandle);
      setChesscomDraft(resolvedChesscom);

      // Hydrate OTB (CFC/FIDE) ratings & Studies from Supabase on new devices
      void syncUserCloudState(user).then((res) => {
        if (active && (res.otbHydrated || res.studiesHydrated)) {
          refreshMistakeBadge();
        }
      });

      if (cached && resolvedHandle && cached.username.toLowerCase() === resolvedHandle.toLowerCase()) {
        setSyncData(cached);
      } else if (cached && !resolvedHandle) {
        clearCachedLichessSync();
      }

      if (resolvedHandle) {
        const stale =
          !cached ||
          cached.username.toLowerCase() !== resolvedHandle.toLowerCase() ||
          Date.now() - new Date(cached.synced_at).getTime() > 15 * 60 * 1000;
        if (stale) {
          setSyncing(true);
          try {
            const fresh = await runLiveLichessSync(resolvedHandle);
            if (active) {
              setSyncData(fresh);
              setSyncError(null);
              refreshMistakeBadge();
            }
          } catch (err) {
            if (active) {
              setSyncError(err instanceof Error ? err.message : "Sync failed");
            }
          } finally {
            if (active) setSyncing(false);
          }
        }
      }
    }

    void bootstrap();

    function onSyncEvent(e: Event) {
      const detail = (e as CustomEvent<LichessSyncPayload>).detail;
      if (detail) setSyncData(detail);
    }
    function onMistakesEvent() {
      refreshMistakeBadge();
    }
    function onOnline() {
      setIsOnline(true);
      setSyncError(null);
      apiFetch<{ id: string; email: string | null }>("/me")
        .then((me) => {
          if (active) setBackendState({ kind: "ok", ...me });
        })
        .catch(() => {});
    }
    function onOffline() {
      setIsOnline(false);
      setBackendState({ kind: "offline" });
      setSyncError(null);
    }

    window.addEventListener(SYNC_EVENT, onSyncEvent);
    window.addEventListener(MISTAKES_EVENT, onMistakesEvent);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.removeEventListener(SYNC_EVENT, onSyncEvent);
      window.removeEventListener(MISTAKES_EVENT, onMistakesEvent);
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

    setLichessHandle(clean);
    setHandleEditorOpen(false);

    if (!clean) {
      clearCachedLichessSync();
      setSyncData(null);
      return;
    }

    setSyncing(true);
    try {
      const fresh = await runLiveLichessSync(clean);
      setSyncData(fresh);
      refreshMistakeBadge();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Could not sync Lichess handle");
    } finally {
      setSyncing(false);
    }
  }

  async function handleManualSync() {
    if (!isOnline) return;
    if (!lichessHandle) {
      setHandleEditorOpen(true);
      return;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      const fresh = await runLiveLichessSync(lichessHandle);
      setSyncData(fresh);
      refreshMistakeBadge();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Sync error");
    } finally {
      setSyncing(false);
    }
  }

  async function handleSignOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const initial = (displayName || email || "?").trim().charAt(0).toUpperCase();

  const navItems: {
    id: NavSection;
    href: string;
    label: string;
    shortLabel: string;
    badge?: number;
    icon: ReactNode;
  }[] = [
    {
      id: "dashboard",
      href: "/dashboard",
      label: "Dashboard",
      shortLabel: "Home",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.8" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8" />
        </svg>
      ),
    },
    {
      id: "mistakes",
      href: "/mistakes",
      label: "Mistake Queue",
      shortLabel: "Mistakes",
      badge: mistakeCount > 0 ? mistakeCount : undefined,
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0 3.75h.008v.008H12v-.008ZM10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        </svg>
      ),
    },
    {
      id: "openings",
      href: "/openings",
      label: "Opening Tree",
      shortLabel: "Openings",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 3v12m0 0a3 3 0 1 0 3 3M6 15a3 3 0 0 1 3-3h6a3 3 0 0 0 3-3V6m0 0a2.25 2.25 0 1 0 0-4.5A2.25 2.25 0 0 0 18 6Z" />
        </svg>
      ),
    },
    {
      id: "prep",
      href: "/prep",
      label: "Opponent Prep",
      shortLabel: "Prep",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="4" />
          <path strokeLinecap="round" d="M12 3v3m0 12v3M3 12h3m12 0h3" />
        </svg>
      ),
    },
    {
      id: "studies",
      href: "/studies",
      label: "Studies",
      shortLabel: "Studies",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" />
        </svg>
      ),
    },
    {
      id: "studio",
      href: "/studio",
      label: "Analysis Studio",
      shortLabel: "Studio",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2.5" />
          <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
        </svg>
      ),
    },
    {
      id: "games",
      href: "/games",
      label: "Games",
      shortLabel: "Games",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5.586a1 1 0 0 1 .707.293l5.414 5.414a1 1 0 0 1 .293.707V19a2 2 0 0 1-2 2Z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-[#F4F5F8] text-[#0B0F1A] lg:flex-row">
      {/* Desktop Left Sidebar — Royal Midnight Indigo (#0B0F1A) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:justify-between lg:border-r lg:border-slate-800/80 lg:bg-[#0B0F1A] lg:px-4 lg:py-6 lg:text-slate-200">
        <div className="space-y-7">
          <Link href="/dashboard" className="flex items-center gap-3 px-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4338CA] shadow-md shadow-indigo-950/60 ring-1 ring-indigo-400/30">
              <CrownedKingEmblem className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold tracking-tight text-white">
                Vyuham
              </p>
              <p className="truncate text-[11px] font-medium text-[#F59E0B]">
                Structured Chess Mastery
              </p>
            </div>
          </Link>

          <nav aria-label="Primary navigation" className="space-y-1">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <Link
                  key={item.id}
                  id={`nav-${item.id}`}
                  href={item.href}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all ${
                    active
                      ? "bg-[#4338CA] text-white shadow-sm shadow-indigo-950/50"
                      : "text-slate-300 hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span className={active ? "text-white" : "text-slate-400"}>
                      {item.icon}
                    </span>
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                        active
                          ? "bg-[#F59E0B] text-[#0B0F1A]"
                          : "bg-[#F59E0B]/20 text-[#F59E0B]"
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

        {/* Account Footer with Clean Sign-Out Icon */}
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#4338CA]/35 text-xs font-bold text-indigo-200 ring-1 ring-indigo-400/30">
                {initial}
                <span
                  title={
                    backendState.kind === "ok"
                      ? "FastAPI connected"
                      : backendState.kind === "offline"
                        ? "Offline Tournament Mode (cached drills & Stockfish active)"
                        : backendState.kind === "loading"
                          ? "Connecting to API…"
                          : `API error: ${backendState.message}`
                  }
                  className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0B0F1A] ${
                    backendState.kind === "ok"
                      ? "bg-emerald-400"
                      : backendState.kind === "loading" ||
                          backendState.kind === "offline"
                        ? "bg-[#F59E0B]"
                        : "bg-rose-400"
                  }`}
                />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">
                  {displayName || email || "Account"}
                </p>
                {email && (
                  <p className="truncate text-[11px] text-slate-400">{email}</p>
                )}
              </div>
            </div>

            <button
              id="sign-out-btn"
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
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

      {/* Main Column with Sticky Top Bar */}
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col overflow-x-clip pb-24 lg:pb-0 lg:pl-64">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/92 pt-[env(safe-area-inset-top)] backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 lg:px-8">
            {/* Left: Mobile Brand + Breadcrumbs */}
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
              <Link
                href="/dashboard"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#4338CA] lg:hidden"
                aria-label="Vyuham Chess Home"
              >
                <CrownedKingEmblem className="h-4 w-4" />
              </Link>

              <nav
                aria-label="Breadcrumb"
                className="hidden min-w-0 items-center gap-1.5 text-xs sm:flex sm:text-sm"
              >
                <Link
                  href="/dashboard"
                  className="shrink-0 font-medium text-slate-400 transition-colors hover:text-slate-700"
                >
                  Vyuham
                </Link>
                <span className="shrink-0 text-slate-300" aria-hidden="true">
                  /
                </span>
                <span className="min-w-0 truncate font-semibold text-[#0B0F1A]">
                  {breadcrumb}
                </span>
                {subBreadcrumb && (
                  <>
                    <span className="hidden shrink-0 text-slate-300 md:inline" aria-hidden="true">
                      /
                    </span>
                    <span className="hidden min-w-0 truncate text-xs font-medium text-slate-500 md:inline">
                      {subBreadcrumb}
                    </span>
                  </>
                )}
              </nav>
            </div>

            {/* Right: Offline Pill or Dynamic Lichess Handle + Sync Icon + '+ Import' CTA */}
            <div className="relative flex shrink-0 items-center gap-1.5 sm:gap-2.5">
              {!isOnline ? (
                <span
                  title="Offline Tournament Mode: cached Opening Drills, Opponent Prep Watchlist, Studies, and Stockfish 19 work without Wi-Fi."
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 sm:px-3"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#F59E0B]" />
                  <span className="sm:hidden">Offline</span>
                  <span className="hidden sm:inline">Offline · Tournament Mode</span>
                </span>
              ) : lichessHandle ? (
                <div className="flex items-center rounded-full border border-slate-200 bg-slate-50/90 text-xs transition-colors hover:border-indigo-300">
                  <button
                    type="button"
                    onClick={() => {
                      setHandleDraft(lichessHandle);
                      setHandleEditorOpen((v) => !v);
                    }}
                    title="Change connected Lichess handle"
                    className="flex items-center gap-1.5 rounded-l-full py-1.5 pl-2.5 pr-1.5 sm:gap-2 sm:pl-3 sm:pr-2"
                  >
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        syncing
                          ? "animate-pulse bg-[#F59E0B]"
                          : syncError
                            ? "bg-rose-500"
                            : syncData
                              ? "bg-emerald-500"
                              : "bg-slate-400"
                      }`}
                    />
                    <span className="max-w-[7.5rem] truncate font-semibold text-slate-800 sm:max-w-[9rem]">
                      @{syncData?.username ?? lichessHandle}
                    </span>
                    <span className="hidden text-slate-400 sm:inline">·</span>
                    <span className="hidden text-[11px] text-slate-500 sm:inline">
                      {syncing
                        ? "Syncing…"
                        : syncError
                          ? "Sync error"
                          : formatSyncAge(syncData?.synced_at)}
                    </span>
                  </button>
                  <span className="h-4 w-px bg-slate-200" aria-hidden="true" />
                  <button
                    id="sync-games-btn"
                    type="button"
                    disabled={syncing || !isOnline}
                    onClick={handleManualSync}
                    title="Sync Games"
                    aria-label="Sync Games"
                    className="mr-0.5 inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-indigo-50 hover:text-[#4338CA] disabled:opacity-60"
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
              ) : (
                <button
                  type="button"
                  onClick={() => setHandleEditorOpen((v) => !v)}
                  className="whitespace-nowrap rounded-xl border border-dashed border-indigo-300 bg-indigo-50/60 px-2.5 py-1.5 text-xs font-semibold text-[#4338CA] hover:bg-indigo-50 sm:px-3"
                >
                  <span className="sm:hidden">Lichess</span>
                  <span className="hidden sm:inline">Connect Lichess</span>
                </button>
              )}

              <button
                id="import-scan-cta-btn"
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#4338CA] px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#3730A3] sm:px-3.5 sm:py-2"
              >
                <span className="sm:hidden">+ Import</span>
                <span className="hidden sm:inline">+ Import / Scan OTB</span>
              </button>

              <button
                id="mobile-sign-out-btn"
                type="button"
                onClick={handleSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 lg:hidden"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9" />
                </svg>
              </button>

              {/* Inline Lichess & Chess.com Handle Config Popover */}
              {handleEditorOpen && (
                <form
                  onSubmit={saveHandleAndSync}
                  className="absolute right-0 top-12 z-40 w-[min(19rem,calc(100vw-1.5rem))] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="top-lichess-handle"
                      className="block text-xs font-bold text-slate-900"
                    >
                      Linked Chess Accounts
                    </label>
                    <a
                      href="/api/auth/lichess/start?next=/dashboard"
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-[#4338CA] transition-colors hover:bg-indigo-100"
                    >
                      Lichess OAuth ↗
                    </a>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Connect with Lichess OAuth or save your handles to sync ratings and games.
                  </p>
                  <input
                    id="top-lichess-handle"
                    type="text"
                    value={handleDraft}
                    onChange={(e) => setHandleDraft(e.target.value)}
                    placeholder="Lichess username"
                    autoFocus
                    className="mt-2.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none focus:ring-3 focus:ring-[#4338CA]/15"
                  />
                  <label
                    htmlFor="top-chesscom-handle"
                    className="mt-2.5 block text-[11px] font-semibold text-slate-700"
                  >
                    Chess.com Handle <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="top-chesscom-handle"
                    type="text"
                    value={chesscomDraft}
                    onChange={(e) => setChesscomDraft(e.target.value)}
                    placeholder="Chess.com username"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none focus:ring-3 focus:ring-[#4338CA]/15"
                  />
                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setHandleEditorOpen(false)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3730A3]"
                    >
                      Save &amp; Sync
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </header>

        <InstallPwaBanner />

        <div className="flex-1">{children}</div>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-7 border-t border-slate-200 bg-white/95 px-0.5 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden"
      >
        {navItems.map((item) => {
          const active = section === item.id;
          return (
            <Link
              key={item.id}
              id={`mobile-nav-${item.id}`}
              href={item.href}
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[9px] font-semibold transition-colors sm:text-[10px] ${
                active ? "text-[#4338CA]" : "text-slate-500 hover:text-slate-900"
              }`}
            >
              {item.icon}
              <span className="truncate">{item.shortLabel}</span>
              {item.badge !== undefined && (
                <span className="absolute right-1/2 top-0.5 translate-x-4 rounded-full bg-[#F59E0B] px-1.5 font-mono text-[9px] font-bold text-[#0B0F1A]">
                  {item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <ImportScanModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        defaultPlayerName={lichessHandle || displayName}
      />
    </div>
  );
}
