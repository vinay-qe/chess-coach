"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { useIsClient } from "@/lib/clientHydration";
import { createClient } from "@/lib/supabase/client";
import { isGuestDemoCookieEnabled } from "@/lib/aow/byokStorage";
import type { CoachNavSection } from "@/lib/navigation/navConfig";
import {
  PROFILE_UPDATED_EVENT,
  loadAccountSettings,
} from "@/lib/settings/accountSettings";
import {
  SESSION_USER_CHANGED_EVENT,
  switchActiveSessionUser,
} from "@/lib/training/hub";
import {
  COHORT_HEATMAP_COLUMNS,
  DRILL_DUE_BY_TAGS,
  DRILL_FOCUS_SCOPES,
  DRILL_QUICK_PRESETS,
  DRILL_TARGET_MOTIFS,
  DRILL_VOLUME_OPTIONS,
  buildCoachConsentInviteUrl,
  buildCoachConsentMailtoUrl,
  buildCohortHeatmapRows,
  buildPreLessonSummaryMarkdown,
  canAssignDrillsToStudent,
  formatAssignmentConfirmation,
  formatConsentBadgeLabel,
  getDueByTagLabel,
  getFocusScopeLabel,
  loadCoachAssignments,
  loadCoachRoster,
  reconcileRosterWithPlayerConsent,
  sanitizeStudentForCoach,
  saveCoachAssignments,
  saveCoachRoster,
  type CoachCanonicalConsentStatus,
  type CoachDrillAssignment,
  type CoachRosterStudent,
  type DrillDueByTag,
  type DrillFocusScope,
  type SanitizedCoachStudent,
} from "@/lib/coach/coachWorkspace";
import {
  fetchCoachRosterFromCloud,
  insertCoachDrillAssignmentInCloud,
} from "@/lib/coach/coachConsentCloud";

type CoachTab =
  | "dashboard"
  | "roster"
  | "mistakes"
  | "repertoires"
  | "lessons"
  | "games";

type ViewMode = "individual" | "cohort";

const TAB_TO_SECTION: Record<CoachTab, CoachNavSection> = {
  dashboard: "coach-dashboard",
  roster: "coach-roster",
  mistakes: "coach-mistakes",
  repertoires: "coach-repertoires",
  lessons: "coach-lessons",
  games: "coach-games",
};

const TAB_LABELS: Record<CoachTab, string> = {
  dashboard: "Dashboard",
  roster: "Student Roster",
  mistakes: "Mistake Queues",
  repertoires: "Opening Repertoires",
  lessons: "Lesson Planner",
  games: "Games & Scoresheets",
};

function parseCoachTab(raw: string | null): CoachTab {
  if (
    raw === "roster" ||
    raw === "mistakes" ||
    raw === "repertoires" ||
    raw === "lessons" ||
    raw === "games"
  ) {
    return raw;
  }
  return "dashboard";
}

function CoachQuerySync({
  onChange,
}: {
  onChange: (next: {
    tab: CoachTab;
    filter: string | null;
    panel: string | null;
  }) => void;
}) {
  const sp = useSearchParams();
  const tab = parseCoachTab(sp.get("tab"));
  const filter = sp.get("filter");
  const panel = sp.get("panel");
  useEffect(() => {
    onChange({ tab, filter, panel });
  }, [filter, onChange, panel, tab]);
  return null;
}

function consentBadgeClasses(status: CoachCanonicalConsentStatus): string {
  if (status === "active") {
    return "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
  }
  if (status === "revoked") {
    return "border border-rose-500/40 bg-rose-500/15 text-rose-300";
  }
  return "border border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FBBF24]";
}

function heatmapCellColor(score: number): string {
  if (score >= 70) return "bg-rose-500/45 text-rose-100 border-rose-400/40";
  if (score >= 45) return "bg-[#F59E0B]/35 text-amber-100 border-[#F59E0B]/45";
  if (score >= 25) return "bg-slate-600/55 text-slate-100 border-slate-500/40";
  return "bg-emerald-500/30 text-emerald-100 border-emerald-400/35";
}

