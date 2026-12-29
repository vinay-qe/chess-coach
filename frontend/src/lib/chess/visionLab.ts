import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

export const VISION_LAB_STORAGE_KEY = "vyuham_vision_lab_v1";
export const VISION_LAB_EVENT = "vyuham:vision-updated";

export interface CoordinateTarget {
  square: Square;
  color: "light" | "dark";
  isCenter: boolean;
  fileIndex: number;
  rankIndex: number;
  bitboardMask?: string;
}

export interface BatteryRay {
  orig: Square;
  dest: Square;
  brush: "green" | "yellow" | "red";
  label: string;
}

export interface LoosePieceSweepDrill {
  id: string;
  title: string;
  orientation: "white" | "black";
  fen: string;
  prompt: string;
  looseSquares: Square[];
  batteryRays: BatteryRay[];
  explanation: string;
  sourceLabel?: "Your Game" | "Your Study" | "Starter Drill";
  sourceMeta?: string;
  analyzerSource?: "backend" | "local";
  openedLines?: string[];
}

export interface VisionLoosePieceInfo {
  square: Square;
  piece: string;
  color: "white" | "black";
  attackers: number;
  defenders: number;
  isHanging: boolean;
  isPinned: boolean;
}

export interface VisionBatteryRayInfo {
  fromSquare: Square;
  toSquare: Square;
  piece: string;
  color: "white" | "black";
  raySquares: Square[];
}

export interface VisionAnalysisResult {
  fen: string;
  turn: "white" | "black";
  loosePieces: VisionLoosePieceInfo[];
  batteryRays: VisionBatteryRayInfo[];
  openedLines: string[];
  source: "backend" | "local";
}

export interface VisionGameInput {
  id: string;
  opponent_name: string;
  user_color: "white" | "black";
  opening_name?: string | null;
  pgn?: string | null;
}

export interface VisionStudyNodeInput {
  id: string;
  ply: number;
  fen: string;
  san?: string | null;
  uci?: string | null;
  children: string[];
}

export interface VisionStudyChapterInput {
  index: number;
  name: string;
  orientation: "white" | "black";
  mainline_ply_count: number;
  root_id: string;
  nodes: Record<string, VisionStudyNodeInput>;
}

export interface VisionStudyInput {
  local_id: string;
  name: string;
  chapters: VisionStudyChapterInput[];
}

export interface VisionMistakeInput {
  id: string;
  title: string;
  sourceType: "study" | "game";
  sideToMove: "white" | "black";
  fen: string;
  moveNumber?: number;
  ply?: number;
  tacticalMotif?: string;
}

export interface PersonalVisionCandidate {
  id: string;
  title: string;
  orientation: "white" | "black";
  fen: string;
  lastMoveUci: string | null;
  sourceLabel: "Your Game" | "Your Study";
  sourceMeta: string;
  looseCount: number;
}

export interface WhatChangedDrill {
  id: string;
  title: string;
  orientation: "white" | "black";
  prevFen: string;
  afterFen: string;
  lastMove: [Square, Square];
  lastMoveSan: string;
  prompt: string;
  options: Array<{ id: string; label: string; feedback: string }>;
  correctOptionId: string;
  explanation: string;
}

export interface CoverAndMoveDrill {
  id: string;
  title: string;
  orientation: "white" | "black";
  fen: string;
  revealMoveSan: string;
  studyPrompt: string;
  question: string;
  options: Array<{ id: string; label: string; feedback: string }>;
  correctOptionId: string;
}

export interface VisionLabStats {
  bestSprintScore: number;
  bestSprintAccuracyPct: number;
  sprintsCompleted: number;
  sweepsCompleted: number;
  sweepCorrectSquares: number;
  sweepTotalSquares: number;
  whatChangedPassed: number;
  whatChangedAttempts: number;
  visualizationPassed: number;
  visualizationAttempts: number;
  updatedAt: string | null;
}

function replayPosition(moves: string[]): {
  prevFen: string;
  afterFen: string;
  lastMove: [Square, Square];
  lastMoveSan: string;
} {
  const chess = new Chess();
  let prevFen = chess.fen();
  let lastMove: [Square, Square] = ["e2", "e4"];
  let lastMoveSan = "";
  for (const san of moves) {
    prevFen = chess.fen();
    const moved = chess.move(san);
    if (!moved) {
      throw new Error(`Invalid visionLab setup move: ${san}`);
    }
    lastMove = [moved.from as Square, moved.to as Square];
    lastMoveSan = moved.san;
  }
  return { prevFen, afterFen: chess.fen(), lastMove, lastMoveSan };
}

function buildCustomFen(
  pieces: Array<{ square: Square; type: PieceSymbol; color: Color }>,
  turn: Color,
): string {
  const chess = new Chess();
  chess.clear();
  for (const p of pieces) {
    chess.put({ type: p.type, color: p.color }, p.square);
  }
  const parts = chess.fen().split(" ");
  parts[1] = turn;
  parts[2] = "-";
  parts[3] = "-";
  parts[4] = "0";
  parts[5] = "1";
  return new Chess(parts.join(" ")).fen();
}

export function isLightSquare(square: Square): boolean {
  const fileIdx = square.charCodeAt(0) - 97; // a=0..h=7
  const rankIdx = Number(square[1]) - 1; // 1=0..8=7
  // a1 (0,0) is dark (even sum -> dark, odd sum -> light)
  return (fileIdx + rankIdx) % 2 === 1;
}

