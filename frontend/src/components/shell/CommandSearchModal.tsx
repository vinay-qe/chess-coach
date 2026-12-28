"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { loadStoredStudies } from "@/lib/chess/studies";
import { loadSavedWorkbenchGames } from "@/lib/chess/workbench";
import {
  loadCachedLichessSync,
  loadOpeningMastery,
  setStudioHandoff,
} from "@/lib/training/hub";
import { isGuestAllowedHref } from "@/lib/auth/guestAccess";

interface CommandItem {
  id: string;
  group: "Hubs" | "Repertoire" | "Studies" | "Games";
  label: string;
  subtitle?: string;
  onSelect: () => void;
}

interface CommandSearchModalProps {
  open: boolean;
  onClose: () => void;
  isGuestMode?: boolean;
  onLockedNavigate?: (label: string, href: string) => void;
}

const HUB_ITEMS: Array<{ id: string; label: string; subtitle: string; href: string }> = [
  { id: "hub-dashboard", label: "Dashboard", subtitle: "Executive ratings, strengths & focus", href: "/dashboard" },
  { id: "hub-openings", label: "Opening Repertoire", subtitle: "Gate 1–3+ drills & Smart Memory Review", href: "/openings" },
  { id: "hub-mistakes", label: "Mistake Queue", subtitle: "Blunder puzzles & impact-gated deviations", href: "/mistakes" },
  { id: "hub-prep", label: "Tournament Prep", subtitle: "Opponent scouting & offline watchlist", href: "/prep" },
  { id: "hub-studies", label: "Studies", subtitle: "Lichess & PGN chapters, Repertoire pins", href: "/studies" },
  { id: "hub-studio", label: "Analysis Studio", subtitle: "Stockfish 19 Top Lines & Direct FEN/PGN Load", href: "/studio" },
  { id: "hub-games", label: "Games Ledger", subtitle: "Unified OTB, Study & Online games", href: "/games" },
];

export function CommandSearchModal({
  open,
  onClose,
  isGuestMode = false,
  onLockedNavigate,
}: CommandSearchModalProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [items, setItems] = useState<CommandItem[]>([]);

  useEffect(() => {
    if (!open) return;

    const nextItems: CommandItem[] = HUB_ITEMS.map((h) => {
      const locked = isGuestMode && !isGuestAllowedHref(h.href);
      return {
        id: h.id,
        group: "Hubs",
        label: h.label,
        subtitle: locked ? `${h.subtitle} · Sign in to unlock` : h.subtitle,
        onSelect: () => {
          if (locked) {
            onLockedNavigate?.(h.label, h.href);
            onClose();
            return;
          }
          router.push(h.href);
          onClose();
        },
      };
    });

    try {
      for (const n of loadOpeningMastery()) {
        nextItems.push({
          id: `op-${n.id}`,
          group: "Repertoire",
          label: `${n.eco} · ${n.name}`,
          subtitle: `${n.color} · ${n.masteryPct}% mastery`,
          onSelect: () => {
            router.push(`/openings?node=${encodeURIComponent(n.id)}`);
            onClose();
          },
        });
      }
    } catch {
      // ignore localStorage read errors
    }

    if (!isGuestMode) {
    try {
      for (const st of loadStoredStudies()) {
        nextItems.push({
          id: `st-${st.local_id}`,
          group: "Studies",
          label: st.name,
          subtitle: `${st.chapters.length} ${st.chapters.length === 1 ? "chapter" : "chapters"} · ${st.relation}`,
          onSelect: () => {
            router.push("/studies");
            onClose();
          },
        });
      }
    } catch {
      // ignore
    }

    try {
      for (const g of loadSavedWorkbenchGames().slice(0, 8)) {
        nextItems.push({
          id: `otb-${g.id}`,
          group: "Games",
          label: g.title || `${g.white} vs ${g.black}`,
          subtitle: `OTB · ${g.white} vs ${g.black} (${g.result})`,
          onSelect: () => {
            const hid = setStudioHandoff({
              pgn: g.pgn,
              title: g.title,
              white: g.white,
              black: g.black,
              result: g.result,
              date: g.date,
              source: "otb",
              sourceGameId: g.id,
            });
            router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
            onClose();
          },
        });
      }
      const sync = loadCachedLichessSync();
      for (const g of (sync?.recent_games ?? []).slice(0, 8)) {
        const selfName = sync?.username || "Player";
        const white = g.user_color === "white" ? selfName : g.opponent_name;
        const black = g.user_color === "black" ? selfName : g.opponent_name;
        const result =
          g.result_for_user === "draw"
            ? "1/2-1/2"
            : (g.result_for_user === "win") === (g.user_color === "white")
              ? "1-0"
              : "0-1";
        nextItems.push({
          id: `lich-${g.id}`,
          group: "Games",
          label: `vs ${g.opponent_name}`,
          subtitle: `Lichess ${g.speed} · ${g.eco ?? ""} ${g.opening_name ?? ""}`.trim(),
          onSelect: () => {
            const hid = setStudioHandoff({
              pgn:
                g.pgn ||
                `[Event "Lichess ${g.speed}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n*`,
              title: `${g.opening_name ?? "Lichess Game"} vs ${g.opponent_name}`,
              white,
              black,
              result,
              orientation: g.user_color,
              source: "lichess",
              sourceGameId: g.id,
            });
            router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
            onClose();
          },
        });
      }
    } catch {
      // ignore
    }
    }

    const timer = window.setTimeout(() => {
      setItems(nextItems);
      setQuery("");
      setActiveIdx(0);
      inputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, onClose, router, isGuestMode, onLockedNavigate]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    return items
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          (it.subtitle ?? "").toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [items, query]);

  if (!open) return null;

  const safeActive = Math.min(activeIdx, Math.max(0, filtered.length - 1));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global quick search"
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#020617]/75 px-4 pt-16 backdrop-blur-xs sm:pt-24"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#334155] bg-[#1E293B] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[#334155] px-4 py-3">
          <svg
            className="h-4 w-4 shrink-0 text-[#F59E0B]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path strokeLinecap="round" d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref={inputRef}
            id="cmdk-search-input"
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && filtered[safeActive]) {
                e.preventDefault();
                filtered[safeActive].onSelect();
              }
            }}
            placeholder="Jump to hub, opening ECO, study, or game…"
            className="w-full bg-transparent text-sm text-[#F8FAFC] placeholder:text-[#94A3B8] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#475569] bg-[#0F172A] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
          >
            ESC
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-[#94A3B8]">
              No matching hubs, openings, studies, or games.
            </p>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === safeActive;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={item.onSelect}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    selected
                      ? "bg-[#F59E0B]/15 text-[#F8FAFC] ring-1 ring-[#F59E0B]/35"
                      : "text-[#CBD5E1] hover:bg-[#0F172A]/60"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#F8FAFC]">
                      {item.label}
                    </p>
                    {item.subtitle && (
                      <p className="truncate text-[11px] text-[#94A3B8]">
                        {item.subtitle}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-full bg-[#0F172A] px-2 py-0.5 text-[10px] font-semibold text-[#FBBF24]">
                    {item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
