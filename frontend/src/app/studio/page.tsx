"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, DEFAULT_POSITION, type Square } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { apiFetch } from "@/lib/api/client";
import {
  ChessgroundBoard,
  type BoardTheme,
} from "@/components/board/ChessgroundBoard";
import { BoardDock } from "@/components/board/BoardDock";
import {
  EvalBar,
  formatEvalLabel,
  type EvalScore,
} from "@/components/board/EvalBar";
import { AppShell } from "@/components/shell/AppShell";
import {
  StockfishWorkerEngine,
  type StockfishEvalResult,
} from "@/lib/chess/stockfishWorker";
import {
  buildStudyChapterFromMoves,
  loadStoredStudies,
  persistStoredStudies,
  type StoredStudy,
} from "@/lib/chess/studies";
import {
  SAMPLE_GAMES,
  formatFigurineSan,
  getMaterialDiff,
  isPromotionMove,
  loadSavedWorkbenchGames,
  toDests,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import { persistStudyToCloud } from "@/lib/training/cloudSync";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  STUDIO_HANDOFF_EVENT,
  SYNC_EVENT,
  consumeStudioHandoff,
  type StudioSourceKind,
} from "@/lib/training/hub";

type MoveQuality = "brilliant" | "great" | "inaccuracy" | "mistake" | "blunder";

interface PlySnapshot {
  fen: string;
  san?: string;
  from?: Key;
  to?: Key;
  evalScore?: EvalScore;
  comment?: string;
  quality?: MoveQuality;
  cpLoss?: number;
}

const cloudEvalCache = new Map<string, EvalScore | null>();
const stockfishEvalCache = new Map<string, StockfishEvalResult>();

