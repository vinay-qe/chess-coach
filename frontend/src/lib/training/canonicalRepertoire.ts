import { Chess, DEFAULT_POSITION } from "chess.js";
import type { StoredStudy, StudyChapterData } from "@/lib/chess/studies";
import {
  computePlayerCpLossFromScores,
  evaluateDeviationImpact,
  parseEmbeddedPgnEval,
} from "./repertoireGate.ts";

export type CanonicalRepertoireSource = "study" | "master_mainline" | "warmup";
export type DeviationCognitiveCause = "Hope Chess" | "Passive Drift";

export interface RawGameForRepertoireCheck {
  id: string;
  sourceType: "online" | "otb";
  sourceLabel: string;
  sourceDetail?: string;
  playerColor: "white" | "black";
  eco?: string | null;
  openingName?: string | null;
  pgn: string;
}

export interface MasterMainlineCacheEntry {
  eco: string;
  color: "white" | "black";
  name: string;
  pgnLine: string;
  movesSan: string[];
  movesUci: string[];
  explorerSource: "masters" | "lichess_filtered";
  fetchedAt: string;
}

export interface CanonicalRepertoireCandidate {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  canonicalSource: "study" | "master_mainline";
  pgnLine: string;
  movesSan: string[];
  movesUci: string[];
  studyId?: string;
  studyName?: string;
  chapterName?: string;
  /** 1-indexed ply -> Study { ... } comment on the canonical move */
  stepComments: Record<number, string>;
  /** 1-indexed ply -> NAG glyph (!, !!, !?, etc.) on the canonical move */
  stepNags: Record<number, string>;
  /** 1-indexed ply -> { badMoveUci: warningComment } from Study sidelines */
  deviationWarnings: Record<number, Record<string, string>>;
  /** Count of games in this ECO+color cleanly following the full canonical line */
  verifiedCleanGames: number;
  verifiedOtbGames: number;
  verifiedOnlineGames: number;
  /** Total user games played in this ECO+color (for display/sorting only; never seeds moves) */
  playedGamesInEco: number;
}

export interface OpeningDeviationMistake {
  id: string;
  gameId: string;
  sourceGame: string;
  sourceType: "online" | "otb";
  sourceDetail?: string;
  eco: string;
  opening: string;
  sideToMove: "white" | "black";
  ply: number;
  fen: string;
  playedSan: string;
  playedUci: string;
  bestSan: string;
  bestMoveUci: string;
  acceptedUci: string[];
  severity: "blunder" | "mistake" | "inaccuracy";
  tacticalMotif: "opening_deviation";
  cognitiveCause: DeviationCognitiveCause;
  coachExplanation: string;
  repertoireNodeId: string;
  cpLoss?: number | null;
  tacticalRefutation?: boolean;
  engineVerified?: boolean;
  impactReason?: string;
}

export interface CanonicalEvaluationResult {
  candidates: CanonicalRepertoireCandidate[];
  deviations: OpeningDeviationMistake[];
  suppressedDeviationsCount: number;
  missingExplorerEcos: Array<{
    eco: string;
    color: "white" | "black";
    openingName: string;
    gameCount: number;
    seedMovesUci: string[];
  }>;
}

const PASSIVE_FLANK_PAWN_MOVES = new Set([
  "h6",
  "h3",
  "a6",
  "a3",
  "h5",
  "a5",
  "g6",
  "g3",
  "b6",
  "b3",
  "f6",
  "f3",
]);

const MISTAKE_NAGS = new Set(["?", "??", "?!"]);

