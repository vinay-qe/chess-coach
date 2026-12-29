export type PlayerNavSection =
  | "dashboard"
  | "openings"
  | "mistakes"
  | "learn"
  | "prep"
  | "studies"
  | "studio"
  | "games";

export type CoachNavSection =
  | "coach-dashboard"
  | "coach-roster"
  | "coach-mistakes"
  | "coach-repertoires"
  | "coach-prep"
  | "coach-lessons"
  | "coach-games";

export type NavSection = PlayerNavSection | CoachNavSection;

export interface NavSubItem {
  id: string;
  label: string;
  href: string;
  description?: string;
}

export interface NavItem {
  id: NavSection;
  label: string;
  shortLabel: string;
  href: string;
  badgeKey?: "mistakesDue";
  children?: readonly NavSubItem[];
  mobileBottomSlot?: "left" | "right";
}

export const VYUHAM_NAV: readonly NavItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    shortLabel: "Home",
    href: "/dashboard",
    mobileBottomSlot: "left",
  },
  {
    id: "openings",
    label: "Opening Repertoire",
    shortLabel: "Openings",
    href: "/openings",
    mobileBottomSlot: "left",
    children: [
      {
        id: "openings-tree",
        label: "Opening Tree & Gates",
        href: "/openings",
        description: "Full repertoire explorer, ECO filters & board",
      },
      {
        id: "openings-pinned",
        label: "Pinned Repertoire",
        href: "/openings?tab=pinned",
        description: "Study-linked lines & clean-game progress",
      },
      {
        id: "openings-drill",
        label: "Memory Drills — SM-2",
        href: "/openings?mode=drill",
        description: "Distraction-free spaced-repetition queue",
      },
      {
        id: "openings-spar",
        label: "Player vs. Bot",
        href: "/openings?mode=spar",
        description: "Practice openings against 1100–2200 Elo bot personas",
      },
    ],
  },
  {
    id: "mistakes",
    label: "Mistake Queue",
    shortLabel: "Mistakes",
    href: "/mistakes",
    badgeKey: "mistakesDue",
    mobileBottomSlot: "right",
    children: [
      {
        id: "mistakes-queue",
        label: "Queue & Due Drills",
        href: "/mistakes",
        description: "Quick solve mistake queue & due drills",
      },
      {
        id: "mistakes-adaptive",
        label: "Adaptive Drills — 1:3 Ramp",
        href: "/mistakes?mode=adaptive",
        description: "1:3 adaptive motif ramp & reinforcement",
      },
      {
        id: "mistakes-threat-lab",
        label: "Threat Lab — 6-Step Loop",
        href: "/mistakes?mode=threat-lab",
        description: "Anti-Hope Chess blunder prevention",
      },
      {
        id: "mistakes-trap-safe",
        label: "Trap vs. Safe — Micro-Drill",
        href: "/mistakes?mode=trap-safe",
        description: "Two-choice dilemma & 1-tap refutation replay",
      },
      {
        id: "mistakes-endurance",
        label: "Endurance 90s",
        href: "/mistakes?mode=endurance",
        description: "Deep calculation under clock pressure",
      },
      {
        id: "mistakes-dna",
        label: "Blunder DNA & Calibration",
        href: "/mistakes?view=dna",
        description: "Tactical deficit & root-cause profile",
      },
    ],
  },
  {
    id: "learn",
    label: "Learn & Labs",
    shortLabel: "Learn",
    href: "/learn",
    children: [
      {
        id: "learn-endgame",
        label: "Endgame Conversion Lab",
        href: "/learn?tab=endgame",
        description: "Lucena, Philidor, Opposition & SF19 gate",
      },
      {
        id: "learn-calc",
        label: "Calculation & Prophylaxis Lab",
        href: "/learn?tab=calc",
        description: "Candidate moves & prophylaxis from your games & studies",
      },
      {
        id: "learn-vision",
        label: "Board-Vision Lab",
        href: "/learn/vision",
        description: "Loose-piece sweep & 30s coordinate sprint",
      },
      {
        id: "learn-gate0",
        label: "Gate 0 Socratic Track",
        href: "/learn?tab=gate0",
        description: "5-step interactive foundation lessons (< 1200)",
      },
    ],
  },
  {
    id: "prep",
    label: "Tournament Prep",
    shortLabel: "Prep",
    href: "/prep",
  },
  {
    id: "studies",
    label: "Studies",
    shortLabel: "Studies",
    href: "/studies",
    children: [
      {
        id: "studies-lessons",
        label: "Study Lessons",
        href: "/studies",
        description: "Annotated chapters & repertoire notes",
      },
      {
        id: "studies-drill",
        label: "Memory Drills",
        href: "/studies?mode=drill",
        description: "Recall study chapters move by move",
      },
      {
        id: "studies-pinned",
        label: "Pinned Repertoire",
        href: "/openings?tab=pinned",
        description: "Study-linked lines inside Openings",
      },
    ],
  },
  {
    id: "studio",
    label: "Analysis Studio",
    shortLabel: "Studio",
    href: "/studio",
    mobileBottomSlot: "right",
    children: [
      {
        id: "studio-board",
        label: "Analysis Studio",
        href: "/studio",
        description: "Stockfish 19, Top Lines & Player vs. Bot",
      },
      {
        id: "studio-import",
        label: "OTB OCR / PGN Import",
        href: "/import",
        description: "Scan scoresheet photos or paste PGN",
      },
    ],
  },
  {
    id: "games",
    label: "Games Ledger",
    shortLabel: "Games",
    href: "/games",
  },
] as const;

