export const GUEST_ALLOWED_PREFIXES = [
  "/studio",
  "/openings",
  "/learn",
  "/prep",
  "/import",
  "/settings",
  "/coach",
] as const;

export const GUEST_LOCKED_SECTIONS: Record<
  "dashboard" | "mistakes" | "studies" | "games",
  { label: string; description: string }
> = {
  dashboard: {
    label: "Dashboard",
    description: "Personal ratings, Blunder DNA, and focus progress.",
  },
  mistakes: {
    label: "Mistake Queue",
    description: "Synced blunder puzzles, Threat Lab, and spaced review.",
  },
  studies: {
    label: "Studies",
    description: "Synced Lichess studies, chapters, and pinned notes.",
  },
  games: {
    label: "Games Ledger",
    description: "Your unified OTB, Lichess, and Chess.com game archive.",
  },
};

function stripQueryAndHash(href: string): string {
  const withoutHash = href.split("#")[0] || "/";
  const withoutQuery = withoutHash.split("?")[0] || "/";
  return withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
}

export function isGuestAllowedPath(pathname: string): boolean {
  const clean = stripQueryAndHash(pathname);
  return GUEST_ALLOWED_PREFIXES.some(
    (prefix) => clean === prefix || clean.startsWith(`${prefix}/`),
  );
}

export function isGuestAllowedHref(href: string): boolean {
  return isGuestAllowedPath(stripQueryAndHash(href));
}

export function getLockedSectionKeyForPath(pathname: string): string {
  const clean = stripQueryAndHash(pathname);
  if (clean === "/dashboard" || clean.startsWith("/dashboard/")) {
    return "dashboard";
  }
  if (clean === "/mistakes" || clean.startsWith("/mistakes/")) {
    return "mistakes";
  }
  if (clean === "/studies" || clean.startsWith("/studies/")) {
    return "studies";
  }
  if (clean === "/games" || clean.startsWith("/games/")) {
    return "games";
  }
  return "account";
}

export function getLockedFeatureLabel(sectionKeyOrPath: string): string {
  const raw = sectionKeyOrPath.trim();
  if (!raw) return "this feature";
  if (raw in GUEST_LOCKED_SECTIONS) {
    return GUEST_LOCKED_SECTIONS[raw as keyof typeof GUEST_LOCKED_SECTIONS]
      .label;
  }
  const key = raw.startsWith("/") ? getLockedSectionKeyForPath(raw) : raw;
  if (key in GUEST_LOCKED_SECTIONS) {
    return GUEST_LOCKED_SECTIONS[key as keyof typeof GUEST_LOCKED_SECTIONS]
      .label;
  }
  if (key === "account") return "this feature";
  return raw;
}
