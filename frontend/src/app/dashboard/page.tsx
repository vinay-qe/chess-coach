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
import {
  AppShell,
  type ActivePanel,
  type BackendConnectionState,
} from "@/components/shell/AppShell";
import {
  SAMPLE_GAMES,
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
  headers: {
    event?: string | null;
    date?: string | null;
    white?: string | null;
    black?: string | null;
    result?: string | null;
    eco?: string | null;
  };
}

const DEFAULT_META: GameMeta = {
  title: "Analysis Scratchpad",
  white: "White",
  black: "Black",
  result: "*",
  date: "",
  eco: "",
};

const PROMOTION_CHOICES: { piece: "q" | "r" | "b" | "n"; label: string }[] = [
  { piece: "q", label: "Queen" },
  { piece: "r", label: "Rook" },
  { piece: "b", label: "Bishop" },
  { piece: "n", label: "Knight" },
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
    if (snap.san) {
      chess.move(snap.san);
    }
  }
  return chess.pgn();
}

function parseTextToTimeline(rawText: string): {
  timeline: PlySnapshot[];
  meta: GameMeta;
  startAtPly: number;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Paste a PGN game or a FEN position first.");
  }

  // Single-line FEN detection (8 ranks separated by 7 slashes)
  if (!trimmed.includes("\n") && trimmed.split("/").length === 8) {
    const chess = new Chess(trimmed);
    return {
      timeline: [{ fen: chess.fen() }],
      meta: {
        ...DEFAULT_META,
        title: "Custom FEN Position",
      },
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

  // Shell & Account State
  const [activePanel, setActivePanel] = useState<ActivePanel>("moves");
  const [backendState, setBackendState] = useState<BackendConnectionState>({
    kind: "loading",
  });
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  // Profile / Coach Settings
  const [displayName, setDisplayName] = useState("");
  const [lichessUsername, setLichessUsername] = useState("");
  const [coachLichessUsername, setCoachLichessUsername] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profilesTableReady, setProfilesTableReady] = useState<boolean | null>(null);
  const [profileNotice, setProfileNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Chessground Workbench State
  const [timeline, setTimeline] = useState<PlySnapshot[]>([
    { fen: DEFAULT_POSITION },
  ]);
  const [currentPly, setCurrentPly] = useState(0);
  const [meta, setMeta] = useState<GameMeta>(DEFAULT_META);
  const [orientation, setOrientation] = useState<Color>("white");
  const [boardTheme, setBoardTheme] = useState<BoardTheme>("green");
  const [clearShapesToken, setClearShapesToken] = useState(0);
  const [pendingPromotion, setPendingPromotion] = useState<{
    orig: Key;
    dest: Key;
  } | null>(null);

  // Import & Saved Games State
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

  // Load auth user, backend /me check, profile handles, and saved workbench games.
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

      // Try reading public.profiles if the migration has been applied.
      const { data: profileRow, error: profileErr } = await supabase
        .from("profiles")
        .select("display_name, lichess_username, coach_lichess_username")
        .eq("id", user.id)
        .maybeSingle();

      if (!active) return;

      if (profileErr) {
        // PGRST205 means public.profiles hasn't been created in SQL Editor yet.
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

  // Keep active move visible in the scrollable move sheet.
  useEffect(() => {
    activeMoveBtnRef.current?.scrollIntoView({ block: "nearest" });
  }, [currentPly]);

  // Keyboard navigation (← / → / Home / End / F to flip)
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
    showToast("Reset to starting position");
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

    // Also verify against FastAPI python-chess when backend is reachable.
    setImportBusy(true);
    try {
      const verified = await apiFetch<ValidateApiResponse>("/games/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: rawText }),
      });
      setImportBusy(false);
      const label =
        verified.kind === "fen"
          ? "FEN position verified by python-chess."
          : `Loaded ${verified.ply_count} plies (verified by python-chess).`;
      setImportNotice({ kind: "ok", text: label });
      setActivePanel("moves");
      showToast("Loaded onto board");
    } catch {
      setImportBusy(false);
      setImportNotice({
        kind: "ok",
        text: `Loaded ${Math.max(0, localParsed.timeline.length - 1)} plies on board.`,
      });
      setActivePanel("moves");
      showToast("Loaded onto board");
    }
  }

  function saveCurrentGameToWorkbench() {
    const pgn = buildPgnFromTimeline(timeline, meta);
    const entry: SavedWorkbenchGame = {
      id: `${Date.now()}`,
      title: meta.title || "Analysis Scratchpad",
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
    showToast("Saved to workbench");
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
    setProfileNotice({
      kind: "ok",
      text: "Profile and Lichess handles saved.",
    });
    showToast("Profile updated");
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  // Group plies into full-move rows: [{ moveNumber: 1, white: { ply: 1, san }, black: { ply: 2, san } }, ...]
  const moveRows = useMemo(() => {
    const rows: {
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
        rows.push({ moveNumber: 1, black: { ply, san } });
        rowIdx = 0;
      } else if (isWhiteMove) {
        rows.push({ moveNumber: rows.length + 1, white: { ply, san } });
        rowIdx = rows.length - 1;
      } else {
        if (!rows[rowIdx]) {
          rows.push({ moveNumber: 1, black: { ply, san } });
        } else {
          rows[rowIdx].black = { ply, san };
        }
      }
    }
    return rows;
  }, [timeline]);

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
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        {/* Top Workspace Header */}
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {displayName ? `Welcome, ${displayName}` : "Training Workbench"}
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Play legal moves on the 8×8 board, step through imported PGNs, or import your Lichess studies.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="new-board-btn"
              type="button"
              onClick={resetToStartingBoard}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100"
            >
              Reset board
            </button>
            <button
              id="flip-board-btn"
              type="button"
              onClick={() =>
                setOrientation((o) => (o === "white" ? "black" : "white"))
              }
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100"
            >
              Flip ({orientation === "white" ? "White" : "Black"} bottom)
            </button>
            <button
              id="quick-import-btn"
              type="button"
              onClick={() => setActivePanel("import")}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100"
            >
              Load PGN / FEN
            </button>
            <Link
              id="go-to-studies-btn"
              href="/studies"
              className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
            >
              Lichess Studies &amp; Drill →
            </Link>
          </div>
        </div>

        {/* Main 2-Column Workbench Grid */}
        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Left Column: Interactive Chessground Board & Transport Controls */}
          <section
            aria-label="Interactive chessboard"
            className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm sm:p-5 lg:col-span-7"
          >
            {/* Top Player Strip */}
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`h-3.5 w-3.5 shrink-0 rounded-sm border ${
                    topColor === "white"
                      ? "border-slate-300 bg-white"
                      : "border-slate-900 bg-slate-900"
                  }`}
                />
                <span className="truncate text-sm font-semibold text-slate-800">
                  {topName}
                </span>
                {topAdv > 0 && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                    +{topAdv}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  id="theme-green-btn"
                  type="button"
                  onClick={() => setBoardTheme("green")}
                  title="Tournament green squares"
                  aria-label="Tournament green board theme"
                  className={`h-5 w-5 rounded-full border-2 bg-[#739552] transition-transform ${
                    boardTheme === "green"
                      ? "scale-110 border-slate-900"
                      : "border-transparent opacity-70 hover:opacity-100"
                  }`}
                />
                <button
                  id="theme-brown-btn"
                  type="button"
                  onClick={() => setBoardTheme("brown")}
                  title="Classic wood squares"
                  aria-label="Classic wood board theme"
                  className={`h-5 w-5 rounded-full border-2 bg-[#b58863] transition-transform ${
                    boardTheme === "brown"
                      ? "scale-110 border-slate-900"
                      : "border-transparent opacity-70 hover:opacity-100"
                  }`}
                />
              </div>
            </div>

            {/* 8x8 Chessground Container + Optional Pawn Promotion Overlay */}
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
                  className="absolute inset-0 z-20 flex items-center justify-center rounded-lg bg-slate-950/55 p-4 backdrop-blur-xs"
                >
                  <div className="w-full max-w-xs rounded-2xl bg-white p-4 shadow-xl">
                    <p className="mb-3 text-center text-sm font-bold text-slate-900">
                      Promote pawn to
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
                          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:border-emerald-600 hover:bg-emerald-50 hover:text-emerald-800"
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingPromotion(null)}
                      className="mt-3 w-full py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Player Strip */}
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`h-3.5 w-3.5 shrink-0 rounded-sm border ${
                    bottomColor === "white"
                      ? "border-slate-300 bg-white"
                      : "border-slate-900 bg-slate-900"
                  }`}
                />
                <span className="truncate text-sm font-semibold text-slate-800">
                  {bottomName}
                </span>
                {bottomAdv > 0 && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                    +{bottomAdv}
                  </span>
                )}
              </div>

              <span
                className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                  boardDerived.inCheck
                    ? "bg-rose-50 text-rose-700"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {boardDerived.statusText}
              </span>
            </div>

            {/* Transport & Board Toolbar */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
              <div className="flex items-center gap-1">
                <button
                  id="ply-first-btn"
                  type="button"
                  disabled={currentPly === 0}
                  onClick={() => setCurrentPly(0)}
                  title="Start of game (Home)"
                  aria-label="Go to start"
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  |&lt;
                </button>
                <button
                  id="ply-prev-btn"
                  type="button"
                  disabled={currentPly === 0}
                  onClick={() => setCurrentPly((p) => Math.max(0, p - 1))}
                  title="Previous move (←)"
                  aria-label="Previous move"
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &lt;
                </button>
                <span className="px-2.5 font-mono text-xs text-slate-500">
                  Ply {currentPly} / {timeline.length - 1}
                </span>
                <button
                  id="ply-next-btn"
                  type="button"
                  disabled={currentPly >= timeline.length - 1}
                  onClick={() =>
                    setCurrentPly((p) => Math.min(timeline.length - 1, p + 1))
                  }
                  title="Next move (→)"
                  aria-label="Next move"
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &gt;
                </button>
                <button
                  id="ply-last-btn"
                  type="button"
                  disabled={currentPly >= timeline.length - 1}
                  onClick={() => setCurrentPly(timeline.length - 1)}
                  title="End of game (End)"
                  aria-label="Go to end"
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &gt;|
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  id="clear-arrows-btn"
                  type="button"
                  onClick={() => setClearShapesToken((t) => t + 1)}
                  title="Right-click or drag with right mouse button on the board to draw arrows"
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                >
                  Clear arrows
                </button>
                <button
                  id="copy-fen-btn"
                  type="button"
                  onClick={() => copyToClipboard(currentSnap.fen, "FEN")}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
                >
                  Copy FEN
                </button>
              </div>
            </div>
          </section>

          {/* Right Column: Tabbed Context Panel */}
          <section
            aria-label="Workbench panel"
            className="rounded-2xl border border-slate-200/90 bg-white shadow-sm lg:col-span-5"
          >
            {/* Panel Switcher Tabs */}
            <div
              role="tablist"
              aria-label="Workbench tabs"
              className="grid grid-cols-4 gap-1 border-b border-slate-200 bg-slate-50/80 p-1.5 rounded-t-2xl"
            >
              {(
                [
                  { id: "moves", label: "Moves" },
                  { id: "import", label: "Import" },
                  {
                    id: "saved",
                    label:
                      savedGames.length > 0
                        ? `Saved (${savedGames.length})`
                        : "Saved",
                  },
                  { id: "profile", label: "Profile" },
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

            <div className="p-4 sm:p-5">
              {/* TAB 1: MOVES & NOTATION */}
              {activePanel === "moves" && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-bold text-slate-900">
                        {meta.title}
                      </h2>
                      <p className="truncate text-xs text-slate-500">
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
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Copy PGN
                      </button>
                      <button
                        id="save-workbench-game-btn"
                        type="button"
                        onClick={saveCurrentGameToWorkbench}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Save
                      </button>
                    </div>
                  </div>

                  {moveRows.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center">
                      <p className="text-sm font-medium text-slate-700">
                        No moves played yet
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Drag or click a piece on the board, or load a PGN / sample game from the{" "}
                        <button
                          type="button"
                          onClick={() => setActivePanel("import")}
                          className="font-semibold text-emerald-700 underline underline-offset-2"
                        >
                          Import
                        </button>{" "}
                        tab.
                      </p>
                    </div>
                  ) : (
                    <div className="max-h-[340px] overflow-y-auto rounded-xl border border-slate-200">
                      <table className="w-full border-collapse text-left text-xs">
                        <tbody className="divide-y divide-slate-100">
                          {moveRows.map((row) => (
                            <tr key={row.moveNumber} className="hover:bg-slate-50/80">
                              <td className="w-11 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-400">
                                {row.moveNumber}.
                              </td>
                              <td className="w-1/2 px-1.5 py-1">
                                {row.white && (
                                  <button
                                    ref={
                                      currentPly === row.white.ply
                                        ? activeMoveBtnRef
                                        : null
                                    }
                                    type="button"
                                    onClick={() => setCurrentPly(row.white!.ply)}
                                    className={`w-full rounded-md px-2 py-1 text-left font-mono font-medium transition-colors ${
                                      currentPly === row.white.ply
                                        ? "bg-emerald-600 text-white"
                                        : "text-slate-800 hover:bg-slate-100"
                                    }`}
                                  >
                                    {row.white.san}
                                  </button>
                                )}
                              </td>
                              <td className="w-1/2 px-1.5 py-1">
                                {row.black && (
                                  <button
                                    ref={
                                      currentPly === row.black.ply
                                        ? activeMoveBtnRef
                                        : null
                                    }
                                    type="button"
                                    onClick={() => setCurrentPly(row.black!.ply)}
                                    className={`w-full rounded-md px-2 py-1 text-left font-mono font-medium transition-colors ${
                                      currentPly === row.black.ply
                                        ? "bg-emerald-600 text-white"
                                        : "text-slate-800 hover:bg-slate-100"
                                    }`}
                                  >
                                    {row.black.san}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Current FEN Bar */}
                  <div className="space-y-1">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Current FEN
                    </span>
                    <code className="block overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                      {currentSnap.fen}
                    </code>
                  </div>

                  <p className="text-[11px] text-slate-400">
                    Tip: use <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono">←</kbd>{" "}
                    <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono">→</kbd> to step moves,{" "}
                    <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono">F</kbd> to flip, and right-drag on the board to draw coaching arrows.
                  </p>
                </div>
              )}

              {/* TAB 2: QUICK PGN / FEN LOADER */}
              {activePanel === "import" && (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Load PGN or FEN
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Paste a full PGN game (Lichess, Chess.com, or study chapter) or a single-line FEN position.
                    </p>
                  </div>

                  <textarea
                    id="pgn-fen-input"
                    rows={7}
                    value={importInput}
                    onChange={(e) => setImportInput(e.target.value)}
                    placeholder={`[White "You"]\n[Black "Opponent"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ...`}
                    className="w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                  />

                  {importNotice && (
                    <div
                      role="alert"
                      className={`rounded-xl border px-3 py-2.5 text-xs ${
                        importNotice.kind === "error"
                          ? "border-rose-200 bg-rose-50 text-rose-900"
                          : "border-emerald-200 bg-emerald-50 text-emerald-900"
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
                      {importBusy ? "Validating…" : "Load onto Board"}
                    </button>
                    {importInput && (
                      <button
                        type="button"
                        onClick={() => {
                          setImportInput("");
                          setImportNotice(null);
                        }}
                        className="rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {/* Classic Sample Games for 1-Click Replay */}
                  <div className="space-y-2 border-t border-slate-100 pt-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Sample games to test replay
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
                        className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-left transition-colors hover:border-emerald-500 hover:bg-emerald-50/40"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-800">
                            {sample.title}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {sample.subtitle}
                          </p>
                        </div>
                        <span className="ml-2 shrink-0 text-xs font-semibold text-emerald-700">
                          Load →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB 3: SAVED WORKBENCH GAMES */}
              {activePanel === "saved" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Saved Workbench Games
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Games saved from the board for quick local replay.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={saveCurrentGameToWorkbench}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      + Save current
                    </button>
                  </div>

                  {savedGames.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center">
                      <p className="text-sm font-medium text-slate-700">
                        No saved games yet
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Play or import a PGN on the board and click <strong>Save</strong> to keep it here.
                      </p>
                    </div>
                  ) : (
                    <ul className="max-h-[380px] space-y-2 overflow-y-auto">
                      {savedGames.map((g) => (
                        <li
                          key={g.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 hover:border-slate-300"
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
                              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteSavedGame(g.id)}
                              aria-label={`Delete ${g.title}`}
                              className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              Delete
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* TAB 4: COACH & PROFILE HANDLES */}
              {activePanel === "profile" && (
                <form onSubmit={saveProfileSettings} className="space-y-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Coach &amp; Lichess Handles
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Used when importing your own Lichess games/studies and your coach&apos;s Lichess studies.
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
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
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
                      placeholder="e.g. DrNykterstein"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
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
                      placeholder="Single coach handle for study imports"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                    />
                  </div>

                  {profileNotice && (
                    <div
                      role="alert"
                      className={`rounded-xl border px-3 py-2 text-xs ${
                        profileNotice.kind === "error"
                          ? "border-rose-200 bg-rose-50 text-rose-900"
                          : "border-emerald-200 bg-emerald-50 text-emerald-900"
                      }`}
                    >
                      {profileNotice.text}
                    </div>
                  )}

                  {profilesTableReady === false && (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                      Handles are currently saved to your Supabase Auth profile. Run{" "}
                      <code className="font-mono">supabase/migrations/*.sql</code> in your Supabase SQL Editor when ready to enable the <code className="font-mono">profiles</code> table.
                    </p>
                  )}

                  <button
                    id="save-profile-btn"
                    type="submit"
                    disabled={profileSaving}
                    className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {profileSaving ? "Saving…" : "Save handles"}
                  </button>
                </form>
              )}
            </div>
          </section>
        </div>

        {/* Non-intrusive Toast Feedback */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-20 right-4 z-40 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg lg:bottom-6 lg:right-6"
          >
            {toast}
          </div>
        )}
      </main>
    </AppShell>
  );
}
