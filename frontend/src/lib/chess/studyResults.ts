import type { StoredStudy, StudyChapterData } from "./studies.ts";

export const STUDY_RESULTS_STORAGE_KEY = "vyuham_study_chapter_results_v1";

export type NormalizedStudyResult = "1-0" | "0-1" | "1/2-1/2" | "*";

export interface StudyChapterResultOverride {
  result: NormalizedStudyResult;
  updatedAt: string;
}

export type StudyChapterResultMap = Record<string, StudyChapterResultOverride>;

function normalizeResultToken(raw?: string | null): NormalizedStudyResult {
  const cleaned = (raw ?? "").trim().replace("½-½", "1/2-1/2");
  if (cleaned === "1-0" || cleaned === "0-1" || cleaned === "1/2-1/2") {
    return cleaned;
  }
  return "*";
}

function normalizeStudyKey(study: {
  lichess_study_id?: string | null;
  local_id: string;
}): string {
  const lichess = study.lichess_study_id?.trim();
  if (lichess) return lichess;
  return study.local_id.replace(/^lichess:/i, "").trim();
}

export function buildStudyChapterResultKey(
  study: { lichess_study_id?: string | null; local_id: string },
  chapter: { lichess_chapter_id?: string | null; index: number },
): string {
  const studyKey = normalizeStudyKey(study);
  const chapterKey = chapter.lichess_chapter_id?.trim() || `idx:${chapter.index}`;
  return `${studyKey}::${chapterKey}`;
}

export function buildStudyChapterFallbackIndexKey(
  study: { lichess_study_id?: string | null; local_id: string },
  chapter: { index: number },
): string {
  return `${normalizeStudyKey(study)}::idx:${chapter.index}`;
}

function parseTimestamp(iso?: string | null): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

/** Last-Write-Wins merge for two study chapter result override maps. Ties keep `a`. */
export function mergeStudyResultMaps(
  a: StudyChapterResultMap,
  b: StudyChapterResultMap,
): StudyChapterResultMap {
  const merged: StudyChapterResultMap = {};
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const key of keys) {
    const entryA = a?.[key];
    const entryB = b?.[key];
    if (entryA && !entryB) {
      merged[key] = {
        result: normalizeResultToken(entryA.result),
        updatedAt: entryA.updatedAt,
      };
    } else if (!entryA && entryB) {
      merged[key] = {
        result: normalizeResultToken(entryB.result),
        updatedAt: entryB.updatedAt,
      };
    } else if (entryA && entryB) {
      const tsA = parseTimestamp(entryA.updatedAt);
      const tsB = parseTimestamp(entryB.updatedAt);
      const winner = tsB > tsA ? entryB : entryA;
      merged[key] = {
        result: normalizeResultToken(winner.result),
        updatedAt: winner.updatedAt,
      };
    }
  }
  return merged;
}

function extractResultInline(pgn?: string | null): NormalizedStudyResult {
  if (!pgn) return "*";
  const headerMatch = pgn.match(/\[Result\s+"([^"]*)"\]/i)?.[1];
  if (headerMatch !== undefined) {
    const normalized = normalizeResultToken(headerMatch);
    if (normalized !== "*") return normalized;
  }
  const trailing = pgn
    .trim()
    .match(/(?:^|\s)(1-0|0-1|1\/2-1\/2|½-½)\s*$/)?.[1];
  return trailing ? normalizeResultToken(trailing) : "*";
}

function applyResultToPgnInline(pgn: string, nextResult: NormalizedStudyResult): string {
  let updated = pgn || "";
  if (/\[Result\s+"[^"]*"\]/i.test(updated)) {
    updated = updated.replace(
      /\[Result\s+"[^"]*"\]/i,
      `[Result "${nextResult}"]`,
    );
  } else if (updated.trim().startsWith("[")) {
    updated = `[Result "${nextResult}"]\n${updated}`;
  } else {
    updated = `[Result "${nextResult}"]\n\n${updated.trim()}`;
  }
  updated = updated.replace(
    /(?:^|\s)(1-0|0-1|1\/2-1\/2|½-½|\*)\s*$/,
    ` ${nextResult}`,
  );
  return updated;
}

/**
 * Applies durable LWW chapter result overrides onto a list of studies so manual
 * edits survive reloads, Lichess re-syncs, cloud hydration, and new builds.
 */
export function applyResultOverridesToStudies(
  studies: StoredStudy[],
  overrides: StudyChapterResultMap,
): StoredStudy[] {
  if (!overrides || Object.keys(overrides).length === 0) return studies;
  return studies.map((st) => {
    let studyChanged = false;
    const nextChapters = (st.chapters ?? []).map((ch: StudyChapterData) => {
      const primaryKey = buildStudyChapterResultKey(st, ch);
      const fallbackKey = buildStudyChapterFallbackIndexKey(st, ch);
      const primaryEntry = overrides[primaryKey];
      const fallbackEntry =
        fallbackKey !== primaryKey ? overrides[fallbackKey] : undefined;

      let chosen: StudyChapterResultOverride | undefined;
      if (primaryEntry && fallbackEntry) {
        chosen =
          parseTimestamp(fallbackEntry.updatedAt) > parseTimestamp(primaryEntry.updatedAt)
            ? fallbackEntry
            : primaryEntry;
      } else {
        chosen = primaryEntry ?? fallbackEntry;
      }
      if (!chosen) return ch;
      const targetResult = normalizeResultToken(chosen.result);
      const currentResult = extractResultInline(ch.pgn);
      if (currentResult === targetResult && new RegExp(`\\[Result\\s+"${targetResult.replace("/", "\\/")}"\\]`, "i").test(ch.pgn || "")) {
        return ch;
      }
      studyChanged = true;
      return { ...ch, pgn: applyResultToPgnInline(ch.pgn, targetResult) };
    });
    return studyChanged ? { ...st, chapters: nextChapters } : st;
  });
}

export function loadStudyResultOverrides(storageOverride?: Storage): StudyChapterResultMap {
  const storage =
    storageOverride ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!storage) return {};
  try {
    const raw = storage.getItem(STUDY_RESULTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean: StudyChapterResultMap = {};
    for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (val && typeof val === "object") {
        const entry = val as Partial<StudyChapterResultOverride>;
        if (typeof entry.result === "string" && typeof entry.updatedAt === "string") {
          clean[k] = {
            result: normalizeResultToken(entry.result),
            updatedAt: entry.updatedAt,
          };
        }
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function persistStudyResultOverrides(
  map: StudyChapterResultMap,
  storageOverride?: Storage,
): void {
  const storage =
    storageOverride ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!storage) return;
  try {
    storage.setItem(STUDY_RESULTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function recordStudyChapterResultOverride(
  study: { lichess_study_id?: string | null; local_id: string },
  chapter: { lichess_chapter_id?: string | null; index: number },
  nextResult: string,
  nowIso: string = new Date().toISOString(),
  storageOverride?: Storage,
): StudyChapterResultMap {
  const map = loadStudyResultOverrides(storageOverride);
  const primaryKey = buildStudyChapterResultKey(study, chapter);
  const fallbackKey = buildStudyChapterFallbackIndexKey(study, chapter);
  const nextMap: StudyChapterResultMap = { ...map };
  nextMap[primaryKey] = {
    result: normalizeResultToken(nextResult),
    updatedAt: nowIso,
  };
  if (fallbackKey !== primaryKey && fallbackKey in nextMap) {
    delete nextMap[fallbackKey];
  }
  persistStudyResultOverrides(nextMap, storageOverride);
  return nextMap;
}
