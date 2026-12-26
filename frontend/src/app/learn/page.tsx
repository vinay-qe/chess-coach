"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { SocraticLessonLab } from "@/components/training/SocraticLessonLab";
import { EndgameConversionLab } from "@/components/training/EndgameConversionLab";

type LearnTab = "gate0" | "endgame";

function LearnHubContent() {
  const searchParams = useSearchParams();
  const initialTab: LearnTab =
    searchParams.get("tab") === "endgame" ? "endgame" : "gate0";
  const [tabOverride, setTabOverride] = useState<LearnTab | null>(null);
  const activeTab: LearnTab = tabOverride ?? initialTab;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] px-3 py-2">
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Learning labs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "gate0"}
            data-testid="learn-tab-gate0"
            onClick={() => setTabOverride("gate0")}
            className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
              activeTab === "gate0"
                ? "bg-[#F59E0B] text-[#0F172A]"
                : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
            }`}
          >
            Gate 0 Socratic Track
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "endgame"}
            data-testid="learn-tab-endgame"
            onClick={() => setTabOverride("endgame")}
            className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
              activeTab === "endgame"
                ? "bg-[#F59E0B] text-[#0F172A]"
                : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
            }`}
          >
            Endgame Conversion Lab
          </button>
        </div>

        <Link
          href="/learn/vision"
          data-testid="learn-vision-lab-link"
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-1.5 text-xs font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
        >
          Board-Vision Lab →
        </Link>
      </div>

      {activeTab === "gate0" ? <SocraticLessonLab /> : <EndgameConversionLab />}
    </div>
  );
}

export default function LearnPage() {
  return (
    <AppShell section="learn" breadcrumb="Learn & Labs">
      <Suspense
        fallback={
          <div className="rounded-2xl border border-[#334155] bg-[#1E293B] p-6 text-sm text-[#94A3B8]">
            Loading Learn &amp; Labs…
          </div>
        }
      >
        <LearnHubContent />
      </Suspense>
    </AppShell>
  );
}
