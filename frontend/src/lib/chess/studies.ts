import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import {
  applyResultOverridesToStudies,
  loadStudyResultOverrides,
} from "./studyResults.ts";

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
  /** Optional explicit override: true = pin as canonical Opening Repertoire, false = game-review archive only. */
  is_repertoire?: boolean;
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
const STANDARD_START_FEN_PREFIX = DEFAULT_POSITION.split(" ")
  .slice(0, 4)
  .join(" ");

/** Returns true if a study chapter has no moves, no comments, no board shapes, and only the default starting position. */
export function isBlankStudyChapter(ch: StudyChapterData): boolean {
  if ((ch.mainline_ply_count ?? 0) > 0) return false;
  if (Object.keys(ch.nodes ?? {}).length > 1) return false;
  if ((ch.comment_count ?? 0) > 0) return false;
  const root = ch.nodes?.[ch.root_id || "root"];
  if (root?.comment?.trim()) return false;
  if (root?.shapes && root.shapes.length > 0) return false;
  const startPrefix = (ch.initial_fen || "")
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(" ");
  return !startPrefix || startPrefix === STANDARD_START_FEN_PREFIX;
}

/** Strips blank placeholder chapters and drops studies that only contain blank chapters. */
export function filterNonBlankStudies(studies: StoredStudy[]): StoredStudy[] {
  const out: StoredStudy[] = [];
  for (const st of studies) {
    const chapters = (st.chapters ?? []).filter(
      (ch) => !isBlankStudyChapter(ch),
    );
    if (chapters.length > 0) {
      out.push(
        chapters.length === st.chapters.length ? st : { ...st, chapters },
      );
    }
  }
  return out;
}

/** Extracts the normalized PGN game result from [Result "..."] or a trailing termination token. */
export function extractPgnResult(
  pgn?: string | null,
): "1-0" | "0-1" | "1/2-1/2" | "*" {
  if (!pgn) return "*";
  const normalize = (raw: string): "1-0" | "0-1" | "1/2-1/2" | "*" => {
    const trimmed = raw.trim().replace("½-½", "1/2-1/2");
    if (trimmed === "1-0" || trimmed === "0-1" || trimmed === "1/2-1/2") {
      return trimmed;
    }
    return "*";
  };

  const headerMatch = pgn.match(/\[Result\s+"([^"]*)"\]/i)?.[1];
  if (headerMatch !== undefined) {
    const headerVal = normalize(headerMatch);
    if (headerVal !== "*") return headerVal;
  }

  const trailingMatch = pgn
    .trim()
    .match(/(?:^|\s)(1-0|0-1|1\/2-1\/2|½-½)\s*$/)?.[1];
  if (trailingMatch) return normalize(trailingMatch);

  return "*";
}

/** Updates or inserts the [Result "..."] header and trailing result token in a PGN string. */
export function updatePgnResultHeader(pgn: string, nextResult: string): string {
  const validResult = ["1-0", "0-1", "1/2-1/2", "*"].includes(nextResult)
    ? nextResult
    : "*";
  let updated = pgn || "";
  if (/\[Result\s+"[^"]*"\]/i.test(updated)) {
    updated = updated.replace(
      /\[Result\s+"[^"]*"\]/i,
      `[Result "${validResult}"]`,
    );
  } else if (updated.trim().startsWith("[")) {
    updated = `[Result "${validResult}"]\n${updated}`;
  } else {
    updated = `[Result "${validResult}"]\n\n${updated.trim()}`;
  }
  updated = updated.replace(
    /(?:^|\s)(1-0|0-1|1\/2-1\/2|½-½|\*)\s*$/,
    ` ${validResult}`,
  );
  return updated;
}

export function loadStoredStudies(): StoredStudy[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STUDIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return applyResultOverridesToStudies(
      filterNonBlankStudies(parsed as StoredStudy[]),
      loadStudyResultOverrides(),
    );
  } catch {
    return [];
  }
}

