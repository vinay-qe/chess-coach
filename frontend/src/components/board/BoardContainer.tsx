"use client";

import type { CSSProperties, ReactNode } from "react";

interface BoardContainerProps {
  /** Route-specific vertical chrome offset subtracted from `100dvh` (e.g. `"13.5rem"`). */
  chromeOffset?: string;
  /**
   * When rendered inside a `BoardStage` at `lg` or `xl`, also caps width by `100cqh`
   * so headers and bottom action buttons never overflow or clip inside `100dvh`.
   */
  fitBreakpoint?: "lg" | "xl" | "none";
  /** Use true for header/action strips that share the board's exact responsive width without `aspect-square`. */
  asTrack?: boolean;
  testId?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Shared responsive chessboard wrapper with strictly partitioned per-device tiers:
 * - Mobile (`< 768px`): `max-md:max-w-[min(100%,56dvh,460px)]`
 * - Tablet (`768–1023px`): `md:max-lg:max-w-[min(100%,56dvh,520px)]`
 * - Desktop (`>= 1024px`): capped by `100dvh - --board-chrome` (and `100cqh` inside `BoardStage`)
 *   with zero conflicting `max-h` rules fighting `aspect-square`.
 */
export function BoardContainer({
  chromeOffset = "14rem",
  fitBreakpoint = "none",
  asTrack = false,
  testId,
  className = "",
  children,
}: BoardContainerProps) {
  const widthClasses = asTrack
    ? "relative z-10 mx-auto w-full min-w-0 max-md:max-w-[min(100%,56dvh,460px)] md:max-lg:max-w-[min(100%,56dvh,520px)] lg:max-w-[min(100%,calc(100dvh-var(--board-chrome,14rem)))]"
    : fitBreakpoint === "lg"
      ? "mx-auto aspect-square w-full min-w-0 shrink-0 max-md:max-w-[min(100%,56dvh,460px)] md:max-lg:max-w-[min(100%,56dvh,520px)] lg:max-w-[min(100%,calc(100cqh-0.75rem),calc(100dvh-var(--board-chrome,14rem)))]"
      : fitBreakpoint === "xl"
        ? "mx-auto aspect-square w-full min-w-0 shrink-0 max-md:max-w-[min(100%,56dvh,460px)] md:max-lg:max-w-[min(100%,56dvh,520px)] lg:max-xl:max-w-[min(100%,calc(100dvh-var(--board-chrome,14rem)),520px)] xl:max-w-[min(100%,calc(100cqh-0.75rem),calc(100dvh-var(--board-chrome,14rem)))]"
        : "mx-auto aspect-square w-full min-w-0 shrink-0 max-md:max-w-[min(100%,56dvh,460px)] md:max-lg:max-w-[min(100%,56dvh,520px)] lg:max-w-[min(100%,calc(100dvh-var(--board-chrome,14rem)))]";

  return (
    <div
      data-testid={testId}
      style={{ "--board-chrome": chromeOffset } as CSSProperties}
      className={`${widthClasses} ${className}`.trim()}
    >
      {children}
    </div>
  );
}

interface BoardStageProps {
  /** Breakpoint where the parent card has a definite height and `container-type: size` is safe. */
  breakpoint?: "lg" | "xl";
  className?: string;
  children: ReactNode;
}

/**
 * Flex-1 centering stage that provides a `100cqh` sizing context at `lg:` or `xl:` ONLY.
 * Never sets `container-type: size` on mobile where card height is `auto`.
 */
export function BoardStage({
  breakpoint = "xl",
  className = "",
  children,
}: BoardStageProps) {
  const containerClass =
    breakpoint === "lg"
      ? "lg:[container-type:size] lg:overflow-hidden"
      : "xl:[container-type:size] xl:overflow-hidden";

  return (
    <div
      className={`relative z-0 flex min-h-0 w-full flex-1 items-center justify-center ${containerClass} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
