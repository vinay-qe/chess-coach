"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  VYUHAM_NAV,
  isSubItemActive,
  type NavItem,
  type NavSection,
} from "@/lib/navigation/navConfig";
import { isGuestAllowedHref } from "@/lib/auth/guestAccess";

interface DesktopNavMenuProps {
  section: NavSection;
  mistakeCount: number;
  items?: readonly NavItem[];
  onCrossRouteNavigate?: (targetHref: string) => void;
  isGuestMode?: boolean;
  showGate0Nav?: boolean;
  onLockedNavigate?: (label: string, href: string) => void;
}

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]";

function basePath(href: string): string {
  return href.split("?")[0] || "/";
}

function LockIcon({ className = "h-3 w-3 shrink-0" }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path strokeLinecap="round" d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function DesktopNavMenu({
  section,
  mistakeCount,
  items = VYUHAM_NAV,
  onCrossRouteNavigate,
  isGuestMode = false,
  showGate0Nav = false,
  onLockedNavigate,
}: DesktopNavMenuProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchQuery = searchParams.toString();

  const [openMenuId, setOpenMenuId] = useState<NavSection | null>(null);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedByHoverRef = useRef<{ id: NavSection; at: number } | null>(null);
  const prefetchedRef = useRef<Set<string>>(new Set());
  const navRef = useRef<HTMLElement | null>(null);
  const chevronRefs = useRef<Partial<Record<NavSection, HTMLButtonElement | null>>>({});
  const menuRefs = useRef<Partial<Record<NavSection, HTMLDivElement | null>>>({});

  const getVisibleChildren = useCallback(
    (item: NavItem) =>
      (item.children ?? []).filter((sub) => showGate0Nav || sub.id !== "learn-gate0"),
    [showGate0Nav],
  );

  const cancelOpenTimer = () => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  };

  const prefetchHref = useCallback(
    (href: string) => {
      if (!href || prefetchedRef.current.has(href)) return;
      if (isGuestMode && !isGuestAllowedHref(href)) return;
      prefetchedRef.current.add(href);
      try {
        router.prefetch(href);
      } catch {
        // Ignore transient prefetch errors
      }
    },
    [isGuestMode, router],
  );

  const prefetchGroup = useCallback(
    (item: NavItem) => {
      prefetchHref(item.href);
      for (const sub of getVisibleChildren(item)) {
        const subBase = basePath(sub.href);
        if (subBase !== pathname) {
          prefetchHref(subBase);
        }
        prefetchHref(sub.href);
      }
    },
    [getVisibleChildren, pathname, prefetchHref],
  );

  // Eagerly warm every top-level & submenu route chunk during browser idle time
  useEffect(() => {
    const paths = new Set<string>();
    for (const item of items) {
      const itemBase = basePath(item.href);
      if (itemBase !== pathname && (!isGuestMode || isGuestAllowedHref(itemBase))) {
        paths.add(itemBase);
      }
      for (const sub of getVisibleChildren(item)) {
        const subBase = basePath(sub.href);
        if (subBase !== pathname && (!isGuestMode || isGuestAllowedHref(subBase))) {
          paths.add(subBase);
        }
      }
    }
    const run = () => {
      for (const p of paths) prefetchHref(p);
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(run, { timeout: 1200 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(run, 250);
    return () => window.clearTimeout(timer);
  }, [getVisibleChildren, isGuestMode, items, pathname, prefetchHref]);

  const handleNavLinkClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    href: string,
    label: string,
  ) => {
    cancelOpenTimer();
    setOpenMenuId(null);
    openedByHoverRef.current = null;

    if (isGuestMode && !isGuestAllowedHref(href)) {
      e.preventDefault();
      onLockedNavigate?.(label, href);
      return;
    }

    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }

    const targetPath = basePath(href);
    if (targetPath === pathname) {
      // Instant 0ms same-route submenu switch: Next.js App Router syncs useSearchParams() locally
      e.preventDefault();
      window.history.pushState(null, "", href);
      return;
    }

    onCrossRouteNavigate?.(href);
  };

  const cancelCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelOpenTimer();
    cancelCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setOpenMenuId(null);
      openedByHoverRef.current = null;
    }, 140);
  };

  useEffect(() => {
    return () => {
      cancelOpenTimer();
      cancelCloseTimer();
    };
  }, []);

  useEffect(() => {
    if (!openMenuId) return;
    const dismiss = () => {
      cancelOpenTimer();
      setOpenMenuId(null);
      openedByHoverRef.current = null;
    };
    window.addEventListener("scroll", dismiss, { passive: true });
    window.addEventListener("blur", dismiss);
    window.addEventListener("popstate", dismiss);
    return () => {
      window.removeEventListener("scroll", dismiss);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("popstate", dismiss);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!openMenuId) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
        openedByHoverRef.current = null;
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
        openedByHoverRef.current = null;
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [openMenuId]);

  const focusMenuItem = (itemId: NavSection, index: number) => {
    const container = menuRefs.current[itemId];
    if (!container) return;
    const items = Array.from(
      container.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    if (items.length === 0) return;
    const wrapped = (index + items.length) % items.length;
    items[wrapped]?.focus();
  };

  const handleChevronKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    itemId: NavSection,
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      cancelCloseTimer();
      openedByHoverRef.current = null;
      setOpenMenuId((curr) => {
        const next = curr === itemId ? null : itemId;
        if (next === itemId) {
          requestAnimationFrame(() => focusMenuItem(itemId, 0));
        }
        return next;
      });
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      cancelCloseTimer();
      openedByHoverRef.current = null;
      setOpenMenuId(itemId);
      requestAnimationFrame(() => focusMenuItem(itemId, 0));
    } else if (e.key === "Escape" && openMenuId === itemId) {
      e.preventDefault();
      setOpenMenuId(null);
      openedByHoverRef.current = null;
      chevronRefs.current[itemId]?.focus();
    }
  };

  const handleMenuKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    itemId: NavSection,
  ) => {
    const container = menuRefs.current[itemId];
    if (!container) return;
    const items = Array.from(
      container.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    const activeIndex = items.findIndex((el) => el === document.activeElement);

    if (e.key === "Escape") {
      e.preventDefault();
      setOpenMenuId(null);
      openedByHoverRef.current = null;
      chevronRefs.current[itemId]?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusMenuItem(itemId, activeIndex + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusMenuItem(itemId, activeIndex <= 0 ? items.length - 1 : activeIndex - 1);
    }
  };

  const renderLabel = (item: NavItem) => {
    const badge = item.badgeKey === "mistakesDue" && mistakeCount > 0 ? mistakeCount : undefined;
    return (
      <>
        <span className="min-[1800px]:hidden">
          {item.shortLabel === "Home" ? "Dashboard" : item.shortLabel}
        </span>
        <span className="hidden min-[1800px]:inline">{item.label}</span>
        {badge !== undefined && (
          <span className="ml-0.5 font-mono text-[11px] font-bold tabular-nums text-[#FBBF24]">
            ({badge})
          </span>
        )}
      </>
    );
  };

  return (
    <nav
      ref={navRef}
      aria-label="Primary navigation"
      className="ml-1.5 hidden shrink-0 items-center gap-0.5 xl:flex 2xl:ml-2 2xl:gap-1"
    >
      {items.map((item) => {
        const active = section === item.id;
        const visibleChildren = getVisibleChildren(item);
        const hasChildren = visibleChildren.length > 0;
        const isOpen = openMenuId === item.id;
        const itemLocked = isGuestMode && !isGuestAllowedHref(item.href);

        if (!hasChildren) {
          return (
            <Link
              key={`topnav-${item.id}`}
              id={`topnav-${item.id}`}
              href={item.href}
              prefetch={itemLocked ? false : true}
              title={itemLocked ? `Sign in to unlock ${item.label}` : item.label}
              data-guest-locked={itemLocked ? "true" : undefined}
              onMouseEnter={() => {
                if (!itemLocked) prefetchHref(item.href);
              }}
              onFocus={() => {
                if (!itemLocked) prefetchHref(item.href);
              }}
              onClick={(e) => handleNavLinkClick(e, item.href, item.label)}
              className={`relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-5 text-[12px] font-medium transition-colors 2xl:px-2.5 2xl:text-[13px] ${FOCUS_RING_CLASS} ${
                active
                  ? "font-semibold text-[#FBBF24] after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[#F59E0B]"
                  : itemLocked
                    ? "text-[#64748B] hover:text-[#CBD5E1]"
                    : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {renderLabel(item)}
              {itemLocked && <LockIcon className="h-[11px] w-[11px] shrink-0 text-[#64748B]" />}
            </Link>
          );
        }

        return (
          <div
            key={`topnav-group-${item.id}`}
            className="relative flex shrink-0 items-center"
            onMouseEnter={() => {
              cancelCloseTimer();
              cancelOpenTimer();
              prefetchGroup(item);
              if (openMenuId !== item.id) {
                openTimerRef.current = setTimeout(() => {
                  openedByHoverRef.current = { id: item.id, at: Date.now() };
                  setOpenMenuId(item.id);
                  openTimerRef.current = null;
                }, 110);
              }
            }}
            onFocus={() => prefetchGroup(item)}
            onMouseLeave={scheduleClose}
          >
            <Link
              id={`topnav-${item.id}`}
              href={item.href}
              prefetch={itemLocked ? false : true}
              title={itemLocked ? `Sign in to unlock ${item.label}` : item.label}
              data-guest-locked={itemLocked ? "true" : undefined}
              onClick={(e) => handleNavLinkClick(e, item.href, item.label)}
              className={`relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-l-md py-5 pl-1.5 pr-0.5 text-[12px] font-medium transition-colors 2xl:pl-2.5 2xl:pr-1 2xl:text-[13px] ${FOCUS_RING_CLASS} ${
                active
                  ? "font-semibold text-[#FBBF24] after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[#F59E0B]"
                  : itemLocked
                    ? "text-[#64748B] hover:text-[#CBD5E1]"
                    : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {renderLabel(item)}
              {itemLocked && <LockIcon className="h-[11px] w-[11px] shrink-0 text-[#64748B]" />}
            </Link>
            <button
              ref={(el) => {
                chevronRefs.current[item.id] = el;
              }}
              type="button"
              data-testid={`nav-chevron-${item.id}`}
              aria-expanded={isOpen}
              aria-haspopup="menu"
              aria-label={`Toggle ${item.shortLabel} submenu`}
              onClick={() => {
                cancelOpenTimer();
                cancelCloseTimer();
                prefetchGroup(item);
                const recentHover = openedByHoverRef.current;
                if (
                  recentHover &&
                  recentHover.id === item.id &&
                  Date.now() - recentHover.at < 500
                ) {
                  // Pin submenu open rather than instantly closing a freshly hovered menu
                  openedByHoverRef.current = null;
                  setOpenMenuId(item.id);
                  return;
                }
                openedByHoverRef.current = null;
                setOpenMenuId((curr) => (curr === item.id ? null : item.id));
              }}
              onKeyDown={(e) => handleChevronKeyDown(e, item.id)}
              className={`inline-flex h-7 w-4 shrink-0 items-center justify-center rounded-r-md transition-colors 2xl:w-5 ${FOCUS_RING_CLASS} ${
                active || isOpen
                  ? "text-[#FBBF24]"
                  : "text-[#64748B] hover:text-[#F8FAFC]"
              }`}
            >
              <svg
                className={`h-3 w-3 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
              </svg>
            </button>

            {isOpen && (
              <div
                ref={(el) => {
                  menuRefs.current[item.id] = el;
                }}
                role="menu"
                data-testid={`nav-submenu-${item.id}`}
                onKeyDown={(e) => handleMenuKeyDown(e, item.id)}
                className="absolute left-0 top-full z-50 mt-0 min-w-[235px] rounded-lg border border-slate-700/80 bg-[#1E293B] py-1.5 shadow-xl"
              >
                {visibleChildren.map((sub) => {
                  const subActive = isSubItemActive(sub.href, pathname, searchQuery);
                  const subLocked = isGuestMode && !isGuestAllowedHref(sub.href);
                  return (
                    <Link
                      key={sub.id}
                      role="menuitem"
                      href={sub.href}
                      prefetch={subLocked ? false : true}
                      data-testid={`nav-subitem-${sub.id}`}
                      data-guest-locked={subLocked ? "true" : undefined}
                      onMouseEnter={() => {
                        if (!subLocked) prefetchHref(sub.href);
                      }}
                      onClick={(e) => handleNavLinkClick(e, sub.href, sub.label)}
                      className={`block px-3 py-2 text-left transition-colors ${FOCUS_RING_CLASS} ${
                        subActive
                          ? "bg-[#F59E0B]/15 text-[#FBBF24]"
                          : subLocked
                            ? "text-[#94A3B8] hover:bg-[#334155]/60 hover:text-[#E2E8F0]"
                            : "text-[#E2E8F0] hover:bg-[#334155]/80 hover:text-[#F8FAFC]"
                      }`}
                    >
                      <span className="flex items-center justify-between gap-2 whitespace-nowrap text-xs font-semibold">
                        <span>{sub.label}</span>
                        {subLocked && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#475569] bg-[#0F172A]/80 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#94A3B8]">
                            <LockIcon className="h-2.5 w-2.5" />
                            Account
                          </span>
                        )}
                      </span>
                      {sub.description && (
                        <span className="mt-0.5 block text-[11px] leading-tight text-[#94A3B8]">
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
    </nav>
  );
}
