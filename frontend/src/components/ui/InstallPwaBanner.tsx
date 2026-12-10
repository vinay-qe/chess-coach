"use client";

import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "vyuham:pwa-install-dismissed";

export function InstallPwaBanner() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [iosTip, setIosTip] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone ===
        true;
    if (isStandalone) return;

    try {
      if (window.sessionStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      // ignore
    }

    const ua = window.navigator.userAgent;
    const isIos = /iPad|iPhone|iPod/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
    if (isIos && isSafari) {
      const t = window.setTimeout(() => {
        setIosTip(true);
        setDismissed(false);
      }, 0);
      return () => window.clearTimeout(t);
    }

    function onBeforeInstallPrompt(e: Event) {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setDismissed(false);
    }

    function onAppInstalled() {
      setDeferredPrompt(null);
      setDismissed(true);
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (dismissed || (!deferredPrompt && !iosTip)) return null;

  function dismiss() {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore
    }
  }

  async function handleInstall() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setDeferredPrompt(null);
      setDismissed(true);
    }
  }

  return (
    <div className="border-b border-[#334155] bg-[#1E293B] px-3 py-2 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-medium text-[#E2E8F0]">
          {deferredPrompt ? (
            <>Install <strong className="text-[#F8FAFC]">Vyuham Chess</strong> on your home screen for offline tournament hall access.</>
          ) : (
            <>
              Install <strong className="text-[#F8FAFC]">Vyuham Chess</strong>: tap <strong>Share</strong> →{" "}
              <strong>Add to Home Screen</strong>.
            </>
          )}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {deferredPrompt && (
            <button
              type="button"
              onClick={() => void handleInstall()}
              className="rounded-lg bg-[#F59E0B] px-3 py-1 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
            >
              Install App
            </button>
          )}
          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss install banner"
            className="rounded-lg px-2 py-1 text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
