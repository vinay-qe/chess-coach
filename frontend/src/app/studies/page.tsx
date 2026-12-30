"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Chess, DEFAULT_POSITION } from "chess.js";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import { BoardContainer, BoardStage } from "@/components/board/BoardContainer";
import { ChessgroundBoard } from "@/components/board/ChessgroundBoard";
import { useBoardTheme } from "@/lib/chess/boardTheme";
import { useIsClient } from "@/lib/clientHydration";
import { BoardDock } from "@/components/board/BoardDock";
import { AppShell } from "@/components/shell/AppShell";
import {
  formatFigurineSan,
  getMaterialDiff,
  isPromotionMove,
  toDests,
} from "@/lib/chess/workbench";
import {
  buildChapterMainlinePgn,
  buildLineFromNode,
  chapterProgressKey,
  extractPgnResult,
  formatMovePrefix,
  isBlankStudyChapter,
  loadDrillStatsMap,
  loadStoredStudies,
  persistDrillStatsMap,
  persistStoredStudies,
  toChessgroundShapes,
  updatePgnResultHeader,
  type ChapterDrillStats,
  type ImportedStudyData,
  type LichessStudySummary,
  type LichessUserStudiesResponse,
  type StoredStudy,
  type StudyChapterData,
  type StudyNode,
} from "@/lib/chess/studies";
import {
  MISTAKES_EVENT,
  OPENINGS_EVENT,
  SYNC_EVENT,
  loadCachedLichessSync,
  restoreUserLocalState,
  setStudioHandoff,
  snapshotUserLocalState,
  switchActiveSessionUser,
  type LichessSyncPayload,
} from "@/lib/training/hub";
import {
  applyResultOverridesToStudies,
  loadStudyResultOverrides,
  recordStudyChapterResultOverride,
} from "@/lib/chess/studyResults";
import {
  deleteStudyFromCloud,
  persistStudyResultOverridesToCloud,
  persistStudyToCloud,
  syncUserCloudState,
} from "@/lib/training/cloudSync";
import { isPlayedGameStudyChapter } from "@/lib/training/canonicalRepertoire";

type ImportTab = "user" | "url" | "pgn";
type TrainerMode = "learn" | "drill";
type DrillSides = "both" | "white" | "black";

function StudiesModeQuerySync({
  onModeParam,
}: {
  onModeParam: (mode: TrainerMode) => void;
}) {
  const sp = useSearchParams();
  const modeParam = sp.get("mode");
  useEffect(() => {
    if (modeParam === "drill") {
      onModeParam("drill");
    } else if (modeParam === "learn") {
      onModeParam("learn");
    }
  }, [modeParam, onModeParam]);
  return null;
}

function isStudyActiveRepertoire(study: StoredStudy): boolean {
  if (study.is_repertoire === true) return true;
  if (study.is_repertoire === false) return false;
  return study.chapters.some((ch) => !isPlayedGameStudyChapter(study, ch));
}

const PROMOTION_CHOICES: { piece: "q" | "r" | "b" | "n"; label: string; glyph: string }[] = [
  { piece: "q", label: "Queen", glyph: "♕" },
  { piece: "r", label: "Rook", glyph: "♖" },
  { piece: "b", label: "Bishop", glyph: "♗" },
  { piece: "n", label: "Knight", glyph: "♘" },
];

