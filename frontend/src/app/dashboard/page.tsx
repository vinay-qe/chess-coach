"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { Color, Key } from "@lichess-org/chessground/types";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import {
  ChessgroundBoard,
  type BoardTheme,
} from "@/components/board/ChessgroundBoard";
import { BoardDock } from "@/components/board/BoardDock";
import {
  AppShell,
  type ActivePanel,
  type BackendConnectionState,
} from "@/components/shell/AppShell";
import {
  SAMPLE_GAMES,
  formatFigurineSan,
  getMaterialDiff,
  isPromotionMove,
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  toDests,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import { loadStoredStudies } from "@/lib/chess/studies";

interface PlySnapshot {
  fen: string;
  san?: string;
  from?: Key;
  to?: Key;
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
  initial_fen: string;
  final_fen: string;
  ply_count: number;
  san_moves: string[];
  normalized_pgn: string;
}

const DEFAULT_META: GameMeta = {
  title: "Free Analysis",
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
  chess.setHeader("Event", meta.title || "Free Analysis");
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

function parseTextToTimeline(rawText: string): {
  timeline: PlySnapshot[];
  meta: GameMeta;
  startAtPly: number;
} {
  const trimmed = rawText.trim();
  if (!trimmed) throw new Error("Paste a PGN game or a FEN position first.");

  if (!trimmed.includes("\n") && trimmed.split("/").length === 8) {
    const chess = new Chess(trimmed);
    return {
      timeline: [{ fen: chess.fen() }],
      meta: { ...DEFAULT_META, title: "Custom Position" },
      startAtPly: 0,
    };
  }

  const parsed = new Chess();
  parsed.loadPgn(trimmed);
  const headers = parsed.getHeaders();
  const startFen = headers.FEN || DEFAULT_POSITION;
  const replay = new Chess(startFen);
  const verboseMoves = parsed.history({ verbose: true });

  if (verboseMoves.length === 0 && !headers.FEN) {
    throw new Error("No valid chess moves or FEN found in input.");
  }

  const timeline: PlySnapshot[] = [{ fen: replay.fen() }];
  for (const m of verboseMoves) {
    replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    timeline.push({
      fen: replay.fen(),
      san: m.san,
      from: m.from as Key,
      to: m.to as Key,
    });
  }

  const white = headers.White && headers.White !== "?" ? headers.White : "White";
  const black = headers.Black && headers.Black !== "?" ? headers.Black : "Black";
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
    startAtPly: 0,
  };
}

export default function DashboardPage() {
  const router = useRouter();

  const [activePanel, setActivePanel] = useState<ActivePanel>("moves");
  const [backendState, setBackendState] = useState<BackendConnectionState>({
    kind: "loading",
  });
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState("");
  const [lichessUsername, setLichessUsername] = useState("NagunV");
  const [coachLichessUsername, setCoachLichessUsername] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profilesTableReady, setProfilesTableReady] = useState<boolean | null>(null);
  const [profileNotice, setProfileNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  const [timeline, setTimeline] = useState<PlySnapshot[]>([
    { fen: DEFAULT_POSITION },
  ]);
  const [currentPly, setCurrentPly] = useState(0);
  const [meta, setMeta] = useState<GameMeta>(DEFAULT_META);
  const [orientation, setOrientation] = useState<Color>("white");
  const [boardTheme, setBoardTheme] = useState<BoardTheme>("jade");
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
  const [studiesCount, setStudiesCount] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const activeMoveBtnRef = useRef<HTMLButtonElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      const params = new URLSearchParams(window.location.search);
      const requestedPanel = params.get("panel");
      if (
        active &&
        (requestedPanel === "moves" ||
          requestedPanel === "import" ||
          requestedPanel === "saved" ||
          requestedPanel === "profile")
      ) {
        setActivePanel(requestedPanel);
      }

      const localSaved = loadSavedWorkbenchGames();
      const localStudies = loadStoredStudies();
      if (active) {
        setSavedGames(localSaved);
        setStudiesCount(localStudies.length);
      }

      apiFetch<{ id: string; email: string | null }>("/me")
        .then((me) => {
          if (active) setBackendState({ kind: "ok", ...me });
        })
        .catch((e: Error) => {
          if (active) setBackendState({ kind: "error", message: e.message });
        });

      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!active || !user) return;

      setUserId(user.id);
      setUserEmail(user.email ?? null);

      const metaData = user.user_metadata ?? {};
      const fallbackName =
        (typeof metaData.display_name === "string" && metaData.display_name.trim()) ||
        (user.email ? user.email.split("@")[0] : "Player");
      const fallbackLichess =
        (typeof metaData.lichess_username === "string" &&
          metaData.lichess_username.trim()) ||
        "NagunV";
      const fallbackCoach =
        typeof metaData.coach_lichess_username === "string"
          ? metaData.coach_lichess_username
          : "";

      setDisplayName(fallbackName);
      setLichessUsername(fallbackLichess);
      setCoachLichessUsername(fallbackCoach);

      const { data: profileRow, error: profileErr } = await supabase
        .from("profiles")
        .select("display_name, lichess_username, coach_lichess_username")
        .eq("id", user.id)
        .maybeSingle();

      if (!active) return;

      if (profileErr) {
        setProfilesTableReady(false);
      } else {
        setProfilesTableReady(true);
        if (profileRow) {
          if (profileRow.display_name) setDisplayName(profileRow.display_name);
          if (profileRow.lichess_username) setLichessUsername(profileRow.lichess_username);
          if (profileRow.coach_lichess_username) {
            setCoachLichessUsername(profileRow.coach_lichess_username);
          }
        }
      }
    }

    void init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    activeMoveBtnRef.current?.scrollIntoView({ block: "nearest" });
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
        setPendingPromotion(null);
        setCurrentPly(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setPendingPromotion(null);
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

  const boardDerived = useMemo(() => {
    const chess = new Chess(currentSnap.fen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    const inCheck = chess.inCheck();
    const dests = toDests(chess);
    const materialDiff = getMaterialDiff(currentSnap.fen);

    let statusText = turnColor === "white" ? "White to move" : "Black to move";
    if (chess.isCheckmate()) {
      statusText =
        turnColor === "white" ? "Checkmate · Black wins" : "Checkmate · White wins";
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

  function resetToStartingBoard() {
    setTimeline([{ fen: DEFAULT_POSITION }]);
    setCurrentPly(0);
    setMeta(DEFAULT_META);
    setPendingPromotion(null);
    setClearShapesToken((t) => t + 1);
    showToast("New starting board");
  }

  async function handleImportText(rawText: string) {
    setImportNotice(null);
    let localParsed: ReturnType<typeof parseTextToTimeline>;
    try {
      localParsed = parseTextToTimeline(rawText);
    } catch (err) {
      setImportNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not parse PGN or FEN.",
      });
      return;
    }

    setTimeline(localParsed.timeline);
    setMeta(localParsed.meta);
    setCurrentPly(localParsed.startAtPly);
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
      setActivePanel("moves");
      showToast("Game loaded");
    } catch {
      setImportBusy(false);
      setActivePanel("moves");
      showToast("Game loaded");
    }
  }

  function saveCurrentGameToWorkbench() {
    const pgn = buildPgnFromTimeline(timeline, meta);
    const entry: SavedWorkbenchGame = {
      id: `${Date.now()}`,
      title: meta.title || "Free Analysis",
      white: meta.white || "White",
      black: meta.black || "Black",
      result: meta.result || "*",
      date: meta.date || new Date().toISOString().slice(0, 10),
      pgn,
      plyCount: Math.max(0, timeline.length - 1),
      savedAt: new Date().toISOString(),
    };
    const next = [entry, ...savedGames];
    setSavedGames(next);
    persistSavedWorkbenchGames(next);
    showToast("Saved to notebook");
  }

  function openSavedGame(game: SavedWorkbenchGame) {
    try {
      const parsed = parseTextToTimeline(game.pgn);
      setTimeline(parsed.timeline);
      setMeta(parsed.meta);
      setCurrentPly(0);
      setPendingPromotion(null);
      setActivePanel("moves");
      showToast(`Opened ${game.title}`);
    } catch {
      showToast("Could not load saved PGN");
    }
  }

  function deleteSavedGame(id: string) {
    const next = savedGames.filter((g) => g.id !== id);
    setSavedGames(next);
    persistSavedWorkbenchGames(next);
  }

  async function copyToClipboard(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`);
    } catch {
      showToast(`Could not copy ${label}`);
    }
  }

  async function saveProfileSettings(e: React.FormEvent) {
    e.preventDefault();
    setProfileNotice(null);
    setProfileSaving(true);

    const cleanName = displayName.trim();
    const cleanLichess = lichessUsername.trim();
    const cleanCoach = coachLichessUsername.trim();

    const supabase = createClient();
    const { error: authErr } = await supabase.auth.updateUser({
      data: {
        display_name: cleanName,
        lichess_username: cleanLichess,
        coach_lichess_username: cleanCoach,
      },
    });

    if (authErr) {
      setProfileSaving(false);
      setProfileNotice({ kind: "error", text: authErr.message });
      return;
    }

    if (userId) {
      const { error: dbErr } = await supabase.from("profiles").upsert({
        id: userId,
        display_name: cleanName || null,
        lichess_username: cleanLichess || null,
        coach_lichess_username: cleanCoach || null,
      });
      setProfilesTableReady(!dbErr);
    }

    setProfileSaving(false);
    setProfileNotice({ kind: "ok", text: "Handles updated." });
    showToast("Handles saved");
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const movePairs = useMemo(() => {
    const pairs: {
      moveNumber: number;
      white?: { ply: number; san: string };
      black?: { ply: number; san: string };
    }[] = [];
    const startTurnIsBlack = (timeline[0]?.fen.split(" ")[1] ?? "w") === "b";

    let rowIdx = 0;
    for (let ply = 1; ply < timeline.length; ply++) {
      const san = timeline[ply].san ?? "";
      const isWhiteMove = startTurnIsBlack ? ply % 2 === 0 : ply % 2 === 1;
      if (ply === 1 && startTurnIsBlack) {
        pairs.push({ moveNumber: 1, black: { ply, san } });
        rowIdx = 0;
      } else if (isWhiteMove) {
        pairs.push({ moveNumber: pairs.length + 1, white: { ply, san } });
        rowIdx = pairs.length - 1;
      } else if (!pairs[rowIdx]) {
        pairs.push({ moveNumber: 1, black: { ply, san } });
      } else {
        pairs[rowIdx].black = { ply, san };
      }
    }
    return pairs;
  }, [timeline]);

  const topColor: Color = orientation === "white" ? "black" : "white";
  const bottomColor: Color = orientation;
  const topName = topColor === "white" ? meta.white : meta.black;
  const bottomName = bottomColor === "white" ? meta.white : meta.black;
  const topAdv =
    topColor === "white" ? boardDerived.materialDiff : -boardDerived.materialDiff;
  const bottomAdv =
    bottomColor === "white" ? boardDerived.materialDiff : -boardDerived.materialDiff;
  const isTopTurn = boardDerived.turnColor === topColor;
  const isBottomTurn = boardDerived.turnColor === bottomColor;

  const lastMove: [Key, Key] | undefined =
    currentSnap.from && currentSnap.to
      ? [currentSnap.from, currentSnap.to]
      : undefined;

  return (
    <AppShell
      displayName={displayName}
      email={userEmail}
      backendState={backendState}
      currentSection="dashboard"
      activePanel={activePanel}
      savedCount={savedGames.length}
      studiesCount={studiesCount}
      onSelectPanel={setActivePanel}
      onSignOut={signOut}
    >
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        {/* Studio Header */}
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
              {displayName ? `Good to see you, ${displayName}` : "Training Studio"}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Explore positions on your board, or jump straight into your Lichess coaching studies.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="new-board-btn"
              type="button"
              onClick={resetToStartingBoard}
              className="rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs ring-1 ring-stone-200/90 transition-colors hover:bg-stone-50"
            >
              New Board
            </button>
            <Link
              id="go-to-studies-btn"
              href="/studies"
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-emerald-900/10 transition-colors hover:bg-emerald-700"
            >
              Drill @{lichessUsername || "NagunV"} Studies →
            </Link>
          </div>
        </div>

        {/* Actionable Training Shortcuts Strip */}
        <div className="mb-7 grid gap-3.5 sm:grid-cols-3">
          <Link
            href="/studies"
            className="group flex items-center justify-between rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_26px_-12px_rgba(15,23,42,0.07)] ring-1 ring-stone-200/75 transition-all hover:-translate-y-0.5 hover:ring-emerald-500/50"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-emerald-700">
                Lichess Study Trainer
              </p>
              <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
                {studiesCount > 0
                  ? `${studiesCount} imported ${studiesCount === 1 ? "study" : "studies"}`
                  : `Sync @${lichessUsername || "NagunV"}`}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Both-sides repertoire &amp; game drills
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 transition-transform group-hover:translate-x-0.5">
              →
            </span>
          </Link>

          <button
            type="button"
            onClick={() => setActivePanel("import")}
            className="group flex items-center justify-between rounded-2xl bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_26px_-12px_rgba(15,23,42,0.07)] ring-1 ring-stone-200/75 transition-all hover:-translate-y-0.5 hover:ring-stone-300"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">
                Game &amp; Position Loader
              </p>
              <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
                Paste PGN or FEN
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Verified with python-chess
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-slate-700">
              +
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActivePanel("profile")}
            className="group flex items-center justify-between rounded-2xl bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_26px_-12px_rgba(15,23,42,0.07)] ring-1 ring-stone-200/75 transition-all hover:-translate-y-0.5 hover:ring-stone-300"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">
                Connected Handles
              </p>
              <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
                @{lichessUsername || "NagunV"}
                {coachLichessUsername ? ` · Coach @${coachLichessUsername}` : ""}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {savedGames.length} {savedGames.length === 1 ? "game" : "games"} in notebook
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-xs font-bold text-slate-700">
              ⚙
            </span>
          </button>
        </div>

        {/* Main Studio Grid */}
        <div className="grid items-start gap-7 lg:grid-cols-12">
          {/* Left: Tactile Chessground Stage */}
          <section
            aria-label="Interactive chessboard"
            className="rounded-3xl bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_16px_36px_-16px_rgba(15,23,42,0.09)] ring-1 ring-stone-200/80 sm:p-6 lg:col-span-7"
          >
            {/* Top Opponent Plaque */}
            <div className="mx-auto mb-3 flex max-w-[560px] items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                    topColor === "white"
                      ? "bg-stone-100 text-slate-800 ring-1 ring-stone-300"
                      : "bg-slate-900 text-white"
                  }`}
                >
                  {topColor === "white" ? "W" : "B"}
                </span>
                <span className="truncate text-sm font-semibold text-slate-800">
                  {topName}
                </span>
                {topAdv > 0 && (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                    +{topAdv}
                  </span>
                )}
              </div>

              {isTopTurn && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-medium text-slate-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  To move
                </span>
              )}
            </div>

            {/* Framed 8x8 Board */}
            <div className="relative mx-auto w-full max-w-[560px]">
              <ChessgroundBoard
                fen={currentSnap.fen}
                orientation={orientation}
                turnColor={boardDerived.turnColor}
                dests={boardDerived.dests}
                lastMove={lastMove}
                inCheck={boardDerived.inCheck}
                theme={boardTheme}
                clearShapesToken={clearShapesToken}
                onMove={handleBoardMove}
              />

              {pendingPromotion && (
                <div
                  role="dialog"
                  aria-label="Choose promotion piece"
                  className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-slate-950/55 p-4 backdrop-blur-xs"
                >
                  <div className="w-full max-w-xs rounded-2xl bg-white p-5 shadow-2xl">
                    <p className="mb-3 text-center text-sm font-bold text-slate-900">
                      Promote pawn
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {PROMOTION_CHOICES.map((choice) => (
                        <button
                          key={choice.piece}
                          id={`promote-${choice.piece}`}
                          type="button"
                          onClick={() =>
                            applyMove(
                              pendingPromotion.orig,
                              pendingPromotion.dest,
                              choice.piece,
                            )
                          }
                          className="flex items-center justify-center gap-1.5 rounded-xl bg-stone-50 px-3 py-2.5 text-sm font-semibold text-slate-800 ring-1 ring-stone-200 transition-colors hover:bg-emerald-50 hover:text-emerald-900 hover:ring-emerald-500"
                        >
                          <span className="text-base">{choice.glyph}</span>
                          {choice.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingPromotion(null)}
                      className="mt-3 w-full py-1 text-xs font-medium text-slate-400 hover:text-slate-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Player Plaque */}
            <div className="mx-auto mt-3 flex max-w-[560px] items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                    bottomColor === "white"
                      ? "bg-stone-100 text-slate-800 ring-1 ring-stone-300"
                      : "bg-slate-900 text-white"
                  }`}
                >
                  {bottomColor === "white" ? "W" : "B"}
                </span>
                <span className="truncate text-sm font-semibold text-slate-800">
                  {bottomName}
                </span>
                {bottomAdv > 0 && (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                    +{bottomAdv}
                  </span>
                )}
              </div>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  boardDerived.inCheck
                    ? "bg-rose-50 text-rose-700"
                    : isBottomTurn
                      ? "bg-emerald-50 text-emerald-800"
                      : "bg-stone-100 text-slate-600"
                }`}
              >
                {isBottomTurn && !boardDerived.inCheck && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                )}
                {boardDerived.statusText}
              </span>
            </div>

            {/* Unified Floating Transport & Theme Dock */}
            <div className="mx-auto max-w-[560px]">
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

          {/* Right: Editorial Coach's Notebook Panel */}
          <section
            aria-label="Studio notebook"
            className="rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_16px_36px_-16px_rgba(15,23,42,0.09)] ring-1 ring-stone-200/80 sm:p-6 lg:col-span-5"
          >
            {/* Clean Pill Switcher */}
            <div
              role="tablist"
              aria-label="Notebook views"
              className="mb-5 grid grid-cols-4 gap-1 rounded-2xl bg-stone-100 p-1"
            >
              {(
                [
                  { id: "moves", label: "Notation" },
                  { id: "import", label: "Import" },
                  {
                    id: "saved",
                    label:
                      savedGames.length > 0
                        ? `Saved · ${savedGames.length}`
                        : "Saved",
                  },
                  { id: "profile", label: "Handles" },
                ] as const
              ).map((tab) => {
                const active = activePanel === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`tab-${tab.id}`}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setActivePanel(tab.id)}
                    className={`rounded-xl py-2 text-xs font-semibold transition-all ${
                      active
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* VIEW 1: FLOWING FIGURINE NOTATION (NO SPREADSHEET TABLE) */}
            {activePanel === "moves" && (
              <div className="space-y-4">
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

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      id="copy-pgn-btn"
                      type="button"
                      onClick={() =>
                        copyToClipboard(
                          buildPgnFromTimeline(timeline, meta),
                          "PGN",
                        )
                      }
                      className="rounded-xl bg-stone-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-stone-200/80"
                    >
                      Copy PGN
                    </button>
                    <button
                      id="save-workbench-game-btn"
                      type="button"
                      onClick={saveCurrentGameToWorkbench}
                      className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                    >
                      Save
                    </button>
                  </div>
                </div>

                {movePairs.length === 0 ? (
                  <div className="rounded-2xl bg-[#faf9f5] px-5 py-10 text-center ring-1 ring-stone-200/70">
                    <p className="text-sm font-semibold text-slate-800">
                      Make a move on the board to begin
                    </p>
                    <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-slate-500">
                      Drag pieces freely to explore variations, right-drag to sketch arrows, or{" "}
                      <button
                        type="button"
                        onClick={() => setActivePanel("import")}
                        className="font-semibold text-emerald-700 underline underline-offset-2"
                      >
                        paste a PGN
                      </button>
                      .
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[410px] overflow-y-auto rounded-2xl bg-[#faf9f5] p-3.5 ring-1 ring-stone-200/75">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                      {movePairs.map((pair) => (
                        <div
                          key={pair.moveNumber}
                          className="inline-flex items-center gap-1 rounded-xl bg-white/80 px-2 py-1 ring-1 ring-stone-200/60"
                        >
                          <span className="pr-0.5 font-mono text-[11px] text-slate-400">
                            {pair.moveNumber}.
                          </span>
                          {pair.white && (
                            <button
                              ref={
                                currentPly === pair.white.ply
                                  ? activeMoveBtnRef
                                  : null
                              }
                              type="button"
                              onClick={() => setCurrentPly(pair.white!.ply)}
                              className={`rounded-lg px-2 py-0.5 text-[13px] font-semibold tracking-tight transition-all ${
                                currentPly === pair.white.ply
                                  ? "bg-emerald-600 text-white shadow-xs"
                                  : "text-slate-800 hover:bg-stone-100"
                              }`}
                            >
                              {formatFigurineSan(pair.white.san)}
                            </button>
                          )}
                          {pair.black && (
                            <button
                              ref={
                                currentPly === pair.black.ply
                                  ? activeMoveBtnRef
                                  : null
                              }
                              type="button"
                              onClick={() => setCurrentPly(pair.black!.ply)}
                              className={`rounded-lg px-2 py-0.5 text-[13px] font-semibold tracking-tight transition-all ${
                                currentPly === pair.black.ply
                                  ? "bg-emerald-600 text-white shadow-xs"
                                  : "text-slate-800 hover:bg-stone-100"
                              }`}
                            >
                              {formatFigurineSan(pair.black.san)}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-slate-400">
                  Keyboard: <kbd className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-slate-600">←</kbd>{" "}
                  <kbd className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-slate-600">→</kbd> step moves ·{" "}
                  <kbd className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-slate-600">F</kbd> flip board · Right-drag to draw arrows.
                </p>
              </div>
            )}

            {/* VIEW 2: PGN / FEN LOADER */}
            {activePanel === "import" && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Load a Game or Position
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Paste any PGN or single-line FEN string.
                  </p>
                </div>

                <textarea
                  id="pgn-fen-input"
                  rows={6}
                  value={importInput}
                  onChange={(e) => setImportInput(e.target.value)}
                  placeholder={`1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 ...`}
                  className="w-full rounded-2xl border border-stone-300 bg-[#faf9f5] p-3.5 font-mono text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                />

                {importNotice && (
                  <div
                    role="alert"
                    className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                      importNotice.kind === "error"
                        ? "bg-rose-50 text-rose-900 ring-1 ring-rose-200"
                        : "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200"
                    }`}
                  >
                    {importNotice.text}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    id="load-pgn-fen-btn"
                    type="button"
                    disabled={importBusy}
                    onClick={() => handleImportText(importInput)}
                    className="flex-1 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {importBusy ? "Validating…" : "Open on Board"}
                  </button>
                  {importInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setImportInput("");
                        setImportNotice(null);
                      }}
                      className="rounded-xl bg-stone-100 px-3.5 py-2.5 text-xs font-medium text-slate-600 hover:bg-stone-200/80"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="space-y-2 pt-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Classic Model Games
                  </p>
                  {SAMPLE_GAMES.map((sample) => (
                    <button
                      key={sample.id}
                      id={`sample-${sample.id}`}
                      type="button"
                      onClick={() => {
                        setImportInput(sample.pgn);
                        void handleImportText(sample.pgn);
                      }}
                      className="flex w-full items-center justify-between rounded-2xl bg-[#faf9f5] px-3.5 py-3 text-left ring-1 ring-stone-200/80 transition-all hover:bg-emerald-50/40 hover:ring-emerald-500/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-slate-800">
                          {sample.title}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {sample.subtitle}
                        </p>
                      </div>
                      <span className="ml-2 shrink-0 text-xs font-semibold text-emerald-700">
                        Open →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* VIEW 3: SAVED NOTEBOOK */}
            {activePanel === "saved" && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Studio Notebook
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Saved board analyses &amp; games.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={saveCurrentGameToWorkbench}
                    className="rounded-xl bg-stone-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-stone-200/80"
                  >
                    + Save current
                  </button>
                </div>

                {savedGames.length === 0 ? (
                  <div className="rounded-2xl bg-[#faf9f5] px-5 py-10 text-center ring-1 ring-stone-200/70">
                    <p className="text-sm font-semibold text-slate-800">
                      Your notebook is empty
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Click <strong>Save</strong> on any game to keep a copy here.
                    </p>
                  </div>
                ) : (
                  <ul className="max-h-[390px] space-y-2 overflow-y-auto">
                    {savedGames.map((g) => (
                      <li
                        key={g.id}
                        className="flex items-center justify-between gap-2 rounded-2xl bg-[#faf9f5] p-3.5 ring-1 ring-stone-200/80"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-900">
                            {g.title}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {g.white} vs. {g.black} · {g.plyCount} plies
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openSavedGame(g)}
                            className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteSavedGame(g.id)}
                            aria-label={`Delete ${g.title}`}
                            className="rounded-xl px-2 py-1.5 text-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* VIEW 4: HANDLES */}
            {activePanel === "profile" && (
              <form onSubmit={saveProfileSettings} className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Lichess &amp; Coach Handles
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Pre-fills your study importer and profile across the portal.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-display-name"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Display name
                  </label>
                  <input
                    id="profile-display-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. NagunV"
                    className="w-full rounded-xl border border-stone-300 bg-[#faf9f5] px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-lichess-username"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Your Lichess username
                  </label>
                  <input
                    id="profile-lichess-username"
                    type="text"
                    value={lichessUsername}
                    onChange={(e) => setLichessUsername(e.target.value)}
                    placeholder="NagunV"
                    className="w-full rounded-xl border border-stone-300 bg-[#faf9f5] px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-coach-username"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Coach&apos;s Lichess username
                  </label>
                  <input
                    id="profile-coach-username"
                    type="text"
                    value={coachLichessUsername}
                    onChange={(e) => setCoachLichessUsername(e.target.value)}
                    placeholder="Optional coach handle"
                    className="w-full rounded-xl border border-stone-300 bg-[#faf9f5] px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                  />
                </div>

                {profileNotice && (
                  <div
                    role="alert"
                    className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                      profileNotice.kind === "error"
                        ? "bg-rose-50 text-rose-900 ring-1 ring-rose-200"
                        : "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200"
                    }`}
                  >
                    {profileNotice.text}
                  </div>
                )}

                {profilesTableReady === false && (
                  <p className="rounded-xl bg-amber-50/80 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-900 ring-1 ring-amber-200/80">
                    Saved to your cloud Auth profile. Apply{" "}
                    <code className="font-mono">supabase/migrations/*.sql</code> in Supabase SQL Editor anytime to enable dedicated database tables.
                  </p>
                )}

                <button
                  id="save-profile-btn"
                  type="submit"
                  disabled={profileSaving}
                  className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-60"
                >
                  {profileSaving ? "Saving…" : "Save Handles"}
                </button>
              </form>
            )}
          </section>
        </div>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-20 right-4 z-40 rounded-2xl bg-[#0e1412] px-4 py-2.5 text-xs font-medium text-white shadow-xl lg:bottom-6 lg:right-6"
          >
            {toast}
          </div>
        )}
      </main>
    </AppShell>
  );
}
