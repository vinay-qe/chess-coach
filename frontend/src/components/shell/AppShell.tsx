"use client";

import type { ReactNode } from "react";
import Link from "next/link";

export type ActivePanel = "moves" | "import" | "saved" | "profile";

export type BackendConnectionState =
  | { kind: "loading" }
  | { kind: "ok"; id: string; email: string | null }
  | { kind: "error"; message: string };

interface AppShellProps {
  displayName: string;
  email: string | null;
  backendState: BackendConnectionState;
  currentSection?: "dashboard" | "studies";
  activePanel?: ActivePanel;
  savedCount?: number;
  studiesCount?: number;
  onSelectPanel?: (panel: ActivePanel) => void;
  onSignOut: () => void;
  children: ReactNode;
}

const KNIGHT_PATH =
  "M19 22H5v-2h14v2M17.16 8.26A4.96 4.96 0 0 0 15 5.19V3h-3v2.26c-1.16.32-2.22.97-3.04 1.88L6.5 9.83c-.64.7-.99 1.61-.99 2.56V14h3.5l1.5-2h2.5l-1.5 4.5H7v2h11v-2h-1.88l1.64-4.92c.38-1.14.12-2.4-.6-3.32Z";

const UPCOMING_MODULES = [
  { id: "engine", label: "Stockfish Review", tag: "Phase 2" },
  { id: "scan", label: "Score Sheet Scan", tag: "Phase 3" },
  { id: "puzzles", label: "Blunder Puzzles", tag: "Phase 4" },
];

