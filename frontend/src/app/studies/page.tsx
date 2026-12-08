"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import {
  ChessgroundBoard,
  type BoardTheme,
} from "@/components/board/ChessgroundBoard";
import {
  AppShell,
  type BackendConnectionState,
} from "@/components/shell/AppShell";
import {
  getMaterialDiff,
  isPromotionMove,
  loadSavedWorkbenchGames,
  toDests,
} from "@/lib/chess/workbench";
import {
  buildLineFromNode,
  chapterProgressKey,
  formatMovePrefix,
  loadDrillStatsMap,
  loadStoredStudies,
  persistDrillStatsMap,
  persistStoredStudies,
  toChessgroundShapes,
  type ChapterDrillStats,
  type ImportedStudyData,
  type LichessStudySummary,
  type LichessUserStudiesResponse,
  type StoredStudy,
  type StudyChapterData,
  type StudyNode,
} from "@/lib/chess/studies";

type ImportTab = "user" | "url" | "pgn";
type TrainerMode = "learn" | "drill";
type DrillSides = "both" | "white" | "black";

const PROMOTION_CHOICES: { piece: "q" | "r" | "b" | "n"; label: string }[] = [
  { piece: "q", label: "Queen" },
  { piece: "r", label: "Rook" },
  { piece: "b", label: "Bishop" },
  { piece: "n", label: "Knight" },
];