export function generateLocalCoordinateSprint(
  count = 30,
  seed?: number,
): CoordinateTarget[] {
  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const ranks = ["1", "2", "3", "4", "5", "6", "7", "8"];
  const allSquares: Square[] = [];
  for (const f of files) {
    for (const r of ranks) {
      allSquares.push(`${f}${r}` as Square);
    }
  }

  let state = typeof seed === "number" ? Math.abs(Math.floor(seed)) || 1 : null;
  const nextRand = () => {
    if (state === null) return Math.random();
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };

  const out: CoordinateTarget[] = [];
  let prev: Square | null = null;
  for (let i = 0; i < count; i += 1) {
    const pool: Square[] = prev ? allSquares.filter((s) => s !== prev) : allSquares;
    const sq: Square = pool[Math.floor(nextRand() * pool.length)] ?? allSquares[0];
    prev = sq;
    const fileIndex = sq.charCodeAt(0) - 97;
    const rankIndex = Number(sq[1]) - 1;
    out.push({
      square: sq,
      color: isLightSquare(sq) ? "light" : "dark",
      isCenter: (sq === "d4" || sq === "e4" || sq === "d5" || sq === "e5"),
      fileIndex,
      rankIndex,
    });
  }
  return out;
}

export async function fetchCoordinateSprintTargets(
  count = 30,
): Promise<{ targets: CoordinateTarget[]; source: "backend" | "local" }> {
  const apiBase =
    typeof process !== "undefined" ? process.env?.NEXT_PUBLIC_API_URL ?? "" : "";
  if (apiBase && typeof fetch === "function") {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const resp = await fetch(
        `${apiBase.replace(/\/$/, "")}/api/v1/vision/coordinate-sprint?count=${count}`,
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (resp.ok) {
        const json = (await resp.json()) as {
          targets?: Array<{
            square: string;
            color: "light" | "dark";
            is_center: boolean;
            file_index: number;
            rank_index: number;
            bitboard_mask?: string;
          }>;
        };
        if (Array.isArray(json.targets) && json.targets.length > 0) {
          return {
            source: "backend",
            targets: json.targets.map((t) => ({
              square: t.square as Square,
              color: t.color,
              isCenter: t.is_center,
              fileIndex: t.file_index,
              rankIndex: t.rank_index,
              bitboardMask: t.bitboard_mask,
            })),
          };
        }
      }
    } catch {
      // Fallback transparently to local generator
    }
  }
  return { targets: generateLocalCoordinateSprint(count), source: "local" };
}

const CORNER_ROOK_META: Partial<
  Record<Square, { color: Color; pawnSq: Square; castlingFlag: string; knightSq: Square }>
> = {
  a1: { color: "w", pawnSq: "a2", castlingFlag: "Q", knightSq: "b1" },
  h1: { color: "w", pawnSq: "h2", castlingFlag: "K", knightSq: "g1" },
  a8: { color: "b", pawnSq: "a7", castlingFlag: "q", knightSq: "b8" },
  h8: { color: "b", pawnSq: "h7", castlingFlag: "k", knightSq: "g8" },
};

/**
 * True for untouched starting-position corner rooks (a1/h1/a8/h8) sitting behind
 * their home rook pawn with no attackers and either castling rights or a friendly
 * adjacent piece on b1/g1/b8/g8.
 */
function isUntouchedCornerRook(
  chess: Chess,
  sq: Square,
  piece: { type: PieceSymbol; color: Color },
  attackers: number,
): boolean {
  if (piece.type !== "r" || attackers > 0) return false;
  const meta = CORNER_ROOK_META[sq];
  if (!meta || meta.color !== piece.color) return false;
  const pawn = chess.get(meta.pawnSq);
  if (!pawn || pawn.type !== "p" || pawn.color !== piece.color) return false;
  const castling = chess.fen().split(" ")[2] ?? "-";
  if (castling.includes(meta.castlingFlag)) return true;
  const adj = chess.get(meta.knightSq);
  return Boolean(adj && adj.color === piece.color);
}

/** Counts non-pawn, non-king pieces developed off their back rank (including traded pieces). */
export function countDevelopedOffBackRank(chess: Chess): number {
  const board = chess.board();
  let offBackRank = 0;
  let totalNonPawnNonKing = 0;
  for (let r = 0; r < 8; r += 1) {
    const rank = 8 - r;
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (!p || p.type === "p" || p.type === "k") continue;
      totalNonPawnNonKing += 1;
      const homeRank = p.color === "w" ? 1 : 8;
      if (rank !== homeRank) offBackRank += 1;
    }
  }
  const traded = Math.max(0, 14 - totalNonPawnNonKing);
  return offBackRank + traded;
}

/** Detect non-pawn undefended (0 defenders) or overloaded (attackers > defenders) pieces. */
export function computeLooseSquares(fen: string): Square[] {
  const chess = new Chess(fen);
  const board = chess.board();
  const loose: Square[] = [];
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece || piece.type === "k" || piece.type === "p") continue;
      const sq = `${"abcdefgh"[c]}${8 - r}` as Square;
      const enemy: Color = piece.color === "w" ? "b" : "w";
      const attackers = chess.attackers(sq, enemy).length;
      const defenders = chess.attackers(sq, piece.color).length;
      if (isUntouchedCornerRook(chess, sq, piece, attackers)) continue;
      if (defenders === 0 || attackers > defenders) {
        loose.push(sq);
      }
    }
  }
  return loose;
}

const FILES_ALPHA = "abcdefgh";

function squareToCoords(sq: Square): { file: number; rank: number } {
  return { file: sq.charCodeAt(0) - 97, rank: Number(sq[1]) - 1 };
}