export function AppShell({
  displayName,
  email,
  backendState,
  currentSection = "dashboard",
  activePanel = "moves",
  savedCount = 0,
  studiesCount = 0,
  onSelectPanel,
  onSignOut,
  children,
}: AppShellProps) {
  const initial = (displayName || email || "C").trim().charAt(0).toUpperCase();

  const dashboardPanels: {
    id: ActivePanel;
    label: string;
    shortLabel: string;
    badge?: number;
    icon: ReactNode;
  }[] = [
    {
      id: "moves",
      label: "Analysis Studio",
      shortLabel: "Studio",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
        </svg>
      ),
    },
    {
      id: "import",
      label: "Import Game",
      shortLabel: "Import",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0-4 4m4-4 4 4M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
        </svg>
      ),
    },
    {
      id: "saved",
      label: "Notebook",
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
      label: "Coach & Handles",
      shortLabel: "Profile",
      icon: (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 14a7 7 0 0 0-7 7h14a7 7 0 0 0-7-7Z" />
        </svg>
      ),
    },
  ];

  const studiesIcon = (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
    </svg>
  );

  const isStudiesActive = currentSection === "studies";

  return (
    <div className="flex min-h-dvh flex-col bg-[#f5f4ef] text-slate-900 lg:flex-row">
      {/* Desktop Deep Obsidian-Forest Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:justify-between lg:bg-[#0e1412] lg:px-4 lg:py-6 lg:text-stone-200">
        <div className="space-y-8">
          {/* Brand */}
          <Link href="/dashboard" className="flex items-center gap-3 px-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-md shadow-black/30">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d={KNIGHT_PATH} />
              </svg>
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold tracking-tight text-white">Chess Coach</p>
              <p className="truncate text-[11px] font-medium tracking-wide text-emerald-400/90">
                Personal Studio
              </p>
            </div>
          </Link>

          {/* Active Workspace Nav */}
          <nav aria-label="Primary workspace navigation" className="space-y-1">
            <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-stone-500">
              Training
            </p>

            {/* Lichess Studies & Drill Route */}
            <Link
              id="nav-studies"
              href="/studies"
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] font-medium transition-all ${
                isStudiesActive
                  ? "bg-emerald-500/16 text-emerald-300"
                  : "text-stone-300 hover:bg-white/5 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <span className={isStudiesActive ? "text-emerald-400" : "text-stone-400"}>
                  {studiesIcon}
                </span>
                Studies &amp; Drill
              </span>
              {studiesCount > 0 && (
                <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-stone-200">
                  {studiesCount}
                </span>
              )}
            </Link>

            {dashboardPanels.map((item) => {
              const active = currentSection === "dashboard" && activePanel === item.id;
              if (currentSection === "dashboard" && onSelectPanel) {
                return (
                  <button
                    key={item.id}
                    id={`nav-${item.id}`}
                    type="button"
                    onClick={() => onSelectPanel(item.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] font-medium transition-all ${
                      active
                        ? "bg-emerald-500/16 text-emerald-300"
                        : "text-stone-300 hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className={active ? "text-emerald-400" : "text-stone-400"}>
                        {item.icon}
                      </span>
                      {item.label}
                    </span>
                    {item.badge !== undefined && (
                      <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-stone-200">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              }
              return (
                <Link
                  key={item.id}
                  id={`nav-${item.id}`}
                  href={`/dashboard?panel=${item.id}`}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] font-medium text-stone-300 transition-all hover:bg-white/5 hover:text-white"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="text-stone-400">{item.icon}</span>
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-stone-200">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Upcoming Phase Modules */}
          <div className="space-y-1">
            <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-stone-500">
              Coming Next
            </p>
            {UPCOMING_MODULES.map((mod) => (
              <div
                key={mod.id}
                className="flex items-center justify-between rounded-xl px-3 py-2 text-xs text-stone-500"
              >
                <span>{mod.label}</span>
                <span className="rounded-md bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-stone-400">
                  {mod.tag}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Account & Cloud Status Footer */}
        <div className="rounded-2xl bg-white/[0.04] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-bold text-emerald-300">
                {initial}
                <span
                  title={
                    backendState.kind === "ok"
                      ? "Coach API connected"
                      : backendState.kind === "loading"
                        ? "Connecting to API…"
                        : `API error: ${backendState.message}`
                  }
                  className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0e1412] ${
                    backendState.kind === "ok"
                      ? "bg-emerald-400"
                      : backendState.kind === "loading"
                        ? "bg-amber-400"
                        : "bg-rose-400"
                  }`}
                />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">
                  {displayName || "Player"}
                </p>
                {email && <p className="truncate text-[11px] text-stone-400">{email}</p>}
              </div>
            </div>
            <button
              id="sign-out-btn"
              type="button"
              onClick={onSignOut}
              title="Sign out"
              className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium text-stone-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              Out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between bg-[#0e1412] px-4 py-3 text-white lg:hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={KNIGHT_PATH} />
            </svg>
          </div>
          <span className="text-sm font-bold tracking-tight">Chess Coach</span>
        </div>
        <button
          id="mobile-sign-out-btn"
          type="button"
          onClick={onSignOut}
          className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-stone-200 hover:text-white"
        >
          Sign out
        </button>
      </header>

      {/* Main Studio Area */}
      <div className="flex-1 pb-20 lg:pb-0 lg:pl-64">{children}</div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile workspace navigation"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-stone-200 bg-white/95 px-1.5 py-1.5 backdrop-blur-md lg:hidden"
      >
        <Link
          id="mobile-nav-studies"
          href="/studies"
          className={`relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium transition-colors ${
            isStudiesActive ? "text-emerald-700" : "text-slate-500 hover:text-slate-900"
          }`}
        >
          {studiesIcon}
          <span>Studies</span>
        </Link>

        {dashboardPanels.map((item) => {
          const active = currentSection === "dashboard" && activePanel === item.id;
          if (currentSection === "dashboard" && onSelectPanel) {
            return (
              <button
                key={item.id}
                id={`mobile-nav-${item.id}`}
                type="button"
                onClick={() => onSelectPanel(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium transition-colors ${
                  active ? "text-emerald-700" : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {item.icon}
                <span>{item.shortLabel}</span>
              </button>
            );
          }
          return (
            <Link
              key={item.id}
              id={`mobile-nav-${item.id}`}
              href={`/dashboard?panel=${item.id}`}
              className="relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-slate-500 transition-colors hover:text-slate-900"
            >
              {item.icon}
              <span>{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
