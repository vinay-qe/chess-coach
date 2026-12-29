"use client";

import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";

export function VyuhamCard({
  children,
  className = "",
  highlight = false,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  highlight?: boolean;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`vyuham-card ${
        highlight ? "border-[#F59E0B]/70 ring-1 ring-[#F59E0B]/25" : ""
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

/**
 * Primary Tournament Gold CTA button.
 * Enforces WCAG 2.1 AA/AAA guardrail (8.31:1): dark navy (#0F172A) text on #F59E0B gold.
 */
export function GoldButton({
  children,
  className = "",
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] shadow-sm transition-colors hover:bg-[#D97706] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#334155] disabled:text-[#94A3B8] ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function SlateButton({
  children,
  className = "",
  type = "button",
  active = false,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        active
          ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]"
          : "border-[#334155] bg-[#0F172A]/70 text-[#F8FAFC] hover:border-[#475569] hover:bg-[#334155]"
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export type StatusPillTone = "success" | "gold" | "danger" | "slate";

export function StatusPill({
  children,
  tone = "slate",
  className = "",
  title,
}: {
  children: ReactNode;
  tone?: StatusPillTone;
  className?: string;
  title?: string;
}) {
  const toneStyles: Record<StatusPillTone, string> = {
    success:
      "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
    gold:
      "border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FBBF24]",
    danger:
      "border-rose-500/40 bg-rose-500/15 text-[#F87171]",
    slate:
      "border-[#334155] bg-[#0F172A]/80 text-[#94A3B8]",
  };
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold ${toneStyles[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accent = "gold",
  className = "",
}: {
  options: readonly { id: T; label: string; count?: number }[];
  value: T;
  onChange: (next: T) => void;
  accent?: "gold" | "slate";
  className?: string;
}) {
  return (
    <div
      className={`no-scrollbar inline-flex max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-xl border border-[#334155] bg-[#0F172A] p-1 ${className}`}
    >
      {options.map((opt) => {
        const isActive = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`min-h-[34px] shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
              isActive
                ? accent === "gold"
                  ? "bg-[#F59E0B] text-[#0F172A] shadow-xs"
                  : "bg-[#1E293B] text-[#F59E0B] ring-1 ring-[#334155]"
                : "text-[#94A3B8] hover:text-[#F8FAFC]"
            }`}
          >
            {opt.label}
            {opt.count !== undefined && (
              <span
                className={`ml-1.5 font-mono tabular-nums ${
                  isActive && accent === "gold"
                    ? "text-[#0F172A]/80"
                    : "text-[#94A3B8]"
                }`}
              >
                ({opt.count})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function PaginationBar({
  page,
  totalPages,
  onPageChange,
  compact = false,
}: {
  page: number;
  totalPages: number;
  onPageChange: (next: number) => void;
  compact?: boolean;
}) {
  if (totalPages <= 1) return null;
  const maxVisible = compact ? 3 : 5;
  const windowCount = Math.min(totalPages, maxVisible);
  const startPage = Math.max(
    1,
    Math.min(page - Math.floor(windowCount / 2), totalPages - windowCount + 1),
  );
  const visiblePages = Array.from(
    { length: windowCount },
    (_, idx) => startPage + idx,
  );

  if (compact) {
    return (
      <div className="space-y-1.5 pt-1 text-xs text-[#94A3B8]">
        <div className="flex items-center justify-between text-[11px] tabular-nums">
          <span>
            Page {page} of {totalPages}
          </span>
        </div>
        <div
          data-testid="pagination-controls"
          className="flex items-center justify-between gap-1 flex-nowrap"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            className="min-h-[32px] shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-xs font-semibold text-[#F8FAFC] hover:bg-[#334155] disabled:cursor-not-allowed disabled:opacity-40"
          >
            ‹ Prev
          </button>
          <div className="flex items-center justify-center gap-1 flex-nowrap">
            {visiblePages.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onPageChange(p)}
                className={`min-h-[32px] min-w-[28px] shrink-0 whitespace-nowrap rounded-lg border px-2 py-1 font-mono text-xs font-bold tabular-nums transition-colors ${
                  p === page
                    ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                    : "border-[#334155] bg-[#0F172A] text-[#94A3B8] hover:text-[#F8FAFC]"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            className="min-h-[32px] shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2 py-1 text-xs font-semibold text-[#F8FAFC] hover:bg-[#334155] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next ›
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pt-2 text-xs text-[#94A3B8]">
      <span className="tabular-nums">
        Page {page} of {totalPages}
      </span>
      <div
        data-testid="pagination-controls"
        className="flex items-center gap-1 flex-nowrap"
      >
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          className="min-h-[36px] shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 font-semibold text-[#F8FAFC] hover:bg-[#334155] disabled:cursor-not-allowed disabled:opacity-40"
        >
          ‹ Prev
        </button>
        {visiblePages.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPageChange(p)}
            className={`min-h-[36px] min-w-[34px] shrink-0 whitespace-nowrap rounded-lg border font-mono text-xs font-bold tabular-nums transition-colors ${
              p === page
                ? "border-[#F59E0B] bg-[#F59E0B] text-[#0F172A]"
                : "border-[#334155] bg-[#0F172A] text-[#94A3B8] hover:text-[#F8FAFC]"
            }`}
          >
            {p}
          </button>
        ))}
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          className="min-h-[36px] shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 font-semibold text-[#F8FAFC] hover:bg-[#334155] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next ›
        </button>
      </div>
    </div>
  );
}