export const COACH_NAV: readonly NavItem[] = [
  {
    id: "coach-dashboard",
    label: "Coach Dashboard",
    shortLabel: "Dashboard",
    href: "/coach",
    mobileBottomSlot: "left",
  },
  {
    id: "coach-roster",
    label: "Student Roster",
    shortLabel: "Roster",
    href: "/coach?tab=roster",
    mobileBottomSlot: "left",
    children: [
      {
        id: "coach-roster-all",
        label: "All Roster & Consent",
        href: "/coach?tab=roster",
        description: "Manage students & Active/Pending/Revoked consent",
      },
      {
        id: "coach-roster-pending",
        label: "Pending & Revoked",
        href: "/coach?tab=roster&filter=pending",
        description: "Follow up on pending or revoked access records",
      },
    ],
  },
  {
    id: "coach-mistakes",
    label: "Mistake Queues",
    shortLabel: "Mistakes",
    href: "/coach?tab=mistakes",
    mobileBottomSlot: "right",
    children: [
      {
        id: "coach-mistakes-heatmap",
        label: "Cohort Error Heatmap",
        href: "/coach?tab=mistakes",
        description: "Failure modes across consented students",
      },
      {
        id: "coach-mistakes-assign",
        label: "Assign Custom Drill Queue",
        href: "/coach?tab=mistakes&panel=assign",
        description: "Dispatch scoped drills with due-by tags",
      },
    ],
  },
  {
    id: "coach-repertoires",
    label: "Opening Repertoires",
    shortLabel: "Repertoires",
    href: "/coach?tab=repertoires",
    children: [
      {
        id: "coach-repertoires-gates",
        label: "Student Gate Progress",
        href: "/coach?tab=repertoires",
        description: "Track Gate 1–3 accuracy for consented students",
      },
      {
        id: "coach-repertoires-explorer",
        label: "Openings Explorer",
        href: "/openings",
        description: "Inspect ECO lines and opening drills",
      },
    ],
  },
  {
    id: "coach-prep",
    label: "Opponent Scout",
    shortLabel: "Prep",
    href: "/prep",
  },
  {
    id: "coach-lessons",
    label: "Lesson Planner",
    shortLabel: "Lessons",
    href: "/coach?tab=lessons",
    mobileBottomSlot: "right",
    children: [
      {
        id: "coach-lessons-queue",
        label: "Homework & Drill Queue",
        href: "/coach?tab=lessons",
        description: "Review dispatched student assignments",
      },
      {
        id: "coach-lessons-summary",
        label: "Pre-Lesson Summary",
        href: "/coach?tab=lessons&panel=summary",
        description: "Export real synced stats before a session",
      },
    ],
  },
  {
    id: "coach-games",
    label: "Games & Scoresheets",
    shortLabel: "Games",
    href: "/coach?tab=games",
    children: [
      {
        id: "coach-games-ledger",
        label: "Consented Student Games",
        href: "/coach?tab=games",
        description: "View synced games for active students",
      },
      {
        id: "coach-games-studio",
        label: "Analysis Studio",
        href: "/studio",
        description: "Open board analysis and Stockfish 19",
      },
    ],
  },
] as const;