function parsePgnEvalComment(comment?: string): EvalScore | undefined {
  if (!comment) return undefined;
  const m = comment.match(/\[%eval\s+(#?[+-]?\d+(?:\.\d+)?)\]/);
  if (!m) return undefined;
  const raw = m[1];
  if (raw.startsWith("#")) {
    const mate = Number.parseInt(raw.slice(1), 10);
    if (Number.isFinite(mate) && mate !== 0) {
      return { mate, source: "pgn" };
    }
    return undefined;
  }
  const pawns = Number.parseFloat(raw);
  if (!Number.isFinite(pawns)) return undefined;
  return { cp: Math.round(pawns * 100), source: "pgn" };
}

function cleanPgnComment(comment?: string): string | undefined {
  if (!comment) return undefined;
  const stripped = comment
    .replace(/\[%(?:eval|clk|cal|csl)[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || undefined;
}

function evalToWhiteWinPct(score: EvalScore): number {
  if (typeof score.mate === "number") {
    return score.mate > 0 ? 100 : 0;
  }
  const cp = score.cp ?? 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

function evalToCappedCp(score: EvalScore): number {
  if (typeof score.mate === "number") {
    return score.mate > 0 ? 1000 : -1000;
  }
  return Math.max(-1000, Math.min(1000, score.cp ?? 0));
}

function classifyMoveFromCommentsAndEval(
  before: EvalScore | undefined,
  after: EvalScore | undefined,
  moverIsWhite: boolean,
  comment?: string,
  bestMoveMatched?: boolean,
): { quality?: MoveQuality; cpLoss?: number } {
  const lower = (comment ?? "").toLowerCase();
  let cpLoss: number | undefined;
  let quality: MoveQuality | undefined;

  if (before && after) {
    const bCp = evalToCappedCp(before);
    const aCp = evalToCappedCp(after);
    const loss = moverIsWhite ? bCp - aCp : aCp - bCp;
    cpLoss = Math.max(0, Math.round(loss));
    const gain = moverIsWhite ? aCp - bCp : bCp - aCp;
    if (cpLoss >= 200) quality = "blunder";
    else if (cpLoss >= 100) quality = "mistake";
    else if (cpLoss >= 50) quality = "inaccuracy";
    else if (bestMoveMatched && gain >= 120) quality = "brilliant";
    else if (bestMoveMatched && cpLoss <= 10 && Math.abs(bCp) >= 80) quality = "great";
  }

  if (!quality) {
    if (lower.includes("blunder")) quality = "blunder";
    else if (lower.includes("mistake")) quality = "mistake";
    else if (lower.includes("inaccuracy")) quality = "inaccuracy";
    else if (lower.includes("brilliant")) quality = "brilliant";
  }

  return { quality, cpLoss };
}

const PIECE_NAMES: Record<string, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

function describeMoveForCoach(params: {
  prevFen?: string;
  afterFen: string;
  playedSan?: string;
  quality?: MoveQuality;
  cpLoss?: number;
  bestMoveSan?: string;
  bestLineSan?: string[];
  refutationLineSan?: string[];
  afterEval?: EvalScore;
}): string {
  const {
    playedSan,
    quality,
    bestMoveSan,
    bestLineSan,
    refutationLineSan,
    afterEval,
  } = params;

  if (quality === "brilliant") {
    return bestLineSan && bestLineSan.length > 1
      ? `Strong tactical find! Keeps full momentum with ${bestLineSan.slice(0, 3).join(" ")}.`
      : "Brilliant move — strongest tactical find in a critical position.";
  }
  if (quality === "great") {
    return bestMoveSan
      ? `Accurate choice — ${bestMoveSan} keeps control of the position.`
      : "Great move — matches the engine's top choice.";
  }

  const parts: string[] = [];

  // 1. Explain what went wrong based on mate threat or opponent's immediate refutation
  const reply = refutationLineSan?.[0];
  if (typeof afterEval?.mate === "number" && quality === "blunder") {
    parts.push(
      `Allows a forced checkmate in ${Math.abs(afterEval.mate)}${reply ? ` starting with ${reply}` : ""}.`,
    );
  } else if (reply) {
    if (reply.includes("#")) {
      parts.push(`Walks into checkmate (${reply}).`);
    } else if (reply.includes("+")) {
      parts.push(
        `Allows a forcing check (${reply})${refutationLineSan && refutationLineSan.length > 1 ? ` leading to ${refutationLineSan.slice(0, 3).join(" ")}` : ""}.`,
      );
    } else if (reply.includes("x")) {
      // Identify what piece was captured on the target square if possible
      let targetDesc = "";
      try {
        const afterBoard = new Chess(params.afterFen);
        const sqMatch = reply.match(/([a-h][1-8])/);
        if (sqMatch) {
          const piece = afterBoard.get(sqMatch[1] as Square);
          if (piece) {
            targetDesc = ` on ${sqMatch[1]} (${PIECE_NAMES[piece.type] ?? "piece"})`;
          }
        }
      } catch {
        // ignore
      }
      parts.push(
        `Leaves material vulnerable to ${reply}${targetDesc}${refutationLineSan && refutationLineSan.length > 1 ? ` (${refutationLineSan.slice(0, 3).join(" ")})` : ""}.`,
      );
    } else {
      const isCastle = reply === "O-O" || reply === "O-O-O";
      const isCenterPush = /^[cde][45]$/.test(reply);
      const isPawnMove = /^[a-h][1-8]/.test(reply);
      const isQueenMove = reply.startsWith("Q");
      const pvTail =
        refutationLineSan && refutationLineSan.length > 1
          ? ` (${refutationLineSan.slice(0, 3).join(" ")})`
          : "";

      if (isCastle) {
        parts.push(`Lets the opponent castle safely with ${reply}${pvTail}.`);
      } else if (isCenterPush) {
        parts.push(`Gives up central control — opponent can strike with ${reply}${pvTail}.`);
      } else if (isQueenMove) {
        parts.push(`Lets the opponent activate the queen with ${reply}${pvTail}.`);
      } else if (isPawnMove) {
        parts.push(
          quality === "inaccuracy"
            ? `Slightly passive — opponent gains space with ${reply}${pvTail}.`
            : `Weakens your structure — opponent can push ${reply}${pvTail}.`,
        );
      } else {
        parts.push(
          quality === "inaccuracy"
            ? `Allows the opponent to improve piece activity with ${reply}${pvTail}.`
            : `Lets the opponent seize active play with ${reply}${pvTail}.`,
        );
      }
    }
  } else if (playedSan) {
    parts.push(`${playedSan} concedes an advantage to the opponent.`);
  }

  // 2. Suggest the better alternative
  if (bestMoveSan && bestMoveSan !== playedSan) {
    const whyBetter = bestMoveSan.includes("#")
      ? "delivers checkmate"
      : bestMoveSan.includes("+")
        ? "keeps the initiative with check"
        : bestMoveSan.includes("x")
          ? "wins/recovers key material"
          : bestMoveSan === "O-O" || bestMoveSan === "O-O-O"
            ? "gets your king to safety"
            : "keeps a stronger structure and activity";
    const lineSuffix =
      bestLineSan && bestLineSan.length > 1
        ? ` (${bestLineSan.slice(0, 3).join(" ")})`
        : "";
    parts.push(`Better was ${bestMoveSan}, which ${whyBetter}${lineSuffix}.`);
  }

  return (
    parts.join(" ") ||
    "Evaluation shifted here — click Analyze Game for best-move & refutation details."
  );
}

function estimateFenEval(fen: string): EvalScore {
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) {
      return { mate: chess.turn() === "w" ? -1 : 1, source: "estimate" };
    }
    if (chess.isDraw()) {
      return { cp: 0, source: "estimate" };
    }
    const matCp = getMaterialDiff(fen) * 100;
    const tempo = chess.turn() === "w" ? 12 : -12;
    return { cp: matCp + tempo, source: "estimate" };
  } catch {
    return { cp: 0, source: "estimate" };
  }
}

interface GameMeta {
  title: string;
  white: string;
  black: string;
  result: string;
  date: string;
  eco: string;
}

interface ValidateApiResponse {
  kind: "pgn" | "fen";
  valid: boolean;
  ply_count: number;
}

const DEFAULT_META: GameMeta = {
  title: "Analysis Scratchpad",
  white: "White",
  black: "Black",
  result: "*",
  date: "",
  eco: "",
};

const PROMOTION_CHOICES: { piece: "q" | "r" | "b" | "n"; label: string; glyph: string }[] = [
  { piece: "q", label: "Queen", glyph: "♕" },
  { piece: "r", label: "Rook", glyph: "♖" },
  { piece: "b", label: "Bishop", glyph: "♗" },
  { piece: "n", label: "Knight", glyph: "♘" },
];

function buildPgnFromTimeline(timeline: PlySnapshot[], meta: GameMeta): string {
  const initialFen = timeline[0]?.fen ?? DEFAULT_POSITION;
  const chess = new Chess(initialFen);
  chess.setHeader("Event", meta.title || "Analysis Scratchpad");
  chess.setHeader("White", meta.white || "White");
  chess.setHeader("Black", meta.black || "Black");
  if (meta.result) chess.setHeader("Result", meta.result);
  if (meta.date) chess.setHeader("Date", meta.date);
  if (meta.eco) chess.setHeader("ECO", meta.eco);
  if (initialFen !== DEFAULT_POSITION) {
    chess.setHeader("SetUp", "1");
    chess.setHeader("FEN", initialFen);
  }
  for (let i = 1; i < timeline.length; i++) {
    const snap = timeline[i];
    if (snap.san) chess.move(snap.san);
  }
  return chess.pgn();
}

function extractRawPgnHeaders(rawText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /^\s*\[([A-Za-z0-9_]+)\s+"([^"]*)"\]\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawText)) !== null) {
    out[match[1]] = match[2].trim();
  }
  return out;
}

function isPlaceholderName(name?: string | null): boolean {
  if (!name) return true;
  const clean = name.trim().toLowerCase();
  return !clean || clean === "?" || clean === "white" || clean === "black";
}

function parseTextToTimeline(rawText: string): {
  timeline: PlySnapshot[];
  meta: GameMeta;
} {
  const trimmed = rawText.trim();
  if (!trimmed) throw new Error("Paste a PGN game or a FEN position first.");

  if (!trimmed.includes("\n") && trimmed.split("/").length === 8) {
    const chess = new Chess(trimmed);
    return {
      timeline: [{ fen: chess.fen() }],
      meta: { ...DEFAULT_META, title: "Custom FEN Position" },
    };
  }

  const rawHeaders = extractRawPgnHeaders(trimmed);
  const parsed = new Chess();
  try {
    parsed.loadPgn(trimmed);
  } catch {
    // Fallback for loosely formatted OTB scoresheets (missing blank line after headers, etc.)
    const normalized = trimmed.replace(/\r\n/g, "\n");
    const lines = normalized.split("\n");
    const moveLines = lines.filter((l) => !l.trim().startsWith("["));
    const tokens = moveLines
      .join(" ")
      .replace(/\{[^}]*\}/g, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\d+\.+/g, " ")
      .split(/\s+/)
      .filter((t) => t && !["1-0", "0-1", "1/2-1/2", "*"].includes(t));
    if (rawHeaders.FEN) {
      try {
        parsed.load(rawHeaders.FEN);
      } catch {
        // fallback to default starting position
      }
    }
    for (const tok of tokens) {
      try {
        parsed.move(tok);
      } catch {
        break;
      }
    }
  }
  const headers: Record<string, string | undefined> = {
    ...rawHeaders,
    ...parsed.getHeaders(),
  };
  const commentByFen = new Map<string, string>();
  for (const entry of parsed.getComments()) {
    commentByFen.set(entry.fen, entry.comment);
  }
  const startFen = headers.FEN || DEFAULT_POSITION;
  const replay = new Chess(startFen);
  const verboseMoves = parsed.history({ verbose: true });

  const rootComment = commentByFen.get(replay.fen());
  const timeline: PlySnapshot[] = [
    {
      fen: replay.fen(),
      evalScore: parsePgnEvalComment(rootComment),
      comment: cleanPgnComment(rootComment),
    },
  ];
  for (const m of verboseMoves) {
    const prevEval = timeline[timeline.length - 1]?.evalScore;
    const moverIsWhite = replay.turn() === "w";
    replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    const afterFen = replay.fen();
    const rawComment = commentByFen.get(afterFen);
    const evalScore = parsePgnEvalComment(rawComment);
    const { quality, cpLoss } = classifyMoveFromCommentsAndEval(
      prevEval,
      evalScore,
      moverIsWhite,
      rawComment,
    );
    timeline.push({
      fen: afterFen,
      san: m.san,
      from: m.from as Key,
      to: m.to as Key,
      evalScore,
      comment: cleanPgnComment(rawComment),
      quality,
      cpLoss,
    });
  }

  const white =
    headers.White && !isPlaceholderName(headers.White)
      ? headers.White
      : "White";
  const black =
    headers.Black && !isPlaceholderName(headers.Black)
      ? headers.Black
      : "Black";
  const event = headers.Event && headers.Event !== "?" ? headers.Event : "";

  return {
    timeline,
    meta: {
      title: event || `${white} vs. ${black}`,
      white,
      black,
      result: headers.Result || "*",
      date: headers.Date && !headers.Date.includes("?") ? headers.Date : "",
      eco: headers.ECO || "",
    },
  };
}

type StudioTab = "moves" | "import" | "saved";

export default function StudioPage() {
  const [tab, setTab] = useState<StudioTab>("moves");
  const [timeline, setTimeline] = useState<PlySnapshot[]>([
    { fen: DEFAULT_POSITION },
  ]);
  const [currentPly, setCurrentPly] = useState(0);
  const [meta, setMeta] = useState<GameMeta>(DEFAULT_META);
  const [sourceKind, setSourceKind] = useState<StudioSourceKind>("scratchpad");
  const [orientation, setOrientation] = useState<Color>("white");
  const [boardTheme, setBoardTheme] = useState<BoardTheme>("indigo");
  const [clearShapesToken, setClearShapesToken] = useState(0);
  const [pendingPromotion, setPendingPromotion] = useState<{
    orig: Key;
    dest: Key;
  } | null>(null);

  const [importInput, setImportInput] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importNotice, setImportNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [savedGames, setSavedGames] = useState<SavedWorkbenchGame[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const activeMoveBtnRef = useRef<HTMLButtonElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const scoresheetScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function loadHandoffIfPresent() {
      setSavedGames(loadSavedWorkbenchGames());
      const handoff = consumeStudioHandoff();
      if (handoff?.pgn) {
        try {
          const parsed = parseTextToTimeline(handoff.pgn);
          const resolvedWhite = !isPlaceholderName(parsed.meta.white)
            ? parsed.meta.white
            : !isPlaceholderName(handoff.white)
              ? handoff.white!.trim()
              : "White";
          const resolvedBlack = !isPlaceholderName(parsed.meta.black)
            ? parsed.meta.black
            : !isPlaceholderName(handoff.black)
              ? handoff.black!.trim()
              : "Black";
          const resolvedResult =
            parsed.meta.result && parsed.meta.result !== "*"
              ? parsed.meta.result
              : handoff.result || "*";
          const resolvedDate = parsed.meta.date || handoff.date || "";
          setTimeline(parsed.timeline);
          setMeta({
            ...parsed.meta,
            title: handoff.title || parsed.meta.title,
            white: resolvedWhite,
            black: resolvedBlack,
            result: resolvedResult,
            date: resolvedDate,
          });
          setSourceKind(handoff.source ?? "scratchpad");
          setCurrentPly(0);
          setTab("moves");
          if (handoff.orientation) setOrientation(handoff.orientation);
        } catch (err) {
          showToast(
            err instanceof Error ? err.message : "Could not load scoresheet PGN",
          );
        }
      }
    }

    const timer = window.setTimeout(loadHandoffIfPresent, 0);
    window.addEventListener(STUDIO_HANDOFF_EVENT, loadHandoffIfPresent);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(STUDIO_HANDOFF_EVENT, loadHandoffIfPresent);
    };
  }, [showToast]);

  useEffect(() => {
    const container = scoresheetScrollRef.current;
    const btn = activeMoveBtnRef.current;
    if (!container || !btn) return;
    const stickyOffset = 34;
    const btnTop = btn.offsetTop;
    const btnBottom = btnTop + btn.offsetHeight;
    const viewTop = container.scrollTop + stickyOffset;
    const viewBottom = container.scrollTop + container.clientHeight;
    if (btnTop < viewTop) {
      container.scrollTo({ top: Math.max(0, btnTop - stickyOffset - 4), behavior: "smooth" });
    } else if (btnBottom > viewBottom) {
      container.scrollTo({
        top: btnBottom - container.clientHeight + 8,
        behavior: "smooth",
      });
    }
  }, [currentPly]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPendingPromotion(null);
        setCurrentPly((p) => Math.max(0, p - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPendingPromotion(null);
        setCurrentPly((p) => Math.min(timeline.length - 1, p + 1));
      } else if (e.key === "Home") {
        e.preventDefault();
        setCurrentPly(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setCurrentPly(timeline.length - 1);
      } else if (e.key === "f" || e.key === "F") {
        if (!e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          setOrientation((o) => (o === "white" ? "black" : "white"));
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [timeline.length]);

  const currentSnap = timeline[currentPly] ?? timeline[0];
  const [cloudEvalMap, setCloudEvalMap] = useState<
    Record<string, EvalScore | null>
  >({});
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [showBestArrow, setShowBestArrow] = useState(true);
  const [sfEvalMap, setSfEvalMap] = useState<Record<string, StockfishEvalResult>>(
    {},
  );
  const [sfError, setSfError] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const batchAbortRef = useRef(false);
  const engineRef = useRef<StockfishWorkerEngine | null>(null);

  useEffect(() => {
    return () => {
      batchAbortRef.current = true;
      engineRef.current?.terminate();
      engineRef.current = null;
    };
  }, []);

  async function runFullGameAnalysis() {
    if (timeline.length <= 1) return;
    if (batchProgress) {
      batchAbortRef.current = true;
      setBatchProgress(null);
      return;
    }
    batchAbortRef.current = false;
    setEngineEnabled(true);
    setSfError(null);
    if (!engineRef.current) {
      engineRef.current = new StockfishWorkerEngine({
        multiPv: 2,
        onError: (msg) => setSfError(msg),
      });
    }
    const total = timeline.length;
    setBatchProgress({ done: 0, total });
    for (let i = 0; i < total; i++) {
      if (batchAbortRef.current) break;
      const fen = timeline[i].fen;
      const cached = stockfishEvalCache.get(fen);
      if (!cached || cached.depth < 12) {
        const res = await engineRef.current.evaluateOnce(fen, 12);
        if (batchAbortRef.current) break;
        stockfishEvalCache.set(fen, res);
        setSfEvalMap((prev) => ({ ...prev, [fen]: res }));
      }
      setBatchProgress({ done: i + 1, total });
    }
    setBatchProgress(null);
  }

  useEffect(() => {
    if (!engineEnabled || batchProgress) {
      if (!engineEnabled) engineRef.current?.stop();
      return;
    }
    const fen = currentSnap.fen;
    const cached = stockfishEvalCache.get(fen);
    if (cached?.isComplete) return;

    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      if (!engineRef.current) {
        engineRef.current = new StockfishWorkerEngine({
          multiPv: 2,
          onError: (msg) => {
            if (active) setSfError(msg);
          },
        });
      }
      engineRef.current.evaluate(fen, {
        depth: 16,
        onUpdate: (res) => {
          stockfishEvalCache.set(res.fen, res);
          if (!active) return;
          setSfError(null);
          setSfEvalMap((prev) => ({ ...prev, [res.fen]: res }));
        },
      });
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [engineEnabled, batchProgress, currentSnap.fen]);

  useEffect(() => {
    if (currentSnap.evalScore) return;
    const fen = currentSnap.fen;
    if (cloudEvalCache.has(fen)) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=1`,
          { signal: controller.signal },
        );
        if (!res.ok) {
          cloudEvalCache.set(fen, null);
          return;
        }
        const data = (await res.json()) as {
          pvs?: { cp?: number; mate?: number }[];
        };
        const pv = data.pvs?.[0];
        const parsed: EvalScore | null =
          pv && typeof pv.mate === "number"
            ? { mate: pv.mate, source: "cloud" }
            : pv && typeof pv.cp === "number"
              ? { cp: pv.cp, source: "cloud" }
              : null;
        cloudEvalCache.set(fen, parsed);
        if (parsed) {
          setCloudEvalMap((prev) => ({ ...prev, [fen]: parsed }));
        }
      } catch {
        // aborted or offline — fallback estimate remains active
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [currentSnap.evalScore, currentSnap.fen]);

  const activeSfResult: StockfishEvalResult | undefined = useMemo(() => {
    return sfEvalMap[currentSnap.fen] ?? stockfishEvalCache.get(currentSnap.fen);
  }, [sfEvalMap, currentSnap.fen]);

  const sfAnalyzing =
    engineEnabled && !sfError && !(activeSfResult?.isComplete ?? false);

  const activeEval: EvalScore = useMemo(() => {
    if (engineEnabled && activeSfResult?.score) return activeSfResult.score;
    if (currentSnap.evalScore) return currentSnap.evalScore;
    const cached =
      cloudEvalMap[currentSnap.fen] ?? cloudEvalCache.get(currentSnap.fen);
    if (cached) return cached;
    return estimateFenEval(currentSnap.fen);
  }, [
    engineEnabled,
    activeSfResult,
    cloudEvalMap,
    currentSnap.evalScore,
    currentSnap.fen,
  ]);

  const engineAutoShapes: DrawShape[] = useMemo(() => {
    if (!engineEnabled || !showBestArrow || !activeSfResult?.bestMoveUci) {
      return [];
    }
    const uci = activeSfResult.bestMoveUci;
    if (uci.length < 4) return [];
    return [
      {
        orig: uci.slice(0, 2) as Key,
        dest: uci.slice(2, 4) as Key,
        brush: "green",
      },
    ];
  }, [engineEnabled, showBestArrow, activeSfResult]);

  const boardDerived = useMemo(() => {
    const chess = new Chess(currentSnap.fen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    const inCheck = chess.inCheck();
    const dests = toDests(chess);
    const materialDiff = getMaterialDiff(currentSnap.fen);

    let statusText = turnColor === "white" ? "White to move" : "Black to move";
    if (chess.isCheckmate()) {
      statusText =
        turnColor === "white"
          ? "Checkmate · Black wins"
          : "Checkmate · White wins";
    } else if (chess.isStalemate()) {
      statusText = "Stalemate · Draw";
    } else if (chess.isDraw()) {
      statusText = "Draw";
    } else if (inCheck) {
      statusText = `${statusText} · Check`;
    }

    return { chess, turnColor, inCheck, dests, materialDiff, statusText };
  }, [currentSnap.fen]);

  const applyMove = useCallback(
    (orig: Key, dest: Key, promotion?: "q" | "r" | "b" | "n") => {
      const chess = new Chess(currentSnap.fen);
      try {
        const result = chess.move({ from: orig, to: dest, promotion });
        if (!result) return;
        const nextSnap: PlySnapshot = {
          fen: chess.fen(),
          san: result.san,
          from: result.from as Key,
          to: result.to as Key,
        };
        setTimeline((prev) => [...prev.slice(0, currentPly + 1), nextSnap]);
        setCurrentPly(currentPly + 1);
        setPendingPromotion(null);
      } catch {
        setPendingPromotion(null);
      }
    },
    [currentPly, currentSnap.fen],
  );

  const handleBoardMove = useCallback(
    (orig: Key, dest: Key) => {
      const chess = new Chess(currentSnap.fen);
      if (isPromotionMove(chess, orig, dest)) {
        setPendingPromotion({ orig, dest });
        return;
      }
      applyMove(orig, dest);
    },
    [applyMove, currentSnap.fen],
  );

  async function handleImportText(rawText: string) {
    setImportNotice(null);
    let parsed: ReturnType<typeof parseTextToTimeline>;
    try {
      parsed = parseTextToTimeline(rawText);
    } catch (err) {
      setImportNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Invalid PGN or FEN.",
      });
      return;
    }

    setTimeline(parsed.timeline);
    setMeta(parsed.meta);
    setSourceKind("scratchpad");
    setCurrentPly(0);
    setPendingPromotion(null);
    setClearShapesToken((t) => t + 1);

    setImportBusy(true);
    try {
      const verified = await apiFetch<ValidateApiResponse>("/games/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: rawText }),
      });
      setImportBusy(false);
      setImportNotice({
        kind: "ok",
        text:
          verified.kind === "fen"
            ? "Position verified."
            : `Loaded ${verified.ply_count} plies.`,
      });
      setTab("moves");
    } catch {
      setImportBusy(false);
      setTab("moves");
    }
  }

  const hasMoves = timeline.length > 1;

  const [storedStudies, setStoredStudies] = useState<StoredStudy[]>([]);
  const [studyModalOpen, setStudyModalOpen] = useState(false);
  const [studyDraft, setStudyDraft] = useState<{
    targetMode: "existing" | "new";
    existingStudyId: string;
    newStudyName: string;
    relation: "own" | "coach";
    chapterName: string;
    white: string;
    black: string;
    result: string;
    orientation: "white" | "black";
  }>({
    targetMode: "new",
    existingStudyId: "",
    newStudyName: "",
    relation: "own",
    chapterName: "",
    white: "",
    black: "",
    result: "*",
    orientation: "white",
  });

  useEffect(() => {
    const refresh = () => setStoredStudies(loadStoredStudies());
    const timer = window.setTimeout(refresh, 0);
    window.addEventListener(OPENINGS_EVENT, refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(OPENINGS_EVENT, refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  function openStudyModal() {
    if (!hasMoves) return;
    const latestStudies = loadStoredStudies();
    setStoredStudies(latestStudies);
    const white = meta.white === "White" ? "" : meta.white || "";
    const black = meta.black === "Black" ? "" : meta.black || "";
    const defaultChapter =
      meta.title && meta.title !== "Analysis Scratchpad"
        ? meta.title
        : white || black
          ? `${white || "White"} vs ${black || "Black"}`
          : `Chapter ${latestStudies[0] ? latestStudies[0].chapters.length + 1 : 1}`;
    setStudyDraft({
      targetMode: latestStudies.length > 0 ? "existing" : "new",
      existingStudyId: latestStudies[0]?.local_id ?? "",
      newStudyName: "",
      relation: "own",
      chapterName: defaultChapter,
      white,
      black,
      result:
        meta.result && ["1-0", "0-1", "1/2-1/2", "*"].includes(meta.result)
          ? meta.result
          : "*",
      orientation,
    });
    setStudyModalOpen(true);
  }

  function saveCurrentToStudy(e: React.FormEvent) {
    e.preventDefault();
    if (!hasMoves) return;

    const latestStudies = loadStoredStudies();
    const isExisting =
      studyDraft.targetMode === "existing" &&
      latestStudies.some((s) => s.local_id === studyDraft.existingStudyId);
    const targetExisting = isExisting
      ? latestStudies.find((s) => s.local_id === studyDraft.existingStudyId)!
      : null;

    const resolvedStudyName = targetExisting
      ? targetExisting.name
      : studyDraft.newStudyName.trim() || "OTB Tournament Study";
    const resolvedWhite = studyDraft.white.trim() || "White";
    const resolvedBlack = studyDraft.black.trim() || "Black";
    const resolvedResult = studyDraft.result || "*";
    const resolvedDate = meta.date || new Date().toISOString().slice(0, 10);
    const nextChapterIndex = targetExisting
      ? targetExisting.chapters.reduce((max, c) => Math.max(max, c.index), -1) + 1
      : 0;
    const resolvedChapterName =
      studyDraft.chapterName.trim() ||
      `${resolvedWhite} vs ${resolvedBlack}`;

    const nextMeta: GameMeta = {
      ...meta,
      title: `${resolvedStudyName}: ${resolvedChapterName}`,
      white: resolvedWhite,
      black: resolvedBlack,
      result: resolvedResult,
      date: resolvedDate,
    };
    setMeta(nextMeta);

    const rawPgn = buildPgnFromTimeline(timeline, nextMeta);
    const studyPgn = `[StudyName "${resolvedStudyName}"]\n[ChapterName "${resolvedChapterName}"]\n${rawPgn}`;

    const rootSnap = timeline[0];
    const chapterMoves = timeline.slice(1).map((snap) => ({
      fen: snap.fen,
      san: snap.san || "",
      uci: snap.from && snap.to ? `${snap.from}${snap.to}` : undefined,
      comment: snap.comment,
      evalText: snap.evalScore ? formatEvalLabel(snap.evalScore) : undefined,
    }));

    const newChapter = buildStudyChapterFromMoves({
      index: nextChapterIndex,
      name: resolvedChapterName,
      orientation: studyDraft.orientation,
      initialFen: rootSnap?.fen ?? DEFAULT_POSITION,
      rootComment: rootSnap?.comment,
      rootEvalText: rootSnap?.evalScore
        ? formatEvalLabel(rootSnap.evalScore)
        : undefined,
      moves: chapterMoves,
      pgn: studyPgn,
      eco: meta.eco || null,
      opening:
        meta.title && meta.title !== "Analysis Scratchpad" ? meta.title : null,
    });

    let savedStudy: StoredStudy;
    let nextStudies: StoredStudy[];
    if (targetExisting) {
      savedStudy = {
        ...targetExisting,
        chapters: [...targetExisting.chapters, newChapter],
        imported_at: new Date().toISOString(),
      };
      nextStudies = latestStudies.map((s) =>
        s.local_id === targetExisting.local_id ? savedStudy : s,
      );
    } else {
      const localId = `study-${Date.now()}`;
      savedStudy = {
        source: "pgn",
        lichess_study_id: null,
        name: resolvedStudyName,
        author_username: null,
        relation: studyDraft.relation,
        source_url: null,
        chapters: [newChapter],
        warnings: [],
        local_id: localId,
        imported_at: new Date().toISOString(),
      };
      nextStudies = [savedStudy, ...latestStudies];
    }

    setStoredStudies(nextStudies);
    persistStoredStudies(nextStudies);
    void persistStudyToCloud(savedStudy);
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    setSourceKind("study");
    setStudyModalOpen(false);
    showToast(
      targetExisting
        ? `Added "${resolvedChapterName}" to Study "${resolvedStudyName}"`
        : `Created Study "${resolvedStudyName}" with chapter "${resolvedChapterName}"`,
    );
  }

  async function copyToClipboard(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`);
    } catch {
      showToast(`Could not copy ${label}`);
    }
  }

  const enrichedTimeline = useMemo(() => {
    const startTurnIsBlack = (timeline[0]?.fen.split(" ")[1] ?? "w") === "b";
    return timeline.map((snap, idx) => {
      const liveEval =
        sfEvalMap[snap.fen]?.score ??
        stockfishEvalCache.get(snap.fen)?.score ??
        snap.evalScore;
      if (idx === 0) return { ...snap, evalScore: liveEval };
      const prev = timeline[idx - 1];
      const prevSf = sfEvalMap[prev.fen] ?? stockfishEvalCache.get(prev.fen);
      const prevEval = prevSf?.score ?? prev.evalScore;
      const isWhite = startTurnIsBlack ? idx % 2 === 0 : idx % 2 === 1;
      const playedUci =
        snap.from && snap.to ? `${snap.from}${snap.to}` : undefined;
      const bestMoveMatched = Boolean(
        playedUci &&
          prevSf?.bestMoveUci &&
          prevSf.bestMoveUci.startsWith(playedUci),
      );
      const classified = classifyMoveFromCommentsAndEval(
        prevEval,
        liveEval,
        isWhite,
        snap.comment,
        bestMoveMatched,
      );
      return {
        ...snap,
        evalScore: liveEval,
        quality: classified.quality ?? snap.quality,
        cpLoss: classified.cpLoss ?? snap.cpLoss,
      };
    });
  }, [timeline, sfEvalMap]);

  const movePairs = useMemo(() => {
    const pairs: {
      moveNumber: number;
      white?: { ply: number; san: string; quality?: MoveQuality };
      black?: { ply: number; san: string; quality?: MoveQuality };
    }[] = [];
    const startTurnIsBlack =
      (enrichedTimeline[0]?.fen.split(" ")[1] ?? "w") === "b";

    let rowIdx = 0;
    for (let ply = 1; ply < enrichedTimeline.length; ply++) {
      const snap = enrichedTimeline[ply];
      const san = snap.san ?? "";
      const isWhiteMove = startTurnIsBlack ? ply % 2 === 0 : ply % 2 === 1;
      if (ply === 1 && startTurnIsBlack) {
        pairs.push({
          moveNumber: 1,
          black: { ply, san, quality: snap.quality },
        });
        rowIdx = 0;
      } else if (isWhiteMove) {
        pairs.push({
          moveNumber: pairs.length + 1,
          white: { ply, san, quality: snap.quality },
        });
        rowIdx = pairs.length - 1;
      } else if (!pairs[rowIdx]) {
        pairs.push({
          moveNumber: 1,
          black: { ply, san, quality: snap.quality },
        });
      } else {
        pairs[rowIdx].black = { ply, san, quality: snap.quality };
      }
    }
    return pairs;
  }, [enrichedTimeline]);

  const gameSummary = useMemo(() => {
    const startTurnIsBlack =
      (enrichedTimeline[0]?.fen.split(" ")[1] ?? "w") === "b";
    const stats = {
      white: {
        accSum: 0,
        accCount: 0,
        blunders: 0,
        mistakes: 0,
        inaccuracies: 0,
        brilliants: 0,
      },
      black: {
        accSum: 0,
        accCount: 0,
        blunders: 0,
        mistakes: 0,
        inaccuracies: 0,
        brilliants: 0,
      },
      errorPlies: [] as number[],
    };

    for (let ply = 1; ply < enrichedTimeline.length; ply++) {
      const snap = enrichedTimeline[ply];
      const prev = enrichedTimeline[ply - 1];
      const isWhite = startTurnIsBlack ? ply % 2 === 0 : ply % 2 === 1;
      const bucket = isWhite ? stats.white : stats.black;

      if (snap.quality === "blunder") {
        bucket.blunders += 1;
        stats.errorPlies.push(ply);
      } else if (snap.quality === "mistake") {
        bucket.mistakes += 1;
        stats.errorPlies.push(ply);
      } else if (snap.quality === "inaccuracy") {
        bucket.inaccuracies += 1;
        stats.errorPlies.push(ply);
      } else if (snap.quality === "brilliant") {
        bucket.brilliants += 1;
      }

      if (prev?.evalScore && snap.evalScore) {
        const beforeWin = evalToWhiteWinPct(prev.evalScore);
        const afterWin = evalToWhiteWinPct(snap.evalScore);
        const loss = Math.max(
          0,
          isWhite ? beforeWin - afterWin : afterWin - beforeWin,
        );
        const moveAcc = Math.max(
          0,
          Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669),
        );
        bucket.accSum += moveAcc;
        bucket.accCount += 1;
      }
    }

    return {
      whiteAcc:
        stats.white.accCount > 0
          ? Math.round(stats.white.accSum / stats.white.accCount)
          : null,
      blackAcc:
        stats.black.accCount > 0
          ? Math.round(stats.black.accSum / stats.black.accCount)
          : null,
      white: stats.white,
      black: stats.black,
      errorPlies: stats.errorPlies,
      hasEvals: stats.white.accCount + stats.black.accCount > 0,
    };
  }, [enrichedTimeline]);

  const topColor: Color = orientation === "white" ? "black" : "white";
  const bottomColor: Color = orientation;
  const topName = topColor === "white" ? meta.white : meta.black;
  const bottomName = bottomColor === "white" ? meta.white : meta.black;
  const topAdv =
    topColor === "white" ? boardDerived.materialDiff : -boardDerived.materialDiff;
  const bottomAdv =
    bottomColor === "white" ? boardDerived.materialDiff : -boardDerived.materialDiff;

  const lastMove: [Key, Key] | undefined =
    currentSnap.from && currentSnap.to
      ? [currentSnap.from, currentSnap.to]
      : undefined;

  return (
    <AppShell
      section="studio"
      breadcrumb="Analysis Studio"
      subBreadcrumb={meta.title !== "Analysis Scratchpad" ? meta.title : undefined}
    >
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B0F1A]">
              Analysis Studio
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Interactive 8×8 Chessground board with legal move validation, arrow sketching, and PGN inspection.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTimeline([{ fen: DEFAULT_POSITION }]);
                setCurrentPly(0);
                setMeta(DEFAULT_META);
                setSourceKind("scratchpad");
                setClearShapesToken((t) => t + 1);
              }}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Reset Board
            </button>

            {sourceKind === "study" && (
              <span className="inline-flex items-center gap-1 rounded-xl bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-800 ring-1 ring-violet-200/80">
                ✓ Study Chapter
              </span>
            )}
            {sourceKind === "lichess" && (
              <span className="inline-flex items-center gap-1 rounded-xl bg-indigo-50 px-3 py-2 text-xs font-semibold text-[#4338CA] ring-1 ring-indigo-200/80">
                ✓ Online Game (Lichess)
              </span>
            )}
            {sourceKind === "otb" && (
              <span className="inline-flex items-center gap-1 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 ring-1 ring-[#F59E0B]/40">
                ✓ OTB Scoresheet
              </span>
            )}

            <button
              type="button"
              disabled={!hasMoves}
              onClick={openStudyModal}
              title={
                hasMoves
                  ? "Create a new Study or add this analysis as a chapter in an existing Study"
                  : "Play at least one move or load a game before saving to a Study"
              }
              className="rounded-xl bg-[#4338CA] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#3730A3] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
            >
              Save to Study
            </button>
          </div>
        </div>

        {studyModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Save to Study"
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F1A]/60 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={saveCurrentToStudy}
              className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"
            >
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Save to Study Notebook
                  </h2>
                  <p className="text-xs text-slate-500">
                    Add this analyzed game ({Math.max(0, timeline.length - 1)} plies) to an existing Study or create a new one.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStudyModalOpen(false)}
                  aria-label="Close"
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3">
                {storedStudies.length > 0 && (
                  <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() =>
                        setStudyDraft((d) => ({ ...d, targetMode: "existing" }))
                      }
                      className={`rounded-lg py-1.5 transition-all ${
                        studyDraft.targetMode === "existing"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      Existing Study
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setStudyDraft((d) => ({ ...d, targetMode: "new" }))
                      }
                      className={`rounded-lg py-1.5 transition-all ${
                        studyDraft.targetMode === "new"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      New Study
                    </button>
                  </div>
                )}

                {studyDraft.targetMode === "existing" && storedStudies.length > 0 ? (
                  <div>
                    <label
                      htmlFor="studio-target-study"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Choose Study
                    </label>
                    <select
                      id="studio-target-study"
                      value={studyDraft.existingStudyId}
                      onChange={(e) =>
                        setStudyDraft((d) => ({
                          ...d,
                          existingStudyId: e.target.value,
                        }))
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#4338CA] focus:outline-none"
                    >
                      {storedStudies.map((st) => (
                        <option key={st.local_id} value={st.local_id}>
                          {st.name} ({st.chapters.length}{" "}
                          {st.chapters.length === 1 ? "ch" : "ch"})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label
                        htmlFor="studio-new-study-name"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        New Study Name
                      </label>
                      <input
                        id="studio-new-study-name"
                        type="text"
                        required
                        value={studyDraft.newStudyName}
                        onChange={(e) =>
                          setStudyDraft((d) => ({
                            ...d,
                            newStudyName: e.target.value,
                          }))
                        }
                        placeholder="e.g. SCC Spring Open 2026"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="studio-study-relation"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Collection
                      </label>
                      <select
                        id="studio-study-relation"
                        value={studyDraft.relation}
                        onChange={(e) =>
                          setStudyDraft((d) => ({
                            ...d,
                            relation: e.target.value as "own" | "coach",
                          }))
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900 focus:border-[#4338CA] focus:outline-none"
                      >
                        <option value="own">My Study</option>
                        <option value="coach">Coach</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="studio-chapter-name"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Chapter Name
                  </label>
                  <input
                    id="studio-chapter-name"
                    type="text"
                    required
                    value={studyDraft.chapterName}
                    onChange={(e) =>
                      setStudyDraft((d) => ({ ...d, chapterName: e.target.value }))
                    }
                    placeholder="e.g. Round 1 — vs. Opponent"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="studio-study-white"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      White Player
                    </label>
                    <input
                      id="studio-study-white"
                      type="text"
                      value={studyDraft.white}
                      onChange={(e) =>
                        setStudyDraft((d) => ({ ...d, white: e.target.value }))
                      }
                      placeholder="White player"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="studio-study-black"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Black Player
                    </label>
                    <input
                      id="studio-study-black"
                      type="text"
                      value={studyDraft.black}
                      onChange={(e) =>
                        setStudyDraft((d) => ({ ...d, black: e.target.value }))
                      }
                      placeholder="Black player"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#4338CA] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="studio-study-result"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Result
                    </label>
                    <select
                      id="studio-study-result"
                      value={studyDraft.result}
                      onChange={(e) =>
                        setStudyDraft((d) => ({ ...d, result: e.target.value }))
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#4338CA] focus:outline-none"
                    >
                      <option value="1-0">1-0 (White won)</option>
                      <option value="0-1">0-1 (Black won)</option>
                      <option value="1/2-1/2">½-½ (Draw)</option>
                      <option value="*">* (Unknown)</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="studio-study-orient"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Drill / View Side
                    </label>
                    <select
                      id="studio-study-orient"
                      value={studyDraft.orientation}
                      onChange={(e) =>
                        setStudyDraft((d) => ({
                          ...d,
                          orientation: e.target.value as "white" | "black",
                        }))
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#4338CA] focus:outline-none"
                    >
                      <option value="white">White</option>
                      <option value="black">Black</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStudyModalOpen(false)}
                  className="rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-violet-700 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-800"
                >
                  {studyDraft.targetMode === "existing" && storedStudies.length > 0
                    ? "Add Chapter to Study"
                    : "Create Study"}
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Interactive Chessground Stage */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-3 shadow-2xs sm:p-6 lg:col-span-7">
            <div className="mx-auto mb-2.5 flex max-w-[596px] items-center justify-between pl-8 sm:mb-3 sm:pl-9">
              <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                    topColor === "white"
                      ? "bg-slate-100 text-slate-800 ring-1 ring-slate-300"
                      : "bg-[#0B0F1A] text-white"
                  }`}
                >
                  {topColor === "white" ? "W" : "B"}
                </span>
                <span className="truncate text-sm font-semibold text-slate-900">
                  {topName}
                </span>
                {topAdv > 0 && (
                  <span className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-bold text-[#4338CA]">
                    +{topAdv}
                  </span>
                )}
              </div>
            </div>

            <div className="mx-auto flex w-full max-w-[596px] items-stretch gap-2 sm:gap-2.5">
              <EvalBar
                score={activeEval}
                orientation={orientation}
                analyzing={sfAnalyzing}
              />
              <div className="relative min-w-0 flex-1">
                <ChessgroundBoard
                  fen={currentSnap.fen}
                  orientation={orientation}
                  turnColor={boardDerived.turnColor}
                  dests={boardDerived.dests}
                  lastMove={lastMove}
                  inCheck={boardDerived.inCheck}
                  theme={boardTheme}
                  autoShapes={engineAutoShapes}
                  clearShapesToken={clearShapesToken}
                  onMove={handleBoardMove}
                />

                {pendingPromotion && (
                  <div
                    role="dialog"
                    aria-label="Choose promotion piece"
                    className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-[#0B0F1A]/60 p-4 backdrop-blur-xs"
                  >
                    <div className="w-full max-w-xs rounded-2xl bg-white p-5 shadow-2xl">
                      <p className="mb-3 text-center text-sm font-bold text-slate-900">
                        Promote pawn
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {PROMOTION_CHOICES.map((choice) => (
                          <button
                            key={choice.piece}
                            type="button"
                            onClick={() =>
                              applyMove(
                                pendingPromotion.orig,
                                pendingPromotion.dest,
                                choice.piece,
                              )
                            }
                            className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-800 ring-1 ring-slate-200 hover:bg-indigo-50 hover:text-[#4338CA] hover:ring-[#4338CA]"
                          >
                            <span>{choice.glyph}</span>
                            {choice.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mx-auto mt-2.5 flex max-w-[596px] items-center justify-between gap-2 pl-8 sm:mt-3 sm:pl-9">
              <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                    bottomColor === "white"
                      ? "bg-slate-100 text-slate-800 ring-1 ring-slate-300"
                      : "bg-[#0B0F1A] text-white"
                  }`}
                >
                  {bottomColor === "white" ? "W" : "B"}
                </span>
                <span className="truncate text-sm font-semibold text-slate-900">
                  {bottomName}
                </span>
                {bottomAdv > 0 && (
                  <span className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-bold text-[#4338CA]">
                    +{bottomAdv}
                  </span>
                )}
              </div>

              <span
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  boardDerived.inCheck
                    ? "bg-rose-50 text-rose-700"
                    : "bg-indigo-50 text-[#4338CA]"
                }`}
              >
                {boardDerived.statusText}
              </span>
            </div>

            <div className="mx-auto max-w-[596px] pl-8 sm:pl-9">
              <BoardDock
                canBack={currentPly > 0}
                canForward={currentPly < timeline.length - 1}
                onFirst={() => setCurrentPly(0)}
                onPrev={() => setCurrentPly((p) => Math.max(0, p - 1))}
                onNext={() =>
                  setCurrentPly((p) => Math.min(timeline.length - 1, p + 1))
                }
                onLast={() => setCurrentPly(timeline.length - 1)}
                onFlip={() =>
                  setOrientation((o) => (o === "white" ? "black" : "white"))
                }
                onClearArrows={() => setClearShapesToken((t) => t + 1)}
                onCopyFen={() => copyToClipboard(currentSnap.fen, "FEN")}
                theme={boardTheme}
                onSelectTheme={setBoardTheme}
              />
            </div>
          </section>

          {/* Right: Live Stockfish 19 WASM Engine + Figurine Notation & PGN Loader */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-6 lg:col-span-5">
            {/* Compact Local Stockfish 19 WASM Strip */}
            <div
              data-testid="stockfish-engine-panel"
              className="mb-4 rounded-xl border border-slate-200/90 bg-slate-50/80 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      !engineEnabled
                        ? "bg-slate-300"
                        : sfError
                          ? "bg-rose-500"
                          : sfAnalyzing
                            ? "animate-pulse bg-[#F59E0B]"
                            : "bg-emerald-500"
                    }`}
                  />
                  <span className="text-xs font-bold text-slate-900">
                    Stockfish 19
                  </span>
                  <span className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
                    {!engineEnabled
                      ? "Paused"
                      : activeSfResult
                        ? `d${activeSfResult.depth}`
                        : "Loading…"}
                  </span>
                  {engineEnabled && activeSfResult && (
                    <span className="rounded-md bg-[#0B0F1A] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FBBF24]">
                      {formatEvalLabel(activeSfResult.score)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {timeline.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void runFullGameAnalysis()}
                      title="Analyze every move in this game with Stockfish 19"
                      className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                        batchProgress
                          ? "bg-amber-100 text-amber-900 ring-1 ring-amber-300"
                          : "bg-indigo-50 text-[#4338CA] ring-1 ring-indigo-200 hover:bg-indigo-100"
                      }`}
                    >
                      {batchProgress
                        ? `Stop (${batchProgress.done}/${batchProgress.total})`
                        : "Analyze Game"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowBestArrow((v) => !v)}
                    disabled={!engineEnabled}
                    title="Toggle best-move arrow on board"
                    className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                      showBestArrow && engineEnabled
                        ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                        : "bg-white text-slate-500 ring-1 ring-slate-200 hover:text-slate-800"
                    }`}
                  >
                    Arrow
                  </button>
                  <button
                    type="button"
                    onClick={() => setEngineEnabled((v) => !v)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      engineEnabled
                        ? "bg-[#4338CA] text-white hover:bg-[#3730A3]"
                        : "bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100"
                    }`}
                  >
                    {engineEnabled ? "On" : "Off"}
                  </button>
                </div>
              </div>

              {sfError ? (
                <p className="mt-2 text-[11px] text-rose-600">{sfError}</p>
              ) : engineEnabled && activeSfResult && activeSfResult.lines.length > 0 ? (
                <div className="mt-2.5 space-y-1.5">
                  {activeSfResult.lines.map((line) => (
                    <button
                      key={line.multipv}
                      type="button"
                      onClick={() => {
                        const first = line.pvUci[0];
                        if (!first || first.length < 4) return;
                        applyMove(
                          first.slice(0, 2) as Key,
                          first.slice(2, 4) as Key,
                          first.length >= 5
                            ? (first[4] as "q" | "r" | "b" | "n")
                            : undefined,
                        );
                      }}
                      title="Click to play this engine move"
                      className="flex w-full items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 text-left text-xs ring-1 ring-slate-200/80 transition-colors hover:bg-indigo-50/70 hover:ring-indigo-300"
                    >
                      <span className="w-11 shrink-0 font-mono text-[11px] font-bold text-[#4338CA]">
                        {formatEvalLabel(line.score)}
                      </span>
                      <span className="min-w-0 truncate font-mono text-[11px] text-slate-700">
                        {line.pvSan.join(" ")}
                      </span>
                    </button>
                  ))}
                </div>
              ) : engineEnabled ? (
                <p className="mt-2 text-[11px] text-slate-500">
                  Analyzing locally on your device (works offline)…
                </p>
              ) : null}
            </div>

            <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
              {(
                [
                  { id: "moves", label: "Notation" },
                  { id: "import", label: "Load PGN / FEN" },
                  {
                    id: "saved",
                    label: `Studies (${
                      storedStudies.reduce((acc, s) => acc + s.chapters.length, 0) +
                      savedGames.length
                    })`,
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`rounded-lg py-2 text-xs font-semibold transition-all ${
                    tab === item.id
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {tab === "moves" && (
              <div className="space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-bold text-slate-900">
                      {meta.title}
                    </h2>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {meta.white} vs. {meta.black}
                      {meta.eco ? ` · ${meta.eco}` : ""}
                      {meta.result && meta.result !== "*"
                        ? ` · ${meta.result}`
                        : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        buildPgnFromTimeline(timeline, meta),
                        "PGN",
                      )
                    }
                    className="shrink-0 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200/80"
                  >
                    Copy PGN
                  </button>
                </div>

                {movePairs.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 px-5 py-10 text-center ring-1 ring-slate-200/70">
                    <p className="text-sm font-semibold text-slate-800">
                      Board ready for analysis
                    </p>
                    <p className="mx-auto mt-1 max-w-xs text-xs text-slate-500">
                      Drag pieces to test lines, right-drag to draw arrows, or load a PGN game.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Accuracy & Blunder/Mistake Summary */}
                    {gameSummary.hasEvals || gameSummary.errorPlies.length > 0 ? (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <div className="flex items-baseline justify-between">
                              <span className="truncate font-semibold text-slate-700">
                                ♔ {meta.white}
                              </span>
                              <span className="font-mono text-sm font-bold text-[#0B0F1A]">
                                {gameSummary.whiteAcc !== null
                                  ? `${gameSummary.whiteAcc}%`
                                  : "—"}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 font-mono text-[10px]">
                              <span className="text-rose-700">
                                {gameSummary.white.blunders} ??
                              </span>
                              <span className="text-amber-700">
                                {gameSummary.white.mistakes} ?
                              </span>
                              <span className="text-indigo-700">
                                {gameSummary.white.inaccuracies} ?!
                              </span>
                            </div>
                          </div>
                          <div className="border-l border-slate-200 pl-3">
                            <div className="flex items-baseline justify-between">
                              <span className="truncate font-semibold text-slate-700">
                                ♚ {meta.black}
                              </span>
                              <span className="font-mono text-sm font-bold text-[#0B0F1A]">
                                {gameSummary.blackAcc !== null
                                  ? `${gameSummary.blackAcc}%`
                                  : "—"}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 font-mono text-[10px]">
                              <span className="text-rose-700">
                                {gameSummary.black.blunders} ??
                              </span>
                              <span className="text-amber-700">
                                {gameSummary.black.mistakes} ?
                              </span>
                              <span className="text-indigo-700">
                                {gameSummary.black.inaccuracies} ?!
                              </span>
                            </div>
                          </div>
                        </div>

                        {gameSummary.errorPlies.length > 0 && (
                          <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/80 pt-2">
                            <span className="text-[11px] text-slate-500">
                              {gameSummary.errorPlies.length} flagged{" "}
                              {gameSummary.errorPlies.length === 1
                                ? "move"
                                : "moves"}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const nextErr =
                                  gameSummary.errorPlies.find(
                                    (p) => p > currentPly,
                                  ) ?? gameSummary.errorPlies[0];
                                if (nextErr !== undefined) {
                                  setCurrentPly(nextErr);
                                }
                              }}
                              className="font-semibold text-[#4338CA] hover:underline"
                            >
                              Jump to next error →
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3 py-2 text-[11px] text-slate-500">
                        No engine <code className="font-mono">[%eval]</code>{" "}
                        tags in this PGN yet — request computer analysis on
                        Lichess or open an annotated study for full accuracy &amp;
                        blunder breakdown.
                      </p>
                    )}

                    <div
                      ref={scoresheetScrollRef}
                      className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 bg-white"
                    >
                      <div className="sticky top-0 z-10 grid grid-cols-[2.75rem_1fr_1fr] border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <span className="pr-2 text-right">#</span>
                        <span className="px-2">White</span>
                        <span className="px-2">Black</span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {movePairs.map((pair) => {
                          const badge = (q?: MoveQuality) =>
                            q === "blunder" ? (
                              <span className="ml-1 rounded bg-rose-100 px-1 text-[10px] font-bold text-rose-700">
                                ??
                              </span>
                            ) : q === "mistake" ? (
                              <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800">
                                ?
                              </span>
                            ) : q === "inaccuracy" ? (
                              <span className="ml-1 rounded bg-indigo-100 px-1 text-[10px] font-bold text-indigo-700">
                                ?!
                              </span>
                            ) : q === "brilliant" ? (
                              <span className="ml-1 rounded bg-cyan-100 px-1 text-[10px] font-bold text-cyan-800">
                                !!
                              </span>
                            ) : q === "great" ? (
                              <span className="ml-1 rounded bg-emerald-100 px-1 text-[10px] font-bold text-emerald-700">
                                !
                              </span>
                            ) : null;
                          return (
                            <div
                              key={pair.moveNumber}
                              className="grid grid-cols-[2.75rem_1fr_1fr] items-center px-2 py-0.5 odd:bg-white even:bg-slate-50/55"
                            >
                              <span className="pr-2 text-right font-mono text-[11px] font-medium text-slate-400">
                                {pair.moveNumber}.
                              </span>
                              <div>
                                {pair.white ? (
                                  <button
                                    ref={
                                      currentPly === pair.white.ply
                                        ? activeMoveBtnRef
                                        : null
                                    }
                                    type="button"
                                    onClick={() =>
                                      setCurrentPly(pair.white!.ply)
                                    }
                                    className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[13px] font-semibold transition-colors ${
                                      currentPly === pair.white.ply
                                        ? "bg-[#4338CA] text-white"
                                        : "text-slate-800 hover:bg-indigo-50 hover:text-[#4338CA]"
                                    }`}
                                  >
                                    <span>
                                      {formatFigurineSan(pair.white.san)}
                                    </span>
                                    {badge(pair.white.quality)}
                                  </button>
                                ) : (
                                  <span className="block px-2 py-1 font-mono text-xs text-slate-300">
                                    …
                                  </span>
                                )}
                              </div>
                              <div>
                                {pair.black && (
                                  <button
                                    ref={
                                      currentPly === pair.black.ply
                                        ? activeMoveBtnRef
                                        : null
                                    }
                                    type="button"
                                    onClick={() =>
                                      setCurrentPly(pair.black!.ply)
                                    }
                                    className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[13px] font-semibold transition-colors ${
                                      currentPly === pair.black.ply
                                        ? "bg-[#4338CA] text-white"
                                        : "text-slate-800 hover:bg-indigo-50 hover:text-[#4338CA]"
                                    }`}
                                  >
                                    <span>
                                      {formatFigurineSan(pair.black.san)}
                                    </span>
                                    {badge(pair.black.quality)}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {(() => {
                      const activeSnap =
                        enrichedTimeline[currentPly] ?? currentSnap;
                      if (!activeSnap.comment && !activeSnap.quality) return null;
                      const prevSnap =
                        currentPly > 0 ? enrichedTimeline[currentPly - 1] : undefined;
                      const prevSf = prevSnap
                        ? sfEvalMap[prevSnap.fen] ??
                          stockfishEvalCache.get(prevSnap.fen)
                        : undefined;
                      const afterSf =
                        sfEvalMap[activeSnap.fen] ??
                        stockfishEvalCache.get(activeSnap.fen);
                      const coachText =
                        activeSnap.comment ||
                        describeMoveForCoach({
                          prevFen: prevSnap?.fen,
                          afterFen: activeSnap.fen,
                          playedSan: activeSnap.san,
                          quality: activeSnap.quality,
                          cpLoss: activeSnap.cpLoss,
                          bestMoveSan: prevSf?.lines[0]?.pvSan[0],
                          bestLineSan: prevSf?.lines[0]?.pvSan,
                          refutationLineSan: afterSf?.lines[0]?.pvSan,
                          afterEval: activeSnap.evalScore,
                        });
                      return (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                            activeSnap.quality === "blunder"
                              ? "bg-rose-50 text-rose-900 ring-1 ring-rose-200"
                              : activeSnap.quality === "mistake"
                                ? "bg-amber-50 text-amber-950 ring-1 ring-amber-200"
                                : activeSnap.quality === "brilliant"
                                  ? "bg-cyan-50 text-cyan-950 ring-1 ring-cyan-200"
                                  : activeSnap.quality === "great"
                                    ? "bg-emerald-50 text-emerald-950 ring-1 ring-emerald-200"
                                    : "bg-indigo-50/70 text-slate-800 ring-1 ring-indigo-200/70"
                          }`}
                        >
                          {activeSnap.quality && (
                            <span className="mr-1.5 font-bold uppercase">
                              {activeSnap.quality}
                              {activeSnap.cpLoss !== undefined &&
                              activeSnap.cpLoss >= 50
                                ? ` (−${(activeSnap.cpLoss / 100).toFixed(1)})`
                                : ""}
                              :
                            </span>
                          )}
                          {coachText}
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            )}

            {tab === "import" && (
              <div className="space-y-3.5">
                <textarea
                  rows={6}
                  value={importInput}
                  onChange={(e) => setImportInput(e.target.value)}
                  placeholder="Paste PGN or single-line FEN..."
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-900 focus:border-[#4338CA] focus:bg-white focus:outline-none"
                />
                {importNotice && (
                  <p
                    className={`rounded-xl px-3 py-2 text-xs font-medium ${
                      importNotice.kind === "error"
                        ? "bg-rose-50 text-rose-800"
                        : "bg-indigo-50 text-[#4338CA]"
                    }`}
                  >
                    {importNotice.text}
                  </p>
                )}
                <button
                  type="button"
                  disabled={importBusy}
                  onClick={() => handleImportText(importInput)}
                  className="w-full rounded-xl bg-[#4338CA] py-2.5 text-xs font-semibold text-white hover:bg-[#3730A3] disabled:opacity-60"
                >
                  {importBusy ? "Validating…" : "Load onto Board"}
                </button>

                <div className="space-y-2 pt-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Model Games
                  </p>
                  {SAMPLE_GAMES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => {
                        setImportInput(sample.pgn);
                        void handleImportText(sample.pgn);
                      }}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-left hover:border-[#4338CA]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-slate-900">
                          {sample.title}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {sample.subtitle}
                        </p>
                      </div>
                      <span className="ml-2 shrink-0 text-xs font-semibold text-[#4338CA]">
                        Open →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tab === "saved" && (
              <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-0.5">
                {storedStudies.length === 0 && savedGames.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No study chapters or OTB scoresheets yet. Click{" "}
                    <strong>Save to Study</strong> above or open any game from{" "}
                    <strong>Games</strong>.
                  </p>
                ) : (
                  <>
                    {storedStudies.flatMap((st) =>
                      st.chapters.map((ch) => (
                        <div
                          key={`${st.local_id}-${ch.index}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 rounded bg-violet-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-violet-800 ring-1 ring-violet-200/80">
                                Study
                              </span>
                              <p className="truncate text-xs font-bold text-slate-900">
                                {ch.name}
                              </p>
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-slate-500">
                              {st.name} · {ch.mainline_ply_count} plies
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const parsed = parseTextToTimeline(ch.pgn);
                              setTimeline(parsed.timeline);
                              setMeta({
                                ...parsed.meta,
                                title: `${st.name} · ${ch.name}`,
                              });
                              setSourceKind("study");
                              setOrientation(ch.orientation);
                              setCurrentPly(0);
                              setTab("moves");
                            }}
                            className="shrink-0 rounded-lg bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-800 hover:bg-violet-700 hover:text-white"
                          >
                            Load
                          </button>
                        </div>
                      )),
                    )}

                    {savedGames.map((g) => (
                      <div
                        key={g.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-900 ring-1 ring-[#F59E0B]/40">
                              OTB
                            </span>
                            <p className="truncate text-xs font-bold text-slate-900">
                              {g.title}
                            </p>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-slate-500">
                            {g.white} vs. {g.black} · {g.plyCount} plies
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = parseTextToTimeline(g.pgn);
                            setTimeline(parsed.timeline);
                            setMeta({
                              ...parsed.meta,
                              title: g.title || parsed.meta.title,
                              white: !isPlaceholderName(parsed.meta.white)
                                ? parsed.meta.white
                                : !isPlaceholderName(g.white)
                                  ? g.white
                                  : "White",
                              black: !isPlaceholderName(parsed.meta.black)
                                ? parsed.meta.black
                                : !isPlaceholderName(g.black)
                                  ? g.black
                                  : "Black",
                              result:
                                parsed.meta.result && parsed.meta.result !== "*"
                                  ? parsed.meta.result
                                  : g.result || "*",
                              date: parsed.meta.date || g.date || "",
                            });
                            setSourceKind("otb");
                            setCurrentPly(0);
                            setTab("moves");
                          }}
                          className="shrink-0 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3730A3]"
                        >
                          Load
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </section>
        </div>

        {toast && (
          <div
            role="status"
            className="fixed bottom-20 right-4 z-40 rounded-xl bg-[#0B0F1A] px-4 py-2.5 text-xs font-medium text-white shadow-xl lg:bottom-6 lg:right-6"
          >
            {toast}
          </div>
        )}
      </main>
    </AppShell>
  );
}
