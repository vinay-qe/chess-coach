"use client";

import { useEffect } from "react";

/**
 * The Phase 0 service worker only makes the app installable. It is opt-in
 * (NEXT_PUBLIC_ENABLE_SW=1) so it can't serve stale files while the UI is changing quickly.
 * When disabled, any worker or cache left over from an earlier visit is removed.
 */
export function RegisterSW() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_ENABLE_SW === "1") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
      return;
    }
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => {});
    if ("caches" in window) {
      caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => {});
    }
  }, []);
  return null;
}
