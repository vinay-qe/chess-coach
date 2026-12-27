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

interface DesktopNavMenuProps {
  section: NavSection;
  mistakeCount: number;
  onCrossRouteNavigate?: (targetHref: string) => void;
}

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]";

function basePath(href: string): string {
  return href.split("?")[0] || "/";
}

export function DesktopNavMenu({
  section,
  mistakeCount,
  onCrossRouteNavigate,
}: DesktopNavMenuProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchQuery = searchParams.toString();

  const [openMenuId, setOpenMenuId] = useState<NavSection | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedByHoverRef = useRef<{ id: NavSection; at: number } | null>(null);
  const prefetchedRef = useRef<Set<string>>(new Set());
  const navRef = useRef<HTMLElement | null>(null);
  const chevronRefs = useRef<Partial<Record<NavSection, HTMLButtonElement | null>>>({});
  const menuRefs = useRef<Partial<Record<NavSection, HTMLDivElement | null>>>({});

  const prefetchHref = useCallback(
    (href: string) => {
      if (!href || prefetchedRef.current.has(href)) return;
      prefetchedRef.current.add(href);
      try {
        router.prefetch(href);
      } catch {
        // Ignore transient prefetch errors
      }
    },
    [router],
  );

  const prefetchGroup = useCallback(
    (item: NavItem) => {
      prefetchHref(item.href);
      for (const sub of item.children ?? []) {
        const subBase = basePath(sub.href);
        if (subBase !== pathname) {
          prefetchHref(subBase);
        }
        prefetchHref(sub.href);
      }
    },
    [pathname, prefetchHref],
  );

  // Eagerly warm every top-level & submenu route chunk during browser idle time
  useEffect(() => {
    const paths = new Set<string>();
    for (const item of VYUHAM_NAV) {
      const itemBase = basePath(item.href);
      if (itemBase !== pathname) paths.add(itemBase);
      for (const sub of item.children ?? []) {
        const subBase = basePath(sub.href);
        if (subBase !== pathname) paths.add(subBase);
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
  }, [pathname, prefetchHref]);

  const handleNavLinkClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    href: string,
  ) => {
    setOpenMenuId(null);
    openedByHoverRef.current = null;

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
    cancelCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setOpenMenuId(null);
      openedByHoverRef.current = null;
    }, 140);
  };

  useEffect(() => {
    return () => cancelCloseTimer();
  }, []);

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
      {VYUHAM_NAV.map((item) => {
        const active = section === item.id;
        const hasChildren = Boolean(item.children && item.children.length > 0);
        const isOpen = openMenuId === item.id;

        if (!hasChildren) {
          return (
            <Link
              key={`topnav-${item.id}`}
              id={`topnav-${item.id}`}
              href={item.href}
              prefetch={true}
              title={item.label}
              onMouseEnter={() => prefetchHref(item.href)}
              onFocus={() => prefetchHref(item.href)}
              onClick={(e) => handleNavLinkClick(e, item.href)}
              className={`relative shrink-0 whitespace-nowrap rounded-md px-1.5 py-5 text-[12px] font-medium transition-colors 2xl:px-2.5 2xl:text-[13px] ${FOCUS_RING_CLASS} ${
                active
                  ? "font-semibold text-[#FBBF24] after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[#F59E0B]"
                  : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {renderLabel(item)}
            </Link>
          );
        }

        return (
          <div
            key={`topnav-group-${item.id}`}
            className="relative flex shrink-0 items-center"
            onMouseEnter={() => {
              cancelCloseTimer();
              prefetchGroup(item);
              if (openMenuId !== item.id) {
                openedByHoverRef.current = { id: item.id, at: Date.now() };
                setOpenMenuId(item.id);
              }
            }}
            onFocus={() => prefetchGroup(item)}
            onMouseLeave={scheduleClose}
          >
            <Link
              id={`topnav-${item.id}`}
              href={item.href}
              prefetch={true}
              title={item.label}
              onClick={(e) => handleNavLinkClick(e, item.href)}
              className={`relative shrink-0 whitespace-nowrap rounded-l-md py-5 pl-1.5 pr-0.5 text-[12px] font-medium transition-colors 2xl:pl-2.5 2xl:pr-1 2xl:text-[13px] ${FOCUS_RING_CLASS} ${
                active
                  ? "font-semibold text-[#FBBF24] after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[#F59E0B]"
                  : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              {renderLabel(item)}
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
                {item.children?.map((sub) => {
                  const subActive = isSubItemActive(sub.href, pathname, searchQuery);
                  return (
                    <Link
                      key={sub.id}
                      role="menuitem"
                      href={sub.href}
                      prefetch={true}
                      data-testid={`nav-subitem-${sub.id}`}
                      onMouseEnter={() => prefetchHref(sub.href)}
                      onClick={(e) => handleNavLinkClick(e, sub.href)}
                      className={`block px-3 py-2 text-left transition-colors ${FOCUS_RING_CLASS} ${
                        subActive
                          ? "bg-[#F59E0B]/15 text-[#FBBF24]"
                          : "text-[#E2E8F0] hover:bg-[#334155]/80 hover:text-[#F8FAFC]"
                      }`}
                    >
                      <span className="block whitespace-nowrap text-xs font-semibold">
                        {sub.label}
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