export default function StudiesPage() {
  const isClient = useIsClient();
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [cloudHydrationDone, setCloudHydrationDone] = useState(false);
  const [ownHandleOverride, setOwnHandle] = useState<string | undefined>(undefined);
  const [coachHandle, setCoachHandle] = useState("");

  const [studiesOverride, setStudies] = useState<StoredStudy[] | null>(null);
  const [selectedStudyIdOverride, setSelectedStudyId] = useState<string | null | undefined>(
    undefined,
  );
  const [selectedChapterIdxOverride, setSelectedChapterIdx] = useState<number | undefined>(
    undefined,
  );
  const [activeNodeId, setActiveNodeId] = useState("root");

  const [importerOpenOverride, setImporterOpenRaw] = useState<boolean | null>(null);
  const [importTab, setImportTab] = useState<ImportTab>("user");
  const [queryUsernameOverride, setQueryUsernameRaw] = useState<string | undefined>(
    undefined,
  );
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

  const [mode, setMode] = useState<TrainerMode>("learn");
  const [drillSides, setDrillSides] = useState<DrillSides>("both");
  const [drillLineIds, setDrillLineIds] = useState<string[]>(["root"]);
  const [drillStep, setDrillStep] = useState(0);
  const [drillCorrectFirstTry, setDrillCorrectFirstTry] = useState(0);
  const [drillStepHadMiss, setDrillStepHadMiss] = useState(false);
  const [drillFeedback, setDrillFeedback] = useState<{
    kind: "neutral" | "ok" | "miss" | "done";
    text: string;
  } | null>(null);
  const [hintSquare, setHintSquare] = useState<Key | null>(null);
  const [syncToken, setSyncToken] = useState(0);
  const [clearShapesToken, setClearShapesToken] = useState(0);
  const [orientationOverride, setOrientationRaw] = useState<Color | undefined>(
    undefined,
  );
  const [boardTheme, setBoardTheme] = useBoardTheme();
  const [pendingPromotion, setPendingPromotion] = useState<{
    orig: Key;
    dest: Key;
  } | null>(null);
  const [drillStatsOverride, setDrillStatsMap] = useState<
    Record<string, ChapterDrillStats> | null
  >(null);

  const initialClientSnapshot = useMemo(() => {
    if (!isClient) {
      return {
        studies: [] as StoredStudy[],
        drillStatsMap: {} as Record<string, ChapterDrillStats>,
        ownHandle: "",
        selectedStudyId: null as string | null,
        selectedChapterIdx: 0,
        orientation: "white" as Color,
      };
    }
    const localStudies = loadStoredStudies();
    const localStats = loadDrillStatsMap();
    const cachedSync = loadCachedLichessSync();
    let selectedStudyId: string | null = null;
    let selectedChapterIdx = 0;
    let orientation: Color = "white";
    if (localStudies.length > 0) {
      const params = new URLSearchParams(window.location.search);
      const reqStudy = params.get("study");
      const reqChapter = params.get("chapter");
      const targetStudy =
        (reqStudy
          ? localStudies.find(
              (s) => s.local_id === reqStudy || s.lichess_study_id === reqStudy,
            )
          : null) ?? localStudies[0];
      const reqChapterIdx =
        reqChapter !== null
          ? targetStudy.chapters.findIndex((c) => String(c.index) === reqChapter)
          : -1;
      selectedChapterIdx = reqChapterIdx >= 0 ? reqChapterIdx : 0;
      selectedStudyId = targetStudy.local_id;
      orientation =
        targetStudy.chapters[selectedChapterIdx]?.orientation === "black"
          ? "black"
          : "white";
    }
    return {
      studies: localStudies,
      drillStatsMap: localStats,
      ownHandle: cachedSync?.username ?? "",
      selectedStudyId,
      selectedChapterIdx,
      orientation,
    };
  }, [isClient]);

  const studies = studiesOverride ?? initialClientSnapshot.studies;
  const drillStatsMap = drillStatsOverride ?? initialClientSnapshot.drillStatsMap;
  const ownHandle =
    ownHandleOverride !== undefined
      ? ownHandleOverride
      : initialClientSnapshot.ownHandle;
  const queryUsername =
    queryUsernameOverride !== undefined
      ? queryUsernameOverride
      : ownHandle;
  const selectedStudyId =
    selectedStudyIdOverride !== undefined
      ? selectedStudyIdOverride
      : initialClientSnapshot.selectedStudyId;
  const selectedChapterIdx =
    selectedChapterIdxOverride !== undefined
      ? selectedChapterIdxOverride
      : initialClientSnapshot.selectedChapterIdx;
  const orientation =
    orientationOverride !== undefined
      ? orientationOverride
      : initialClientSnapshot.orientation;
  const importerOpen =
    importerOpenOverride !== null
      ? importerOpenOverride
      : isClient && cloudHydrationDone && studies.length === 0;

  const setImporterOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setImporterOpenRaw((prev) => {
        const current =
          prev !== null ? prev : isClient && cloudHydrationDone && studies.length === 0;
        return typeof next === "function" ? next(current) : next;
      });
    },
    [cloudHydrationDone, isClient, studies.length],
  );

  const setOrientation = useCallback(
    (next: Color | ((prev: Color) => Color)) => {
      setOrientationRaw((prev) => {
        const current = prev ?? initialClientSnapshot.orientation;
        return typeof next === "function" ? next(current) : next;
      });
    },
    [initialClientSnapshot.orientation],
  );

  const setQueryUsername = useCallback(
    (next: string | ((prev: string) => string)) => {
      setQueryUsernameRaw((prev) => {
        const current = prev ?? ownHandle;
        return typeof next === "function" ? next(current) : next;
      });
    },
    [ownHandle],
  );
  const [toast, setToast] = useState<string | null>(null);
  const [postImportNotice, setPostImportNotice] = useState<{
    studyName: string;
    chapterCount: number;
  } | null>(null);
  const [chapterScrollState, setChapterScrollState] = useState({
    left: false,
    right: false,
  });
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);

  const activeMoveRef = useRef<HTMLButtonElement | null>(null);
  const chapterStripRef = useRef<HTMLDivElement | null>(null);
  const moreActionsRef = useRef<HTMLDivElement | null>(null);

  const updateChapterScrollState = useCallback(() => {
    const el = chapterStripRef.current;
    if (!el) {
      setChapterScrollState({ left: false, right: false });
      return;
    }
    setChapterScrollState({
      left: el.scrollLeft > 2,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
    });
  }, []);

  useEffect(() => {
    const el = chapterStripRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(updateChapterScrollState);
    const onResize = () => updateChapterScrollState();
    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [studies, selectedStudyId, selectedChapterIdx, updateChapterScrollState]);

  useEffect(() => {
    const pill = document.getElementById(`chapter-pill-${selectedChapterIdx}`);
    pill?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
  }, [selectedStudyId, selectedChapterIdx]);

  useEffect(() => {
    if (!moreActionsOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!moreActionsRef.current?.contains(e.target as Node)) {
        setMoreActionsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreActionsOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [moreActionsOpen]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2500);
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const localStudies = loadStoredStudies();
        const cachedSync = loadCachedLichessSync();

        let supabase: ReturnType<typeof createClient>;
        try {
          supabase = createClient();
        } catch {
          return;
        }
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!active || !user) return;

        setUserId(user.id);
        const { switched } = await switchActiveSessionUser(user.id);
        if (!active) return;
        if (switched) {
          setStudies([]);
        }
        restoreUserLocalState(user.id);
        const md = user.user_metadata ?? {};
        let lichess =
          typeof md.lichess_username === "string"
            ? md.lichess_username.trim()
            : "";
        const coach =
          typeof md.coach_lichess_username === "string"
            ? md.coach_lichess_username.trim()
            : "";

        if (!lichess) {
          const { data: profileRow } = await supabase
            .from("profiles")
            .select("lichess_handles")
            .eq("user_id", user.id)
            .maybeSingle();
          if (
            Array.isArray(profileRow?.lichess_handles) &&
            typeof profileRow.lichess_handles[0] === "string"
          ) {
            lichess = profileRow.lichess_handles[0].trim();
          }
        }

        await syncUserCloudState(user);
        if (!active) return;

        const hydratedStudies = loadStoredStudies();
        if (hydratedStudies.length > 0) {
          setStudies(hydratedStudies);
          setSelectedStudyId((prev) => {
            if (prev && hydratedStudies.some((s) => s.local_id === prev)) {
              return prev;
            }
            if (prev) {
              const barePrev = prev.replace(/^lichess:/i, "");
              const matched = hydratedStudies.find(
                (s) => s.lichess_study_id === barePrev || s.lichess_study_id === prev,
              );
              if (matched) return matched.local_id;
            }
            return hydratedStudies[0].local_id;
          });
          if (localStudies.length === 0) {
            const params = new URLSearchParams(window.location.search);
            const reqStudy = params.get("study");
            const reqChapter = params.get("chapter");
            const targetStudy =
              (reqStudy
                ? hydratedStudies.find(
                    (s) => s.local_id === reqStudy || s.lichess_study_id === reqStudy,
                  )
                : null) ?? hydratedStudies[0];
            const reqChapterIdx =
              reqChapter !== null
                ? targetStudy.chapters.findIndex(
                    (c) => String(c.index) === reqChapter,
                  )
                : -1;
            const chapterIdx = reqChapterIdx >= 0 ? reqChapterIdx : 0;
            setSelectedStudyId(targetStudy.local_id);
            setSelectedChapterIdx(chapterIdx);
            setActiveNodeId("root");
            setOrientationRaw(
              targetStudy.chapters[chapterIdx]?.orientation === "black"
                ? "black"
                : "white",
            );
            setImporterOpenRaw(false);
          }
        }

        const resolvedOwn = lichess || cachedSync?.username || "";
        setOwnHandle(resolvedOwn);
        setQueryUsernameRaw((prev) => prev ?? resolvedOwn);
        setCoachHandle(coach);
      } finally {
        if (active) setCloudHydrationDone(true);
      }
    }

    function refreshStudiesFromStorage() {
      const latest = loadStoredStudies();
      setStudies(latest);
      if (latest.length > 0) {
        setSelectedStudyId((prev) => prev || latest[0].local_id);
      }
    }

    function onSync(e: Event) {
      const detail = (e as CustomEvent<LichessSyncPayload>).detail;
      const uname = detail?.username?.trim() || loadCachedLichessSync()?.username || "";
      if (uname) {
        setOwnHandle(uname);
        setQueryUsernameRaw((prev) => prev ?? uname);
      }
      refreshStudiesFromStorage();
    }

    void init();
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener(OPENINGS_EVENT, refreshStudiesFromStorage);
    window.addEventListener(MISTAKES_EVENT, refreshStudiesFromStorage);
    return () => {
      active = false;
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener(OPENINGS_EVENT, refreshStudiesFromStorage);
      window.removeEventListener(MISTAKES_EVENT, refreshStudiesFromStorage);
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
          text: "This chapter has no recorded moves to drill yet.",
        });
        return;
      }

      const firstMoveNode = chapter.nodes[lineIds[1]];
      const rootTurn =
        (chapter.nodes[lineIds[0]]?.fen.split(" ")[1] ?? "w") === "w"
          ? "white"
          : "black";
      const autoAdvanceFirst =
        sides !== "both" && sides !== rootTurn && Boolean(firstMoveNode);

      if (autoAdvanceFirst) {
        setDrillStep(1);
        setActiveNodeId(lineIds[1]);
        setDrillFeedback({
          kind: "neutral",
          text: `Opponent opened with ${formatFigurineSan(
            firstMoveNode.san ?? "",
          )}. Play ${sides}'s reply.`,
        });
      } else {
        setDrillStep(0);
        setActiveNodeId(lineIds[0]);
        setDrillFeedback({
          kind: "neutral",
          text:
            sides === "both"
              ? "Both-sides drill active — play White and Black moves from memory."
              : `Playing ${sides} — make your move on the board.`,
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
        setOrientationRaw(ch.orientation === "black" ? "black" : "white");
      }
    },
    [],
  );

  const saveImportedStudy = useCallback(
    async (imported: ImportedStudyData): Promise<number> => {
      const nonBlankChapters = imported.chapters.filter(
        (ch) => !isBlankStudyChapter(ch),
      );
      if (nonBlankChapters.length === 0) {
        setImportNotice({
          kind: "error",
          text: `"${imported.name}" has no recorded moves or annotations yet — blank chapters are skipped.`,
        });
        return 0;
      }

      const freshStudies = loadStoredStudies();
      const baseStudies = freshStudies.length > 0 ? freshStudies : studies;
      const existingIdx = baseStudies.findIndex(
        (s) =>
          imported.lichess_study_id &&
          s.lichess_study_id === imported.lichess_study_id,
      );
      const existingStudy = existingIdx >= 0 ? baseStudies[existingIdx] : null;
      const localId =
        existingStudy
          ? existingStudy.local_id
          : imported.lichess_study_id || `pgn-${Date.now()}`;

      const mergedChapters = nonBlankChapters.map((ch) => {
        if (!existingStudy) return ch;
        const prevCh = existingStudy.chapters.find(
          (c) =>
            (ch.lichess_chapter_id &&
              c.lichess_chapter_id === ch.lichess_chapter_id) ||
            c.index === ch.index,
        );
        if (!prevCh) return ch;
        const freshRes = extractPgnResult(ch.pgn);
        const prevRes = extractPgnResult(prevCh.pgn);
        if (freshRes === "*" && prevRes !== "*") {
          return { ...ch, pgn: updatePgnResultHeader(ch.pgn, prevRes) };
        }
        return ch;
      });

      const baseStored: StoredStudy = {
        ...imported,
        chapters: mergedChapters,
        local_id: localId,
        imported_at: new Date().toISOString(),
        ...(existingStudy && typeof existingStudy.is_repertoire === "boolean"
          ? { is_repertoire: existingStudy.is_repertoire }
          : {}),
      };
      const stored =
        applyResultOverridesToStudies([baseStored], loadStudyResultOverrides())[0] ??
        baseStored;

      const nextList =
        existingIdx >= 0
          ? baseStudies.map((s, idx) => (idx === existingIdx ? stored : s))
          : [stored, ...baseStudies];

      setStudies(nextList);
      persistStoredStudies(nextList);
      snapshotUserLocalState(userId);
      window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
      window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
      selectStudyAndChapter(stored, 0);
      setImporterOpenRaw(false);
      setPostImportNotice({
        studyName: imported.name,
        chapterCount: nonBlankChapters.length,
      });

      void persistStudyToCloud(stored).then((res) => {
        if (!res.ok && userId) {
          showToast(
            res.refBackedUp
              ? "Study saved locally & queued for database sync"
              : "Study saved locally — cloud sync queued",
          );
        }
      });
      return nonBlankChapters.length;
    },
    [selectStudyAndChapter, showToast, studies, userId],
  );

  async function handleListUserStudies(targetUser?: string) {
    const uname = (targetUser ?? queryUsername).trim();
    if (!uname) {
      setImportNotice({
        kind: "error",
        text: "Enter a Lichess username first.",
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
          text: `No public studies found for @${res.username}. Use a Lichess study:read token below for private studies.`,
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
      const savedCount = await saveImportedStudy(imported);
      if (savedCount > 0) {
        showToast(
          `Synced "${imported.name}" (${savedCount} ${
            savedCount === 1 ? "chapter" : "chapters"
          })`,
        );
      }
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
      setImportNotice({ kind: "error", text: "Paste a study PGN first." });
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
      const savedCount = await saveImportedStudy(imported);
      if (savedCount > 0) {
        showToast(`Imported "${imported.name}"`);
      }
    } catch (err) {
      setFetchingId(null);
      setImportNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not parse PGN.",
      });
    }
  }

  async function handleUploadPgnFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      if (!text.trim()) {
        setImportNotice({ kind: "error", text: "Uploaded PGN file is empty." });
        return;
      }
      setPgnInput(text);
      if (!pgnNameInput.trim()) {
        const cleanedTitle = file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim();
        if (cleanedTitle) setPgnNameInput(cleanedTitle);
      }
      setImportNotice({
        kind: "ok",
        text: `Loaded "${file.name}" — click Import PGN Study to parse chapters.`,
      });
    } catch {
      setImportNotice({ kind: "error", text: "Could not read PGN file." });
    }
  }

  function openChapterInStudio() {
    const study = currentStudy;
    const chapter = currentChapter;
    const chapterArrayIdx = selectedChapterIdx;
    if (!study || !chapter) return;
    const rawPgn = chapter.pgn?.trim() || "";
    const fallbackPgn = buildChapterMainlinePgn(study.name, chapter);
    const white =
      chapter.pgn.match(/\[White\s+"([^"]*)"\]/i)?.[1]?.trim() ||
      "White";
    const black =
      chapter.pgn.match(/\[Black\s+"([^"]*)"\]/i)?.[1]?.trim() ||
      "Black";
    const result =
      chapter.pgn.match(/\[Result\s+"([^"]*)"\]/i)?.[1]?.trim() || "*";
    const date =
      chapter.pgn.match(/\[Date\s+"([^"]*)"\]/i)?.[1]?.trim() || "";
    setStudioHandoff({
      pgn: rawPgn || fallbackPgn,
      fallbackPgn,
      title: `${study.name} · ${chapter.name}`,
      white,
      black,
      result,
      date: date.includes("?") ? "" : date,
      eco: chapter.eco ?? undefined,
      openingName: chapter.opening ?? undefined,
      orientation: chapter.orientation,
      source: "study",
      sourceGameId: `${study.local_id}-${chapter.index}`,
      studyId: study.local_id,
      chapterIndex: chapterArrayIdx,
    });
    router.push(
      `/studio?study=${encodeURIComponent(study.local_id)}&chapter=${chapterArrayIdx}`,
    );
  }

  const currentChapterResult = useMemo(
    () => extractPgnResult(currentChapter?.pgn),
    [currentChapter],
  );

  function updateCurrentChapterResult(nextResult: string) {
    if (!currentStudy || !currentChapter) return;
    let updatedStudy: StoredStudy | null = null;
    const nowIso = new Date().toISOString();
    const nextOverrides = recordStudyChapterResultOverride(
      currentStudy,
      currentChapter,
      nextResult,
      nowIso,
    );
    const freshStudies = loadStoredStudies();
    const baseStudies = freshStudies.length > 0 ? freshStudies : studies;
    const targetStudyKey = currentStudy.lichess_study_id || currentStudy.local_id;
    const nextStudies = baseStudies.map((st) => {
      const stKey = st.lichess_study_id || st.local_id;
      if (st.local_id !== currentStudy.local_id && stKey !== targetStudyKey) {
        return st;
      }
      const nextChapters = st.chapters.map((ch) => {
        const matches =
          ch.lichess_chapter_id && currentChapter.lichess_chapter_id
            ? ch.lichess_chapter_id === currentChapter.lichess_chapter_id
            : ch.index === currentChapter.index;
        return matches
          ? { ...ch, pgn: updatePgnResultHeader(ch.pgn, nextResult) }
          : ch;
      });
      updatedStudy = { ...st, imported_at: nowIso, chapters: nextChapters };
      return updatedStudy;
    });
    setStudies(nextStudies);
    persistStoredStudies(nextStudies);
    snapshotUserLocalState(userId);
    void persistStudyResultOverridesToCloud(nextOverrides);
    if (updatedStudy) {
      void persistStudyToCloud(updatedStudy);
    }
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    showToast(
      `Result updated to ${nextResult === "1/2-1/2" ? "½-½" : nextResult}`,
    );
  }

  function deleteStudy(localId: string) {
    const removed = studies.find((s) => s.local_id === localId);
    const next = studies.filter((s) => s.local_id !== localId);
    setStudies(next);
    persistStoredStudies(next);
    snapshotUserLocalState(userId, undefined, { overwriteAll: true });
    if (removed) {
      void deleteStudyFromCloud(userId ?? "", removed);
    }
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    if (selectedStudyId === localId) {
      if (next.length > 0) {
        selectStudyAndChapter(next[0], 0);
      } else {
        setSelectedStudyId(null);
        setImporterOpen(true);
      }
    }
    showToast("Study removed");
  }

  function toggleStudyRepertoirePin(localId: string) {
    const target = studies.find((s) => s.local_id === localId);
    if (!target) return;
    const nextPinned = !isStudyActiveRepertoire(target);
    const updatedStudy: StoredStudy = { ...target, is_repertoire: nextPinned };
    const next = studies.map((s) => (s.local_id === localId ? updatedStudy : s));
    setStudies(next);
    persistStoredStudies(next);
    snapshotUserLocalState(userId);
    void persistStudyToCloud(updatedStudy);
    window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    showToast(
      nextPinned
        ? "Pinned to Opening Repertoire (/openings)"
        : "Set as Game Log only (checked for deviations in /mistakes)",
    );
  }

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

  useEffect(() => {
    if (mode === "learn") {
      activeMoveRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [activeNodeId, mode]);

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
  }, [activeNodeId, currentChapter, currentNode, mode, setOrientation]);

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
        const matchingChildId = currentNode.children.find(
          (cid) => currentChapter.nodes[cid]?.uci === playedUci,
        );
        if (matchingChildId) {
          setActiveNodeId(matchingChildId);
        } else {
          setSyncToken((t) => t + 1);
          showToast(`${formatFigurineSan(played.san)} is not in this chapter`);
        }
        return;
      }

      const expectedNextId = drillLineIds[drillStep + 1];
      if (!expectedNextId) {
        setSyncToken((t) => t + 1);
        return;
      }
      const expectedNode = currentChapter.nodes[expectedNextId];
      const altChildId = currentNode.children.find(
        (cid) => currentChapter.nodes[cid]?.uci === playedUci,
      );

      if (expectedNode && expectedNode.uci === playedUci) {
        const nextCorrectCount = drillStepHadMiss
          ? drillCorrectFirstTry
          : drillCorrectFirstTry + 1;
        setDrillCorrectFirstTry(nextCorrectCount);
        setDrillStepHadMiss(false);
        setHintSquare(null);

        let nextStep = drillStep + 1;
        let landedNode = expectedNode;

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
            text: `Chapter complete — ${accuracy}% first-try accuracy (${nextCorrectCount}/${totalUserMoves}).`,
          });
        } else {
          setDrillFeedback({
            kind: "ok",
            text: expectedNode.comment
              ? `${formatFigurineSan(expectedNode.san ?? "")} — ${expectedNode.comment}`
              : `Good move (${formatFigurineSan(expectedNode.san ?? "")}).`,
          });
        }
      } else if (altChildId) {
        const altNode = currentChapter.nodes[altChildId];
        setSyncToken((t) => t + 1);
        setDrillFeedback({
          kind: "miss",
          text: `${formatFigurineSan(altNode?.san ?? played.san)} is a side branch — play the active line move or tap Hint.`,
        });
      } else {
        setDrillStepHadMiss(true);
        setSyncToken((t) => t + 1);
        setDrillFeedback({
          kind: "miss",
          text: `${formatFigurineSan(played.san)} isn't the study move here. Try again or tap Hint.`,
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
        text: `Revealed ${formatFigurineSan(expected.san ?? "")}. Restart to test from memory.`,
      });
    } else {
      setDrillFeedback({
        kind: "neutral",
        text: `Revealed ${formatFigurineSan(expected.san ?? "")}${
          expected.comment ? ` — ${expected.comment}` : "."
        }`,
      });
    }
  }

  const mainlineIds = useMemo(() => {
    if (!currentChapter) return ["root"];
    return buildLineFromNode(currentChapter.nodes, currentChapter.root_id);
  }, [currentChapter]);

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

  const drillPct =
    drillLineIds.length > 1
      ? Math.round((drillStep / (drillLineIds.length - 1)) * 100)
      : 100;

  return (
    <AppShell
      section="studies"
      breadcrumb="Studies"
      breadcrumbSegments={
        mode === "drill"
          ? [
              { label: "Studies", href: "/studies" },
              { label: "Memory Drills", href: "/studies?mode=drill" },
              ...(currentStudy ? [{ label: currentStudy.name }] : []),
            ]
          : [
              { label: "Studies", href: "/studies" },
              { label: "Study Lessons", href: "/studies" },
              ...(currentStudy ? [{ label: currentStudy.name }] : []),
            ]
      }
    >
      <Suspense fallback={null}>
        <StudiesModeQuerySync onModeParam={(nextMode) => setMode(nextMode)} />
      </Suspense>
      <main
        data-testid="studies-mode-indicator"
        data-mode={mode}
        className="mx-auto max-w-7xl xl:max-w-[1760px] px-2 py-2 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 xl:py-2"
      >
        {/* Header (Mobile / Tablet only; Desktop uses compact toolbar) */}
        <div
          data-testid="studies-hero"
          className="mb-2.5 flex flex-col gap-2 sm:mb-3 sm:flex-row sm:items-end sm:justify-between lg:hidden"
        >
          <div>
            <h1
              title="Organize OTB tournaments, coaching notes, and repertoires from Analysis Studio, Lichess, Chess.com, or any PGN — and drill lines from memory."
              className="text-xl font-bold tracking-tight text-[#F8FAFC] sm:text-2xl"
            >
              Studies &amp; Notebooks
            </h1>
            <p className="mt-1 hidden text-sm text-[#94A3B8] lg:block">
              Organize OTB tournaments, coaching notes, and repertoires from Analysis Studio, Lichess, Chess.com, or any PGN — and drill lines from memory.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/studio"
              className="rounded-xl border border-violet-400/35 bg-violet-500/15 px-3.5 py-2 text-xs font-semibold text-violet-300 transition-colors hover:bg-violet-500/25"
            >
              + New Chapter in Studio
            </Link>
            <button
              id="toggle-importer-btn"
              type="button"
              onClick={() => setImporterOpen((o) => !o)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition-all ${
                importerOpen
                  ? "bg-[#1E293B] text-[#E2E8F0] ring-1 ring-[#334155] hover:bg-[#0F172A]/80"
                  : "bg-[#F59E0B] text-[#0F172A] shadow-xs hover:bg-[#D97706]"
              }`}
            >
              {importerOpen ? "Close Importer" : "+ Import Study"}
            </button>
          </div>
        </div>

        {/* Multi-Platform Study Importer Modal */}
        {importerOpen && (
          <div
            id="study-importer-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Import study from any platform"
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F1A]/75 p-4 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setImporterOpen(false);
            }}
          >
            <section
              className="max-h-[88dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#334155] bg-[#1E293B] p-5 shadow-2xl sm:p-6"
            >
              <div className="mb-4 flex items-center justify-between gap-3 border-b border-[#334155] pb-3">
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Import Study or Notebook
                </h2>
                <button
                  type="button"
                  aria-label="Close importer"
                  onClick={() => setImporterOpen(false)}
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
                >
                  ✕
                </button>
              </div>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Study import source"
                className="inline-flex flex-wrap rounded-2xl bg-[#0F172A] p-1"
              >
                {(
                  [
                    { id: "user", label: "Lichess Handle" },
                    { id: "url", label: "Lichess URL / ID" },
                    { id: "pgn", label: "PGN File / Paste (Any Platform)" },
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
                    className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all ${
                      importTab === t.id
                        ? "bg-[#1E293B] text-[#F8FAFC] shadow-xs"
                        : "text-[#94A3B8] hover:text-[#F8FAFC]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-[#94A3B8]">Collection:</span>
                <button
                  type="button"
                  onClick={() => setRelation("own")}
                  className={`rounded-xl px-3 py-1.5 font-semibold transition-colors ${
                    relation === "own"
                      ? "bg-emerald-500/15 text-[#FBBF24] ring-1 ring-emerald-500/30"
                      : "text-[#CBD5E1] hover:bg-[#0F172A]"
                  }`}
                >
                  My Study
                </button>
                <button
                  type="button"
                  onClick={() => setRelation("coach")}
                  className={`rounded-xl px-3 py-1.5 font-semibold transition-colors ${
                    relation === "coach"
                      ? "bg-[#F59E0B]/12 text-[#FBBF24] ring-1 ring-amber-500/30"
                      : "text-[#CBD5E1] hover:bg-[#0F172A]"
                  }`}
                >
                  Coach&apos;s Study
                </button>
              </div>
            </div>

            {importTab === "user" && (
              <div className="space-y-3.5">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="lichess-username-input"
                    type="text"
                    value={queryUsername}
                    onChange={(e) => setQueryUsername(e.target.value)}
                    placeholder="Enter Lichess username"
                    className="flex-1 rounded-xl border border-[#475569] bg-[#0F172A]/75 px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#F59E0B] focus:bg-[#0F172A] focus:outline-none focus:ring-4 focus:ring-[#F59E0B]/20"
                  />
                  <button
                    id="fetch-user-studies-btn"
                    type="button"
                    disabled={listingBusy}
                    onClick={() => handleListUserStudies()}
                    className="rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
                  >
                    {listingBusy ? "Searching Lichess…" : "Find Studies"}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {(ownHandle || coachHandle) && (
                    <span className="text-[#94A3B8]">Saved handles:</span>
                  )}
                  {ownHandle && (
                    <button
                      type="button"
                      onClick={() => {
                        setQueryUsername(ownHandle);
                        setRelation("own");
                        void handleListUserStudies(ownHandle);
                      }}
                      className="rounded-xl bg-[#0F172A] px-3 py-1 font-semibold text-[#E2E8F0] hover:bg-[#334155] hover:text-[#FBBF24]"
                    >
                      @{ownHandle}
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
                      className="rounded-xl bg-[#F59E0B]/12 px-3 py-1 font-semibold text-[#FBBF24] hover:bg-[#F59E0B]/20"
                    >
                      @{coachHandle} (Coach)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowTokenField((s) => !s)}
                    className="ml-auto text-xs font-medium text-[#FBBF24] underline underline-offset-2"
                  >
                    {showTokenField
                      ? "Hide private token"
                      : "Private / invite-only study?"}
                  </button>
                </div>

                {listedStudies.length > 0 && (
                  <div className="mt-2 rounded-2xl bg-[#0F172A]/75 p-4 ring-1 ring-stone-200/80">
                    <p className="mb-3 text-xs font-semibold text-[#CBD5E1]">
                      @{listedUser}&apos;s studies on Lichess ({listedStudies.length})
                    </p>
                    <ul className="grid gap-2.5 sm:grid-cols-2">
                      {listedStudies.map((st) => {
                        const already = studies.some(
                          (s) => s.lichess_study_id === st.id,
                        );
                        const busy = fetchingId === st.id;
                        return (
                          <li
                            key={st.id}
                            className="flex items-center justify-between gap-3 rounded-2xl bg-[#1E293B] px-4 py-3 shadow-2xs ring-1 ring-stone-200/80"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-[#F8FAFC]">
                                {st.name}
                              </p>
                              <p className="font-mono text-[11px] text-[#94A3B8]">
                                lichess.org/study/{st.id}
                              </p>
                            </div>
                            <button
                              id={`import-study-${st.id}`}
                              type="button"
                              disabled={busy}
                              onClick={() => handleFetchLichessStudy(st.id)}
                              className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                                already
                                  ? "bg-emerald-500/15 text-[#FBBF24] hover:bg-emerald-500/20"
                                  : "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                              } disabled:opacity-60`}
                            >
                              {busy ? "Syncing…" : already ? "Re-sync" : "Import"}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {importTab === "url" && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="lichess-study-url-input"
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://lichess.org/study/... or 8-character Study ID"
                  className="flex-1 rounded-xl border border-[#475569] bg-[#0F172A]/75 px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#F59E0B] focus:bg-[#0F172A] focus:outline-none"
                />
                <button
                  id="import-study-url-btn"
                  type="button"
                  disabled={Boolean(fetchingId)}
                  onClick={() => handleFetchLichessStudy(urlInput)}
                  className="rounded-xl bg-[#F59E0B] px-5 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#D97706] disabled:opacity-60"
                >
                  {fetchingId ? "Importing…" : "Import Study"}
                </button>
              </div>
            )}

            {importTab === "pgn" && (
              <div className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    id="manual-study-name"
                    type="text"
                    value={pgnNameInput}
                    onChange={(e) => setPgnNameInput(e.target.value)}
                    placeholder="Study title (e.g. Chess.com Repertoire, ChessBase Prep, OTB Tournament)"
                    className="flex-1 rounded-xl border border-[#475569] bg-[#0F172A]/75 px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#F59E0B] focus:bg-[#0F172A] focus:outline-none"
                  />
                  <label className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/12 px-3.5 py-2.5 text-xs font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25">
                    <span>Upload .pgn File</span>
                    <input
                      type="file"
                      accept=".pgn,.txt,text/plain,application/x-chess-pgn"
                      onChange={handleUploadPgnFile}
                      className="sr-only"
                    />
                  </label>
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  Works with multi-chapter PGN exports from <strong>Chess.com</strong>, <strong>ChessBase</strong>, <strong>Chessable</strong>, <strong>SCID</strong>, <strong>Lichess</strong>, or OTB tournament collections.
                </p>
                <textarea
                  id="manual-study-pgn"
                  rows={5}
                  value={pgnInput}
                  onChange={(e) => setPgnInput(e.target.value)}
                  placeholder="Paste single or multi-chapter PGN from any platform, or upload a .pgn file above..."
                  className="w-full rounded-2xl border border-[#475569] bg-[#0F172A]/75 p-3.5 font-mono text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:bg-[#0F172A] focus:outline-none"
                />
                <button
                  id="import-manual-pgn-btn"
                  type="button"
                  disabled={fetchingId === "manual-pgn"}
                  onClick={handleImportManualPgn}
                  className="rounded-xl bg-[#F59E0B] px-5 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#D97706] disabled:opacity-60"
                >
                  {fetchingId === "manual-pgn"
                    ? "Parsing chapters…"
                    : "Import PGN Study"}
                </button>
              </div>
            )}

            {showTokenField && importTab !== "pgn" && (
              <div className="mt-3.5 rounded-2xl bg-[#0F172A]/75 p-3.5 ring-1 ring-stone-200">
                <label
                  htmlFor="lichess-token-input"
                  className="block text-xs font-semibold text-[#E2E8F0]"
                >
                  Lichess Personal Token (<code className="font-mono">study:read</code>)
                </label>
                <p className="mb-2 text-[11px] text-[#94A3B8]">
                  Generate a read-only token at{" "}
                  <a
                    href="https://lichess.org/account/oauth/token/create?scopes[]=study:read&description=Chess+Coach+Studio"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-[#FBBF24] underline"
                  >
                    lichess.org/account/oauth/token/create
                  </a>{" "}
                  for private studies. Kept in memory for this session only.
                </p>
                <input
                  id="lichess-token-input"
                  type="password"
                  value={lichessToken}
                  onChange={(e) => setLichessToken(e.target.value)}
                  placeholder="lip_..."
                  className="w-full rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 font-mono text-xs text-[#F8FAFC]"
                />
              </div>
            )}

            {importNotice && (
              <div
                role="alert"
                className={`mt-3.5 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  importNotice.kind === "error"
                    ? "bg-rose-500/15 text-rose-200 ring-1 ring-rose-500/35"
                    : "bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/35"
                }`}
              >
                {importNotice.text}
              </div>
            )}
            </section>
          </div>
        )}

        {/* Loading Skeleton / Empty State */}
        {(!currentStudy || !currentChapter) && (!isClient || (!cloudHydrationDone && studies.length === 0)) ? (
          <div
            data-testid="studies-loading-skeleton"
            className="grid items-start gap-4 lg:h-[calc(100dvh-180px)] lg:grid-cols-12 lg:items-stretch"
            aria-busy="true"
          >
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-5 lg:col-span-7 lg:h-full">
              <div className="aspect-square w-full max-w-[500px] animate-pulse rounded-2xl bg-[#0F172A]/75" />
            </div>
            <div className="space-y-3 rounded-2xl border border-[#334155]/70 bg-[#1E293B]/60 p-5 lg:col-span-5 lg:h-full">
              <div className="h-7 w-2/3 animate-pulse rounded-lg bg-[#0F172A]/80" />
              <div className="h-9 animate-pulse rounded-xl bg-[#0F172A]/70" />
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className="h-8 animate-pulse rounded-lg bg-[#0F172A]/60"
                />
              ))}
            </div>
          </div>
        ) : !currentStudy || !currentChapter ? (
          <section className="rounded-3xl bg-[#1E293B] px-6 py-14 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04),0_16px_36px_-16px_rgba(15,23,42,0.08)] ring-1 ring-stone-200/80">
            <h2 className="text-lg font-bold text-[#F8FAFC]">
              Build or import your Chess Studies
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-[#94A3B8]">
              Create OTB tournament notebooks directly from Analysis Studio, sync studies from Lichess, or upload multi-chapter PGNs from Chess.com, ChessBase, or SCID.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Link
                href="/studio"
                className="rounded-xl bg-violet-700 px-5 py-2.5 text-xs font-semibold text-[#0F172A] shadow-sm hover:bg-violet-800"
              >
                Create Study in Analysis Studio →
              </Link>
              {ownHandle ? (
                <button
                  type="button"
                  onClick={() => {
                    setImporterOpen(true);
                    setImportTab("user");
                    setQueryUsername(ownHandle);
                    void handleListUserStudies(ownHandle);
                  }}
                  className="rounded-xl bg-[#F59E0B] px-5 py-2.5 text-xs font-semibold text-[#0F172A] shadow-sm hover:bg-[#D97706]"
                >
                  Find @{ownHandle}&apos;s Lichess Studies
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setImporterOpen(true);
                    setImportTab("pgn");
                  }}
                  className="rounded-xl bg-[#F59E0B] px-5 py-2.5 text-xs font-semibold text-[#0F172A] shadow-sm hover:bg-[#D97706]"
                >
                  Upload / Paste PGN
                </button>
              )}
            </div>
          </section>
        ) : (
          <div className="space-y-2.5">
            {/* Compact Study Switcher, Chapter Pills & Actions Toolbar */}
            <section
              data-testid="studies-compact-toolbar"
              className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#334155] bg-[#1E293B] px-3 py-2 shadow-2xs xl:flex-nowrap"
            >
              <label htmlFor="study-selector" className="sr-only">
                Select study
              </label>
              <select
                id="study-selector"
                title="Switch between your imported Studies & Notebooks"
                value={currentStudy.local_id}
                onChange={(e) => {
                  const found = studies.find((s) => s.local_id === e.target.value);
                  if (found) selectStudyAndChapter(found, 0);
                }}
                className="max-w-[215px] shrink-0 rounded-xl border border-[#475569] bg-[#0F172A] px-2.5 py-1.5 text-xs font-bold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                {studies.map((st) => {
                  const tag = isStudyActiveRepertoire(st) ? "Rep" : "Log";
                  const suffix =
                    st.relation === "coach" ? "Coach" : `${st.chapters.length} ch`;
                  return (
                    <option key={st.local_id} value={st.local_id}>
                      {st.name} ({tag} · {suffix})
                    </option>
                  );
                })}
              </select>

              <span className="hidden h-5 w-px shrink-0 bg-[#334155] xl:block" />

              {/* Horizontally Scrollable Chapter Pills + Scroll Chevrons + Quick-Jump */}
              <div className="flex min-w-0 flex-1 items-center gap-1">
                {currentStudy.chapters.length > 1 && (
                  <button
                    id="chapter-scroll-left-btn"
                    type="button"
                    aria-label="Scroll chapters left"
                    title="Scroll chapters left"
                    disabled={!chapterScrollState.left}
                    onClick={() => {
                      chapterStripRef.current?.scrollBy({ left: -220, behavior: "smooth" });
                    }}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[#334155] bg-[#0F172A] text-xs font-bold text-[#CBD5E1] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] disabled:opacity-35"
                  >
                    ‹
                  </button>
                )}

                <div
                  ref={chapterStripRef}
                  onScroll={updateChapterScrollState}
                  data-testid="studies-chapter-strip"
                  className="scrollbar-none flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto"
                >
                  {currentStudy.chapters.map((ch, idx) => {
                    const active = idx === selectedChapterIdx;
                    const stats =
                      drillStatsMap[
                        chapterProgressKey(currentStudy.local_id, ch.index)
                      ];
                    const fullLabel = `Chapter ${idx + 1} of ${currentStudy.chapters.length}: ${ch.name}${ch.eco ? ` · ${ch.eco}` : ""}${ch.opening ? ` (${ch.opening})` : ""}${stats ? ` · Best drill ${stats.bestAccuracy}%` : ""}`;
                    return (
                      <button
                        key={`${ch.index}-${ch.name}`}
                        id={`chapter-pill-${idx}`}
                        type="button"
                        title={fullLabel}
                        aria-label={fullLabel}
                        onClick={() => selectStudyAndChapter(currentStudy, idx)}
                        className={`inline-flex max-w-[165px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all ${
                          active
                            ? "bg-[#F59E0B] text-[#0F172A] shadow-xs"
                            : "bg-[#0F172A]/80 text-[#E2E8F0] ring-1 ring-[#334155] hover:bg-[#334155]"
                        }`}
                      >
                        <span className="truncate">
                          {idx + 1}. {ch.name}
                        </span>
                        {stats && (
                          <span
                            className={`shrink-0 rounded-full px-1 py-0.5 font-mono text-[9px] font-bold leading-none ${
                              active
                                ? "bg-[#0F172A]/20 text-[#0F172A]"
                                : "bg-emerald-500/15 text-[#FBBF24]"
                            }`}
                          >
                            {stats.bestAccuracy}%
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {currentStudy.chapters.length > 1 && (
                  <>
                    <button
                      id="chapter-scroll-right-btn"
                      type="button"
                      aria-label="Scroll chapters right"
                      title="Scroll chapters right"
                      disabled={!chapterScrollState.right}
                      onClick={() => {
                        chapterStripRef.current?.scrollBy({ left: 220, behavior: "smooth" });
                      }}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[#334155] bg-[#0F172A] text-xs font-bold text-[#CBD5E1] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] disabled:opacity-35"
                    >
                      ›
                    </button>
                    <label htmlFor="chapter-quick-jump" className="sr-only">
                      Jump to study chapter
                    </label>
                    <select
                      id="chapter-quick-jump"
                      data-testid="studies-chapter-jump"
                      aria-label="Jump to study chapter"
                      title="Jump directly to any chapter in this study"
                      value={selectedChapterIdx}
                      onChange={(e) =>
                        selectStudyAndChapter(currentStudy, Number(e.target.value))
                      }
                      className="w-[74px] shrink-0 rounded-lg border border-[#334155] bg-[#0F172A] px-1.5 py-1 text-[11px] font-semibold text-[#FBBF24] focus:border-[#F59E0B] focus:outline-none"
                    >
                      {currentStudy.chapters.map((ch, idx) => (
                        <option key={`jump-${ch.index}-${ch.name}`} value={idx}>
                          {idx + 1}/{currentStudy.chapters.length}: {ch.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                <button
                  id="toggle-repertoire-pin-btn"
                  type="button"
                  onClick={() => toggleStudyRepertoirePin(currentStudy.local_id)}
                  title="Pin or unpin study: pinned studies feed canonical lines into Openings; unpinned game logs are checked for deviations in Mistakes."
                  className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                    isStudyActiveRepertoire(currentStudy)
                      ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                      : "border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FBBF24]"
                  }`}
                >
                  {isStudyActiveRepertoire(currentStudy)
                    ? "📌 Pinned"
                    : "Pin to Repertoire"}
                </button>
                <button
                  type="button"
                  onClick={openChapterInStudio}
                  title="Open this chapter in Analysis Studio with Stockfish 19 Top Lines"
                  className="shrink-0 whitespace-nowrap rounded-lg bg-[#F59E0B]/12 px-2.5 py-1 font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B] hover:text-[#0F172A]"
                >
                  Analyze in Studio →
                </button>
                <button
                  type="button"
                  onClick={() => setImporterOpen(true)}
                  title="Import a new Lichess study or paste PGN"
                  className="shrink-0 whitespace-nowrap rounded-lg bg-[#F59E0B] px-2.5 py-1 font-semibold text-[#0F172A] hover:bg-[#D97706]"
                >
                  + Import
                </button>

                {/* Inline secondary actions on 2xl+ */}
                <div className="hidden items-center gap-1.5 2xl:flex">
                  {currentStudy.lichess_study_id && (
                    <button
                      type="button"
                      disabled={fetchingId === currentStudy.lichess_study_id}
                      title="Pull the latest chapters and annotations from Lichess"
                      onClick={() =>
                        handleFetchLichessStudy(
                          currentStudy.lichess_study_id!,
                          currentStudy.relation === "coach" ? "coach" : "own",
                        )
                      }
                      className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 font-semibold text-[#E2E8F0] hover:bg-[#334155] disabled:opacity-50"
                    >
                      {fetchingId === currentStudy.lichess_study_id
                        ? "Syncing…"
                        : "Sync Lichess"}
                    </button>
                  )}
                  <button
                    type="button"
                    title="Download all chapters in this study as a .pgn file"
                    onClick={() => {
                      const chunks = currentStudy.chapters
                        .filter((ch) => !isBlankStudyChapter(ch) && ch.pgn?.trim())
                        .map((ch) => ch.pgn.trim());
                      const content =
                        chunks.length > 0
                          ? chunks.join("\n\n")
                          : currentStudy.chapters.map((ch) => ch.pgn.trim()).filter(Boolean).join("\n\n");
                      if (!content) {
                        showToast("No PGN moves in this study yet");
                        return;
                      }
                      const slug =
                        currentStudy.name
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-|-$/g, "") || "vyuham-study";
                      const blob = new Blob([content], { type: "application/x-chess-pgn" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${slug}.pgn`;
                      a.click();
                      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                      showToast(`Exported ${slug}.pgn`);
                    }}
                    className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                  >
                    Export PGN
                  </button>
                  <button
                    type="button"
                    title="Remove this study from your local Studies library"
                    onClick={() => deleteStudy(currentStudy.local_id)}
                    className="shrink-0 whitespace-nowrap rounded-lg px-2 py-1 font-medium text-[#94A3B8] hover:bg-rose-500/15 hover:text-[#F87171]"
                  >
                    Remove
                  </button>
                </div>

                {/* Compact ••• overflow menu below 2xl */}
                <div ref={moreActionsRef} className="relative 2xl:hidden">
                  <button
                    id="study-more-actions-btn"
                    data-testid="study-more-actions-btn"
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={moreActionsOpen}
                    aria-label="More study actions"
                    title="More study actions (Sync Lichess, Export PGN, Remove)"
                    onClick={() => setMoreActionsOpen((v) => !v)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#334155] bg-[#0F172A] text-xs font-bold text-[#CBD5E1] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24]"
                  >
                    •••
                  </button>
                  {moreActionsOpen && (
                    <div
                      role="menu"
                      data-testid="study-more-actions-menu"
                      className="absolute right-0 top-full z-30 mt-1.5 w-44 overflow-hidden rounded-xl border border-[#334155] bg-[#0F172A] py-1 shadow-2xl"
                    >
                      {currentStudy.lichess_study_id && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={fetchingId === currentStudy.lichess_study_id}
                          title="Pull the latest chapters and annotations from Lichess"
                          onClick={() => {
                            setMoreActionsOpen(false);
                            handleFetchLichessStudy(
                              currentStudy.lichess_study_id!,
                              currentStudy.relation === "coach" ? "coach" : "own",
                            );
                          }}
                          className="flex w-full items-center px-3 py-2 text-left text-xs font-semibold text-[#E2E8F0] hover:bg-[#1E293B] disabled:opacity-50"
                        >
                          {fetchingId === currentStudy.lichess_study_id
                            ? "Syncing…"
                            : "Sync Lichess"}
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        title="Download all chapters in this study as a .pgn file"
                        onClick={() => {
                          setMoreActionsOpen(false);
                          const chunks = currentStudy.chapters
                            .filter((ch) => !isBlankStudyChapter(ch) && ch.pgn?.trim())
                            .map((ch) => ch.pgn.trim());
                          const content =
                            chunks.length > 0
                              ? chunks.join("\n\n")
                              : currentStudy.chapters.map((ch) => ch.pgn.trim()).filter(Boolean).join("\n\n");
                          if (!content) {
                            showToast("No PGN moves in this study yet");
                            return;
                          }
                          const slug =
                            currentStudy.name
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, "-")
                              .replace(/^-|-$/g, "") || "vyuham-study";
                          const blob = new Blob([content], { type: "application/x-chess-pgn" });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `${slug}.pgn`;
                          a.click();
                          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                          showToast(`Exported ${slug}.pgn`);
                        }}
                        className="flex w-full items-center px-3 py-2 text-left text-xs font-semibold text-[#E2E8F0] hover:bg-[#1E293B]"
                      >
                        Export PGN
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        title="Remove this study from your local Studies library"
                        onClick={() => {
                          setMoreActionsOpen(false);
                          deleteStudy(currentStudy.local_id);
                        }}
                        className="flex w-full items-center px-3 py-2 text-left text-xs font-semibold text-[#F87171] hover:bg-rose-500/15"
                      >
                        Remove Study
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {postImportNotice && currentChapter && (
              <div
                role="status"
                data-testid="studies-loaded-strip"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/12 px-3 py-2 text-xs text-[#F8FAFC] shadow-2xs"
              >
                <p
                  title="Choose a chapter and select how you want to practice."
                  className="min-w-0 truncate font-semibold text-[#F8FAFC]"
                >
                  Study loaded: {postImportNotice.studyName}{" "}
                  <span className="font-normal text-[#CBD5E1]">
                    ({postImportNotice.chapterCount} ch)
                  </span>
                </p>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("learn");
                      setHintSquare(null);
                      setDrillFeedback(null);
                      setPostImportNotice(null);
                    }}
                    className="rounded-lg bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#F8FAFC] ring-1 ring-[#334155] hover:bg-[#334155]"
                  >
                    Study
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOrientation("white");
                      startDrillLine(currentChapter, mainlineIds, "white");
                      setPostImportNotice(null);
                    }}
                    className="rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[11px] font-bold text-[#0F172A] hover:bg-[#D97706]"
                  >
                    Drill
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      startDrillLine(currentChapter, mainlineIds, "both");
                      setPostImportNotice(null);
                    }}
                    className="rounded-lg bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] ring-1 ring-[#F59E0B]/40 hover:bg-[#334155]"
                  >
                    Both
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    onClick={() => setPostImportNotice(null)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#F59E0B]/20 hover:text-[#F8FAFC]"
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}

            {/* Studio Lesson Grid */}
            <div
              data-testid="studies-workspace-grid"
              className={`grid items-start gap-4 lg:grid-cols-12 lg:items-stretch lg:overflow-hidden ${
                postImportNotice
                  ? "lg:h-[calc(100dvh-246px)]"
                  : "lg:h-[calc(100dvh-178px)]"
              }`}
            >
              {/* Left: Board Stage */}
              <section
                data-testid="studies-board-section"
                className="flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#334155] bg-[#1E293B] p-1.5 shadow-2xs sm:p-2.5 lg:col-span-7 lg:h-full lg:overflow-hidden"
              >
                <div
                  data-testid="studies-board-column"
                  className="flex min-h-0 w-full flex-1 flex-col"
                >
                  <BoardContainer
                    asTrack
                    chromeOffset="13rem"
                    className="shrink-0"
                  >
                    {/* Top Mode & Sides Bar */}
                    <div className="mb-1.5 flex w-full flex-nowrap items-center justify-between gap-2">
                      <div
                        role="tablist"
                        aria-label="Study training mode"
                        className="inline-flex shrink-0 rounded-xl bg-[#0F172A] p-1"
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
                          className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-all sm:px-3 ${
                            mode === "learn"
                              ? "bg-[#1E293B] text-[#F8FAFC] shadow-xs"
                              : "text-[#94A3B8] hover:text-[#F8FAFC]"
                          }`}
                        >
                          Study Lesson
                        </button>
                        <button
                          id="mode-drill-btn"
                          role="tab"
                          type="button"
                          aria-selected={mode === "drill"}
                          onClick={() =>
                            startDrillLine(currentChapter, mainlineIds, drillSides)
                          }
                          className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-all sm:px-3 ${
                            mode === "drill"
                              ? "bg-[#F59E0B] text-[#0F172A] shadow-xs"
                              : "text-[#94A3B8] hover:text-[#F8FAFC]"
                          }`}
                        >
                          Memory Drill
                        </button>
                      </div>

                      {mode === "drill" ? (
                        <div className="inline-flex shrink-0 rounded-xl bg-[#0F172A] p-0.5 text-xs">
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
                              className={`whitespace-nowrap rounded-lg px-2.5 py-1 font-semibold transition-all ${
                                drillSides === opt.id
                                  ? "bg-[#1E293B] text-[#F8FAFC] shadow-2xs"
                                  : "text-[#94A3B8] hover:text-[#F8FAFC]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span
                          data-testid="studies-turn-badge"
                          className="shrink-0 whitespace-nowrap rounded-full bg-[#0F172A] px-2 py-1 text-[11px] font-semibold text-[#E2E8F0]"
                        >
                          {boardDerived.statusText}
                        </span>
                      )}
                    </div>

                    {/* Visual Drill Progress Meter */}
                    {mode === "drill" && (
                      <div className="mb-1.5 w-full">
                        <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[#94A3B8]">
                          <span>
                            Move {drillStep} of {Math.max(0, drillLineIds.length - 1)}
                          </span>
                          <span className="text-[#FBBF24]">{drillPct}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0F172A]">
                          <div
                            className="h-full rounded-full bg-[#F59E0B] transition-all duration-300"
                            style={{ width: `${drillPct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </BoardContainer>

                  <BoardStage breakpoint="lg">
                    {/* Framed 8x8 Chessground */}
                    <BoardContainer
                      chromeOffset="13rem"
                      fitBreakpoint="lg"
                      testId="studies-board-wrap"
                      className="relative"
                    >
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
                          className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-slate-950/55 p-4 backdrop-blur-xs"
                        >
                          <div className="w-full max-w-xs rounded-2xl bg-[#1E293B] p-5 shadow-2xl">
                            <p className="mb-3 text-center text-sm font-bold text-[#F8FAFC]">
                              Promote pawn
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
                                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[#0F172A]/80 px-3 py-2.5 text-sm font-semibold text-[#F8FAFC] ring-1 ring-[#334155] hover:bg-emerald-500/15 hover:ring-emerald-500"
                                >
                                  <span>{choice.glyph}</span>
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
                              className="mt-3 w-full py-1 text-xs font-medium text-[#94A3B8]"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </BoardContainer>
                  </BoardStage>

                  {/* Bottom Controls: Geometric Dock in Learn Mode / Coaching Drill Actions in Drill Mode */}
                  <BoardContainer
                    asTrack
                    chromeOffset="13rem"
                    className="mt-1 shrink-0"
                  >
                      {mode === "learn" ? (
                        <BoardDock
                          canBack={Boolean(currentNode?.parent_id)}
                          canForward={Boolean(currentNode?.children[0])}
                          onFirst={() => setActiveNodeId(currentChapter.root_id)}
                          onPrev={() => {
                            if (currentNode?.parent_id) {
                              setActiveNodeId(currentNode.parent_id);
                            }
                          }}
                          onNext={() => {
                            if (currentNode?.children[0]) {
                              setActiveNodeId(currentNode.children[0]);
                            }
                          }}
                          onLast={() => {
                            const line = buildLineFromNode(
                              currentChapter.nodes,
                              activeNodeId,
                            );
                            setActiveNodeId(line[line.length - 1] ?? activeNodeId);
                          }}
                          onFlip={() =>
                            setOrientation((o) =>
                              o === "white" ? "black" : "white",
                            )
                          }
                          onClearArrows={() => setClearShapesToken((t) => t + 1)}
                          theme={boardTheme}
                          onSelectTheme={setBoardTheme}
                        />
                      ) : (
                        <div className="mt-2 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[#334155] bg-slate-900/80 px-2.5 py-1.5">
                          <div className="flex items-center gap-2">
                            <button
                              id="drill-hint-btn"
                              type="button"
                              disabled={drillStep >= drillLineIds.length - 1}
                              onClick={giveDrillHint}
                              className="rounded-xl bg-[#1E293B] px-3.5 py-1.5 text-xs font-semibold text-[#E2E8F0] shadow-2xs ring-1 ring-[#334155] hover:bg-[#0F172A]/80 disabled:opacity-40"
                            >
                              Hint
                            </button>
                            <button
                              id="drill-reveal-btn"
                              type="button"
                              disabled={drillStep >= drillLineIds.length - 1}
                              onClick={revealDrillMove}
                              className="rounded-xl bg-[#1E293B] px-3.5 py-1.5 text-xs font-semibold text-[#E2E8F0] shadow-2xs ring-1 ring-[#334155] hover:bg-[#0F172A]/80 disabled:opacity-40"
                            >
                              Show Move
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setOrientation((o) =>
                                  o === "white" ? "black" : "white",
                                )
                              }
                              className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#334155]"
                            >
                              Flip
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
                              className="rounded-xl bg-[#0B0F1A] px-3.5 py-1.5 text-xs font-semibold text-white ring-1 ring-[#334155] hover:bg-[#334155]"
                            >
                              Restart
                            </button>
                          </div>
                        </div>
                      )}
                  </BoardContainer>
                </div>
              </section>

              {/* Right: Coach's Margin Insight & Figurine Lesson Flow */}
              <section className="flex min-h-0 flex-col gap-3 rounded-2xl border border-[#334155] bg-[#1E293B] p-4 shadow-2xs lg:col-span-5 lg:h-full lg:overflow-hidden">
                {/* Lesson Title & Eval Pill */}
                <div className="flex shrink-0 items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#FBBF24]">
                      {currentStudy.name}
                      {currentStudy.author_username
                        ? ` · @${currentStudy.author_username}`
                        : ""}
                    </p>
                    <h2 className="mt-0.5 truncate text-base font-bold tracking-tight text-[#F8FAFC] sm:text-lg">
                      {currentChapter.name}
                    </h2>
                    {(currentChapter.eco || currentChapter.opening) && (
                      <p className="mt-0.5 truncate text-xs text-[#94A3B8]">
                        {currentChapter.eco ? `${currentChapter.eco} · ` : ""}
                        {currentChapter.opening}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <label
                        htmlFor="study-chapter-result"
                        className="text-[11px] font-semibold text-[#94A3B8]"
                      >
                        Result:
                      </label>
                      <select
                        id="study-chapter-result"
                        aria-label="Chapter game result"
                        value={currentChapterResult}
                        onChange={(e) =>
                          updateCurrentChapterResult(e.target.value)
                        }
                        title={
                          currentChapterResult === "*"
                            ? "Not set in study PGN — select result"
                            : "Update chapter result"
                        }
                        className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold transition-colors focus:border-[#F59E0B] focus:outline-none ${
                          currentChapterResult === "*"
                            ? "border-[#F59E0B]/45 bg-[#F59E0B]/12 text-[#FBBF24] hover:border-amber-400"
                            : "border-[#334155] bg-[#0F172A]/80 text-[#F8FAFC] hover:border-[#F59E0B]"
                        }`}
                      >
                        <option value="*">Not set (*)</option>
                        <option value="1-0">1-0 (White won)</option>
                        <option value="0-1">0-1 (Black won)</option>
                        <option value="1/2-1/2">½-½ (Draw)</option>
                      </select>
                    </div>
                  </div>
                  {currentNode?.eval_text && (
                    <span className="shrink-0 rounded-xl bg-[#0B0F1A] px-2.5 py-1 font-mono text-xs font-bold text-white">
                      {currentNode.eval_text}
                    </span>
                  )}
                </div>

                {currentChapterStats && (
                  <div className="flex shrink-0 items-center gap-3 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200">
                    <span>
                      Completed <strong>{currentChapterStats.completed}×</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Best <strong>{currentChapterStats.bestAccuracy}%</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Streak <strong>{currentChapterStats.streak}</strong>
                    </span>
                  </div>
                )}

                {/* Editorial Coach Insight / Drill Feedback Card */}
                {mode === "drill" && drillFeedback && (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`max-h-28 shrink-0 overflow-y-auto rounded-xl p-3 text-xs leading-relaxed ${
                      drillFeedback.kind === "ok" ||
                      drillFeedback.kind === "done"
                        ? "bg-emerald-500/15 text-emerald-100 ring-1 ring-emerald-500/35"
                        : drillFeedback.kind === "miss"
                          ? "bg-[#F59E0B]/12 text-amber-100 ring-1 ring-[#F59E0B]/35"
                          : "bg-[#0F172A]/75 text-[#E2E8F0] ring-1 ring-[#334155]"
                    }`}
                  >
                    {drillFeedback.text}
                  </div>
                )}

                {mode === "learn" && currentNode?.comment && (
                  <div className="max-h-28 shrink-0 overflow-y-auto rounded-xl bg-[#0F172A]/75 p-3 ring-1 ring-[#334155]">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-xs font-bold text-[#FBBF24]">
                        {currentNode.san
                          ? `${formatMovePrefix(currentNode.ply, true)} ${formatFigurineSan(currentNode.san)}${currentNode.nag ?? ""}`
                          : "Coach Note"}
                      </span>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                        Coach Insight
                      </span>
                    </div>
                    <p className="whitespace-pre-line text-[12px] leading-relaxed text-[#E2E8F0]">
                      {currentNode.comment}
                    </p>
                  </div>
                )}

                {/* Figurine Lesson Flow & Variations */}
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="mb-2 flex shrink-0 items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                      {mode === "drill"
                        ? "Played so far"
                        : `Lesson Line · ${currentChapter.mainline_ply_count} plies`}
                    </span>
                    {mode === "learn" && currentChapter.comment_count > 0 && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8]">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        {currentChapter.comment_count} notes
                      </span>
                    )}
                  </div>

                  {mainlineIds.length <= 1 ? (
                    <div className="flex flex-1 items-center justify-center rounded-xl bg-[#0F172A]/75 py-8 text-center text-xs text-[#94A3B8] ring-1 ring-[#334155]">
                      Starting position chapter (no moves recorded yet).
                    </div>
                  ) : mode === "drill" ? (
                    <div className="max-h-48 shrink-0 overflow-y-auto rounded-xl bg-[#0F172A]/75 px-3 py-2 ring-1 ring-[#334155]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {drillLineIds.slice(1, drillStep + 1).map((nid) => {
                          const node = currentChapter.nodes[nid];
                          if (!node) return null;
                          return (
                            <span
                              key={nid}
                              className="rounded-lg bg-[#1E293B] px-2.5 py-1 text-xs font-semibold text-[#F8FAFC] ring-1 ring-[#334155]"
                            >
                              <span className="mr-1 font-mono text-[11px] text-[#94A3B8]">
                                {formatMovePrefix(node.ply)}
                              </span>
                              {formatFigurineSan(node.san ?? "")}
                            </span>
                          );
                        })}
                        {drillStep < drillLineIds.length - 1 && (
                          <span className="rounded-lg bg-[#4338CA]/12 px-2.5 py-1 text-xs font-semibold text-[#FBBF24]">
                            Your turn ({boardDerived.turnColor === "white" ? "White" : "Black"})
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#334155] bg-[#1E293B]">
                      <div className="grid shrink-0 grid-cols-[2.75rem_1fr_1fr] border-b border-[#334155] bg-[#0F172A] px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                        <span className="pr-2 text-right">#</span>
                        <span className="px-2">White</span>
                        <span className="px-2">Black</span>
                      </div>
                      <div
                        data-testid="studies-lesson-scroll"
                        className="min-h-0 flex-1 divide-y divide-[#334155]/60 overflow-y-auto"
                      >
                        {(() => {
                          const startIsBlack =
                            (currentChapter.initial_fen.split(" ")[1] ?? "w") ===
                            "b";
                          const rows: {
                            moveNumber: number;
                            whiteId?: string;
                            blackId?: string;
                          }[] = [];
                          for (const nid of mainlineIds.slice(1)) {
                            const node = currentChapter.nodes[nid];
                            if (!node) continue;
                            const isWhiteMove = startIsBlack
                              ? node.ply % 2 === 0
                              : node.ply % 2 === 1;
                            if (isWhiteMove) {
                              rows.push({
                                moveNumber: rows.length + 1,
                                whiteId: nid,
                              });
                            } else if (
                              rows.length === 0 ||
                              rows[rows.length - 1].blackId
                            ) {
                              rows.push({
                                moveNumber: rows.length + 1,
                                blackId: nid,
                              });
                            } else {
                              rows[rows.length - 1].blackId = nid;
                            }
                          }

                          const renderMoveCell = (nid?: string) => {
                            if (!nid) return <span className="px-2 py-1" />;
                            const node = currentChapter.nodes[nid];
                            if (!node) return <span className="px-2 py-1" />;
                            const isSelected = activeNodeId === nid;
                            return (
                              <button
                                ref={isSelected ? activeMoveRef : null}
                                type="button"
                                onClick={() => setActiveNodeId(nid)}
                                className={`flex items-center justify-between gap-1 rounded-lg px-2 py-1 text-left text-[13px] font-semibold tracking-tight transition-all ${
                                  isSelected
                                    ? "bg-[#F59E0B] text-[#0F172A] shadow-xs"
                                    : node.comment
                                      ? "bg-emerald-500/15 text-[#F8FAFC] hover:bg-emerald-500/20"
                                      : "text-[#F8FAFC] hover:bg-[#0F172A]"
                                }`}
                              >
                                <span className="truncate">
                                  {formatFigurineSan(node.san ?? "")}
                                  {node.nag ?? ""}
                                </span>
                                {node.comment && (
                                  <span
                                    title="Coach note"
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                      isSelected
                                        ? "bg-[#1E293B]"
                                        : "bg-emerald-500"
                                    }`}
                                  />
                                )}
                              </button>
                            );
                          };

                          return rows.map((row) => {
                            const rowVariations: {
                              parent: StudyNode;
                              varStartId: string;
                            }[] = [];
                            for (const nid of [row.whiteId, row.blackId]) {
                              if (!nid) continue;
                              const node = currentChapter.nodes[nid];
                              const parent = node?.parent_id
                                ? currentChapter.nodes[node.parent_id]
                                : null;
                              if (parent && parent.children.length > 1) {
                                for (const varStartId of parent.children.slice(
                                  1,
                                )) {
                                  rowVariations.push({ parent, varStartId });
                                }
                              }
                            }

                            return (
                              <div key={`${row.moveNumber}-${row.whiteId ?? row.blackId}`}>
                                <div className="grid grid-cols-[2.75rem_1fr_1fr] items-center gap-1 px-2 py-1">
                                  <span className="pr-2 text-right font-mono text-[11px] text-[#94A3B8]">
                                    {row.moveNumber}.
                                  </span>
                                  {renderMoveCell(row.whiteId)}
                                  {renderMoveCell(row.blackId)}
                                </div>

                                {rowVariations.map(({ parent, varStartId }) => {
                                  const varLine = buildLineFromNode(
                                    currentChapter.nodes,
                                    varStartId,
                                  );
                                  return (
                                    <div
                                      key={varStartId}
                                      className="mx-2 mb-1.5 flex flex-wrap items-center gap-1 rounded-xl bg-[#0F172A]/75 p-2 text-xs ring-1 ring-[#334155]"
                                    >
                                      <span className="mr-1 text-[11px] font-semibold text-[#94A3B8]">
                                        Alt line:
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
                                            className={`rounded-md px-1.5 py-0.5 font-medium transition-colors ${
                                              vSel
                                                ? "bg-[#F59E0B] text-[#0F172A]"
                                                : "text-[#E2E8F0] hover:bg-[#334155]"
                                            }`}
                                          >
                                            {formatMovePrefix(
                                              vNode.ply,
                                              vIdx === 0,
                                            )}{" "}
                                            {formatFigurineSan(vNode.san ?? "")}
                                            {vNode.nag ?? ""}
                                          </button>
                                        );
                                      })}
                                      <button
                                        type="button"
                                        onClick={() => {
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
                                        className="ml-auto rounded-lg bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#FBBF24] hover:bg-emerald-500/20"
                                      >
                                        Drill branch
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          });
                        })()}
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
            className="fixed bottom-20 right-4 z-40 rounded-2xl bg-[#0B0F1A] px-4 py-2.5 text-xs font-medium text-white shadow-xl lg:bottom-6 lg:right-6"
          >
            {toast}
          </div>
        )}
      </main>
    </AppShell>
  );
}
