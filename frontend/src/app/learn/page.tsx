"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { SocraticLessonLab } from "@/components/training/SocraticLessonLab";
import { EndgameConversionLab } from "@/components/training/EndgameConversionLab";
import { CalculationProphylaxisLab } from "@/components/training/CalculationProphylaxisLab";
import { useIsClient } from "@/lib/clientHydration";
import { isGuestDemoCookieEnabled } from "@/lib/aow/byokStorage";
import {
  PROFILE_UPDATED_EVENT,
  loadAccountSettings,
} from "@/lib/settings/accountSettings";
import {
  SYNC_EVENT,
  loadCachedLichessSync,
  loadOtbConfig,
} from "@/lib/training/hub";
import {
  resolveLearnTab,
  resolvePlayerEstimatedRating,
  shouldShowGate0Track,
  type LearnTabId,
} from "@/lib/training/learnGating";

function LearnHubContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isClient = useIsClient();
  const [gatingTick, setGatingTick] = useState(0);

  useEffect(() => {
    const bump = () => setGatingTick((t) => t + 1);
    window.addEventListener(PROFILE_UPDATED_EVENT, bump);
    window.addEventListener(SYNC_EVENT, bump);
    return () => {
      window.removeEventListener(PROFILE_UPDATED_EVENT, bump);
      window.removeEventListener(SYNC_EVENT, bump);
    };
  }, []);

  const showGate0 = useMemo(() => {
    void gatingTick;
    if (!isClient) return false;
    const isGuestMode =
      isGuestDemoCookieEnabled() ||
      searchParams.get("demo") === "1";
    const settings = loadAccountSettings();
    const syncData = loadCachedLichessSync();
    const otb = loadOtbConfig();
    const estimatedRating = resolvePlayerEstimatedRating(syncData, otb);
    return shouldShowGate0Track({
      estimatedRating,
      isGuestMode,
      showGate0Foundation: settings.showGate0Foundation,
    });
  }, [gatingTick, isClient, searchParams]);

  const activeTab: LearnTabId = resolveLearnTab(
    searchParams.get("tab"),
    showGate0,
  );

  const selectTab = (tab: LearnTabId) => {
    const nextUrl = `/learn?tab=${tab}`;
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", nextUrl);
    } else {
      router.replace(nextUrl, { scroll: false });
    }
  };

  const breadcrumbSegments =
    activeTab === "calc"
      ? [
          { label: "Learn", href: "/learn" },
          { label: "Calculation & Prophylaxis Lab", href: "/learn?tab=calc" },
        ]
      : activeTab === "gate0"
        ? [
            { label: "Learn", href: "/learn" },
            { label: "Gate 0 Socratic Track", href: "/learn?tab=gate0" },
          ]
        : [
            { label: "Learn", href: "/learn" },
            { label: "Endgame Conversion Lab", href: "/learn?tab=endgame" },
          ];

  return (
    <AppShell
      section="learn"
      breadcrumb="Learn"
      breadcrumbSegments={breadcrumbSegments}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Learning labs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "endgame"}
              data-testid="learn-tab-endgame"
              onClick={() => selectTab("endgame")}
              className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                activeTab === "endgame"
                  ? "bg-[#F59E0B] text-[#0F172A]"
                  : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
              }`}
            >
              Endgame Conversion Lab
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "calc"}
              data-testid="learn-tab-calc"
              onClick={() => selectTab("calc")}
              className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                activeTab === "calc"
                  ? "bg-[#F59E0B] text-[#0F172A]"
                  : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
              }`}
            >
              Calculation &amp; Prophylaxis Lab
            </button>
            {showGate0 && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "gate0"}
                data-testid="learn-tab-gate0"
                onClick={() => selectTab("gate0")}
                className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                  activeTab === "gate0"
                    ? "bg-[#F59E0B] text-[#0F172A]"
                    : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
                }`}
              >
                Gate 0 Socratic Track
              </button>
            )}
          </div>

          <Link
            href="/learn/vision"
            data-testid="learn-vision-lab-link"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-1.5 text-xs font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
          >
            Board-Vision Lab →
          </Link>
        </div>

        {activeTab === "gate0" ? (
          <SocraticLessonLab />
        ) : activeTab === "calc" ? (
          <CalculationProphylaxisLab onSwitchToEndgame={() => selectTab("endgame")} />
        ) : (
          <EndgameConversionLab />
        )}
      </div>
    </AppShell>
  );
}

export default function LearnPage() {
  return (
    <Suspense
      fallback={
        <AppShell
          section="learn"
          breadcrumb="Learn"
          breadcrumbSegments={[{ label: "Learn", href: "/learn" }]}
        >
          <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-6 text-sm text-[#94A3B8]">
            Loading Learn &amp; Labs…
          </div>
        </AppShell>
      }
    >
      <LearnHubContent />
    </Suspense>
  );
}
