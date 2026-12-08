import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";

export interface LichessStudySummary {
  id: string;
  name: string;
  created_at?: number | null;
  updated_at?: number | null;
  url: string;
}

export interface LichessUserStudiesResponse {
  username: string;
  studies: LichessStudySummary[];
}

export interface BoardShape {
  orig: string;
  dest?: string | null;
  brush: string;
}

export interface StudyNode {
  id: string;
  parent_id: string | null;
  ply: number;
  fen: string;
  san?: string | null;
  uci?: string | null;
  nag?: string | null;
  eval_text?: string | null;
  comment?: string | null;
  shapes: BoardShape[];
  children: string[];
}

export interface StudyChapterData {
  index: number;
  lichess_chapter_id?: string | null;
  name: string;
  orientation: "white" | "black";
  initial_fen: string;
  eco?: string | null;
  opening?: string | null;
  pgn: string;
  root_id: string;
  nodes: Record<string, StudyNode>;
  mainline_ply_count: number;
  variation_count: number;
  comment_count: number;
}

export interface ImportedStudyData {
  source: "lichess" | "pgn";
  lichess_study_id?: string | null;
  name: string;
  author_username?: string | null;
  relation: "own" | "coach" | "other";
  source_url?: string | null;
  chapters: StudyChapterData[];
  warnings: string[];
}

export interface StoredStudy extends ImportedStudyData {
  local_id: string;
  imported_at: string;
}

export interface ChapterDrillStats {
  attempts: number;
  completed: number;
  streak: number;
  bestAccuracy: number;
  lastDrilledAt: string;
}

const STUDIES_STORAGE_KEY = "chess_coach_studies_v1";
const DRILL_STATS_STORAGE_KEY = "chess_coach_study_drill_v1";

export function loadStoredStudies(): StoredStudy[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STUDIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredStudy[]) : [];
  } catch {
    return [];
  }
}

export function persistStoredStudies(studies: StoredStudy[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STUDIES_STORAGE_KEY, JSON.stringify(studies));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadDrillStatsMap(): Record<string, ChapterDrillStats> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DRILL_STATS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, ChapterDrillStats>)
      : {};
  } catch {
    return {};
  }
}

export function persistDrillStatsMap(map: Record<string, ChapterDrillStats>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DRILL_STATS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function chapterProgressKey(studyId: string, chapterIndex: number): string {
  return `${studyId}::${chapterIndex}`;
}

export function toChessgroundShapes(shapes: BoardShape[]): DrawShape[] {
  return shapes.map((s) =>
    s.dest
      ? { orig: s.orig as Key, dest: s.dest as Key, brush: s.brush }
      : { orig: s.orig as Key, brush: s.brush },
  );
}

/** Walk `children[0]` from a given start node (default `"root"`) to build a linear path of node IDs. */
export function buildLineFromNode(
  nodes: Record<string, StudyNode>,
  startNodeId = "root",
): string[] {
  const path: string[] = [];
  let cur: StudyNode | undefined = nodes[startNodeId];
  while (cur) {
    path.push(cur.id);
    const nextId: string | undefined = cur.children[0];
    cur = nextId ? nodes[nextId] : undefined;
  }
  return path;
}

/** Format move number prefix for a node at `ply` (`1.` for odd ply, `1...` for even ply). */
export function formatMovePrefix(ply: number, forceDots = false): string {
  const moveNum = Math.ceil(ply / 2);
  if (ply % 2 === 1) return `${moveNum}.`;
  return forceDots ? `${moveNum}...` : "";
}
