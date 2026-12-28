export type OpeningsViewMode = "tree" | "pinned" | "drill" | "spar";

const WARMUP_ONLY_PARAMS = [
  "eco",
  "moves",
  "color",
  "name",
  "opponent",
  "warmup",
] as const;

/**
 * Builds the next `/openings` URL when switching openings while preserving the
 * active workspace mode (`mode=drill`, `mode=spar`, `tab=pinned`) and dropping
 * one-shot warm-up parameters.
 */
export function buildOpeningSelectionUrl(
  currentSearch: string,
  nodeId: string,
  viewMode?: OpeningsViewMode,
): string {
  const raw = currentSearch.startsWith("?")
    ? currentSearch.slice(1)
    : currentSearch;
  const params = new URLSearchParams(raw);

  for (const key of WARMUP_ONLY_PARAMS) {
    params.delete(key);
  }

  if (viewMode === "drill") {
    params.set("mode", "drill");
    params.delete("tab");
  } else if (viewMode === "spar") {
    params.set("mode", "spar");
    params.delete("tab");
  } else if (viewMode === "pinned") {
    params.set("tab", "pinned");
    params.delete("mode");
  } else if (viewMode === "tree") {
    params.delete("mode");
    params.delete("tab");
  }

  params.set("node", nodeId);
  return `/openings?${params.toString()}`;
}

/** Filters repertoire lines strictly to unlocked items currently due under SM-2. */
export function filterDueSm2Nodes<T extends { locked: boolean; isDue: boolean }>(
  nodes: readonly T[],
): T[] {
  return nodes.filter((node) => !node.locked && node.isDue);
}

/** Returns the earliest scheduled `dueAt` ISO timestamp across unlocked non-due lines. */
export function findNextScheduledDueAt<
  T extends { locked: boolean; isDue: boolean; dueAt: string },
>(nodes: readonly T[]): string | null {
  let bestIso: string | null = null;
  let bestMs = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    if (node.locked || node.isDue) continue;
    const ms = Date.parse(node.dueAt);
    if (!Number.isFinite(ms)) continue;
    if (ms < bestMs) {
      bestMs = ms;
      bestIso = node.dueAt;
    }
  }
  return bestIso;
}
