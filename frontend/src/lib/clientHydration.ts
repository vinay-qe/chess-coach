"use client";

import { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

/**
 * Hydration-safe client mount detector backed by React 19's useSyncExternalStore.
 * - SSR & hydration match pass: returns false (zero hydration mismatches).
 * - Hard reload: synchronously flips to true before first paint.
 * - Client-side App Router navigation: returns true on render #1 so localStorage
 *   and module session caches render synchronously with zero empty-state flash.
 */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}