function cleanCommentText(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/\[%(?:eval|clk|cal|csl|emt)[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function fenPositionKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(" ");
}

function buildPgnFromSans(movesSan: string[]): {
  pgnLine: string;
  movesUci: string[];
} | null {
  try {
    const board = new Chess(DEFAULT_POSITION);
    const movesUci: string[] = [];
    for (const san of movesSan) {
      const mv = board.move(san);
      if (!mv) return null;
      movesUci.push(`${mv.from}${mv.to}${mv.promotion ?? ""}`);
    }
    return { pgnLine: board.pgn(), movesUci };
  } catch {
    return null;
  }
}

export function classifyOpeningDeviationCause(
  playedSan: string,
  playedUci: string,
): DeviationCognitiveCause {
  const cleanSan = playedSan.replace(/[+#?!]+$/g, "").trim();
  if (PASSIVE_FLANK_PAWN_MOVES.has(cleanSan)) {
    return "Passive Drift";
  }
  if (
    playedUci.length >= 4 &&
    cleanSan.length > 0 &&
    cleanSan[0] === cleanSan[0].toLowerCase() &&
    !cleanSan.includes("x")
  ) {
    const srcFile = playedUci[0];
    const dstFile = playedUci[2];
    if (srcFile === dstFile && (srcFile === "a" || srcFile === "h")) {
      return "Passive Drift";
    }
  }
  return "Hope Chess";
}

function isRealPlayerHeader(value?: string | null): boolean {
  const clean = (value ?? "").trim().toLowerCase();
  return (
    Boolean(clean) &&
    clean !== "?" &&
    clean !== "white" &&
    clean !== "black" &&
    clean !== "anonymous" &&
    clean !== "unknown"
  );
}

/**
 * Returns true when a Study chapter is a logged actual game (e.g., an OTB tournament archive
 * like "Tournament Round 1 · PlayerA vs PlayerB" with Result 1-0/0-1/1/2-1/2 or real player names),
 * rather than a pure Opening Theory / Repertoire study.
 *
 * Played-game Study chapters are NEVER drilled as canonical theory — instead they are evaluated
 * as played OTB games for opening deviations (Mistake Queue) and Opening Explorer mainline seeding.
 */
export function isPlayedGameStudyChapter(
  study: StoredStudy,
  chapter: StudyChapterData,
): boolean {
  if (study.is_repertoire === true) return false;
  if (study.is_repertoire === false) return true;

  const pgn = chapter.pgn ?? "";
  const resultMatch = pgn.match(/\[Result\s+"([^"]+)"\]/i)?.[1]?.trim() ?? "*";
  const hasFinishedResult =
    resultMatch === "1-0" || resultMatch === "0-1" || resultMatch === "1/2-1/2";

  const whiteHdr = pgn.match(/\[White\s+"([^"]+)"\]/i)?.[1];
  const blackHdr = pgn.match(/\[Black\s+"([^"]+)"\]/i)?.[1];
  const hasRealPlayers =
    isRealPlayerHeader(whiteHdr) && isRealPlayerHeader(blackHdr);

  const hasVsTitle = /\bvs\.?\b/i.test(chapter.name ?? "");

  return hasFinishedResult || hasRealPlayers || hasVsTitle;
}

function extractChapterCandidate(
  study: StoredStudy,
  chapter: StudyChapterData,
  maxPlies = 24,
): CanonicalRepertoireCandidate | null {
  if (isPlayedGameStudyChapter(study, chapter)) return null;
  if (!chapter.opening && !chapter.eco) return null;

  const startKey = fenPositionKey(chapter.initial_fen || DEFAULT_POSITION);
  if (startKey !== fenPositionKey(DEFAULT_POSITION)) {
    return null;
  }

  const movesSan: string[] = [];
  const movesUci: string[] = [];
  const stepComments: Record<number, string> = {};
  const stepNags: Record<number, string> = {};
  const deviationWarnings: Record<number, Record<string, string>> = {};

  const nodes = chapter.nodes ?? {};
  const rootId = chapter.root_id || "root";

  if (nodes[rootId] && (nodes[rootId].children?.length ?? 0) > 0) {
    let cur = nodes[rootId];
    let ply = 0;

    while (cur && cur.children.length > 0 && ply < maxPlies) {
      const nextPly = ply + 1;
      // Extract anti-pattern / sideline warnings on sibling variations (index >= 1)
      for (let i = 1; i < cur.children.length; i++) {
        const sib = nodes[cur.children[i]];
        if (!sib?.uci || !sib.san) continue;
        const sibComment = cleanCommentText(sib.comment);
        const hasMistakeNag = Boolean(sib.nag && MISTAKE_NAGS.has(sib.nag));
        if (sibComment || hasMistakeNag) {
          if (!deviationWarnings[nextPly]) deviationWarnings[nextPly] = {};
          deviationWarnings[nextPly][sib.uci] =
            sibComment || `Avoid ${sib.san} — follow your Study mainline.`;
        }
      }

      const mainChild = nodes[cur.children[0]];
      if (!mainChild?.san || !mainChild.uci) break;

      ply = nextPly;
      movesSan.push(mainChild.san);
      movesUci.push(mainChild.uci);

      const cleaned = cleanCommentText(mainChild.comment);
      if (cleaned) stepComments[ply] = cleaned;
      if (mainChild.nag) stepNags[ply] = mainChild.nag;

      cur = mainChild;
    }
  } else {
    // Fallback: parse raw chapter PGN if node tree wasn't pre-populated
    try {
      const parsed = new Chess();
      parsed.loadPgn(chapter.pgn);
      const commentByFen = new Map<string, string>();
      for (const c of parsed.getComments()) {
        const cleaned = cleanCommentText(c.comment);
        if (cleaned) commentByFen.set(fenPositionKey(c.fen), cleaned);
      }
      const hist = parsed.history({ verbose: true }).slice(0, maxPlies);
      const replay = new Chess(DEFAULT_POSITION);
      hist.forEach((m, idx) => {
        replay.move({ from: m.from, to: m.to, promotion: m.promotion });
        const ply = idx + 1;
        movesSan.push(m.san);
        movesUci.push(`${m.from}${m.to}${m.promotion ?? ""}`);
        const note = commentByFen.get(fenPositionKey(replay.fen()));
        if (note) stepComments[ply] = note;
      });
    } catch {
      return null;
    }
  }

  if (movesSan.length < 4) return null;
  const built = buildPgnFromSans(movesSan);
  if (!built) return null;

  const eco = (chapter.eco || "REP").trim().toUpperCase();
  const name = (chapter.opening || chapter.name || study.name).trim();
  const color = chapter.orientation;
  const slug = `${eco}-${name}-${color}`
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

  return {
    id: `op-study-${slug}`,
    eco,
    name,
    color,
    canonicalSource: "study",
    pgnLine: built.pgnLine,
    movesSan,
    movesUci: built.movesUci,
    studyId: study.lichess_study_id ?? study.local_id,
    studyName: study.name,
    chapterName: chapter.name,
    stepComments,
    stepNags,
    deviationWarnings,
    verifiedCleanGames: 0,
    verifiedOtbGames: 0,
    verifiedOnlineGames: 0,
    playedGamesInEco: 0,
  };
}

/**
 * Pure canonical repertoire builder + raw-game deviation evaluator.
 *
 * Guarantees:
 * 1. Raw player games NEVER create opening_nodes directly.
 * 2. Opening nodes are seeded ONLY from:
 *    a) Imported Lichess Studies / Coach PGN chapters (highest priority, with { ... } comments & NAGs), or
 *    b) Verified Master Mainlines (Explorer Masters cache or curated canonical ECO mainline) for ECO+color
 *       pairs where the player has >= 2 games and no imported Study covers that ECO+color yet.
 * 3. Every raw game (online or OTB) is walked against the active canonical DAG for that color:
 *    - First deviation -> OpeningDeviationMistake (routed to Mistake Queue)
 *    - Zero deviations across the full canonical branch -> increments verifiedCleanGames
 */
export function buildCanonicalRepertoireAndEvaluateGames(params: {
  studies: StoredStudy[];
  rawGames: RawGameForRepertoireCheck[];
  explorerCache?: Record<string, MasterMainlineCacheEntry>;
  requireEngineConfirmation?: boolean;
}): CanonicalEvaluationResult {
  const {
    studies,
    rawGames,
    explorerCache = {},
    requireEngineConfirmation = false,
  } = params;

  const candidatesById = new Map<string, CanonicalRepertoireCandidate>();
  const studyCoveredEcoColor = new Set<string>();

  // 1) Highest priority: Imported Lichess Studies & Coach-Pinned PGN Chapters
  for (const st of studies) {
    for (const ch of st.chapters ?? []) {
      const cand = extractChapterCandidate(st, ch, 24);
      if (!cand) continue;
      studyCoveredEcoColor.add(`${cand.eco}::${cand.color}`);

      const existing = candidatesById.get(cand.id);
      if (existing) {
        // Merge comments & deviation warnings from additional chapters of the same opening
        Object.assign(existing.stepComments, cand.stepComments);
        Object.assign(existing.stepNags, cand.stepNags);
        for (const [plyStr, warnMap] of Object.entries(cand.deviationWarnings)) {
          const plyNum = Number(plyStr);
          existing.deviationWarnings[plyNum] = {
            ...(existing.deviationWarnings[plyNum] ?? {}),
            ...warnMap,
          };
        }
      } else {
        candidatesById.set(cand.id, cand);
      }
    }
  }

  // Count how many games the player has in each (ECO, color) and capture a seed UCI prefix for Explorer verification
  const extractSeedMovesUci = (pgnText: string): string[] => {
    try {
      const parsed = new Chess();
      parsed.loadPgn(pgnText);
      const startFen = parsed.getHeaders().FEN;
      if (startFen && fenPositionKey(startFen) !== fenPositionKey(DEFAULT_POSITION)) {
        return [];
      }
      return parsed
        .history({ verbose: true })
        .slice(0, 10)
        .map((m) => `${m.from}${m.to}${m.promotion ?? ""}`);
    } catch {
      return [];
    }
  };

  const ecoColorGameStats = new Map<
    string,
    {
      eco: string;
      color: "white" | "black";
      openingName: string;
      count: number;
      seedMovesUci: string[];
    }
  >();
  for (const g of rawGames) {
    let eco = (g.eco ?? "").trim().toUpperCase();
    let opName = (g.openingName ?? "").trim();
    if (!eco) {
      const m = g.pgn.match(/\[ECO\s+"([A-E]\d{2})"\]/i);
      if (m) eco = m[1].toUpperCase();
    }
    if (!opName) {
      const m = g.pgn.match(/\[Opening\s+"([^"]+)"\]/i);
      if (m) opName = m[1].trim();
    }
    if (!eco || eco === "OTB" || eco === "OPN") continue;

    const ecKey = `${eco}::${g.playerColor}`;
    const prev = ecoColorGameStats.get(ecKey);
    if (prev) {
      prev.count += 1;
      if (!prev.openingName && opName) prev.openingName = opName;
      if (prev.seedMovesUci.length === 0) {
        prev.seedMovesUci = extractSeedMovesUci(g.pgn);
      }
    } else {
      ecoColorGameStats.set(ecKey, {
        eco,
        color: g.playerColor,
        openingName: opName || `ECO ${eco}`,
        count: 1,
        seedMovesUci: extractSeedMovesUci(g.pgn),
      });
    }
  }

  // Attach played game counts onto study nodes
  for (const cand of candidatesById.values()) {
    const stats = ecoColorGameStats.get(`${cand.eco}::${cand.color}`);
    if (stats) cand.playedGamesInEco = stats.count;
  }

  // 2) Verified Master Mainlines for ECO+color with >= 2 games and NO imported Repertoire Study yet
  const missingExplorerEcos: CanonicalEvaluationResult["missingExplorerEcos"] = [];

  for (const [ecKey, stats] of ecoColorGameStats.entries()) {
    if (stats.count < 2) continue;
    if (studyCoveredEcoColor.has(ecKey)) continue;

    const cachedExplorer = explorerCache[ecKey];

    if (cachedExplorer && cachedExplorer.movesSan.length >= 4) {
      const built = buildPgnFromSans(cachedExplorer.movesSan);
      if (built) {
        const slug = `${stats.eco}-${cachedExplorer.name}-${stats.color}`
          .replace(/[^a-zA-Z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .toLowerCase();
        const id = `op-master-${slug}`;
        candidatesById.set(id, {
          id,
          eco: stats.eco,
          name: cachedExplorer.name,
          color: stats.color,
          canonicalSource: "master_mainline",
          pgnLine: built.pgnLine,
          movesSan: cachedExplorer.movesSan,
          movesUci: built.movesUci,
          stepComments: {},
          stepNags: {},
          deviationWarnings: {},
          verifiedCleanGames: 0,
          verifiedOtbGames: 0,
          verifiedOnlineGames: 0,
          playedGamesInEco: stats.count,
        });
      }
    } else {
      // Request verified continuation from explorer.lichess.org/masters via backend.
      // ZERO hardcoded opening move fallbacks and NEVER seed from raw player moves!
      missingExplorerEcos.push({
        eco: stats.eco,
        color: stats.color,
        openingName: stats.openingName,
        gameCount: stats.count,
        seedMovesUci: stats.seedMovesUci,
      });
    }
  }

  const candidates = Array.from(candidatesById.values());

  // 3) Evaluate all raw games against the active canonical repertoire DAG per color
  type DagEntry = {
    expectedUci: string;
    expectedSan: string;
    node: CanonicalRepertoireCandidate;
    ply: number;
  };

  const dagByColor: Record<"white" | "black", Map<string, DagEntry[]>> = {
    white: new Map(),
    black: new Map(),
  };
  const branchLengthById = new Map<string, number>();
  const terminalFenToBranchIds = new Map<string, string[]>();

  for (const cand of candidates) {
    const b = new Chess(DEFAULT_POSITION);
    let validLen = 0;
    for (let i = 0; i < cand.movesSan.length; i++) {
      const fkey = fenPositionKey(b.fen());
      const mv = b.move(cand.movesSan[i]);
      if (!mv) break;
      const uci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
      const ply = i + 1;
      const colorMap = dagByColor[cand.color];
      const list = colorMap.get(fkey) ?? [];
      list.push({ expectedUci: uci, expectedSan: mv.san, node: cand, ply });
      colorMap.set(fkey, list);
      validLen = ply;
    }
    if (validLen >= 4) {
      branchLengthById.set(cand.id, validLen);
      const termKey = fenPositionKey(b.fen());
      const tList = terminalFenToBranchIds.get(termKey) ?? [];
      tList.push(cand.id);
      terminalFenToBranchIds.set(termKey, tList);
    }
  }

  const deviations: OpeningDeviationMistake[] = [];
  let suppressedDeviationsCount = 0;

  for (const g of rawGames) {
    const colorDag = dagByColor[g.playerColor];
    if (colorDag.size === 0) continue;

    let history: Array<{
      from: string;
      to: string;
      promotion?: string;
      san: string;
    }>;
    const evalByFen = new Map<
      string,
      { cpWhite: number | null; mateWhite: number | null }
    >();
    try {
      const parsed = new Chess();
      parsed.loadPgn(g.pgn);
      const startFen = parsed.getHeaders().FEN;
      if (startFen && fenPositionKey(startFen) !== fenPositionKey(DEFAULT_POSITION)) {
        continue;
      }
      for (const c of parsed.getComments()) {
        const parsedEval = parseEmbeddedPgnEval(c.comment);
        if (parsedEval.cpWhite !== null || parsedEval.mateWhite !== null) {
          evalByFen.set(fenPositionKey(c.fen), parsedEval);
        }
      }
      history = parsed.history({ verbose: true });
    } catch {
      continue;
    }

    const activeBranchIds = new Set(
      candidates
        .filter((c) => c.color === g.playerColor && branchLengthById.has(c.id))
        .map((c) => c.id),
    );
    const completedInThisGame = new Set<string>();
    const replay = new Chess(DEFAULT_POSITION);
    let deviated = false;
    let skipUntilPly = 0;
    let prevEval: { cpWhite: number | null; mateWhite: number | null } =
      evalByFen.get(fenPositionKey(DEFAULT_POSITION)) ?? {
        cpWhite: null,
        mateWhite: null,
      };

    for (let i = 0; i < history.length; i++) {
      const mv = history[i];
      const ply = i + 1;
      const turnColor: "white" | "black" = replay.turn() === "w" ? "white" : "black";
      const fenBefore = replay.fen();
      const fkey = fenPositionKey(fenBefore);
      const playedUci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;

      if (ply <= skipUntilPly) {
        replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
        const afterKey = fenPositionKey(replay.fen());
        const afterEval = evalByFen.get(afterKey);
        if (afterEval) prevEval = afterEval;
        if (ply >= skipUntilPly) {
          for (const bid of terminalFenToBranchIds.get(afterKey) ?? []) {
            completedInThisGame.add(bid);
          }
          if (colorDag.has(afterKey)) {
            activeBranchIds.clear();
            for (const e of colorDag.get(afterKey) ?? []) {
              activeBranchIds.add(e.node.id);
            }
          }
        }
        continue;
      }

      const entriesHere = (colorDag.get(fkey) ?? []).filter((e) =>
        activeBranchIds.has(e.node.id),
      );
      if (entriesHere.length === 0) break;

      const matching = entriesHere.filter((e) => e.expectedUci === playedUci);

      if (turnColor === g.playerColor) {
        if (matching.length === 0) {
          // 1) Cosmetic move-order transposition lookahead (up to 4 plies)
          let transposedToPly: number | null = null;
          const probe = new Chess(fenBefore);
          probe.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
          const maxLook = Math.min(history.length, i + 4);
          for (let j = i + 1; j < maxLook; j++) {
            const nextMv = history[j];
            const moved = probe.move({
              from: nextMv.from,
              to: nextMv.to,
              promotion: nextMv.promotion,
            });
            if (!moved) break;
            const futureKey = fenPositionKey(probe.fen());
            if (colorDag.has(futureKey) || terminalFenToBranchIds.has(futureKey)) {
              transposedToPly = j + 1;
              activeBranchIds.clear();
              for (const e of colorDag.get(futureKey) ?? []) {
                activeBranchIds.add(e.node.id);
              }
              break;
            }
          }

          if (transposedToPly !== null) {
            suppressedDeviationsCount += 1;
            skipUntilPly = transposedToPly;
            replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
            const afterEval = evalByFen.get(fenPositionKey(replay.fen()));
            if (afterEval) prevEval = afterEval;
            continue;
          }

          // 2) Impact-Gated Deviation Filter using embedded [%eval ...] when available
          const probeAfter = new Chess(fenBefore);
          probeAfter.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
          const curEval = evalByFen.get(fenPositionKey(probeAfter.fen())) ?? {
            cpWhite: null,
            mateWhite: null,
          };
          const { cpLoss, tacticalRefutation } = computePlayerCpLossFromScores(
            { cp: prevEval.cpWhite, mate: prevEval.mateWhite },
            { cp: curEval.cpWhite, mate: curEval.mateWhite },
            g.playerColor,
          );
          const impact = evaluateDeviationImpact({
            cpLoss,
            tacticalRefutation,
            requireEngineConfirmation,
          });
          if (!impact.flagged) {
            suppressedDeviationsCount += 1;
            break;
          }

          // Flagged deviation (either >=100 cp, tactical refutation, or pending Stockfish verification)
          entriesHere.sort((a, b) =>
            a.node.canonicalSource === b.node.canonicalSource
              ? 0
              : a.node.canonicalSource === "study"
                ? -1
                : 1,
          );
          const primary = entriesHere[0];
          const acceptedUci = Array.from(
            new Set(entriesHere.map((e) => e.expectedUci)),
          );
          const bestSanList = Array.from(
            new Set(entriesHere.map((e) => e.expectedSan)),
          );

          let warningNote: string | undefined;
          for (const e of entriesHere) {
            const specific = e.node.deviationWarnings[e.ply]?.[playedUci];
            if (specific) {
              warningNote = specific;
              break;
            }
          }
          if (!warningNote) {
            warningNote = primary.node.stepComments[primary.ply];
          }

          const moveNum = Math.ceil(ply / 2);
          const prefix = ply % 2 === 1 ? `${moveNum}.` : `${moveNum}...`;
          const explanation = warningNote
            ? `Deviated from your ${primary.node.eco} ${primary.node.name} repertoire with ${prefix} ${mv.san} (canonical: ${prefix} ${bestSanList.join(" / ")}). ${warningNote}`
            : `Deviated from your ${primary.node.eco} ${primary.node.name} repertoire with ${prefix} ${mv.san}. Play ${prefix} ${bestSanList[0]} instead of weakening your position or losing a tempo.`;

          deviations.push({
            id: `opening-dev-${g.id}-${ply}`,
            gameId: g.id,
            sourceGame: g.sourceLabel,
            sourceType: g.sourceType,
            sourceDetail: g.sourceDetail,
            eco: primary.node.eco,
            opening: primary.node.name,
            sideToMove: g.playerColor,
            ply,
            fen: fenBefore,
            playedSan: `${prefix} ${mv.san}?!`,
            playedUci,
            bestSan: `${prefix} ${bestSanList.join(" / ")}`,
            bestMoveUci: primary.expectedUci,
            acceptedUci,
            severity: impact.severity,
            tacticalMotif: "opening_deviation",
            cognitiveCause: classifyOpeningDeviationCause(mv.san, playedUci),
            coachExplanation: explanation,
            repertoireNodeId: primary.node.id,
            cpLoss: impact.cpLoss,
            tacticalRefutation: impact.tacticalRefutation,
            engineVerified: cpLoss !== null || tacticalRefutation,
            impactReason: impact.reason,
          });
          deviated = true;
          break;
        }
        activeBranchIds.clear();
        for (const m of matching) activeBranchIds.add(m.node.id);
      } else {
        if (matching.length === 0) break;
        activeBranchIds.clear();
        for (const m of matching) activeBranchIds.add(m.node.id);
      }

      replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
      const afterEval = evalByFen.get(fenPositionKey(replay.fen()));
      if (afterEval) prevEval = afterEval;

      for (const bid of activeBranchIds) {
        const targetLen = branchLengthById.get(bid);
        if (targetLen && ply >= targetLen) {
          completedInThisGame.add(bid);
        }
      }
    }

    if (!deviated && completedInThisGame.size > 0) {
      for (const bid of completedInThisGame) {
        const node = candidatesById.get(bid);
        if (!node) continue;
        node.verifiedCleanGames += 1;
        if (g.sourceType === "otb") node.verifiedOtbGames += 1;
        else node.verifiedOnlineGames += 1;
      }
    }
  }

  // Sort Studies first, then Master Mainlines, then by verified/played game volume
  candidates.sort((a, b) => {
    if (a.canonicalSource !== b.canonicalSource) {
      return a.canonicalSource === "study" ? -1 : 1;
    }
    return (
      b.verifiedCleanGames - a.verifiedCleanGames ||
      b.playedGamesInEco - a.playedGamesInEco ||
      a.eco.localeCompare(b.eco)
    );
  });

  return {
    candidates,
    deviations,
    suppressedDeviationsCount,
    missingExplorerEcos,
  };
}

/**
 * Returns true if an IndexedDB-cached opening record came from the legacy raw-game-polluting
 * pipeline (neither backed by a Study, Master Mainline, nor an explicit Saved Warm-Up).
 */
export function isLegacyUnverifiedOpeningRecord(rec: {
  id: string;
  studyId?: string;
  isWarmupSaved?: boolean;
  canonicalSource?: CanonicalRepertoireSource;
}): boolean {
  if (rec.isWarmupSaved || rec.id.startsWith("warmup-")) return false;
  if (
    rec.canonicalSource === "study" ||
    rec.canonicalSource === "master_mainline" ||
    rec.canonicalSource === "warmup"
  ) {
    return false;
  }
  if (rec.studyId) return false;
  return true;
}