export default function StudiesPage() {
  const router = useRouter();

  // Shell & Account State
  const [backendState, setBackendState] = useState<BackendConnectionState>({
    kind: "loading",
  });
  const [displayName, setDisplayName] = useState("");
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [ownHandle, setOwnHandle] = useState("NagunV");
  const [coachHandle, setCoachHandle] = useState("");
  const [savedWorkbenchCount, setSavedWorkbenchCount] = useState(0);

  // Stored Studies & Selection
  const [studies, setStudies] = useState<StoredStudy[]>([]);
  const [selectedStudyId, setSelectedStudyId] = useState<string | null>(null);
  const [selectedChapterIdx, setSelectedChapterIdx] = useState(0);
  const [activeNodeId, setActiveNodeId] = useState("root");

  // Importer State
  const [importerOpen, setImporterOpen] = useState(true);
  const [importTab, setImportTab] = useState<ImportTab>("user");
  const [queryUsername, setQueryUsername] = useState("NagunV");
  const [relation, setRelation] = useState<"own" | "coach">("own");
  const [lichessToken, setLichessToken] = useState("");
  const [showTokenField, setShowTokenField] = useState(false);
  const [listedUser, setListedUser] = useState<string | null>(null);
  const [listedStudies, setListedStudies] = useState<LichessStudySummary[]>([]);
  const [listingBusy, setListingBusy] = useState(false);
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [pgnInput, setPgnInput] = useState("");
  const [pgnNameInput, setPgnNameInput] = useState("");
  const [importNotice, setImportNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Board & Trainer State
  const [mode, setMode] = useState<TrainerMode>("learn");
  const [drillSides, setDrillSides] = useState<DrillSides>("both");
  const [drillLineIds, setDrillLineIds] = useState<string[]>(["root"]);
  const [drillStep, setDrillStep] = useState(0); // index in drillLineIds (current board position)
  const [drillCorrectFirstTry, setDrillCorrectFirstTry] = useState(0);
  const [drillStepHadMiss, setDrillStepHadMiss] = useState(false);
  const [drillFeedback, setDrillFeedback] = useState<{
    kind: "neutral" | "ok" | "miss" | "done";
    text: string;
  } | null>(null);
  const [hintSquare, setHintSquare] = useState<Key | null>(null);
  const [syncToken, setSyncToken] = useState(0);
  const [clearShapesToken, setClearShapesToken] = useState(0);
  const [orientation, setOrientation] = useState<Color>("white");
  const [boardTheme, setBoardTheme] = useState<BoardTheme>("green");
  const [pendingPromotion, setPendingPromotion] = useState<{
    orig: Key;
    dest: Key;
  } | null>(null);
  const [drillStatsMap, setDrillStatsMap] = useState<
    Record<string, ChapterDrillStats>
  >({});
  const [toast, setToast] = useState<string | null>(null);

  const activeMoveRef = useRef<HTMLButtonElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2500);
  }, []);

  // Initialize user, backend status, stored studies, and pre-fill Lichess username.
  useEffect(() => {
    let active = true;

    async function init() {
      const localStudies = loadStoredStudies();
      const localStats = loadDrillStatsMap();
      const workbenchGames = loadSavedWorkbenchGames();

      if (active) {
        setStudies(localStudies);
        setDrillStatsMap(localStats);
        setSavedWorkbenchCount(workbenchGames.length);
        if (localStudies.length > 0) {
          setSelectedStudyId(localStudies[0].local_id);
          setSelectedChapterIdx(0);
          setActiveNodeId("root");
          setOrientation(
            localStudies[0].chapters[0]?.orientation === "black"
              ? "black"
              : "white",
          );
          setImporterOpen(false);
        }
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
      const md = user.user_metadata ?? {};
      const name =
        (typeof md.display_name === "string" && md.display_name.trim()) ||
        (user.email ? user.email.split("@")[0] : "Player");
      const lichess =
        (typeof md.lichess_username === "string" &&
          md.lichess_username.trim()) ||
        "NagunV";
      const coach =
        typeof md.coach_lichess_username === "string"
          ? md.coach_lichess_username.trim()
          : "";

      setDisplayName(name);
      setOwnHandle(lichess);
      setQueryUsername(lichess);
      setCoachHandle(coach);
    }

    void init();
    return () => {
      active = false;
    };
  }, []);

  const currentStudy = useMemo(
    () => studies.find((s) => s.local_id === selectedStudyId) ?? null,
    [studies, selectedStudyId],
  );

  const currentChapter: StudyChapterData | null = useMemo(() => {
    if (!currentStudy) return null;
    return (
      currentStudy.chapters[selectedChapterIdx] ??
      currentStudy.chapters[0] ??
      null
    );
  }, [currentStudy, selectedChapterIdx]);

  const currentNode: StudyNode | null = useMemo(() => {
    if (!currentChapter) return null;
    return (
      currentChapter.nodes[activeNodeId] ??
      currentChapter.nodes[currentChapter.root_id] ??
      null
    );
  }, [currentChapter, activeNodeId]);

  // Start or reset Drill Mode on a target line of node IDs (starting from root or a variation root).
  const startDrillLine = useCallback(
    (chapter: StudyChapterData, lineIds: string[], sides: DrillSides) => {
      setMode("drill");
      setDrillSides(sides);
      setDrillLineIds(lineIds);
      setHintSquare(null);
      setDrillCorrectFirstTry(0);
      setDrillStepHadMiss(false);

      if (lineIds.length <= 1) {
        setDrillStep(0);
        setActiveNodeId(lineIds[0] ?? "root");
        setDrillFeedback({
          kind: "done",
          text: "This chapter has no moves to drill yet.",
        });
        return;
      }

      // If drilling single color and opponent moves first, auto-advance ply 1.
      const firstMoveNode = chapter.nodes[lineIds[1]];
      const rootTurn = (chapter.nodes[lineIds[0]]?.fen.split(" ")[1] ?? "w") === "w" ? "white" : "black";
      const autoAdvanceFirst =
        sides !== "both" && sides !== rootTurn && Boolean(firstMoveNode);

      if (autoAdvanceFirst) {
        setDrillStep(1);
        setActiveNodeId(lineIds[1]);
        setDrillFeedback({
          kind: "neutral",
          text: `Opponent played ${firstMoveNode.san}. Play ${sides}'s reply.`,
        });
      } else {
        setDrillStep(0);
        setActiveNodeId(lineIds[0]);
        setDrillFeedback({
          kind: "neutral",
          text:
            sides === "both"
              ? "Drill active (Both sides): play each move of the study line on the board."
              : `Drill active (${sides}): play ${sides}'s moves on the board.`,
        });
      }
    },
    [],
  );

  const selectStudyAndChapter = useCallback(
    (study: StoredStudy, chapterIdx: number) => {
      const ch = study.chapters[chapterIdx] ?? study.chapters[0];
      setSelectedStudyId(study.local_id);
      setSelectedChapterIdx(chapterIdx);
      setMode("learn");
      setActiveNodeId("root");
      setHintSquare(null);
      setDrillFeedback(null);
      setPendingPromotion(null);
      setClearShapesToken((t) => t + 1);
      if (ch) {
        setOrientation(ch.orientation === "black" ? "black" : "white");
      }
    },
    [],
  );

  // Sync imported study to localStorage + best-effort Supabase upsert if tables exist.
  const saveImportedStudy = useCallback(
    async (imported: ImportedStudyData) => {
      const existingIdx = studies.findIndex(
        (s) =>
          imported.lichess_study_id &&
          s.lichess_study_id === imported.lichess_study_id,
      );
      const localId =
        existingIdx >= 0
          ? studies[existingIdx].local_id
          : imported.lichess_study_id || `pgn-${Date.now()}`;

      const stored: StoredStudy = {
        ...imported,
        local_id: localId,
        imported_at: new Date().toISOString(),
      };

      const nextList =
        existingIdx >= 0
          ? studies.map((s, idx) => (idx === existingIdx ? stored : s))
          : [stored, ...studies];

      setStudies(nextList);
      persistStoredStudies(nextList);
      selectStudyAndChapter(stored, 0);
      setImporterOpen(false);

      // Best-effort sync to Supabase `studies` & `study_chapters` if migration is applied.
      if (userId && imported.lichess_study_id) {
        const supabase = createClient();
        const { data: studyRow, error: studyErr } = await supabase
          .from("studies")
          .upsert(
            {
              owner_id: userId,
              source: imported.source,
              lichess_study_id: imported.lichess_study_id,
              name: imported.name,
              author_username: imported.author_username ?? null,
              relation: imported.relation,
              source_url: imported.source_url ?? null,
              last_synced_at: new Date().toISOString(),
            },
            { onConflict: "owner_id,lichess_study_id" },
          )
          .select("id")
          .maybeSingle();

        if (!studyErr && studyRow?.id) {
          await supabase
            .from("study_chapters")
            .delete()
            .eq("study_id", studyRow.id);
          await supabase.from("study_chapters").insert(
            imported.chapters.map((ch) => ({
              study_id: studyRow.id,
              owner_id: userId,
              lichess_chapter_id: ch.lichess_chapter_id ?? null,
              position: ch.index,
              name: ch.name,
              orientation: ch.orientation,
              initial_fen: ch.initial_fen,
              eco: ch.eco ?? null,
              opening: ch.opening ?? null,
              pgn: ch.pgn,
              tree_json: ch.nodes,
            })),
          );
        }
      }
    },
    [selectStudyAndChapter, studies, userId],
  );

  async function handleListUserStudies(targetUser?: string) {
    const uname = (targetUser ?? queryUsername).trim();
    if (!uname) {
      setImportNotice({
        kind: "error",
        text: "Enter a Lichess username (for example NagunV).",
      });
      return;
    }
    setImportNotice(null);
    setListingBusy(true);
    try {
      const headers: Record<string, string> = {};
      if (lichessToken.trim()) {
        headers["X-Lichess-Token"] = lichessToken.trim();
      }
      const res = await apiFetch<LichessUserStudiesResponse>(
        `/studies/lichess/user/${encodeURIComponent(uname)}`,
        { headers },
      );
      setListingBusy(false);
      setListedUser(res.username);
      setListedStudies(res.studies);
      if (res.studies.length === 0) {
        setImportNotice({
          kind: "error",
          text: `No public studies found for @${res.username}. If the studies are private/unlisted, add a Lichess study:read token below or paste the study URL.`,
        });
      }
    } catch (err) {
      setListingBusy(false);
      setImportNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not list studies.",
      });
    }
  }

  async function handleFetchLichessStudy(
    studyIdOrUrl: string,
    overrideRelation?: "own" | "coach",
  ) {
    const clean = studyIdOrUrl.trim();
    if (!clean) {
      setImportNotice({
        kind: "error",
        text: "Enter a Lichess Study URL or 8-character Study ID.",
      });
      return;
    }
    setImportNotice(null);
    setFetchingId(clean);
    try {
      const imported = await apiFetch<ImportedStudyData>(
        "/studies/lichess/fetch",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            study_id_or_url: clean,
            relation: overrideRelation ?? relation,
            lichess_token: lichessToken.trim() || null,
          }),
        },
      );
      setFetchingId(null);
      await saveImportedStudy(imported);
      showToast(
        `Imported "${imported.name}" (${imported.chapters.length} chapter${
          imported.chapters.length === 1 ? "" : "s"
        })`,
      );
    } catch (err) {
      setFetchingId(null);
      setImportNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not import study.",
      });
    }
  }

  async function handleImportManualPgn() {
    if (!pgnInput.trim()) {
      setImportNotice({
        kind: "error",
        text: "Paste a study PGN first.",
      });
      return;
    }
    setImportNotice(null);
    setFetchingId("manual-pgn");
    try {
      const imported = await apiFetch<ImportedStudyData>("/studies/parse-pgn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pgn: pgnInput,
          name: pgnNameInput.trim() || null,
          relation,
        }),
      });
      setFetchingId(null);
      setPgnInput("");
      setPgnNameInput("");
      await saveImportedStudy(imported);
      showToast(`Imported "${imported.name}"`);
    } catch (err) {
      setFetchingId(null);
      setImportNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not parse PGN.",
      });
    }
  }

  function deleteStudy(localId: string) {
    const next = studies.filter((s) => s.local_id !== localId);
    setStudies(next);
    persistStoredStudies(next);
    if (selectedStudyId === localId) {
      if (next.length > 0) {
        selectStudyAndChapter(next[0], 0);
      } else {
        setSelectedStudyId(null);
        setImporterOpen(true);
      }
    }
    showToast("Removed study");
  }

  // Record completed drill stats locally (and best-effort to Supabase).
  const recordDrillCompletion = useCallback(
    (accuracy: number) => {
      if (!currentStudy || !currentChapter) return;
      const key = chapterProgressKey(currentStudy.local_id, currentChapter.index);
      const prev = drillStatsMap[key];
      const nextStats: ChapterDrillStats = {
        attempts: (prev?.attempts ?? 0) + 1,
        completed: (prev?.completed ?? 0) + 1,
        streak: accuracy >= 80 ? (prev?.streak ?? 0) + 1 : 0,
        bestAccuracy: Math.max(prev?.bestAccuracy ?? 0, accuracy),
        lastDrilledAt: new Date().toISOString(),
      };
      const nextMap = { ...drillStatsMap, [key]: nextStats };
      setDrillStatsMap(nextMap);
      persistDrillStatsMap(nextMap);

      if (userId) {
        void createClient()
          .from("study_line_progress")
          .upsert({
            user_id: userId,
            chapter_key: key,
            attempts: nextStats.attempts,
            completed: nextStats.completed,
            streak: nextStats.streak,
            best_accuracy: nextStats.bestAccuracy,
            last_drilled_at: nextStats.lastDrilledAt,
          });
      }
    },
    [currentChapter, currentStudy, drillStatsMap, userId],
  );

  // Scroll active move into view in Learn Mode.
  useEffect(() => {
    if (mode === "learn") {
      activeMoveRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [activeNodeId, mode]);

  // Keyboard arrow stepping in Learn Mode.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!currentChapter || !currentNode) return;

      if (e.key === "f" || e.key === "F") {
        if (!e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          setOrientation((o) => (o === "white" ? "black" : "white"));
        }
        return;
      }

      if (mode !== "learn") return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (currentNode.parent_id) setActiveNodeId(currentNode.parent_id);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (currentNode.children[0]) setActiveNodeId(currentNode.children[0]);
      } else if (e.key === "Home") {
        e.preventDefault();
        setActiveNodeId(currentChapter.root_id);
      } else if (e.key === "End") {
        e.preventDefault();
        const line = buildLineFromNode(currentChapter.nodes, activeNodeId);
        setActiveNodeId(line[line.length - 1] ?? activeNodeId);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeNodeId, currentChapter, currentNode, mode]);

  const activeFen = currentNode?.fen ?? DEFAULT_POSITION;

  const boardDerived = useMemo(() => {
    const chess = new Chess(activeFen);
    const turnColor: Color = chess.turn() === "w" ? "white" : "black";
    const inCheck = chess.inCheck();
    const dests = toDests(chess);
    const materialDiff = getMaterialDiff(activeFen);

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

    return { turnColor, inCheck, dests, materialDiff, statusText };
  }, [activeFen]);

  // Execute a user move on the board in either Learn or Drill mode.
  const applyStudyBoardMove = useCallback(
    (orig: Key, dest: Key, promotion?: "q" | "r" | "b" | "n") => {
      if (!currentChapter || !currentNode) return;
      const chess = new Chess(currentNode.fen);
      let played;
      try {
        played = chess.move({ from: orig, to: dest, promotion });
      } catch {
        played = null;
      }
      setPendingPromotion(null);

      if (!played) {
        setSyncToken((t) => t + 1);
        return;
      }

      const playedUci = `${played.from}${played.to}${played.promotion ?? ""}`;

      if (mode === "learn") {
        // In Learn Mode, if the move matches an existing child in the study tree, step into it!
        const matchingChildId = currentNode.children.find(
          (cid) => currentChapter.nodes[cid]?.uci === playedUci,
        );
        if (matchingChildId) {
          setActiveNodeId(matchingChildId);
        } else {
          setSyncToken((t) => t + 1);
          showToast(`${played.san} is not in this chapter tree`);
        }
        return;
      }

      // DRILL MODE
      const expectedNextId = drillLineIds[drillStep + 1];
      if (!expectedNextId) {
        setSyncToken((t) => t + 1);
        return;
      }
      const expectedNode = currentChapter.nodes[expectedNextId];

      // Also check if played move matches an alternate variation child at this node.
      const altChildId = currentNode.children.find(
        (cid) => currentChapter.nodes[cid]?.uci === playedUci,
      );

      if (expectedNode && expectedNode.uci === playedUci) {
        // Correct move on the active drill line!
        const nextCorrectCount = drillStepHadMiss
          ? drillCorrectFirstTry
          : drillCorrectFirstTry + 1;
        setDrillCorrectFirstTry(nextCorrectCount);
        setDrillStepHadMiss(false);
        setHintSquare(null);

        let nextStep = drillStep + 1;
        let landedNode = expectedNode;

        // If drilling single side only, auto-play opponent's next move if one exists.
        if (drillSides !== "both" && drillLineIds[nextStep + 1]) {
          const oppNode = currentChapter.nodes[drillLineIds[nextStep + 1]];
          if (oppNode) {
            nextStep += 1;
            landedNode = oppNode;
          }
        }

        setDrillStep(nextStep);
        setActiveNodeId(landedNode.id);

        const isLineEnd = nextStep >= drillLineIds.length - 1;
        if (isLineEnd) {
          const totalUserMoves =
            drillSides === "both"
              ? drillLineIds.length - 1
              : Math.max(1, Math.ceil((drillLineIds.length - 1) / 2));
          const accuracy = Math.min(
            100,
            Math.round((nextCorrectCount / Math.max(1, totalUserMoves)) * 100),
          );
          recordDrillCompletion(accuracy);
          setDrillFeedback({
            kind: "done",
            text: `Line complete! First-try accuracy: ${accuracy}% (${nextCorrectCount}/${totalUserMoves}).`,
          });
        } else {
          setDrillFeedback({
            kind: "ok",
            text: expectedNode.comment
              ? `Correct (${expectedNode.san}) — ${expectedNode.comment}`
              : `Correct (${expectedNode.san})! Keep going.`,
          });
        }
      } else if (altChildId) {
        // Played a variation from the study instead of the primary line being drilled.
        const altNode = currentChapter.nodes[altChildId];
        setSyncToken((t) => t + 1);
        setDrillFeedback({
          kind: "miss",
          text: `${altNode?.san ?? played.san} is a side variation in this study — play the target line move or click Hint.`,
        });
      } else {
        // Wrong move — snap piece back and record miss on this step.
        setDrillStepHadMiss(true);
        setSyncToken((t) => t + 1);
        setDrillFeedback({
          kind: "miss",
          text: `${played.san} is off-book for this chapter. Try again or use Hint.`,
        });
      }
    },
    [
      currentChapter,
      currentNode,
      drillCorrectFirstTry,
      drillLineIds,
      drillSides,
      drillStep,
      drillStepHadMiss,
      mode,
      recordDrillCompletion,
      showToast,
    ],
  );

  const handleBoardMove = useCallback(
    (orig: Key, dest: Key) => {
      if (!currentNode) return;
      const chess = new Chess(currentNode.fen);
      if (isPromotionMove(chess, orig, dest)) {
        setPendingPromotion({ orig, dest });
        return;
      }
      applyStudyBoardMove(orig, dest);
    },
    [applyStudyBoardMove, currentNode],
  );

  function giveDrillHint() {
    if (!currentChapter || mode !== "drill") return;
    const expectedId = drillLineIds[drillStep + 1];
    const expected = expectedId ? currentChapter.nodes[expectedId] : undefined;
    if (!expected?.uci) return;
    const fromSq = expected.uci.slice(0, 2) as Key;
    setHintSquare(fromSq);
    setDrillStepHadMiss(true);
    setDrillFeedback({
      kind: "neutral",
      text: `Hint: move the piece highlighted on ${fromSq}.`,
    });
  }

  function revealDrillMove() {
    if (!currentChapter || mode !== "drill") return;
    const expectedId = drillLineIds[drillStep + 1];
    const expected = expectedId ? currentChapter.nodes[expectedId] : undefined;
    if (!expected) return;
    setHintSquare(null);
    setDrillStepHadMiss(false);

    let nextStep = drillStep + 1;
    let landed = expected;
    if (drillSides !== "both" && drillLineIds[nextStep + 1]) {
      const opp = currentChapter.nodes[drillLineIds[nextStep + 1]];
      if (opp) {
        nextStep += 1;
        landed = opp;
      }
    }
    setDrillStep(nextStep);
    setActiveNodeId(landed.id);

    if (nextStep >= drillLineIds.length - 1) {
      setDrillFeedback({
        kind: "done",
        text: `Revealed ${expected.san}. Line finished — click Restart Drill to test from memory.`,
      });
    } else {
      setDrillFeedback({
        kind: "neutral",
        text: `Revealed ${expected.san}${
          expected.comment ? ` — ${expected.comment}` : "."
        }`,
      });
    }
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  // Mainline node IDs for the current chapter
  const mainlineIds = useMemo(() => {
    if (!currentChapter) return ["root"];
    return buildLineFromNode(currentChapter.nodes, currentChapter.root_id);
  }, [currentChapter]);

  // Auto-drawn shapes on the Chessground board (study [%cal]/[%csl] shapes + optional blue drill hint)
  const autoShapes: DrawShape[] = useMemo(() => {
    const shapes: DrawShape[] = currentNode
      ? toChessgroundShapes(currentNode.shapes)
      : [];
    if (mode === "drill" && hintSquare) {
      shapes.push({ orig: hintSquare, brush: "blue" });
    }
    return shapes;
  }, [currentNode, hintSquare, mode]);

  const lastMove: [Key, Key] | undefined = useMemo(() => {
    if (!currentNode?.uci || currentNode.uci.length < 4) return undefined;
    return [
      currentNode.uci.slice(0, 2) as Key,
      currentNode.uci.slice(2, 4) as Key,
    ];
  }, [currentNode]);

  const currentChapterStats = useMemo(() => {
    if (!currentStudy || !currentChapter) return null;
    return (
      drillStatsMap[
        chapterProgressKey(currentStudy.local_id, currentChapter.index)
      ] ?? null
    );
  }, [currentChapter, currentStudy, drillStatsMap]);

  return (
    <AppShell
      displayName={displayName}
      email={userEmail}
      backendState={backendState}
      currentSection="studies"
      savedCount={savedWorkbenchCount}
      studiesCount={studies.length}
      onSignOut={signOut}
    >
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        {/* Header */}
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Lichess Studies &amp; Drill
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Import studies from{" "}
              <span className="font-semibold text-slate-700">
                @{ownHandle || "NagunV"}
              </span>{" "}
              or your coach, step through annotations &amp; variations, and drill lines playing both sides.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="toggle-importer-btn"
              type="button"
              onClick={() => setImporterOpen((o) => !o)}
              className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
            >
              {importerOpen ? "Hide Importer" : "+ Import Lichess Study"}
            </button>
            {currentChapter && (
              <button
                id="flip-study-board-btn"
                type="button"
                onClick={() =>
                  setOrientation((o) => (o === "white" ? "black" : "white"))
                }
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100"
              >
                Flip board
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Lichess & PGN Study Importer */}
        {importerOpen && (
          <section
            aria-label="Import Lichess study"
            className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Study import source"
                className="inline-flex rounded-xl bg-slate-100 p-1"
              >
                {(
                  [
                    { id: "user", label: "By Lichess Username" },
                    { id: "url", label: "By Study URL / ID" },
                    { id: "pgn", label: "Paste Study PGN" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    id={`import-mode-${t.id}`}
                    role="tab"
                    type="button"
                    aria-selected={importTab === t.id}
                    onClick={() => {
                      setImportTab(t.id);
                      setImportNotice(null);
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                      importTab === t.id
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Source Relation Toggle: Own vs Coach */}
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-slate-500">Tag as:</span>
                <button
                  type="button"
                  onClick={() => setRelation("own")}
                  className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                    relation === "own"
                      ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/30"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  My Study
                </button>
                <button
                  type="button"
                  onClick={() => setRelation("coach")}
                  className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                    relation === "coach"
                      ? "bg-amber-50 text-amber-900 ring-1 ring-amber-600/30"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  Coach&apos;s Study
                </button>
              </div>
            </div>

            {/* MODE 1: BY LICHESS USERNAME */}
            {importTab === "user" && (
              <div className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="lichess-username-input"
                    type="text"
                    value={queryUsername}
                    onChange={(e) => setQueryUsername(e.target.value)}
                    placeholder="Lichess username (e.g. NagunV)"
                    className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                  />
                  <button
                    id="fetch-user-studies-btn"
                    type="button"
                    disabled={listingBusy}
                    onClick={() => handleListUserStudies()}
                    className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
                  >
                    {listingBusy ? "Fetching from Lichess…" : "List Studies"}
                  </button>
                </div>

                {/* Quick Handle Chips */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-400">Quick select:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setQueryUsername("NagunV");
                      setRelation("own");
                      void handleListUserStudies("NagunV");
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-emerald-500 hover:text-emerald-800"
                  >
                    @NagunV
                  </button>
                  {ownHandle && ownHandle.toLowerCase() !== "nagunv" && (
                    <button
                      type="button"
                      onClick={() => {
                        setQueryUsername(ownHandle);
                        setRelation("own");
                        void handleListUserStudies(ownHandle);
                      }}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-emerald-500 hover:text-emerald-800"
                    >
                      @{ownHandle} (You)
                    </button>
                  )}
                  {coachHandle && (
                    <button
                      type="button"
                      onClick={() => {
                        setQueryUsername(coachHandle);
                        setRelation("coach");
                        void handleListUserStudies(coachHandle);
                      }}
                      className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1 font-medium text-amber-900 hover:border-amber-500"
                    >
                      @{coachHandle} (Coach)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowTokenField((s) => !s)}
                    className="ml-auto text-xs font-medium text-emerald-700 underline underline-offset-2"
                  >
                    {showTokenField
                      ? "Hide private study token"
                      : "Have private/invite-only studies?"}
                  </button>
                </div>

                {listedStudies.length > 0 && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-700">
                      Studies found for @{listedUser} ({listedStudies.length})
                    </p>
                    <ul className="grid gap-2 sm:grid-cols-2">
                      {listedStudies.map((st) => {
                        const already = studies.some(
                          (s) => s.lichess_study_id === st.id,
                        );
                        const busy = fetchingId === st.id;
                        return (
                          <li
                            key={st.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {st.name}
                              </p>
                              <p className="font-mono text-[11px] text-slate-400">
                                lichess.org/study/{st.id}
                              </p>
                            </div>
                            <button
                              id={`import-study-${st.id}`}
                              type="button"
                              disabled={busy}
                              onClick={() => handleFetchLichessStudy(st.id)}
                              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                                already
                                  ? "border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                  : "bg-emerald-600 text-white hover:bg-emerald-700"
                              } disabled:opacity-60`}
                            >
                              {busy
                                ? "Importing…"
                                : already
                                  ? "Re-sync"
                                  : "Import"}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* MODE 2: BY STUDY URL OR ID */}
            {importTab === "url" && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="lichess-study-url-input"
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://lichess.org/study/JTzqfI9V or JTzqfI9V"
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-4 focus:ring-emerald-600/10"
                />
                <button
                  id="import-study-url-btn"
                  type="button"
                  disabled={Boolean(fetchingId)}
                  onClick={() => handleFetchLichessStudy(urlInput)}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {fetchingId ? "Importing…" : "Import Study"}
                </button>
              </div>
            )}

            {/* MODE 3: PASTE PGN */}
            {importTab === "pgn" && (
              <div className="space-y-2.5">
                <input
                  id="manual-study-name"
                  type="text"
                  value={pgnNameInput}
                  onChange={(e) => setPgnNameInput(e.target.value)}
                  placeholder="Study title (optional — auto-detected from PGN StudyName tag)"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <textarea
                  id="manual-study-pgn"
                  rows={5}
                  value={pgnInput}
                  onChange={(e) => setPgnInput(e.target.value)}
                  placeholder="Paste multi-chapter Lichess study PGN with comments and variations..."
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <button
                  id="import-manual-pgn-btn"
                  type="button"
                  disabled={fetchingId === "manual-pgn"}
                  onClick={handleImportManualPgn}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {fetchingId === "manual-pgn"
                    ? "Parsing chapters…"
                    : "Import PGN Chapters"}
                </button>
              </div>
            )}

            {/* Optional Lichess Personal Token for Private / Invite-Only Studies */}
            {showTokenField && importTab !== "pgn" && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label
                  htmlFor="lichess-token-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Optional Lichess Personal Token (for private or coach invite-only studies)
                </label>
                <p className="mb-2 text-[11px] text-slate-500">
                  Create a read-only token with <code className="font-mono">study:read</code> at{" "}
                  <a
                    href="https://lichess.org/account/oauth/token/create?scopes[]=study:read&description=Chess+Coach+Portal"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-emerald-700 underline"
                  >
                    lichess.org/account/oauth/token/create
                  </a>
                  . Kept in memory for this session only.
                </p>
                <input
                  id="lichess-token-input"
                  type="password"
                  value={lichessToken}
                  onChange={(e) => setLichessToken(e.target.value)}
                  placeholder="lip_..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                />
              </div>
            )}

            {importNotice && (
              <div
                role="alert"
                className={`mt-3 rounded-xl border px-3 py-2.5 text-xs ${
                  importNotice.kind === "error"
                    ? "border-rose-200 bg-rose-50 text-rose-900"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
                }`}
              >
                {importNotice.text}
              </div>
            )}
          </section>
        )}

        {/* Empty State before first import */}
        {!currentStudy || !currentChapter ? (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
            <h2 className="text-base font-bold text-slate-900">
              No studies imported yet
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
              Click <strong>List Studies</strong> above for{" "}
              <span className="font-mono font-semibold text-slate-700">
                @{queryUsername || "NagunV"}
              </span>{" "}
              (such as <em>PracticeGames</em> or <em>Class Games</em>) to import chapters and start drilling lines.
            </p>
            <button
              type="button"
              onClick={() => {
                setImporterOpen(true);
                setImportTab("user");
                setQueryUsername("NagunV");
                void handleListUserStudies("NagunV");
              }}
              className="mt-4 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
            >
              Fetch @NagunV&apos;s Lichess Studies
            </button>
          </section>
        ) : (
          <div className="space-y-5">
            {/* Study & Chapter Selector Bar */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="study-select" className="sr-only">
                    Active study
                  </label>
                  <select
                    id="study-select"
                    value={currentStudy.local_id}
                    onChange={(e) => {
                      const found = studies.find(
                        (s) => s.local_id === e.target.value,
                      );
                      if (found) selectStudyAndChapter(found, 0);
                    }}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    {studies.map((st) => (
                      <option key={st.local_id} value={st.local_id}>
                        {st.name} ({st.chapters.length} ch.)
                      </option>
                    ))}
                  </select>

                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      currentStudy.relation === "coach"
                        ? "bg-amber-50 text-amber-900"
                        : "bg-emerald-50 text-emerald-800"
                    }`}
                  >
                    {currentStudy.relation === "coach"
                      ? "Coach Study"
                      : "My Study"}
                  </span>

                  {currentStudy.author_username && (
                    <span className="text-xs text-slate-500">
                      by @{currentStudy.author_username}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs">
                  {currentStudy.lichess_study_id && (
                    <button
                      type="button"
                      disabled={fetchingId === currentStudy.lichess_study_id}
                      onClick={() =>
                        handleFetchLichessStudy(
                          currentStudy.lichess_study_id!,
                          currentStudy.relation === "coach" ? "coach" : "own",
                        )
                      }
                      className="rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {fetchingId === currentStudy.lichess_study_id
                        ? "Syncing…"
                        : "Re-sync Lichess"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => deleteStudy(currentStudy.local_id)}
                    className="rounded-lg px-2.5 py-1 font-medium text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    Remove
                  </button>
                </div>
              </div>

              {/* Chapter Pills */}
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
                {currentStudy.chapters.map((ch, idx) => {
                  const active = idx === selectedChapterIdx;
                  const stats =
                    drillStatsMap[
                      chapterProgressKey(currentStudy.local_id, ch.index)
                    ];
                  return (
                    <button
                      key={`${ch.index}-${ch.name}`}
                      id={`chapter-pill-${idx}`}
                      type="button"
                      onClick={() => selectStudyAndChapter(currentStudy, idx)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-slate-900 text-white"
                          : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <span>
                        {idx + 1}. {ch.name}
                      </span>
                      <span
                        className={`font-mono text-[10px] ${
                          active ? "text-slate-300" : "text-slate-400"
                        }`}
                      >
                        ({ch.mainline_ply_count}p)
                      </span>
                      {stats && (
                        <span className="rounded bg-emerald-500/20 px-1 font-mono text-[10px] text-emerald-400">
                          {stats.bestAccuracy}%
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Two-Column Board + Study Tree / Drill Trainer */}
            <div className="grid items-start gap-6 lg:grid-cols-12">
              {/* Left: Chessground Board + Mode Switcher */}
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 lg:col-span-7">
                {/* Learn vs Drill Mode Bar */}
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label="Study training mode"
                    className="inline-flex rounded-xl bg-slate-100 p-1"
                  >
                    <button
                      id="mode-learn-btn"
                      role="tab"
                      type="button"
                      aria-selected={mode === "learn"}
                      onClick={() => {
                        setMode("learn");
                        setHintSquare(null);
                        setDrillFeedback(null);
                      }}
                      className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all ${
                        mode === "learn"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Learn &amp; Review
                    </button>
                    <button
                      id="mode-drill-btn"
                      role="tab"
                      type="button"
                      aria-selected={mode === "drill"}
                      onClick={() =>
                        startDrillLine(currentChapter, mainlineIds, drillSides)
                      }
                      className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all ${
                        mode === "drill"
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Drill Line
                    </button>
                  </div>

                  {/* Drill Sides Selector (defaults to Both Sides) */}
                  {mode === "drill" ? (
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-slate-400">Play:</span>
                      {(
                        [
                          { id: "both", label: "Both sides" },
                          { id: "white", label: "White" },
                          { id: "black", label: "Black" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          id={`drill-side-${opt.id}`}
                          type="button"
                          onClick={() =>
                            startDrillLine(
                              currentChapter,
                              drillLineIds,
                              opt.id,
                            )
                          }
                          className={`rounded-lg px-2 py-1 font-semibold transition-colors ${
                            drillSides === opt.id
                              ? "bg-slate-900 text-white"
                              : "bg-slate-100 text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBoardTheme("green")}
                        aria-label="Tournament green theme"
                        className={`h-5 w-5 rounded-full border-2 bg-[#739552] ${
                          boardTheme === "green"
                            ? "scale-110 border-slate-900"
                            : "border-transparent opacity-70"
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setBoardTheme("brown")}
                        aria-label="Classic wood theme"
                        className={`h-5 w-5 rounded-full border-2 bg-[#b58863] ${
                          boardTheme === "brown"
                            ? "scale-110 border-slate-900"
                            : "border-transparent opacity-70"
                        }`}
                      />
                    </div>
                  )}
                </div>

                {/* 8x8 Chessground Board */}
                <div className="relative mx-auto w-full max-w-[560px]">
                  <ChessgroundBoard
                    fen={activeFen}
                    orientation={orientation}
                    turnColor={boardDerived.turnColor}
                    dests={boardDerived.dests}
                    lastMove={lastMove}
                    inCheck={boardDerived.inCheck}
                    theme={boardTheme}
                    autoShapes={autoShapes}
                    clearShapesToken={clearShapesToken}
                    syncToken={syncToken}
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
                              type="button"
                              onClick={() =>
                                applyStudyBoardMove(
                                  pendingPromotion.orig,
                                  pendingPromotion.dest,
                                  choice.piece,
                                )
                              }
                              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:bg-emerald-50"
                            >
                              {choice.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPendingPromotion(null);
                            setSyncToken((t) => t + 1);
                          }}
                          className="mt-3 w-full py-1.5 text-xs font-medium text-slate-500"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Status & Transport / Drill Controls */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  {mode === "learn" ? (
                    <>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={!currentNode?.parent_id}
                          onClick={() =>
                            setActiveNodeId(currentChapter.root_id)
                          }
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          |&lt;
                        </button>
                        <button
                          type="button"
                          disabled={!currentNode?.parent_id}
                          onClick={() => {
                            if (currentNode?.parent_id) {
                              setActiveNodeId(currentNode.parent_id);
                            }
                          }}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          &lt;
                        </button>
                        <span className="px-2 font-mono text-xs text-slate-500">
                          Ply {currentNode?.ply ?? 0}
                        </span>
                        <button
                          type="button"
                          disabled={!currentNode?.children[0]}
                          onClick={() => {
                            if (currentNode?.children[0]) {
                              setActiveNodeId(currentNode.children[0]);
                            }
                          }}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          &gt;
                        </button>
                        <button
                          type="button"
                          disabled={!currentNode?.children[0]}
                          onClick={() => {
                            const line = buildLineFromNode(
                              currentChapter.nodes,
                              activeNodeId,
                            );
                            setActiveNodeId(
                              line[line.length - 1] ?? activeNodeId,
                            );
                          }}
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          &gt;|
                        </button>
                      </div>
                      <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                        {boardDerived.statusText}
                      </span>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <button
                          id="drill-hint-btn"
                          type="button"
                          disabled={drillStep >= drillLineIds.length - 1}
                          onClick={giveDrillHint}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          Hint
                        </button>
                        <button
                          id="drill-reveal-btn"
                          type="button"
                          disabled={drillStep >= drillLineIds.length - 1}
                          onClick={revealDrillMove}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          Reveal move
                        </button>
                        <button
                          id="drill-restart-btn"
                          type="button"
                          onClick={() =>
                            startDrillLine(
                              currentChapter,
                              drillLineIds,
                              drillSides,
                            )
                          }
                          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                        >
                          Restart
                        </button>
                      </div>
                      <span className="font-mono text-xs font-semibold text-slate-600">
                        Step {drillStep} / {Math.max(0, drillLineIds.length - 1)}
                      </span>
                    </>
                  )}
                </div>
              </section>

              {/* Right: Coach Notes, Eval Badge & Variation-Aware Move Sheet */}
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 lg:col-span-5">
                {/* Chapter Header & Opening */}
                <div className="border-b border-slate-100 pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        {currentChapter.name}
                      </h2>
                      {(currentChapter.eco || currentChapter.opening) && (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {currentChapter.eco ? `${currentChapter.eco} · ` : ""}
                          {currentChapter.opening}
                        </p>
                      )}
                    </div>
                    {currentNode?.eval_text && (
                      <span className="shrink-0 rounded-md border border-slate-200 bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                        {currentNode.eval_text}
                      </span>
                    )}
                  </div>

                  {currentChapterStats && (
                    <p className="mt-1.5 text-[11px] text-emerald-700">
                      Drilled {currentChapterStats.completed}× · Best accuracy:{" "}
                      <strong>{currentChapterStats.bestAccuracy}%</strong> ·
                      Streak: {currentChapterStats.streak}
                    </p>
                  )}
                </div>

                {/* Drill Feedback or Learn Coach Commentary */}
                {mode === "drill" && drillFeedback && (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`rounded-xl border p-3 text-xs leading-relaxed ${
                      drillFeedback.kind === "ok" ||
                      drillFeedback.kind === "done"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                        : drillFeedback.kind === "miss"
                          ? "border-amber-200 bg-amber-50 text-amber-950"
                          : "border-slate-200 bg-slate-50 text-slate-800"
                    }`}
                  >
                    {drillFeedback.text}
                  </div>
                )}

                {mode === "learn" && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs leading-relaxed">
                    {currentNode?.san ? (
                      <p className="mb-1 font-mono font-bold text-slate-900">
                        {formatMovePrefix(currentNode.ply, true)}{" "}
                        {currentNode.san}
                        {currentNode.nag ?? ""}
                      </p>
                    ) : (
                      <p className="mb-1 font-semibold text-slate-700">
                        Starting position
                      </p>
                    )}
                    {currentNode?.comment ? (
                      <p className="whitespace-pre-line text-slate-700">
                        {currentNode.comment}
                      </p>
                    ) : (
                      <p className="text-slate-400">
                        No coach annotation on this move.
                      </p>
                    )}
                  </div>
                )}

                {/* Move & Variation Tree */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      {mode === "drill"
                        ? "Completed Drill Moves (upcoming hidden)"
                        : `Study Moves (${currentChapter.mainline_ply_count} plies, ${currentChapter.variation_count} variations)`}
                    </span>
                  </div>

                  {mainlineIds.length <= 1 ? (
                    <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-500">
                      This chapter contains a starting position with no moves recorded.
                    </p>
                  ) : mode === "drill" ? (
                    <div className="max-h-[300px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                      <div className="flex flex-wrap gap-1.5 font-mono text-xs">
                        {drillLineIds.slice(1, drillStep + 1).map((nid) => {
                          const node = currentChapter.nodes[nid];
                          if (!node) return null;
                          return (
                            <span
                              key={nid}
                              className="rounded bg-white px-2 py-0.5 text-slate-800 shadow-2xs"
                            >
                              {formatMovePrefix(node.ply)} {node.san}
                            </span>
                          );
                        })}
                        {drillStep < drillLineIds.length - 1 && (
                          <span className="rounded bg-emerald-100 px-2 py-0.5 font-sans text-[11px] font-semibold text-emerald-800">
                            Your move ({boardDerived.turnColor})…
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="max-h-[340px] space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {mainlineIds.slice(1).map((nid) => {
                          const node = currentChapter.nodes[nid];
                          if (!node) return null;
                          const parent = node.parent_id
                            ? currentChapter.nodes[node.parent_id]
                            : null;
                          const sideVariations =
                            parent && parent.children.length > 1
                              ? parent.children.slice(1)
                              : [];
                          const isSelected = activeNodeId === nid;

                          return (
                            <span key={nid} className="contents">
                              {node.ply % 2 === 1 && (
                                <span className="ml-1 font-mono text-[11px] text-slate-400">
                                  {Math.ceil(node.ply / 2)}.
                                </span>
                              )}
                              <button
                                ref={isSelected ? activeMoveRef : null}
                                type="button"
                                onClick={() => setActiveNodeId(nid)}
                                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-xs font-medium transition-colors ${
                                  isSelected
                                    ? "bg-emerald-600 text-white"
                                    : node.comment
                                      ? "bg-emerald-50 text-slate-900 hover:bg-emerald-100"
                                      : "text-slate-800 hover:bg-slate-100"
                                }`}
                              >
                                <span>
                                  {node.san}
                                  {node.nag ?? ""}
                                </span>
                                {node.comment && (
                                  <span
                                    title="Has coaching comment"
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      isSelected
                                        ? "bg-white"
                                        : "bg-emerald-500"
                                    }`}
                                  />
                                )}
                              </button>

                              {/* Inline Variation Branches */}
                              {sideVariations.map((varStartId) => {
                                const varLine = buildLineFromNode(
                                  currentChapter.nodes,
                                  varStartId,
                                );
                                return (
                                  <div
                                    key={varStartId}
                                    className="my-1 flex w-full flex-wrap items-center gap-1 rounded-lg border-l-2 border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px]"
                                  >
                                    <span className="font-semibold text-slate-500">
                                      Variation:
                                    </span>
                                    {varLine.map((vid, vIdx) => {
                                      const vNode = currentChapter.nodes[vid];
                                      if (!vNode) return null;
                                      const vSel = activeNodeId === vid;
                                      return (
                                        <button
                                          key={vid}
                                          ref={vSel ? activeMoveRef : null}
                                          type="button"
                                          onClick={() => setActiveNodeId(vid)}
                                          className={`rounded px-1.5 py-0.5 font-mono transition-colors ${
                                            vSel
                                              ? "bg-emerald-600 text-white"
                                              : "text-slate-700 hover:bg-slate-200/70"
                                          }`}
                                        >
                                          {formatMovePrefix(
                                            vNode.ply,
                                            vIdx === 0,
                                          )}{" "}
                                          {vNode.san}
                                          {vNode.nag ?? ""}
                                        </button>
                                      );
                                    })}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        // Build full path from root up to parent + variation
                                        const prefix: string[] = [];
                                        let cur: StudyNode | undefined =
                                          parent ?? undefined;
                                        while (cur) {
                                          prefix.unshift(cur.id);
                                          cur = cur.parent_id
                                            ? currentChapter.nodes[
                                                cur.parent_id
                                              ]
                                            : undefined;
                                        }
                                        startDrillLine(
                                          currentChapter,
                                          [...prefix, ...varLine],
                                          drillSides,
                                        );
                                      }}
                                      className="ml-auto rounded bg-white px-2 py-0.5 font-semibold text-emerald-700 ring-1 ring-slate-200 hover:bg-emerald-50"
                                    >
                                      Drill branch
                                    </button>
                                  </div>
                                );
                              })}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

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