function ComplianceRing({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const stroke =
    clamped >= 80 ? "#10B981" : clamped >= 55 ? "#F59E0B" : "#F43F5E";

  return (
    <svg
      className="h-24 w-24 shrink-0"
      viewBox="0 0 96 96"
      role="img"
      aria-label={`Compliance ${clamped}%`}
    >
      <circle
        cx="48"
        cy="48"
        r={radius}
        fill="none"
        stroke="#0F172A"
        strokeWidth="9"
      />
      <circle
        cx="48"
        cy="48"
        r={radius}
        fill="none"
        stroke={stroke}
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        transform="rotate(-90 48 48)"
      />
    </svg>
  );
}

function loadShellCoachIdentity(): { name: string; email: string } {
  if (typeof window === "undefined") {
    return { name: "Coach", email: "coach@vyuham.app" };
  }
  try {
    const raw = window.localStorage.getItem("vyuham.shellProfile.v1");
    if (raw) {
      const parsed = JSON.parse(raw) as {
        displayName?: string;
        email?: string | null;
      };
      return {
        name: parsed.displayName?.trim() || "Coach",
        email: parsed.email?.trim() || "coach@vyuham.app",
      };
    }
  } catch {
    // ignore
  }
  return { name: "Coach", email: "coach@vyuham.app" };
}

export default function CoachPage() {
  const isClient = useIsClient();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<CoachTab>("dashboard");
  const [rosterFilter, setRosterFilter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("individual");
  const [selectedStudentId, setSelectedStudentId] = useState<string>("");
  const [profileTick, setProfileTick] = useState(0);

  const [rosterOverride, setRosterOverride] = useState<
    CoachRosterStudent[] | undefined
  >(undefined);
  const [assignmentsOverride, setAssignmentsOverride] = useState<
    CoachDrillAssignment[] | undefined
  >(undefined);

  // Add student (pending consent) form state
  const [newStudentName, setNewStudentName] = useState("");
  const [newStudentEmail, setNewStudentEmail] = useState("");

  // Share invite link state
  const [inviteOpen, setInviteOpen] = useState(false);

  // Assign custom drill queue state
  const [targetMotif, setTargetMotif] = useState<string>(DRILL_TARGET_MOTIFS[0]);
  const [volume, setVolume] = useState<number>(6);
  const [focusScope, setFocusScope] =
    useState<DrillFocusScope>("adaptive_motif_ramp");
  const [dueByTag, setDueByTag] = useState<DrillDueByTag>("before_next_lesson");
  const [customDueDate, setCustomDueDate] = useState<string>("");
  const [notifyStudent, setNotifyStudent] = useState<boolean>(true);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [authCoach, setAuthCoach] = useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);

  useEffect(() => {
    const onProfileUpdated = () => setProfileTick((t) => t + 1);
    const onSessionUserChanged = () => {
      setRosterOverride(undefined);
      setAssignmentsOverride(undefined);
      setAuthCoach(null);
      setSelectedStudentId("");
      setProfileTick((t) => t + 1);
    };
    window.addEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
    window.addEventListener(SESSION_USER_CHANGED_EVENT, onSessionUserChanged);
    return () => {
      window.removeEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
      window.removeEventListener(SESSION_USER_CHANGED_EVENT, onSessionUserChanged);
    };
  }, []);

  useEffect(() => {
    if (!isClient) return;
    const isDemo =
      isGuestDemoCookieEnabled() ||
      new URLSearchParams(window.location.search).get("demo") === "1";
    if (isDemo) return;

    let active = true;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!active || !user) return;
        await switchActiveSessionUser(user.id);
        if (!active) return;

        const md = user.user_metadata ?? {};
        let authoritativeRole: "coach" | "player" =
          md.account_role === "coach" ? "coach" : "player";
        try {
          const { data: profileRow, error: profileErr } = await supabase
            .from("profiles")
            .select("account_role")
            .eq("user_id", user.id)
            .maybeSingle();
          if (
            !profileErr &&
            (profileRow?.account_role === "coach" ||
              profileRow?.account_role === "player")
          ) {
            authoritativeRole = profileRow.account_role;
          }
        } catch {
          // Keep metadata fallback if profiles query fails
        }
        if (!active) return;
        if (authoritativeRole !== "coach") {
          router.replace("/dashboard");
          return;
        }

        const name =
          (typeof md.display_name === "string" && md.display_name.trim()) ||
          (user.email ? user.email.split("@")[0] : "Coach");
        setAuthCoach({
          id: user.id,
          name,
          email: user.email ?? "",
        });
        const cloudStudents = await fetchCoachRosterFromCloud(
          user.id,
          user.email ?? null,
        );
        if (!active || !cloudStudents) return;
        setRosterOverride(cloudStudents);
      } catch {
        // Offline or unconfigured Supabase — keep local roster
      }
    })();

    return () => {
      active = false;
    };
  }, [isClient, profileTick, router]);

  const showToast = useCallback((message: string) => {
    setToastMsg(message);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === message ? null : curr));
    }, 4500);
  }, []);

  const coachIdentity = useMemo(() => {
    void profileTick;
    if (authCoach) return authCoach;
    if (!isClient) return { id: "", name: "Coach", email: "coach@vyuham.app" };
    const local = loadShellCoachIdentity();
    return { id: "", name: local.name, email: local.email };
  }, [authCoach, isClient, profileTick]);

  const rawRoster = useMemo(() => {
    void profileTick;
    if (rosterOverride !== undefined) return rosterOverride;
    if (!isClient) return [];
    return loadCoachRoster();
  }, [isClient, profileTick, rosterOverride]);

  const assignments = useMemo(() => {
    if (assignmentsOverride !== undefined) return assignmentsOverride;
    if (!isClient) return [];
    return loadCoachAssignments();
  }, [assignmentsOverride, isClient]);

  // Reconcile against player-owned Coach Access & Consent records immediately
  const reconciledRoster = useMemo(() => {
    void profileTick;
    if (!isClient) return rawRoster;
    const settings = loadAccountSettings();
    return reconcileRosterWithPlayerConsent(
      rawRoster,
      settings.coaches,
      coachIdentity.email,
    );
  }, [coachIdentity.email, isClient, profileTick, rawRoster]);

  const sanitizedStudents = useMemo(
    () => reconciledRoster.map(sanitizeStudentForCoach),
    [reconciledRoster],
  );

  const activeConsentedStudents = useMemo(
    () => sanitizedStudents.filter((s) => s.consentStatus === "active"),
    [sanitizedStudents],
  );

  const pendingOrRevokedStudents = useMemo(
    () => sanitizedStudents.filter((s) => s.consentStatus !== "active"),
    [sanitizedStudents],
  );

  const selectedStudentRaw: CoachRosterStudent | null = useMemo(() => {
    if (reconciledRoster.length === 0) return null;
    const byId = reconciledRoster.find((s) => s.id === selectedStudentId);
    if (byId) return byId;
    const firstActive = reconciledRoster.find(
      (s) =>
        s.consentStatus === "active" || s.consentStatus === "approved",
    );
    return firstActive ?? reconciledRoster[0];
  }, [reconciledRoster, selectedStudentId]);

  const selectedStudent: SanitizedCoachStudent | null = useMemo(
    () =>
      selectedStudentRaw ? sanitizeStudentForCoach(selectedStudentRaw) : null,
    [selectedStudentRaw],
  );

  const cohortHeatmap = useMemo(
    () => buildCohortHeatmapRows(reconciledRoster),
    [reconciledRoster],
  );

  const assignEligibility = useMemo(
    () => canAssignDrillsToStudent(selectedStudent),
    [selectedStudent],
  );

  const canExportSummary =
    Boolean(selectedStudent) && selectedStudent?.consentStatus === "active";

  const inviteUrl = useMemo(() => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://vyuham.app";
    return buildCoachConsentInviteUrl({
      origin,
      coachName: coachIdentity.name,
      coachEmail: coachIdentity.email,
      coachId: coachIdentity.id || undefined,
    });
  }, [coachIdentity.email, coachIdentity.id, coachIdentity.name]);

  const inviteMailtoUrl = useMemo(
    () =>
      buildCoachConsentMailtoUrl({
        studentEmail: newStudentEmail,
        coachName: coachIdentity.name,
        inviteUrl,
      }),
    [coachIdentity.name, inviteUrl, newStudentEmail],
  );

  const cohortComplianceAverages = useMemo(() => {
    const fullActive = activeConsentedStudents.filter(
      (s) => s.consentScope === "full" && s.compliance !== null,
    );
    if (fullActive.length === 0) return null;
    const count = fullActive.length;
    const avgCompliance =
      fullActive.reduce(
        (sum, s) => sum + (s.compliance?.compliancePct ?? 0),
        0,
      ) / count;
    const avgSm2 =
      fullActive.reduce(
        (sum, s) => sum + (s.compliance?.sm2RecallPct ?? 0),
        0,
      ) / count;
    const drillsDone = fullActive.reduce(
      (sum, s) => sum + (s.compliance?.weeklyDrillsCompleted ?? 0),
      0,
    );
    const drillsTarget = fullActive.reduce(
      (sum, s) => sum + (s.compliance?.weeklyDrillsTarget ?? 0),
      0,
    );
    return {
      studentCount: count,
      compliancePct: Math.round(avgCompliance),
      sm2RecallPct: Math.round(avgSm2),
      drillsDone,
      drillsTarget,
    };
  }, [activeConsentedStudents]);

  const handleQueryChange = useCallback(
    (next: { tab: CoachTab; filter: string | null; panel: string | null }) => {
      setActiveTab(next.tab);
      setRosterFilter(next.filter);
    },
    [],
  );

  function handleShareInvite() {
    setInviteOpen(true);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(inviteUrl)
        .then(() => showToast("Invite / Consent link copied to clipboard."))
        .catch(() => showToast("Invite link ready below — copy to share."));
    } else {
      showToast("Invite link ready below — copy to share.");
    }
  }

  function handleAddPendingStudent(e: FormEvent) {
    e.preventDefault();
    const cleanName = newStudentName.trim();
    const cleanEmail = newStudentEmail.trim();
    if (!cleanName || !cleanEmail) {
      showToast("Enter both a student name and email address.");
      return;
    }
    const created: CoachRosterStudent = {
      id: `student-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      email: cleanEmail,
      consentStatus: "pending",
      consentScope: "full",
      ratings: null,
      otbGamesCount: 0,
      onlineGamesCount: 0,
      compliance: null,
      heatmap: null,
      weaknesses: [],
      mistakeQueueSummary: null,
      openingGates: [],
      recentGames: [],
    };
    const next = [created, ...rawRoster];
    setRosterOverride(next);
    saveCoachRoster(next);
    setSelectedStudentId(created.id);
    setNewStudentName("");
    setNewStudentEmail("");
    showToast(`Added ${cleanName} as Pending Consent. Share invite link to request access.`);
  }

  function handleRemoveStudent(id: string) {
    const next = rawRoster.filter((s) => s.id !== id);
    setRosterOverride(next);
    saveCoachRoster(next);
    if (selectedStudentId === id) {
      setSelectedStudentId("");
    }
  }

  function handleAssignDrillQueue(e: FormEvent) {
    e.preventDefault();
    if (!selectedStudent || !assignEligibility.allowed) return;
    if (dueByTag === "custom_date" && !customDueDate) {
      showToast("Pick a custom due date before assigning.");
      return;
    }
    const created: CoachDrillAssignment = {
      id: `asgn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      studentId: selectedStudent.id,
      studentName: selectedStudent.name,
      targetMotif,
      focusScope,
      volume,
      dueByTag,
      customDueDate: dueByTag === "custom_date" ? customDueDate : null,
      notifyStudent,
      status: "assigned",
      createdAt: new Date().toISOString(),
    };
    const next = [created, ...assignments];
    setAssignmentsOverride(next);
    saveCoachAssignments(next);
    if (authCoach?.id) {
      void insertCoachDrillAssignmentInCloud({
        coachUserId: authCoach.id,
        assignment: created,
      });
    }
    showToast(formatAssignmentConfirmation(created));
  }

  function handleExportSummary() {
    if (!selectedStudentRaw || !canExportSummary) return;
    const md = buildPreLessonSummaryMarkdown(selectedStudentRaw, assignments);
    if (!md) return;
    const slug =
      selectedStudentRaw.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "student";
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pre-lesson-summary-${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported Pre-Lesson Summary for ${selectedStudentRaw.name}.`);
  }

  // Unified top header context bar (Student Selector, View Toggle, Real Metrics, Export CTA)
  const coachContextBar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="hidden text-xs font-semibold text-[#94A3B8] sm:inline">
          Coach / <span className="text-[#F8FAFC]">{TAB_LABELS[activeTab]}</span>
        </span>

        {sanitizedStudents.length > 0 && (
          <label className="flex min-w-0 items-center gap-1.5 rounded-xl border border-[#F59E0B]/40 bg-[#1E293B] px-2.5 py-1 text-xs text-[#F8FAFC]">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${
                selectedStudent?.consentStatus === "active"
                  ? "bg-emerald-400"
                  : selectedStudent?.consentStatus === "revoked"
                    ? "bg-rose-400"
                    : "bg-[#F59E0B]"
              }`}
            />
            <span className="sr-only">Select student</span>
            <select
              data-testid="coach-student-selector"
              value={selectedStudent?.id ?? ""}
              onChange={(e) => {
                setSelectedStudentId(e.target.value);
                setViewMode("individual");
              }}
              className="max-w-[200px] bg-transparent pr-1 text-xs font-semibold text-[#F8FAFC] focus:outline-none"
            >
              {sanitizedStudents.map((s) => (
                <option
                  key={s.id}
                  value={s.id}
                  className="bg-[#0F172A] text-[#F8FAFC]"
                >
                  {s.name} ({formatConsentBadgeLabel(s.consentStatus)})
                </option>
              ))}
            </select>
          </label>
        )}

        {activeConsentedStudents.length > 0 && (
          <div className="inline-flex rounded-xl border border-[#334155] bg-[#1E293B] p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              data-testid="coach-view-individual"
              aria-pressed={viewMode === "individual"}
              onClick={() => setViewMode("individual")}
              className={`rounded-lg px-2.5 py-1 transition-colors ${
                viewMode === "individual"
                  ? "bg-[#334155] text-[#F8FAFC]"
                  : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              Individual Student
            </button>
            <button
              type="button"
              data-testid="coach-view-cohort"
              aria-pressed={viewMode === "cohort"}
              onClick={() => setViewMode("cohort")}
              className={`rounded-lg px-2.5 py-1 transition-colors ${
                viewMode === "cohort"
                  ? "bg-[#334155] text-[#F8FAFC]"
                  : "text-[#94A3B8] hover:text-[#F8FAFC]"
              }`}
            >
              Cohort Overview
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {selectedStudent &&
          selectedStudent.consentStatus === "active" &&
          !selectedStudent.dataHidden && (
            <div
              data-testid="coach-selected-metrics"
              className="hidden items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#CBD5E1] lg:flex"
            >
              {selectedStudent.ratings?.fide !== null &&
                selectedStudent.ratings?.fide !== undefined && (
                  <span className="rounded-lg border border-[#334155] bg-[#1E293B] px-2 py-1">
                    FIDE <strong className="text-[#F8FAFC]">{selectedStudent.ratings.fide}</strong>
                  </span>
                )}
              {selectedStudent.ratings?.national !== null &&
                selectedStudent.ratings?.national !== undefined && (
                  <span className="rounded-lg border border-[#334155] bg-[#1E293B] px-2 py-1">
                    {selectedStudent.ratings.nationalLabel ?? "NAT"}{" "}
                    <strong className="text-[#F8FAFC]">{selectedStudent.ratings.national}</strong>
                  </span>
                )}
              <span className="rounded-lg border border-[#334155] bg-[#1E293B] px-2 py-1">
                OTB Games <strong className="text-[#F8FAFC]">{selectedStudent.otbGamesCount}</strong>
              </span>
              <span className="rounded-lg border border-[#334155] bg-[#1E293B] px-2 py-1">
                Online Games <strong className="text-[#F8FAFC]">{selectedStudent.onlineGamesCount}</strong>
              </span>
              {selectedStudent.ratings?.tpr !== null &&
                selectedStudent.ratings?.tpr !== undefined && (
                  <span className="rounded-lg border border-[#334155] bg-[#1E293B] px-2 py-1">
                    TPR <strong className="text-[#F8FAFC]">{selectedStudent.ratings.tpr}</strong>
                  </span>
                )}
            </div>
          )}

        <button
          type="button"
          data-testid="coach-export-summary-btn"
          disabled={!canExportSummary}
          onClick={handleExportSummary}
          title={
            canExportSummary
              ? "Download Markdown summary from real synced games, Mistake Queue, and opening gates"
              : "Select a student with Active consent to export"
          }
          className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:bg-[#334155] disabled:text-[#94A3B8] max-lg:min-h-[44px]"
        >
          <span>↓ Export Pre-Lesson Summary</span>
        </button>
      </div>
    </div>
  );

  const renderAssignCard = () => (
    <section
      data-testid="coach-assign-drill-card"
      className="flex min-w-0 flex-col justify-between rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#F8FAFC]">
            Assign Custom Drill Queue &amp; Homework
          </h2>
          {selectedStudent && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${consentBadgeClasses(
                selectedStudent.consentStatus,
              )}`}
            >
              {formatConsentBadgeLabel(selectedStudent.consentStatus)}
            </span>
          )}
        </div>

        <form onSubmit={handleAssignDrillQueue} className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#94A3B8]">Target Motif</span>
              <select
                data-testid="assign-target-motif"
                value={targetMotif}
                onChange={(e) => setTargetMotif(e.target.value)}
                className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                {DRILL_TARGET_MOTIFS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#94A3B8]">Volume</span>
              <select
                data-testid="assign-volume"
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                {DRILL_VOLUME_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v} Selected Transfer Drills
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#94A3B8]">Focus Scope</span>
              <select
                data-testid="assign-focus-scope"
                value={focusScope}
                onChange={(e) => setFocusScope(e.target.value as DrillFocusScope)}
                className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                {DRILL_FOCUS_SCOPES.map((scope) => (
                  <option key={scope.id} value={scope.id}>
                    {scope.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#94A3B8]">Due-by Tag</span>
              <select
                data-testid="assign-due-by-tag"
                value={dueByTag}
                onChange={(e) => setDueByTag(e.target.value as DrillDueByTag)}
                className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                {DRILL_DUE_BY_TAGS.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {dueByTag === "custom_date" && (
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[#94A3B8]">Custom Due Date</span>
              <input
                type="date"
                data-testid="assign-custom-date"
                value={customDueDate}
                onChange={(e) => setCustomDueDate(e.target.value)}
                required
                className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              />
            </label>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-[#94A3B8]">
              Quick Presets:
            </span>
            {DRILL_QUICK_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setTargetMotif(preset.targetMotif);
                  setFocusScope(preset.focusScope);
                  setVolume(preset.volume);
                  setDueByTag(preset.dueByTag);
                }}
                className="whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#334155]/80 bg-[#0F172A]/70 px-3 py-2 text-xs">
            <span className="min-w-0 truncate text-[#CBD5E1]">
              Assigned to:{" "}
              <strong className="text-[#F8FAFC]">
                {selectedStudent?.name ?? "None selected"}
              </strong>
            </span>
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={notifyStudent}
                onChange={(e) => setNotifyStudent(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[#475569] accent-[#F59E0B]"
              />
              <span className="whitespace-nowrap">Notify Student</span>
            </label>
          </div>

          <div className="space-y-1.5">
            <button
              type="submit"
              data-testid="coach-assign-submit-btn"
              disabled={!assignEligibility.allowed}
              className="w-full rounded-xl bg-[#F59E0B] px-4 py-2.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706] disabled:cursor-not-allowed disabled:bg-[#334155] disabled:text-[#94A3B8]"
            >
              {selectedStudent
                ? `Assign Drill Queue to ${selectedStudent.name}`
                : "Assign Drill Queue"}
            </button>
            {!assignEligibility.allowed && (
              <p
                data-testid="coach-consent-required-hint"
                className="text-center text-[11px] font-medium text-[#FBBF24]"
              >
                Student consent required
              </p>
            )}
          </div>
        </form>
      </div>
    </section>
  );

  const renderHeatmapCard = () => (
    <section
      data-testid="cohort-error-heatmap"
      className="min-w-0 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#F8FAFC]">
          Cohort Error Heatmap ({cohortHeatmap.rows.length} Active{" "}
          {cohortHeatmap.rows.length === 1 ? "Student" : "Students"})
        </h2>
        <span className="text-[11px] text-[#94A3B8]">
          Low (<span className="text-emerald-300">Green</span>) → High Alert (
          <span className="text-[#FBBF24]">Amber</span>/
          <span className="text-rose-300">Red</span>)
        </span>
      </div>

      {cohortHeatmap.rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-4 py-8 text-center text-xs text-[#94A3B8]">
          No active full-scope consented students with heatmap telemetry yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#334155]/80">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[#0F172A] text-[11px] font-semibold text-[#CBD5E1]">
                <th className="sticky left-0 z-10 bg-[#0F172A] px-3 py-2.5">
                  Student
                </th>
                {COHORT_HEATMAP_COLUMNS.map((col) => (
                  <th key={col.key} className="whitespace-nowrap px-2.5 py-2.5 text-center">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#334155]/60">
              {cohortHeatmap.rows.map((row) => {
                const isSelected =
                  viewMode === "individual" &&
                  selectedStudent?.id === row.studentId;
                return (
                  <tr
                    key={row.studentId}
                    data-testid={`heatmap-row-${row.studentId}`}
                    data-selected={isSelected ? "true" : "false"}
                    onClick={() => {
                      setSelectedStudentId(row.studentId);
                      setViewMode("individual");
                    }}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-[#F59E0B]/15 ring-1 ring-inset ring-[#F59E0B]/70"
                        : "hover:bg-[#334155]/40"
                    }`}
                  >
                    <td
                      className={`sticky left-0 z-10 whitespace-nowrap px-3 py-2 font-semibold ${
                        isSelected
                          ? "bg-[#2A261E] text-[#FBBF24]"
                          : "bg-[#1E293B] text-[#F8FAFC]"
                      }`}
                    >
                      {row.studentName}
                    </td>
                    {COHORT_HEATMAP_COLUMNS.map((col) => {
                      const score = row.scores[col.key];
                      return (
                        <td key={col.key} className="px-1.5 py-1.5">
                          <div
                            className={`rounded-md border px-2 py-1 text-center font-mono text-[11px] font-bold tabular-nums ${heatmapCellColor(
                              score,
                            )}`}
                          >
                            {Math.round(score)}%
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  const renderConsentBlockedCard = (student: SanitizedCoachStudent) => (
    <section
      data-testid="coach-student-consent-blocked"
      className="flex flex-col items-start justify-center gap-3 rounded-2xl border border-[#334155] bg-[#1E293B] p-5"
    >
      <span
        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${consentBadgeClasses(
          student.consentStatus,
        )}`}
      >
        {formatConsentBadgeLabel(student.consentStatus)} Consent
      </span>
      <h2 className="text-base font-bold text-[#F8FAFC]">
        {student.consentStatus === "revoked"
          ? `${student.name}'s data is blocked`
          : `Waiting for ${student.name}'s consent`}
      </h2>
      <p className="max-w-lg text-xs leading-relaxed text-[#CBD5E1]">
        {student.hiddenReason}
      </p>
      <button
        type="button"
        onClick={handleShareInvite}
        className="rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-3.5 py-2 text-xs font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
      >
        Share Invite / Consent Link
      </button>
    </section>
  );

  const renderOnboardingEmptyState = () => (
    <section
      data-testid="coach-empty-onboarding"
      className="mx-auto max-w-3xl space-y-5 rounded-2xl border border-[#334155] bg-[#1E293B] p-6 shadow-2xs sm:p-8"
    >
      <div className="space-y-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
          Coach Tier · Consent First
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">
          Invite your first student to unlock Coach analytics
        </h1>
        <p className="text-sm leading-relaxed text-[#CBD5E1]">
          Players own their training data. Once a student approves your invite under{" "}
          <strong className="text-[#F8FAFC]">Account &amp; Settings → Coach Access &amp; Consent</strong>,
          their games, Mistake Queue, Opening Gates, and Blunder DNA appear here automatically.
        </p>
      </div>

      {pendingOrRevokedStudents.length > 0 && (
        <div className="rounded-xl border border-[#334155] bg-[#0F172A]/75 px-4 py-3 text-xs text-[#CBD5E1]">
          You have <strong className="text-[#F8FAFC]">{pendingOrRevokedStudents.length}</strong>{" "}
          {pendingOrRevokedStudents.length === 1 ? "student" : "students"} listed with Pending or
          Revoked consent.{" "}
          <Link
            href="/coach?tab=roster&filter=pending"
            className="font-semibold text-[#FBBF24] underline underline-offset-2"
          >
            Review roster →
          </Link>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          data-testid="coach-share-invite-btn"
          onClick={handleShareInvite}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#D97706]"
        >
          Share Invite / Consent Link
        </button>
        <Link
          href="/settings?tab=account"
          className="inline-flex min-h-[40px] items-center rounded-xl border border-[#334155] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#F8FAFC]"
        >
          Coach Profile Settings
        </Link>
      </div>

      {inviteOpen && (
        <div
          data-testid="coach-invite-link-box"
          className="space-y-2 rounded-xl border border-[#F59E0B]/40 bg-[#0F172A] p-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#FBBF24]">
              Student Consent Invite Link
            </span>
            <a
              href={inviteMailtoUrl}
              className="inline-flex items-center rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
            >
              Send via Email
            </a>
          </div>
          <input
            type="text"
            readOnly
            value={inviteUrl}
            aria-label="Student consent invite URL"
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-lg border border-[#334155] bg-[#1E293B] px-3 py-2 font-mono text-[11px] text-[#F8FAFC]"
          />
        </div>
      )}

      <form
        onSubmit={handleAddPendingStudent}
        className="grid grid-cols-1 gap-2.5 border-t border-[#334155] pt-4 sm:grid-cols-3"
      >
        <input
          type="text"
          value={newStudentName}
          onChange={(e) => setNewStudentName(e.target.value)}
          placeholder="Student name"
          aria-label="Student name"
          className="rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
        />
        <input
          type="email"
          value={newStudentEmail}
          onChange={(e) => setNewStudentEmail(e.target.value)}
          placeholder="student@example.com"
          aria-label="Student email"
          className="rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
        />
        <button
          type="submit"
          className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs font-bold text-[#FBBF24] transition-colors hover:border-[#F59E0B]/60 hover:bg-[#334155]/60"
        >
          + Add Pending Student
        </button>
      </form>
    </section>
  );

  const visibleRoster =
    rosterFilter === "pending"
      ? pendingOrRevokedStudents
      : sanitizedStudents;

  return (
    <AppShell
      mode="coach"
      section={TAB_TO_SECTION[activeTab]}
      breadcrumb="Coach"
      subBreadcrumb={TAB_LABELS[activeTab]}
      coachContextBar={coachContextBar}
    >
      <Suspense fallback={null}>
        <CoachQuerySync onChange={handleQueryChange} />
      </Suspense>

      <main
        data-testid="coach-workspace"
        className="w-full space-y-4 px-3 py-4 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-5 lg:px-6 2xl:px-8"
      >
        {toastMsg && (
          <div
            role="status"
            data-testid="coach-toast"
            className="fixed bottom-20 right-4 z-50 rounded-xl border border-emerald-500/40 bg-[#0F172A] px-4 py-2.5 text-xs font-semibold text-emerald-200 shadow-2xl md:bottom-6"
          >
            {toastMsg}
          </div>
        )}

        {activeTab === "dashboard" &&
          (activeConsentedStudents.length === 0 ? (
            renderOnboardingEmptyState()
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                {/* Student Compliance & Training Habit */}
                <div className="min-w-0 xl:col-span-4">
                  {viewMode === "cohort" && cohortComplianceAverages ? (
                    <section className="flex h-full flex-col justify-between gap-4 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs">
                      <h2 className="text-sm font-bold text-[#F8FAFC]">
                        Cohort Compliance &amp; Training Habit
                      </h2>
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-mono text-4xl font-extrabold tabular-nums text-[#F59E0B]">
                            {cohortComplianceAverages.compliancePct}%
                          </p>
                          <p className="mt-1 text-xs text-[#94A3B8]">
                            Avg across {cohortComplianceAverages.studentCount} active students
                          </p>
                        </div>
                        <ComplianceRing pct={cohortComplianceAverages.compliancePct} />
                      </div>
                      <div className="space-y-1.5 text-xs text-[#CBD5E1]">
                        <p>
                          Weekly Drills:{" "}
                          <strong className="text-[#F8FAFC]">
                            {cohortComplianceAverages.drillsDone}/
                            {cohortComplianceAverages.drillsTarget}
                          </strong>
                        </p>
                        <p>
                          Avg Opening SM-2 Recall:{" "}
                          <strong className="text-[#F8FAFC]">
                            {cohortComplianceAverages.sm2RecallPct}%
                          </strong>
                        </p>
                      </div>
                    </section>
                  ) : selectedStudent && selectedStudent.dataHidden ? (
                    renderConsentBlockedCard(selectedStudent)
                  ) : selectedStudent?.compliance ? (
                    <section className="flex h-full flex-col justify-between gap-4 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs">
                      <h2 className="text-sm font-bold text-[#F8FAFC]">
                        Student Compliance &amp; Training Habit
                      </h2>
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-mono text-4xl font-extrabold tabular-nums text-[#F59E0B]">
                            {selectedStudent.compliance.compliancePct ?? 0}%
                          </p>
                          <p className="mt-1 text-xs text-[#94A3B8]">
                            {selectedStudent.name}
                          </p>
                        </div>
                        <ComplianceRing
                          pct={selectedStudent.compliance.compliancePct ?? 0}
                        />
                      </div>
                      <div className="space-y-1.5 text-xs text-[#CBD5E1]">
                        <p>
                          <span className="text-emerald-400">✓</span>{" "}
                          {selectedStudent.compliance.weeklyDrillsCompleted}/
                          {selectedStudent.compliance.weeklyDrillsTarget} Weekly Drills Completed
                        </p>
                        <p>
                          <span className="text-emerald-400">○</span>{" "}
                          {selectedStudent.compliance.sm2RecallPct ?? 0}% Opening SM-2 Recall
                        </p>
                      </div>
                      <div className="flex items-center justify-between border-t border-[#334155]/70 pt-2.5 text-[11px] text-[#94A3B8]">
                        <span>Last Active: {selectedStudent.compliance.lastActiveLabel}</span>
                        <span>{selectedStudent.compliance.streakDays} Day Streak</span>
                      </div>
                    </section>
                  ) : (
                    <section className="flex h-full flex-col justify-between gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs">
                      <h2 className="text-sm font-bold text-[#F8FAFC]">
                        Student Compliance &amp; Training Habit
                      </h2>
                      <p className="text-xs leading-relaxed text-[#94A3B8]">
                        {selectedStudent?.hiddenReason
                          ? selectedStudent.hiddenReason
                          : selectedStudent &&
                              selectedStudent.consentStatus === "active" &&
                              !selectedStudent.dataHidden &&
                              !selectedStudent.scopeRestricted
                            ? selectedStudent.onlineGamesCount + selectedStudent.otbGamesCount > 0
                              ? `${selectedStudent.name} has ${selectedStudent.onlineGamesCount + selectedStudent.otbGamesCount} synced games, with no mistake drills or opening gate completions logged yet.`
                              : `${selectedStudent.name} has Active consent. Once ${selectedStudent.name} signs in and syncs games or drills, their compliance and heatmap telemetry will appear here.`
                            : "Select an active student with full consent to view compliance metrics."}
                      </p>
                    </section>
                  )}
                </div>

                {/* Full-width Cohort Error Heatmap */}
                <div className="min-w-0 xl:col-span-8">{renderHeatmapCard()}</div>
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                {/* Top 3 Weaknesses */}
                <div className="min-w-0 xl:col-span-6">
                  {selectedStudent?.dataHidden ? (
                    renderConsentBlockedCard(selectedStudent)
                  ) : selectedStudent?.scopeRestricted ? (
                    <section className="rounded-2xl border border-[#334155] bg-[#1E293B] p-5 text-xs text-[#CBD5E1]">
                      <h2 className="text-sm font-bold text-[#F8FAFC]">
                        Top Student Weaknesses
                      </h2>
                      <p className="mt-2 text-[#94A3B8]">
                        {selectedStudent.hiddenReason}
                      </p>
                    </section>
                  ) : (
                    <section className="flex h-full flex-col justify-between rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs">
                      <div className="space-y-3">
                        <h2 className="text-sm font-bold text-[#F8FAFC]">
                          Top 3 Student Weaknesses &amp; Cognitive Failure Modes
                        </h2>
                        {!selectedStudent ||
                        selectedStudent.weaknesses.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 p-4 text-xs text-[#94A3B8]">
                            No classified failure modes synced for this student yet.
                          </p>
                        ) : (
                          <div className="space-y-2.5">
                            {selectedStudent.weaknesses.slice(0, 3).map((w, idx) => (
                              <div
                                key={`${w.title}-${idx}`}
                                className="flex items-start justify-between gap-3 rounded-xl border border-[#334155]/80 bg-[#0F172A]/70 p-3"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#334155] text-[10px] font-bold text-[#F8FAFC]">
                                      {idx + 1}
                                    </span>
                                    <span className="text-xs font-bold text-[#F8FAFC]">
                                      {w.title}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                        w.severity === "high"
                                          ? "bg-rose-500/20 text-rose-300"
                                          : w.severity === "warning"
                                            ? "bg-[#F59E0B]/20 text-[#FBBF24]"
                                            : "bg-sky-500/20 text-sky-300"
                                      }`}
                                    >
                                      {w.severity === "high"
                                        ? "High Alert"
                                        : w.severity === "warning"
                                          ? "Warning"
                                          : "Watch"}
                                    </span>
                                  </div>
                                  <p className="mt-1 pl-7 text-[11px] text-[#94A3B8]">
                                    {w.description}
                                  </p>
                                </div>
                                <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-bold text-[#CBD5E1]">
                                  {w.shareLabel}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Link
                          href="/coach?tab=games"
                          className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                        >
                          Review Root Games
                        </Link>
                        <Link
                          href="/coach?tab=mistakes"
                          className="rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                        >
                          Analyze Motif
                        </Link>
                      </div>
                    </section>
                  )}
                </div>

                {/* Assign Custom Drill Queue & Homework */}
                <div className="min-w-0 xl:col-span-6">{renderAssignCard()}</div>
              </div>
            </div>
          ))}

        {activeTab === "roster" && (
          <section className="space-y-4 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-base font-bold text-[#F8FAFC]">
                  Student Roster &amp; Consent ({sanitizedStudents.length})
                </h1>
                <p className="text-xs text-[#94A3B8]">
                  Roster membership never grants data access without Active player consent.
                </p>
              </div>
              <button
                type="button"
                onClick={handleShareInvite}
                className="rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
              >
                Share Invite / Consent Link
              </button>
            </div>

            {inviteOpen && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/40 bg-[#0F172A] p-3 text-xs">
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-[#FBBF24]">Invite URL: </span>
                  <span className="break-all font-mono text-[#CBD5E1]">{inviteUrl}</span>
                </div>
                <a
                  href={inviteMailtoUrl}
                  className="inline-flex shrink-0 items-center rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                >
                  Send via Email
                </a>
              </div>
            )}

            <form
              onSubmit={handleAddPendingStudent}
              className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#334155] bg-[#0F172A]/70 p-3 sm:grid-cols-3"
            >
              <input
                type="text"
                value={newStudentName}
                onChange={(e) => setNewStudentName(e.target.value)}
                placeholder="Student name"
                className="rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
              />
              <input
                type="email"
                value={newStudentEmail}
                onChange={(e) => setNewStudentEmail(e.target.value)}
                placeholder="student@example.com"
                className="rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-xl border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-3 py-2 text-xs font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
              >
                + Add Pending Student
              </button>
            </form>

            {visibleRoster.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/50 p-6 text-center text-xs text-[#94A3B8]">
                No students match this filter yet.
              </div>
            ) : (
              <div className="space-y-2">
                {visibleRoster.map((student) => (
                  <div
                    key={student.id}
                    data-testid={`roster-row-${student.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#334155] bg-[#0F172A]/80 p-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#F8FAFC]">
                          {student.name}
                        </span>
                        <span
                          data-testid="roster-consent-badge"
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${consentBadgeClasses(
                            student.consentStatus,
                          )}`}
                        >
                          {formatConsentBadgeLabel(student.consentStatus)}
                        </span>
                        <span className="rounded-full bg-[#1E293B] px-2 py-0.5 text-[10px] text-[#CBD5E1]">
                          {student.consentScope === "full" ? "Full Access" : "Games Only"}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#94A3B8]">
                        {student.dataHidden
                          ? student.hiddenReason
                          : `${student.otbGamesCount} OTB · ${student.onlineGamesCount} Online${
                              student.mistakeQueueSummary
                                ? ` · ${student.mistakeQueueSummary.totalDue} Due Mistakes`
                                : ""
                            }`}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStudentId(student.id);
                          setActiveTab("dashboard");
                        }}
                        className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveStudent(student.id)}
                        className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#94A3B8] hover:border-rose-500/50 hover:text-rose-300"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab === "mistakes" && (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="min-w-0 xl:col-span-7">{renderHeatmapCard()}</div>
            <div className="min-w-0 xl:col-span-5">{renderAssignCard()}</div>
          </div>
        )}

        {activeTab === "repertoires" && (
          <section className="rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs">
            <h1 className="text-base font-bold text-[#F8FAFC]">
              Opening Repertoires &amp; Gate Progress
            </h1>
            {!selectedStudent || selectedStudent.dataHidden ? (
              <div className="mt-3">
                {selectedStudent ? (
                  renderConsentBlockedCard(selectedStudent)
                ) : (
                  <p className="text-xs text-[#94A3B8]">
                    Select a student with Active consent to inspect gate progress.
                  </p>
                )}
              </div>
            ) : selectedStudent.openingGates.length === 0 ? (
              <p className="mt-3 rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 p-5 text-xs text-[#94A3B8]">
                No synced opening gate records for {selectedStudent.name} yet.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-xl border border-[#334155]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-[#0F172A] text-[11px] text-[#CBD5E1]">
                    <tr>
                      <th className="px-3 py-2">ECO</th>
                      <th className="px-3 py-2">Opening</th>
                      <th className="px-3 py-2">Color</th>
                      <th className="px-3 py-2">Gate</th>
                      <th className="px-3 py-2">Mastery</th>
                      <th className="px-3 py-2">Clean Games</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#334155]/60">
                    {selectedStudent.openingGates.map((g, i) => (
                      <tr key={`${g.eco}-${i}`}>
                        <td className="px-3 py-2 font-mono font-bold text-[#FBBF24]">
                          {g.eco}
                        </td>
                        <td className="px-3 py-2 text-[#F8FAFC]">{g.name}</td>
                        <td className="px-3 py-2 capitalize text-[#CBD5E1]">{g.color}</td>
                        <td className="px-3 py-2 font-mono text-[#F8FAFC]">Gate {g.gate}</td>
                        <td className="px-3 py-2 font-mono font-bold text-emerald-300">
                          {g.masteryPct}%
                        </td>
                        <td className="px-3 py-2 font-mono text-[#CBD5E1]">{g.cleanGames}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === "lessons" && (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <section className="min-w-0 space-y-3 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs xl:col-span-6">
              <h1 className="text-base font-bold text-[#F8FAFC]">
                Assigned Drill Queues ({assignments.length})
              </h1>
              {assignments.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 p-5 text-xs text-[#94A3B8]">
                  No homework assigned yet. Use the Assign Custom Drill Queue panel to dispatch drills.
                </p>
              ) : (
                <div className="space-y-2">
                  {assignments.map((a) => (
                    <div
                      key={a.id}
                      className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#F8FAFC]">
                          {a.studentName} · {a.volume} drills
                        </span>
                        <span className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold text-[#FBBF24]">
                          {getDueByTagLabel(a.dueByTag, a.customDueDate)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#CBD5E1]">
                        {a.targetMotif} · {getFocusScopeLabel(a.focusScope)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <div className="min-w-0 xl:col-span-6">{renderAssignCard()}</div>
          </div>
        )}

        {activeTab === "games" && (
          <section className="rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs">
            <h1 className="text-base font-bold text-[#F8FAFC]">
              Consented Student Games
            </h1>
            {!selectedStudent || selectedStudent.dataHidden ? (
              <div className="mt-3">
                {selectedStudent ? (
                  renderConsentBlockedCard(selectedStudent)
                ) : (
                  <p className="text-xs text-[#94A3B8]">
                    Select a student with Active consent to view synced games.
                  </p>
                )}
              </div>
            ) : selectedStudent.recentGames.length === 0 ? (
              <p className="mt-3 rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 p-5 text-xs text-[#94A3B8]">
                No synced games recorded for {selectedStudent.name} yet.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-xl border border-[#334155]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-[#0F172A] text-[11px] text-[#CBD5E1]">
                    <tr>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Opponent</th>
                      <th className="px-3 py-2">Result</th>
                      <th className="px-3 py-2">ECO / Opening</th>
                      <th className="px-3 py-2">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#334155]/60">
                    {selectedStudent.recentGames.map((g) => (
                      <tr key={g.id}>
                        <td className="px-3 py-2 font-mono text-[#CBD5E1]">{g.date}</td>
                        <td className="px-3 py-2 font-semibold text-[#F8FAFC]">{g.opponent}</td>
                        <td className="px-3 py-2 font-mono text-[#FBBF24]">{g.result}</td>
                        <td className="px-3 py-2 text-[#CBD5E1]">
                          {g.eco ? `${g.eco} ` : ""}
                          {g.opening ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-[#94A3B8]">{g.source ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>
    </AppShell>
  );
}
