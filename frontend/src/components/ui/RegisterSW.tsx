"use client";

import { useEffect } from "react";

/**
 * Registers the Vyuham offline-first Service Worker in production
 * (opt-out via NEXT_PUBLIC_DISABLE_SW=1) and warms core tournament-hall
 * shells (/openings, /prep, /studio) in the background while online.
 */
export function RegisterSW() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const enabled =
      process.env.NODE_ENV === "production" &&
      process.env.NEXT_PUBLIC_DISABLE_SW !== "1";

    if (enabled) {
      navigator.serviceWorker
        .register("/sw.js")
        .then(() => navigator.serviceWorker.ready)
        .then((reg) => {
          if (navigator.onLine && reg.active) {
            reg.active.postMessage({
              type: "WARM_OFFLINE_SHELLS",
              paths: [
                "/dashboard",
                "/openings",
                "/prep",
                "/mistakes",
                "/studio",
                "/studies",
                "/games",
              ],
            });
          }
        })
        .catch(() => {});
      return;
    }

    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => {});
    if ("caches" in window) {
      caches
        .keys()
        .then((keys) => keys.forEach((k) => caches.delete(k)))
        .catch(() => {});
    }
  }, []);
  return null;
}
