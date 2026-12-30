import type { StoredStudy } from "./studies.ts";

export interface CloudStudyRef {
  key: string;
  source: "lichess" | "pgn";
  lichess_study_id?: string | null;
  name: string;
  author_username?: string | null;
  relation: "own" | "coach" | "other";
  source_url?: string | null;
  is_repertoire?: boolean;
  updated_at: string;
}

function normalizeRelation(raw: unknown): "own" | "coach" | "other" {
  if (raw === "coach" || raw === "other") return raw;
  return "own";
}

function studyMatchKey(item: { lichess_study_id?: string | null; local_id?: string | null; key?: string }): string {
  const lid = typeof item.lichess_study_id === "string" ? item.lichess_study_id.trim() : "";
  if (lid) return lid;
  if (typeof item.local_id === "string" && item.local_id.trim()) return item.local_id.trim();
  if (typeof item.key === "string" && item.key.trim()) return item.key.trim();
  return "";
}

export function studyToCloudRef(study: StoredStudy): CloudStudyRef {
  const lichessId =
    typeof study.lichess_study_id === "string" && study.lichess_study_id.trim()
      ? study.lichess_study_id.trim()
      : null;
  const key = lichessId || study.local_id;
  return {
    key,
    source: study.source === "pgn" ? "pgn" : "lichess",
    lichess_study_id: lichessId,
    name: study.name || "Untitled Study",
    author_username: study.author_username ?? null,
    relation: normalizeRelation(study.relation),
    source_url: study.source_url ?? null,
    ...(typeof study.is_repertoire === "boolean"
      ? { is_repertoire: study.is_repertoire }
      : {}),
    updated_at: study.imported_at || new Date().toISOString(),
  };
}

export function readCloudStudyRefsFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): CloudStudyRef[] {
  const raw = metadata?.saved_study_refs;
  if (!Array.isArray(raw)) return [];
  const out: CloudStudyRef[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const lichessId =
      typeof obj.lichess_study_id === "string" && obj.lichess_study_id.trim()
        ? obj.lichess_study_id.trim()
        : null;
    const rawKey = typeof obj.key === "string" ? obj.key.trim() : "";
    const key = lichessId || rawKey;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!key || !name) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      source: obj.source === "pgn" ? "pgn" : "lichess",
      lichess_study_id: lichessId,
      name,
      author_username:
        typeof obj.author_username === "string" ? obj.author_username : null,
      relation: normalizeRelation(obj.relation),
      source_url: typeof obj.source_url === "string" ? obj.source_url : null,
      ...(typeof obj.is_repertoire === "boolean"
        ? { is_repertoire: obj.is_repertoire }
        : {}),
      updated_at:
        typeof obj.updated_at === "string" && obj.updated_at.trim()
          ? obj.updated_at
          : new Date(0).toISOString(),
    });
  }
  return out;
}

function sortAndCapRefs(refs: CloudStudyRef[], maxRefs = 50): CloudStudyRef[] {
  return [...refs]
    .sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0))
    .slice(0, Math.max(1, maxRefs));
}

export function upsertCloudStudyRef(
  refs: CloudStudyRef[],
  study: StoredStudy,
  maxRefs = 50,
): CloudStudyRef[] {
  const incoming = studyToCloudRef(study);
  if (!incoming.key) return sortAndCapRefs(refs, maxRefs);

  const next = [...refs];
  const idx = next.findIndex(
    (r) =>
      r.key === incoming.key ||
      (Boolean(incoming.lichess_study_id) && r.lichess_study_id === incoming.lichess_study_id),
  );

  if (idx >= 0) {
    const existing = next[idx];
    const preservedRepertoire =
      typeof incoming.is_repertoire === "boolean"
        ? incoming.is_repertoire
        : existing.is_repertoire;
    const incomingTs = Date.parse(incoming.updated_at) || 0;
    const existingTs = Date.parse(existing.updated_at) || 0;
    next[idx] = {
      ...existing,
      ...incoming,
      ...(typeof preservedRepertoire === "boolean"
        ? { is_repertoire: preservedRepertoire }
        : {}),
      updated_at: incomingTs >= existingTs ? incoming.updated_at : existing.updated_at,
    };
  } else {
    next.push(incoming);
  }

  return sortAndCapRefs(next, maxRefs);
}

export function removeCloudStudyRef(
  refs: CloudStudyRef[],
  target: { lichess_study_id?: string | null; local_id?: string | null },
): CloudStudyRef[] {
  const lid = target.lichess_study_id?.trim() || "";
  const localId = target.local_id?.trim() || "";
  if (!lid && !localId) return refs;
  return refs.filter((r) => {
    if (lid && (r.lichess_study_id === lid || r.key === lid)) return false;
    if (localId && r.key === localId) return false;
    return true;
  });
}

export function mergeCloudStudyRefs(
  cloudRefs: CloudStudyRef[],
  localStudies: StoredStudy[],
  maxRefs = 50,
): CloudStudyRef[] {
  let merged = [...cloudRefs];
  for (const st of localStudies) {
    merged = upsertCloudStudyRef(merged, st, Math.max(maxRefs, cloudRefs.length + localStudies.length));
  }
  return sortAndCapRefs(merged, maxRefs);
}

export function findMissingLichessStudyRefs(
  cloudRefs: CloudStudyRef[],
  existingStudies: StoredStudy[],
): CloudStudyRef[] {
  const present = new Set<string>();
  for (const st of existingStudies) {
    if (st.lichess_study_id?.trim()) present.add(st.lichess_study_id.trim());
    if (st.local_id?.trim()) {
      present.add(st.local_id.trim());
      present.add(st.local_id.trim().replace(/^lichess:/i, ""));
    }
  }
  return cloudRefs.filter((r) => {
    const lid = r.lichess_study_id?.trim();
    if (!lid) return false;
    return !present.has(lid) && !present.has(`lichess:${lid}`);
  });
}

export function applyCloudStudyRefMetadata(
  studies: StoredStudy[],
  refs: CloudStudyRef[],
): StoredStudy[] {
  if (refs.length === 0 || studies.length === 0) return studies;
  const refMap = new Map<string, CloudStudyRef>();
  for (const r of refs) {
    refMap.set(r.key, r);
    if (r.lichess_study_id?.trim()) {
      refMap.set(r.lichess_study_id.trim(), r);
      refMap.set(`lichess:${r.lichess_study_id.trim()}`, r);
    }
  }
  let changed = false;
  const updated = studies.map((st) => {
    if (typeof st.is_repertoire === "boolean") return st;
    const key = studyMatchKey(st);
    const ref =
      (st.lichess_study_id ? refMap.get(st.lichess_study_id.trim()) : undefined) ??
      refMap.get(key) ??
      refMap.get(st.local_id);
    if (ref && typeof ref.is_repertoire === "boolean") {
      changed = true;
      return { ...st, is_repertoire: ref.is_repertoire };
    }
    return st;
  });
  return changed ? updated : studies;
}