export function persistStoredStudies(studies: StoredStudy[]): void {
  if (typeof window === "undefined") return;
  try {
    const cleaned = filterNonBlankStudies(studies);
    window.localStorage.setItem(STUDIES_STORAGE_KEY, JSON.stringify(cleaned));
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

export interface LinearChapterMoveInput {
  fen: string;
  san: string;
  uci?: string;
  comment?: string;
  evalText?: string;
}

/** Build a complete StudyChapterData node tree directly from a linear move timeline (e.g. Analysis Studio). */
export function buildStudyChapterFromMoves(params: {
  index: number;
  name: string;
  orientation: "white" | "black";
  initialFen: string;
  rootComment?: string;
  rootEvalText?: string;
  moves: LinearChapterMoveInput[];
  pgn: string;
  eco?: string | null;
  opening?: string | null;
}): StudyChapterData {
  const nodes: Record<string, StudyNode> = {
    root: {
      id: "root",
      parent_id: null,
      ply: 0,
      fen: params.initialFen,
      eval_text: params.rootEvalText ?? null,
      comment: params.rootComment ?? null,
      shapes: [],
      children: [],
    },
  };

  let commentCount = params.rootComment?.trim() ? 1 : 0;
  let parentId = "root";

  params.moves.forEach((mv, idx) => {
    const nodeId = `n${idx + 1}`;
    if (mv.comment?.trim()) commentCount += 1;
    nodes[nodeId] = {
      id: nodeId,
      parent_id: parentId,
      ply: idx + 1,
      fen: mv.fen,
      san: mv.san,
      uci: mv.uci ?? null,
      nag: null,
      eval_text: mv.evalText ?? null,
      comment: mv.comment ?? null,
      shapes: [],
      children: [],
    };
    nodes[parentId].children.push(nodeId);
    parentId = nodeId;
  });

  return {
    index: params.index,
    lichess_chapter_id: null,
    name: params.name,
    orientation: params.orientation,
    initial_fen: params.initialFen,
    eco: params.eco || null,
    opening: params.opening || null,
    pgn: params.pgn,
    root_id: "root",
    nodes,
    mainline_ply_count: params.moves.length,
    variation_count: 0,
    comment_count: commentCount,
  };
}

function extractTagFromPgn(pgn: string | undefined, tag: string): string | undefined {
  if (!pgn) return undefined;
  const re = new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`, "i");
  const val = pgn.match(re)?.[1]?.trim();
  return val || undefined;
}

/**
 * Reconstruct a clean, variation-free mainline PGN from a chapter's node tree.
 * Serves as a reliable fallback when raw chapter PGN contains nested RAV variations
 * or formatting quirks that break PGN parsers.
 */
export function buildChapterMainlinePgn(
  studyName: string,
  chapter: StudyChapterData,
): string {
  const initialFen = chapter.initial_fen || DEFAULT_POSITION;
  const chess = new Chess(initialFen);
  const event = `${studyName} · ${chapter.name}`;
  const white = extractTagFromPgn(chapter.pgn, "White") ?? "White";
  const black = extractTagFromPgn(chapter.pgn, "Black") ?? "Black";
  const result = extractTagFromPgn(chapter.pgn, "Result") ?? "*";
  const date = extractTagFromPgn(chapter.pgn, "Date");

  chess.setHeader("Event", event);
  chess.setHeader("White", white);
  chess.setHeader("Black", black);
  chess.setHeader("Result", result);
  if (date && !date.includes("?")) chess.setHeader("Date", date);
  if (chapter.eco) chess.setHeader("ECO", chapter.eco);
  if (chapter.opening) chess.setHeader("Opening", chapter.opening);
  if (initialFen !== DEFAULT_POSITION) {
    chess.setHeader("SetUp", "1");
    chess.setHeader("FEN", initialFen);
  }

  const lineIds = buildLineFromNode(chapter.nodes, chapter.root_id);
  for (let i = 1; i < lineIds.length; i++) {
    const san = chapter.nodes[lineIds[i]]?.san;
    if (!san) break;
    try {
      const moved = chess.move(san);
      if (!moved) break;
    } catch {
      break;
    }
  }
  return chess.pgn();
}
