"use client";

import type { ReactNode } from "react";

export type ActivePanel = "moves" | "import" | "saved" | "profile";

export type BackendConnectionState =
  | { kind: "loading" }
  | { kind: "ok"; id: string; email: string | null }
  | { kind: "error"; message: string };

interface AppShellProps {
  displayName: string;
  email: string | null;
  backendState: BackendConnectionState;
  activePanel: ActivePanel;
  savedCount: number;
  onSelectPanel: (panel: ActivePanel) => void;
  onSignOut: () => void;
  children: ReactNode;
}

const KNIGHT_PATH =
  "M19 22H5v-2h14v2M17.16 8.26A4.96 4.96 0 0 0 15 5.19V3h-3v2.26c-1.16.32-2.22.97-3.04 1.88L6.5 9.83c-.64.7-.99 1.61-.99 2.56V14h3.5l1.5-2h2.5l-1.5 4.5H7v2h11v-2h-1.88l1.64-4.92c.38-1.14.12-2.4-.6-3.32Z";

const UPCOMING_MODULES = [
  { id: "studies", label: "Studies & Drill", tag: "Next" },
  { id: "engine", label: "Stockfish Review", tag: "Phase 2" },
  { id: "scan", label: "Score Sheet Scan", tag: "Phase 3" },
  { id: "puzzles", label: "Blunder Puzzles", tag: "Phase 4" },
];

export function AppShell({
  displayName,
  email,
  backendState,
  activePanel,
  savedCount,
  onSelectPanel,
  onSignOut,
  children,
}: AppShellProps) {
  const initial = (displayName || email || "C").trim().charAt(0).toUpperCase();

  const navItems: {
    id: ActivePanel;
    label: string;
    shortLabel: string;
    badge?: number;
    icon: ReactNode;
  }[] = [
    {
      id: "moves",
      label: "Board Workbench",
      shortLabel: "Board",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2.5" />
          <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
        </svg>
      ),
    },
    {
      id: "import",
      label: "Load PGN / FEN",
      shortLabel: "Import",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0-4 4m4-4 4 4M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
        </svg>
      ),
    },
    {
      id: "saved",
      label: "Saved Games",
      shortLabel: "Saved",
      badge: savedCount > 0 ? savedCount : undefined,
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-3.5L5 21V5Z" />
        </svg>
      ),
    },
    {
      id: "profile",
      label: "Coach & Profile",
      shortLabel: "Profile",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 14a7 7 0 0 0-7 7h14a7 7 0 0 0-7-7Z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 text-slate-900 lg:flex-row">
      {/* Desktop Dark Slate Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:justify-between lg:border-r lg:border-slate-800/80 lg:bg-slate-950 lg:px-4 lg:py-5 lg:text-slate-200">
        <div className="space-y-7">
          {/* Brand */}
          <div className="flex items-center gap-3 px-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d={KNIGHT_PATH} />
              </svg>
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold tracking-tight text-white">Chess Coach</p>
              <p className="truncate text-[11px] font-medium uppercase tracking-wider text-emerald-400">
                Training Portal
              </p>
            </div>
          </div>

          {/* Active Workspace Nav */}
          <nav aria-label="Primary workspace navigation" className="space-y-1">
            <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Workspace
            </p>
            {navItems.map((item) => {
              const active = activePanel === item.id;
              return (
                <button
                  key={item.id}
                  id={`nav-${item.id}`}
                  type="button"
                  onClick={() => onSelectPanel(item.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                    active
                      ? "bg-emerald-600/15 text-emerald-300"
                      : "text-slate-300 hover:bg-slate-900 hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span className={active ? "text-emerald-400" : "text-slate-400"}>
                      {item.icon}
                    </span>
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Upcoming Phase Modules (honest roadmap status, no dead links) */}
          <div className="space-y-1">
            <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Roadmap Modules
            </p>
            {UPCOMING_MODULES.map((mod) => (
              <div
                key={mod.id}
                className="flex items-center justify-between rounded-xl px-3 py-2 text-xs text-slate-500"
              >
                <span>{mod.label}</span>
                <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {mod.tag}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Account & Backend Status Footer */}
        <div className="space-y-3 border-t border-slate-800/80 pt-4">
          <div className="flex items-center justify-between rounded-xl bg-slate-900/90 px-3 py-2 text-xs">
            <span className="text-slate-400">FastAPI</span>
            {backendState.kind === "loading" && (
              <span className="flex items-center gap-1.5 text-amber-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                Checking…
              </span>
            )}
            {backendState.kind === "ok" && (
              <span className="flex items-center gap-1.5 font-medium text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Connected
              </span>
            )}
            {backendState.kind === "error" && (
              <span
                className="flex items-center gap-1.5 text-rose-400"
                title={backendState.message}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                Offline
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-emerald-400">
                {initial}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">
                  {displayName || "Player"}
                </p>
                {email && <p className="truncate text-[11px] text-slate-400">{email}</p>}
              </div>
            </div>
            <button
              id="sign-out-btn"
              type="button"
              onClick={onSignOut}
              title="Sign out"
              className="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-slate-900 hover:text-white"
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3 text-white lg:hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={KNIGHT_PATH} />
            </svg>
          </div>
          <div>
            <span className="text-sm font-bold tracking-tight">Chess Coach</span>
            <span className="ml-2 inline-flex items-center gap-1 text-[11px] text-slate-400">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  backendState.kind === "ok"
                    ? "bg-emerald-400"
                    : backendState.kind === "loading"
                      ? "bg-amber-400"
                      : "bg-rose-400"
                }`}
              />
              {backendState.kind === "ok" ? "API OK" : backendState.kind === "loading" ? "…" : "Offline"}
            </span>
          </div>
        </div>
        <button
          id="mobile-sign-out-btn"
          type="button"
          onClick={onSignOut}
          className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white"
        >
          Sign out
        </button>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 pb-20 lg:pb-0 lg:pl-64">{children}</div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile workspace navigation"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-slate-200 bg-white/95 px-2 py-1.5 backdrop-blur-md lg:hidden"
      >
        {navItems.map((item) => {
          const active = activePanel === item.id;
          return (
            <button
              key={item.id}
              id={`mobile-nav-${item.id}`}
              type="button"
              onClick={() => onSelectPanel(item.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                active ? "text-emerald-700" : "text-slate-500 hover:text-slate-900"
              }`}
            >
              {item.icon}
              <span>{item.shortLabel}</span>
              {item.badge !== undefined && (
                <span className="absolute right-3 top-1 rounded-full bg-emerald-600 px-1.5 font-mono text-[9px] text-white">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