const SIBLING_VIEW_PARAMS = ["mode", "view", "tab"] as const;

/**
 * Determines whether a submenu item link matches the current pathname and search query.
 * - Parameterized links (e.g. `?mode=threat-lab`) match when path and all declared params match.
 * - Default base links (e.g. `/mistakes`, `/studies`, `/prep`, `/learn`) match when path matches
 *   and none of the sibling override params (`mode`, `view`, `tab`) are active.
 */
export function isSubItemActive(
  subHref: string,
  pathname: string,
  searchQuery: string,
): boolean {
  const [subPath, subSearch = ""] = subHref.split("?");
  if (pathname !== subPath) return false;

  const expected = new URLSearchParams(subSearch);
  const actual = new URLSearchParams(
    searchQuery.startsWith("?") ? searchQuery.slice(1) : searchQuery,
  );

  const expectedKeys = Array.from(expected.keys());
  if (expectedKeys.length > 0) {
    return expectedKeys.every((key) => actual.get(key) === expected.get(key));
  }

  return SIBLING_VIEW_PARAMS.every((key) => !actual.has(key));
}

export interface BreadcrumbSegment {
  label: string;
  href?: string;
}

const BREADCRUMB_LABEL_OVERRIDES: Partial<Record<string, string>> = {
  "mistakes-adaptive": "Adaptive Drills (1:3)",
  "mistakes-threat-lab": "Threat Lab (6-Step)",
  "mistakes-trap-safe": "Trap vs. Safe",
};

/**
 * Resolves breadcrumb segments directly from VYUHAM_NAV / COACH_NAV + pathname + search query.
 */
export function resolveNavBreadcrumb(
  section: NavSection,
  pathname: string,
  searchQuery: string,
  leafLabel?: string,
): BreadcrumbSegment[] {
  const navItem =
    VYUHAM_NAV.find((item) => item.id === section) ??
    COACH_NAV.find((item) => item.id === section);
  if (!navItem) {
    return leafLabel ? [{ label: leafLabel }] : [];
  }

  const segments: BreadcrumbSegment[] = [
    {
      label: navItem.shortLabel === "Home" ? "Dashboard" : navItem.shortLabel,
      href: navItem.href,
    },
  ];

  const matchedChild = (navItem.children ?? [])
    .filter((child) => isSubItemActive(child.href, pathname, searchQuery))
    .sort((a, b) => {
      const aCount = new URLSearchParams(a.href.split("?")[1] ?? "").size;
      const bCount = new URLSearchParams(b.href.split("?")[1] ?? "").size;
      return bCount - aCount;
    })[0];
  if (matchedChild) {
    segments.push({
      label: BREADCRUMB_LABEL_OVERRIDES[matchedChild.id] ?? matchedChild.label,
      href: matchedChild.href,
    });
  }

  if (leafLabel && leafLabel.trim().length > 0) {
    segments.push({ label: leafLabel.trim() });
  }

  return segments;
}