function coordsToSquare(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${FILES_ALPHA[file]}${rank + 1}` as Square;
}

function isPiecePinnedLocal(chess: Chess, sq: Square, color: Color): boolean {
  const board = chess.board();
  let kingSq: Square | null = null;
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (p && p.type === "k" && p.color === color) {
        kingSq = `${FILES_ALPHA[c]}${8 - r}` as Square;
        break;
      }
    }
    if (kingSq) break;
  }
  if (!kingSq || kingSq === sq) return false;

  const piece = chess.get(sq);
  if (!piece || piece.type === "k") return false;

  const enemy: Color = color === "w" ? "b" : "w";
  const kCoord = squareToCoords(kingSq);
  const pCoord = squareToCoords(sq);
  const df = pCoord.file - kCoord.file;
  const dr = pCoord.rank - kCoord.rank;
  const orthogonal = df === 0 || dr === 0;
  const diagonal = Math.abs(df) === Math.abs(dr) && df !== 0;
  if (!orthogonal && !diagonal) return false;

  const stepF = df === 0 ? 0 : df > 0 ? 1 : -1;
  const stepR = dr === 0 ? 0 : dr > 0 ? 1 : -1;

  // Ensure nothing sits between king and piece
  let f = kCoord.file + stepF;
  let r = kCoord.rank + stepR;
  while (f !== pCoord.file || r !== pCoord.rank) {
    const midSq = coordsToSquare(f, r);
    if (!midSq || chess.get(midSq)) return false;
    f += stepF;
    r += stepR;
  }

  // Walk past the piece to see if an enemy slider is aligned
  f = pCoord.file + stepF;
  r = pCoord.rank + stepR;
  while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
    const scanSq = coordsToSquare(f, r);
    if (!scanSq) break;
    const occ = chess.get(scanSq);
    if (occ) {
      if (occ.color !== enemy) return false;
      if (orthogonal && (occ.type === "r" || occ.type === "q")) return true;
      if (diagonal && (occ.type === "b" || occ.type === "q")) return true;
      return false;
    }
    f += stepF;
    r += stepR;
  }
  return false;
}

function buildRaySquares(sqA: Square, sqB: Square): Square[] {
  const a = squareToCoords(sqA);
  const b = squareToCoords(sqB);
  const df = b.file - a.file;
  const dr = b.rank - a.rank;
  const stepF = df === 0 ? 0 : df > 0 ? 1 : -1;
  const stepR = dr === 0 ? 0 : dr > 0 ? 1 : -1;
  const out: Square[] = [];
  let f = a.file;
  let r = a.rank;
  while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
    const s = coordsToSquare(f, r);
    if (s) out.push(s);
    f += stepF;
    r += stepR;
  }
  // Include squares in the opposite direction as well to match chess.ray()
  f = a.file - stepF;
  r = a.rank - stepR;
  while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
    const s = coordsToSquare(f, r);
    if (s) out.unshift(s);
    f -= stepF;
    r -= stepR;
  }
  return out;
}

function isObstructedBetween(chess: Chess, sqA: Square, sqB: Square): boolean {
  const a = squareToCoords(sqA);
  const b = squareToCoords(sqB);
  const df = b.file - a.file;
  const dr = b.rank - a.rank;
  const stepF = df === 0 ? 0 : df > 0 ? 1 : -1;
  const stepR = dr === 0 ? 0 : dr > 0 ? 1 : -1;
  let f = a.file + stepF;
  let r = a.rank + stepR;
  while (f !== b.file || r !== b.rank) {
    const midSq = coordsToSquare(f, r);
    if (!midSq || chess.get(midSq)) return true;
    f += stepF;
    r += stepR;
  }
  return false;
}

function pieceDisplaySymbol(type: PieceSymbol, color: Color): string {
  return color === "w" ? type.toUpperCase() : type;
}

/** Local chess.js mirror of backend POST /api/v1/vision/analyze. */
export function analyzeVisionPositionLocal(
  fen: string,
  lastMoveUci?: string | null,
): VisionAnalysisResult {
  const chess = new Chess(fen);
  const board = chess.board();
  const loosePieces: VisionLoosePieceInfo[] = [];
  const batteryRays: VisionBatteryRayInfo[] = [];
  const sliders: Array<{ sq: Square; type: PieceSymbol; color: Color; idx: number }> = [];

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece || piece.type === "k") continue;
      const sq = `${FILES_ALPHA[c]}${8 - r}` as Square;
      const enemy: Color = piece.color === "w" ? "b" : "w";
      const attackers = chess.attackers(sq, enemy).length;
      const defenders = chess.attackers(sq, piece.color).length;

      if (
        piece.type !== "p" &&
        !isUntouchedCornerRook(chess, sq, piece, attackers) &&
        (defenders === 0 || attackers > defenders)
      ) {
        loosePieces.push({
          square: sq,
          piece: pieceDisplaySymbol(piece.type, piece.color),
          color: piece.color === "w" ? "white" : "black",
          attackers,
          defenders,
          isHanging: attackers > 0 && (defenders === 0 || attackers > defenders),
          isPinned: isPiecePinnedLocal(chess, sq, piece.color),
        });
      }

      if (piece.type === "q" || piece.type === "r" || piece.type === "b") {
        sliders.push({
          sq,
          type: piece.type,
          color: piece.color,
          idx: (7 - r) * 8 + c,
        });
      }
    }
  }

  for (let i = 0; i < sliders.length; i += 1) {
    for (let j = i + 1; j < sliders.length; j += 1) {
      const a = sliders[i];
      const b = sliders[j];
      if (a.color !== b.color) continue;
      const ac = squareToCoords(a.sq);
      const bc = squareToCoords(b.sq);
      const df = bc.file - ac.file;
      const dr = bc.rank - ac.rank;
      const orthogonal = df === 0 || dr === 0;
      const diagonal = Math.abs(df) === Math.abs(dr) && df !== 0;
      if (!orthogonal && !diagonal) continue;
      const compat =
        (orthogonal && (a.type === "r" || a.type === "q") && (b.type === "r" || b.type === "q")) ||
        (diagonal && (a.type === "b" || a.type === "q") && (b.type === "b" || b.type === "q"));
      if (!compat) continue;
      if (isObstructedBetween(chess, a.sq, b.sq)) continue;
      batteryRays.push({
        fromSquare: a.sq,
        toSquare: b.sq,
        piece: `${pieceDisplaySymbol(a.type, a.color)}+${pieceDisplaySymbol(b.type, b.color)}`,
        color: a.color === "w" ? "white" : "black",
        raySquares: buildRaySquares(a.sq, b.sq),
      });
    }
  }

  const openedLines: string[] = [];
  if (lastMoveUci && lastMoveUci.trim().length >= 4) {
    const clean = lastMoveUci.trim().toLowerCase();
    const fromSq = clean.slice(0, 2);
    const toSq = clean.slice(2, 4);
    if (/^[a-h][1-8]$/.test(fromSq) && /^[a-h][1-8]$/.test(toSq)) {
      openedLines.push(`Vacated ${fromSq} (file ${fromSq[0]}, rank ${fromSq[1]})`);
      openedLines.push(`New piece presence on ${toSq}`);
      if (chess.inCheck()) {
        openedLines.push("Move delivered check — inspect escape and blocking squares");
      }
    }
  }

  return {
    fen: chess.fen(),
    turn: chess.turn() === "w" ? "white" : "black",
    loosePieces,
    batteryRays,
    openedLines,
    source: "local",
  };
}

/** Call backend POST /api/v1/vision/analyze with transparent local chess.js fallback. */
export async function analyzeVisionPosition(
  fen: string,
  lastMoveUci?: string | null,
): Promise<VisionAnalysisResult> {
  const apiBase =
    typeof process !== "undefined" ? process.env?.NEXT_PUBLIC_API_URL ?? "" : "";
  if (apiBase && typeof fetch === "function") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const resp = await fetch(
        `${apiBase.replace(/\/$/, "")}/api/v1/vision/analyze`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fen,
            last_move_uci: lastMoveUci ?? null,
          }),
          signal: controller.signal,
        },
      );
      clearTimeout(timer);
      if (resp.ok) {
        const json = (await resp.json()) as {
          fen?: string;
          turn?: "white" | "black";
          loose_pieces?: Array<{
            square: string;
            piece: string;
            color: "white" | "black";
            attackers: number;
            defenders: number;
            is_hanging: boolean;
            is_pinned: boolean;
          }>;
          battery_rays?: Array<{
            from_square: string;
            to_square: string;
            piece: string;
            color: "white" | "black";
            ray_squares: string[];
          }>;
          opened_lines?: string[];
        };
        if (json.fen && Array.isArray(json.loose_pieces) && Array.isArray(json.battery_rays)) {
          return {
            fen: json.fen,
            turn: json.turn === "black" ? "black" : "white",
            loosePieces: json.loose_pieces.map((p) => ({
              square: p.square as Square,
              piece: p.piece,
              color: p.color,
              attackers: p.attackers,
              defenders: p.defenders,
              isHanging: p.is_hanging,
              isPinned: p.is_pinned,
            })),
            batteryRays: json.battery_rays.map((r) => ({
              fromSquare: r.from_square as Square,
              toSquare: r.to_square as Square,
              piece: r.piece,
              color: r.color,
              raySquares: r.ray_squares as Square[],
            })),
            openedLines: Array.isArray(json.opened_lines) ? json.opened_lines : [],
            source: "backend",
          };
        }
      }
    } catch {
      clearTimeout(timer);
      // Fallback transparently to local chess.js bitboard analyzer
    }
  }
  return analyzeVisionPositionLocal(fen, lastMoveUci);
}

/**
 * Strict gate ensuring Loose-Piece & Ray Sweep only loads real middlegame/tactical
 * positions — never starting positions, 1. e4, ply <= 6, or early opening deviations.
 */
export function isQualifyingMiddlegameSweepPosition(
  fen: string,
  opts?: { ply?: number; moveNumber?: number; tacticalMotif?: string },
): boolean {
  try {
    const chess = new Chess(fen);
    if (chess.isGameOver()) return false;
    const parts = chess.fen().split(" ");
    const turn = parts[1] === "b" ? "b" : "w";
    const fullMove = Math.max(1, Number.parseInt(parts[5] ?? "1", 10) || 1);
    const inferredPly =
      typeof opts?.ply === "number" && Number.isFinite(opts.ply)
        ? opts.ply
        : typeof opts?.moveNumber === "number" && Number.isFinite(opts.moveNumber)
          ? (opts.moveNumber - 1) * 2 + (turn === "b" ? 1 : 0)
          : (fullMove - 1) * 2 + (turn === "b" ? 1 : 0);

    if (inferredPly <= 6) return false;
    const developed = countDevelopedOffBackRank(chess);
    if (developed < 3) return false;
    if (opts?.tacticalMotif === "opening_deviation" && inferredPly <= 8) return false;

    const analysis = analyzeVisionPositionLocal(fen);
    if (analysis.loosePieces.length < 1 || analysis.loosePieces.length > 6) return false;
    const hasTacticalExposure =
      analysis.loosePieces.some((lp) => lp.attackers > 0 || lp.attackers > lp.defenders) ||
      analysis.batteryRays.length > 0;
    return hasTacticalExposure;
  } catch {
    return false;
  }
}

/** Extract deduplicated middlegame/tactical sweep candidates from the player's own games and studies. */
export function extractPersonalVisionCandidates(params: {
  syncedGames?: VisionGameInput[];
  studies?: VisionStudyInput[];
  mistakes?: VisionMistakeInput[];
  maxItems?: number;
}): PersonalVisionCandidate[] {
  const maxItems = params.maxItems ?? 8;
  const seenFens = new Set<string>();
  const collected: PersonalVisionCandidate[] = [];

  const tryPush = (
    candidate: Omit<PersonalVisionCandidate, "looseCount">,
    filterOpts?: { ply?: number; moveNumber?: number; tacticalMotif?: string },
  ): boolean => {
    const key = candidate.fen.split(" ").slice(0, 2).join(" ");
    if (seenFens.has(key)) return false;
    try {
      if (!isQualifyingMiddlegameSweepPosition(candidate.fen, filterOpts)) return false;
      const looseCount = computeLooseSquares(candidate.fen).length;
      if (looseCount < 1 || looseCount > 6) return false;
      seenFens.add(key);
      collected.push({ ...candidate, looseCount });
      return true;
    } catch {
      return false;
    }
  };

  for (const m of params.mistakes ?? []) {
    tryPush(
      {
        id: `vision-mistake-${m.id}`,
        title: m.title || "Personal Mistake Scan",
        orientation: m.sideToMove,
        fen: m.fen,
        lastMoveUci: null,
        sourceLabel: m.sourceType === "study" ? "Your Study" : "Your Game",
        sourceMeta: m.moveNumber ? `Move ${m.moveNumber} · from mistake queue` : "From mistake queue",
      },
      { ply: m.ply, moveNumber: m.moveNumber, tacticalMotif: m.tacticalMotif },
    );
  }

  for (const game of params.syncedGames ?? []) {
    if (!game.pgn || !game.pgn.trim()) continue;
    try {
      const full = new Chess();
      full.loadPgn(game.pgn);
      const history = full.history({ verbose: true });
      if (history.length < 14) continue;
      const replay = new Chess();
      const maxPly = Math.min(48, history.length - 2);
      let taken = 0;
      for (let i = 0; i < history.length && i <= maxPly; i += 1) {
        const mv = history[i];
        replay.move(mv);
        const ply = i + 1;
        if (ply >= 12 && (ply - 12) % 2 === 0 && taken < 2) {
          const moveNum = Math.ceil(ply / 2);
          const opening = game.opening_name ? `${game.opening_name} · ` : "";
          const added = tryPush({
            id: `vision-game-${game.id}-p${ply}`,
            title: `vs ${game.opponent_name || "Opponent"} (Move ${moveNum})`,
            orientation: game.user_color === "black" ? "black" : "white",
            fen: replay.fen(),
            lastMoveUci: `${mv.from}${mv.to}`,
            sourceLabel: "Your Game",
            sourceMeta: `${opening}Move ${moveNum} (${mv.san})`,
          }, { ply, moveNumber: moveNum });
          if (added) taken += 1;
        }
      }
    } catch {
      // Skip malformed PGN
    }
  }

  for (const study of params.studies ?? []) {
    for (const chapter of study.chapters ?? []) {
      if ((chapter.mainline_ply_count ?? 0) < 6) continue;
      let cursor = chapter.nodes?.[chapter.root_id];
      let taken = 0;
      let guard = 0;
      while (cursor && cursor.children && cursor.children.length > 0 && guard < 120) {
        guard += 1;
        const nextId: string = cursor.children[0];
        const nextNode = chapter.nodes?.[nextId];
        if (!nextNode) break;
        if (nextNode.ply >= 8 && (nextNode.ply - 8) % 4 === 0 && taken < 2) {
          const moveNum = Math.ceil(nextNode.ply / 2);
          const moveLabel = nextNode.san ? ` (${nextNode.san})` : "";
          const added = tryPush({
            id: `vision-study-${study.local_id}-c${chapter.index}-p${nextNode.ply}`,
            title: chapter.name || study.name,
            orientation: chapter.orientation === "black" ? "black" : "white",
            fen: nextNode.fen,
            lastMoveUci: nextNode.uci ?? null,
            sourceLabel: "Your Study",
            sourceMeta: `${study.name} · Move ${moveNum}${moveLabel}`,
          }, { ply: nextNode.ply, moveNumber: moveNum });
          if (added) taken += 1;
        }
        cursor = nextNode;
      }
    }
  }

  // Prefer sweet-spot 2–4 loose pieces, balancing Your Game and Your Study entries
  const score = (c: PersonalVisionCandidate) => {
    if (c.looseCount >= 2 && c.looseCount <= 4) return 3;
    if (c.looseCount === 5) return 2;
    return 1;
  };
  const games = collected
    .filter((c) => c.sourceLabel === "Your Game")
    .sort((a, b) => score(b) - score(a));
  const studies = collected
    .filter((c) => c.sourceLabel === "Your Study")
    .sort((a, b) => score(b) - score(a));

  const balanced: PersonalVisionCandidate[] = [];
  let gi = 0;
  let si = 0;
  while (balanced.length < maxItems && (gi < games.length || si < studies.length)) {
    if (gi < games.length) {
      balanced.push(games[gi]);
      gi += 1;
    }
    if (balanced.length < maxItems && si < studies.length) {
      balanced.push(studies[si]);
      si += 1;
    }
  }
  return balanced;
}

/** Enrich personal vision candidates via POST /api/v1/vision/analyze (with local fallback). */
export async function buildPersonalLoosePieceDrills(
  candidates: PersonalVisionCandidate[],
  analyzeFn: (fen: string, lastMoveUci?: string | null) => Promise<VisionAnalysisResult> = analyzeVisionPosition,
): Promise<LoosePieceSweepDrill[]> {
  if (candidates.length === 0) return [];
  const analyzed = await Promise.all(
    candidates.map(async (candidate) => ({
      candidate,
      analysis: await analyzeFn(candidate.fen, candidate.lastMoveUci),
    })),
  );

  const drills: LoosePieceSweepDrill[] = [];
  for (const { candidate, analysis } of analyzed) {
    if (analysis.loosePieces.length === 0) continue;
    const rays: BatteryRay[] = analysis.batteryRays.slice(0, 3).map((r) => ({
      orig: r.fromSquare,
      dest: r.toSquare,
      brush: r.color === candidate.orientation ? "green" : "red",
      label: `${r.color === "white" ? "White" : "Black"} ${r.piece} battery (${r.fromSquare}→${r.toSquare})`,
    }));

    // If no sliding battery exists in this real position, highlight up to 2 live attacker rays hitting loose pieces
    if (rays.length === 0) {
      try {
        const chess = new Chess(analysis.fen);
        for (const lp of analysis.loosePieces) {
          if (rays.length >= 2) break;
          const pieceColor: Color = lp.color === "white" ? "w" : "b";
          const enemy: Color = pieceColor === "w" ? "b" : "w";
          const attackers = chess.attackers(lp.square, enemy);
          if (attackers.length > 0) {
            const orig = attackers[0] as Square;
            rays.push({
              orig,
              dest: lp.square,
              brush: enemy === (candidate.orientation === "white" ? "w" : "b") ? "green" : "red",
              label: `Pressure ray: ${orig} attacks loose ${lp.square}`,
            });
          }
        }
      } catch {
        // Leave rays empty if chess.js parse fails
      }
    }

    const hangingCount = analysis.loosePieces.filter((p) => p.isHanging).length;
    const pinnedCount = analysis.loosePieces.filter((p) => p.isPinned).length;
    const details: string[] = [];
    if (hangingCount > 0) {
      details.push(`${hangingCount} attacked`);
    }
    if (pinnedCount > 0) {
      details.push(`${pinnedCount} pinned`);
    }
    const detailSuffix = details.length > 0 ? ` (${details.join(", ")})` : "";

    drills.push({
      id: candidate.id,
      title: candidate.title,
      orientation: candidate.orientation,
      fen: analysis.fen,
      prompt: `From ${candidate.sourceLabel.toLowerCase()}: click every undefended or overloaded non-pawn piece.`,
      looseSquares: analysis.loosePieces.map((p) => p.square),
      batteryRays: rays,
      explanation: `${analysis.loosePieces.length} loose piece${analysis.loosePieces.length === 1 ? "" : "s"} detected${detailSuffix}${analysis.batteryRays.length > 0 ? ` alongside ${analysis.batteryRays.length} aligned batter${analysis.batteryRays.length === 1 ? "y" : "ies"}` : ""}.`,
      sourceLabel: candidate.sourceLabel,
      sourceMeta: candidate.sourceMeta,
      analyzerSource: analysis.source,
      openedLines: analysis.openedLines,
    });
  }
  return drills;
}

let cachedSweeps: LoosePieceSweepDrill[] | null = null;

export function buildLoosePieceSweepDrills(): LoosePieceSweepDrill[] {
  if (cachedSweeps) return cachedSweeps;

  const s1Fen = buildCustomFen(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "d1", type: "q", color: "w" },
      { square: "e1", type: "r", color: "w" },
      { square: "c4", type: "b", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "d8", type: "r", color: "b" },
      { square: "b4", type: "b", color: "b" },
      { square: "e4", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "w",
  );

  const s2Fen = buildCustomFen(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "a1", type: "r", color: "w" },
      { square: "a4", type: "r", color: "w" },
      { square: "c3", type: "n", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "f8", type: "r", color: "b" },
      { square: "a7", type: "b", color: "b" },
      { square: "d6", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "w",
  );

  const s3Fen = buildCustomFen(
    [
      { square: "e1", type: "k", color: "w" },
      { square: "h5", type: "q", color: "w" },
      { square: "c4", type: "b", color: "w" },
      { square: "g1", type: "n", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "c6", type: "n", color: "b" },
      { square: "b7", type: "b", color: "b" },
      { square: "f6", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "e5", type: "p", color: "b" },
    ],
    "w",
  );

  cachedSweeps = [
    {
      id: "sweep-center-loose",
      title: "Center Tension & Undefended Pieces",
      orientation: "white",
      fen: s1Fen,
      prompt: "Click every undefended or overloaded piece (non-pawn) on the board.",
      looseSquares: computeLooseSquares(s1Fen),
      batteryRays: [
        { orig: "e1", dest: "e4", brush: "green", label: "e-file ray hitting e4 knight" },
        { orig: "d1", dest: "d8", brush: "yellow", label: "d-file pressure" },
        { orig: "c4", dest: "f7", brush: "red", label: "a2-g8 diagonal targeting f7" },
      ],
      explanation: "Scanning every piece with 0 defenders immediately reveals tactical targets on open files.",
      sourceLabel: "Starter Drill",
      analyzerSource: "local",
    },
    {
      id: "sweep-a-file-battery",
      title: "Doubled Rook Battery Sweep",
      orientation: "white",
      fen: s2Fen,
      prompt: "Find every undefended piece before checking the a-file battery ray.",
      looseSquares: computeLooseSquares(s2Fen),
      batteryRays: [
        { orig: "a1", dest: "a7", brush: "green", label: "Doubled rook battery targeting a7" },
      ],
      explanation: "Doubled rooks on an open file amplify threats against any undefended bishop or pawn at the top of the ray.",
      sourceLabel: "Starter Drill",
      analyzerSource: "local",
    },
    {
      id: "sweep-diagonal-targets",
      title: "Opening Diagonal Threats",
      orientation: "white",
      fen: s3Fen,
      prompt: "Identify all undefended pieces across both sides right now.",
      looseSquares: computeLooseSquares(s3Fen),
      batteryRays: [
        { orig: "h5", dest: "f7", brush: "red", label: "Queen eyes f7 & e5" },
        { orig: "c4", dest: "f7", brush: "yellow", label: "Bishop battery on f7" },
      ],
      explanation: "Counting attackers vs. defenders exposes undefended pieces before you commit to a tactic.",
      sourceLabel: "Starter Drill",
      analyzerSource: "local",
    },
  ];

  return cachedSweeps;
}

let cachedWhatChanged: WhatChangedDrill[] | null = null;

export function buildWhatChangedDrills(): WhatChangedDrill[] {
  if (cachedWhatChanged) return cachedWhatChanged;

  const w1 = replayPosition(["e4", "e5", "Nf3", "Nc6", "Bc4", "f6"]);
  const w2 = replayPosition(["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5", "Be3", "Nxd4", "Bxd4", "b6"]);
  const w3 = replayPosition(["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Nbd7", "cxd5", "exd5", "Nxd5"]);

  cachedWhatChanged = [
    {
      id: "wc-f6-diagonal",
      title: "Weakened King Diagonal",
      orientation: "white",
      prevFen: w1.prevFen,
      afterFen: w1.afterFen,
      lastMove: w1.lastMove,
      lastMoveSan: w1.lastMoveSan,
      prompt: "Black just played 3...f6. What critical line opened up?",
      options: [
        {
          id: "a",
          label: "The h5-e8 diagonal to Black's king opened up, weakening g6 and e5.",
          feedback: "Exact! f6 exposes the king diagonal—making Nxe5 tactical shots extremely dangerous.",
        },
        {
          id: "b",
          label: "The a-file opened up for Black's rook.",
          feedback: "Nothing changed on the a-file.",
        },
        {
          id: "c",
          label: "Black's bishop on c8 gained a pin on White's king.",
          feedback: "White's king is still safely blocked on e1.",
        },
      ],
      correctOptionId: "a",
      explanation: "Moving the f-pawn early strips diagonal cover from the uncastled king.",
    },
    {
      id: "wc-b6-hanging",
      title: "Undefended g7 Pawn & h8 Rook",
      orientation: "white",
      prevFen: w2.prevFen,
      afterFen: w2.afterFen,
      lastMove: w2.lastMove,
      lastMoveSan: w2.lastMoveSan,
      prompt: "Black just played 6...b6 to defend the c5 bishop. What tactical flaw did 6...b6 leave behind?",
      options: [
        {
          id: "a",
          label: "Black left the g7 pawn undefended—7. Bxg7! immediately skewers and wins the corner rook on h8.",
          feedback: "Exact! 6...b6 defended c5, but overlooked 7. Bxg7!, winning the h8 rook along the long diagonal (+4.0).",
        },
        {
          id: "b",
          label: "Does 6...b6 threaten back-rank checkmate?",
          feedback: "Not yet—both kings still have full piece shields.",
        },
        {
          id: "c",
          label: "Did 6...b6 trap White's queen on d1?",
          feedback: "White's queen is completely safe on d1.",
        },
      ],
      correctOptionId: "a",
      explanation: "Always scan every target along a bishop's diagonal after a pawn move: 6...b6 guards c5, yet leaves g7 and the h8 rook defenseless against 7. Bxg7!.",
    },
    {
      id: "wc-nxd5-pin",
      title: "Classic Elephant Trap Pin",
      orientation: "black",
      prevFen: w3.prevFen,
      afterFen: w3.afterFen,
      lastMove: w3.lastMove,
      lastMoveSan: w3.lastMoveSan,
      prompt: "White just grabbed a pawn with 6. Nxd5. What tactical motif just became available?",
      options: [
        {
          id: "a",
          label: "The d8 queen is blocked, so I should resign immediately.",
          feedback: "Never resign early—look at the pinned knight on f6 and ...Bb4+!",
        },
        {
          id: "b",
          label: "Although f6 looks pinned to the d8 queen, ...Nxd5 Bxd8 allows the intermezzo ...Bb4+ winning the queen back!",
          feedback: "Classic QGD trap! Always check forcing checks (...Bb4+) even when a pin appears absolute.",
        },
        {
          id: "c",
          label: "White now threatens Qxe8#.",
          feedback: "Queens cannot jump through pawns.",
        },
      ],
      correctOptionId: "b",
      explanation: "Forcing intermezzo checks like ...Bb4+ break apparent pins and win material.",
    },
  ];

  return cachedWhatChanged;
}

let cachedCover: CoverAndMoveDrill[] | null = null;

export function buildCoverAndMoveDrills(): CoverAndMoveDrill[] {
  if (cachedCover) return cachedCover;

  const c1 = replayPosition(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"]);
  const c2 = replayPosition(["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6"]);
  const c3 = replayPosition(["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3"]);

  cachedCover = [
    {
      id: "cov-ruy-lopez",
      title: "Ruy Lopez Visualization",
      orientation: "white",
      fen: c1.afterFen,
      revealMoveSan: "Be7",
      studyPrompt: "Memorize the active pieces on a4, b5, c6, e4, e5, and f6.",
      question: "If Black now plays 5...Be7, which central pawn becomes a primary tactical target after Re1?",
      options: [
        {
          id: "a",
          label: "Black's e5 pawn (once c6-knight is under pressure).",
          feedback: "Sharp visualization! Ruy Lopez revolves around pressure on e5 and the a4-e8 diagonal.",
        },
        {
          id: "b",
          label: "Black's h7 pawn.",
          feedback: "No pieces target h7 yet—the battle is on e5.",
        },
        {
          id: "c",
          label: "White's a2 pawn.",
          feedback: "a2 is completely safe.",
        },
      ],
      correctOptionId: "a",
    },
    {
      id: "cov-scholars-mate",
      title: "Mate Square Visualization",
      orientation: "white",
      fen: c2.afterFen,
      revealMoveSan: "Qxf7#",
      studyPrompt: "Memorize the Queen on h5, Bishop on c4, and Black's f7 pawn.",
      question: "With the board covered, what square delivers immediate checkmate for White?",
      options: [
        {
          id: "a",
          label: "f7 (Qxf7#)",
          feedback: "Crisp! Both Qh5 and Bc4 converge on f7 with zero defenders.",
        },
        {
          id: "b",
          label: "e5 (Qxe5+)",
          feedback: "That takes a pawn with check, missing checkmate on f7.",
        },
        {
          id: "c",
          label: "h7 (Qxh7)",
          feedback: "The Black king captures Qxh7 easily.",
        },
      ],
      correctOptionId: "a",
    },
    {
      id: "cov-sicilian-center",
      title: "Open Sicilian Square Control",
      orientation: "white",
      fen: c3.afterFen,
      revealMoveSan: "a6",
      studyPrompt: "Picture the central outpost squares after White played 5. Nc3.",
      question: "Which square does White's knight on d4 directly control inside Black's camp?",
      options: [
        {
          id: "a",
          label: "b5 and f5 (plus c6 and e6).",
          feedback: "Exact! Central knights jump forward onto b5/f5/c6/e6 outposts.",
        },
        {
          id: "b",
          label: "a8 and h8.",
          feedback: "Knights have short-range jumps from d4.",
        },
        {
          id: "c",
          label: "g8 and h7.",
          feedback: "Those squares are outside a d4 knight's reach.",
        },
      ],
      correctOptionId: "a",
    },
  ];

  return cachedCover;
}

export function createEmptyVisionLabStats(): VisionLabStats {
  return {
    bestSprintScore: 0,
    bestSprintAccuracyPct: 0,
    sprintsCompleted: 0,
    sweepsCompleted: 0,
    sweepCorrectSquares: 0,
    sweepTotalSquares: 0,
    whatChangedPassed: 0,
    whatChangedAttempts: 0,
    visualizationPassed: 0,
    visualizationAttempts: 0,
    updatedAt: null,
  };
}

export function loadVisionLabStats(): VisionLabStats {
  if (typeof window === "undefined") return createEmptyVisionLabStats();
  try {
    const raw = window.localStorage.getItem(VISION_LAB_STORAGE_KEY);
    if (!raw) return createEmptyVisionLabStats();
    const parsed = JSON.parse(raw) as Partial<VisionLabStats>;
    return {
      ...createEmptyVisionLabStats(),
      ...parsed,
    };
  } catch {
    return createEmptyVisionLabStats();
  }
}

export function saveVisionLabStats(stats: VisionLabStats): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VISION_LAB_STORAGE_KEY, JSON.stringify(stats));
    window.dispatchEvent(new CustomEvent(VISION_LAB_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function recordCoordinateSprintResult(
  score: number,
  attempts: number,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const accuracy = attempts > 0 ? Math.round((score / attempts) * 100) : 0;
  const next: VisionLabStats = {
    ...base,
    bestSprintScore: Math.max(base.bestSprintScore, score),
    bestSprintAccuracyPct:
      score >= base.bestSprintScore ? accuracy : base.bestSprintAccuracyPct,
    sprintsCompleted: base.sprintsCompleted + 1,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}

export function recordSweepResult(
  correct: number,
  total: number,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const next: VisionLabStats = {
    ...base,
    sweepsCompleted: base.sweepsCompleted + 1,
    sweepCorrectSquares: base.sweepCorrectSquares + correct,
    sweepTotalSquares: base.sweepTotalSquares + total,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}

export function recordWhatChangedResult(
  passed: boolean,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const next: VisionLabStats = {
    ...base,
    whatChangedPassed: base.whatChangedPassed + (passed ? 1 : 0),
    whatChangedAttempts: base.whatChangedAttempts + 1,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}

export function recordVisualizationResult(
  passed: boolean,
  current?: VisionLabStats,
): VisionLabStats {
  const base = current ?? loadVisionLabStats();
  const next: VisionLabStats = {
    ...base,
    visualizationPassed: base.visualizationPassed + (passed ? 1 : 0),
    visualizationAttempts: base.visualizationAttempts + 1,
    updatedAt: new Date().toISOString(),
  };
  saveVisionLabStats(next);
  return next;
}
