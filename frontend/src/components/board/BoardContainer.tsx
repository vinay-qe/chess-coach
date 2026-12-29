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
 * Shared responsive chessboard wrapper.
 * - Mobile (`< md`): full-width (`max-w-full`) edge-to-edge layout.
 * - Tablet/Desktop (`md:`+): square container bounded by `min(100%, calc(100dvh - var(--board-chrome, 14rem)))`.
 * - Fixed-height desktop stage (`fitBreakpoint`): also bounded by `100cqh` so sibling bars never clip.
 */
export function BoardContainer({
  chromeOffset = "14rem",
  fitBreakpoint = "none",
  asTrack = false,
  testId,
  className = "",
  children,
}: BoardContainerProps) {
  const fitClass =
    fitBreakpoint === "lg"
      ? "lg:max-w-[min(100%,calc(100cqh-1rem),calc(100dvh-var(--board-chrome,14rem)))]"
      : fitBreakpoint === "xl"
        ? "xl:max-w-[min(100%,calc(100cqh-1rem),calc(100dvh-var(--board-chrome,14rem)))]"
        : "";

  return (
    <div
      data-testid={testId}
      style={{ "--board-chrome": chromeOffset } as CSSProperties}
      className={`mx-auto w-full max-w-full xl:max-w-[min(100%,calc(100dvh-var(--board-chrome,14rem)))] ${
        asTrack
          ? "max-xl:max-w-[min(100%,56dvh,520px)]"
          : "aspect-square max-xl:max-h-[min(56dvh,520px)] max-xl:max-w-[min(100%,56dvh,520px)]"
      } ${fitClass} ${className}`.trim()}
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
    breakpoint === "lg" ? "lg:[container-type:size]" : "xl:[container-type:size]";

  return (
    <div
      className={`relative flex min-h-0 w-full flex-1 items-center justify-center ${containerClass} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
