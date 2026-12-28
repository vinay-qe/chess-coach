"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Chess } from "chess.js";
import { loadByokSettings } from "@/lib/aow/byokStorage";
import { apiFetch } from "@/lib/api/client";
import {
  applyOcrCandidateFix,
  dropOcrTokenAt,
  extractScoresheetMovesWithFallback,
  fileToCompressedDataUrl,
  tokenizeOcrMoves,
  validateAndRepairOcrTokens,
  type OcrReviewState,
} from "@/lib/chess/scoresheetOcr";
import {
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import { stageOtbPhotoBlob } from "@/lib/storage/offlineDb";
import {
  enqueueOfflineMutation,
  removeOfflineMutationByPhotoBlobId,
} from "@/lib/storage/offlineSync";
import { OPENINGS_EVENT, setStudioHandoff } from "@/lib/training/hub";

interface ImportScanModalProps {
  open: boolean;
  onClose: () => void;
  defaultPlayerName: string;
  inline?: boolean;
}

type ModalTab = "otb" | "pgn";

function buildOcrSummaryText(
  review: OcrReviewState,
  metaSuffix: string,
): { tone: "ok" | "warn"; text: string } {
  const total = review.rawTokens.length || review.plies.length;
  const issueCount = review.redCount + review.suspectCount;
  if (issueCount > 0) {
    const firstRed = review.plies.find((p) => p.status === "red");
    return {
      tone: "warn",
      text: `Read ${total} moves (${review.greenCount} verified · ${review.ambiguousCount} ambiguous${firstRed ? ` · first error "${firstRed.rawToken}"` : ""})${metaSuffix}. Tap any highlighted move to fix.`,
    };
  }
  if (review.amberCount > 0) {
    return {
      tone: "ok",
      text: `✓ All ${total} moves legal (${review.greenCount} verified · ${review.amberCount} repaired)${metaSuffix} — tap any chip to edit or open in Studio.`,
    };
  }
  return {
    tone: "ok",
    text: `✓ All ${review.greenCount} moves verified legal${metaSuffix} — ready for Studio.`,
  };
}

export function ImportScanModal({
  open,
  onClose,
  defaultPlayerName,
  inline = false,
}: ImportScanModalProps) {
  const router = useRouter();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fixPanelRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<ModalTab>("otb");
  const [eventTitle, setEventTitle] = useState("");
  const [whiteName, setWhiteName] = useState(defaultPlayerName);
  const [blackName, setBlackName] = useState("");
  const [result, setResult] = useState<"1-0" | "0-1" | "1/2-1/2" | "*">("*");
  const [movesText, setMovesText] = useState("");
  const [showRawEditor, setShowRawEditor] = useState(false);
  const [ocrReview, setOcrReview] = useState<OcrReviewState | null>(null);
  const [selectedReviewPly, setSelectedReviewPly] = useState<number | null>(null);
  const [inlineEditDraft, setInlineEditDraft] = useState<{
    plyIndex: number;
    value: string;
  } | null>(null);
  const [showFullPhotoPreview, setShowFullPhotoPreview] = useState(false);
  const [photoLightboxOpen, setPhotoLightboxOpen] = useState(false);
  const [photoZoom, setPhotoZoom] = useState<1 | 1.5 | 2>(1);

  useEffect(() => {
    if (selectedReviewPly !== null) {
      fixPanelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [selectedReviewPly, ocrReview]);
  const [rawPgnOrFen, setRawPgnOrFen] = useState("");
  const [stagedPhoto, setStagedPhoto] = useState<{
    id: string;
    fileName: string;
    sizeBytes: number;
    previewUrl: string;
    file: File;
  } | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgressLabel, setOcrProgressLabel] = useState<string | null>(null);
  const [ocrNotice, setOcrNotice] = useState<{
    tone: "ok" | "info" | "warn";
    text: string;
    needsByokKey?: boolean;
    byokTipLabel?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleCameraCapture(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setOcrNotice(null);
    setOcrReview(null);
    setSelectedReviewPly(null);
    setShowFullPhotoPreview(false);
    setPhotoLightboxOpen(false);
    setPhotoZoom(1);
    try {
      const meta = await stageOtbPhotoBlob(file);
      const previewUrl = URL.createObjectURL(file);
      setStagedPhoto({
        id: meta.id,
        fileName: meta.fileName,
        sizeBytes: meta.sizeBytes,
        previewUrl,
        file,
      });
      enqueueOfflineMutation({
        kind: "otb_photo",
        payload: { blobId: meta.id, fileName: meta.fileName },
        isOnline: typeof navigator === "undefined" ? true : navigator.onLine,
      });
    } catch {
      setError("Could not stage scoresheet photo locally.");
    }
    e.target.value = "";
  }

  function focusNextIssue(review: OcrReviewState) {
    const firstRed = review.plies.find((p) => p.status === "red");
    const firstSuspect = review.plies.find((p) => p.status === "suspect");
    const firstAmbigAmber = review.plies.find(
      (p) => p.status === "amber" && p.candidates.length > 1,
    );
    const firstAmber = review.plies.find((p) => p.status === "amber");
    setSelectedReviewPly(
      firstRed?.plyIndex ??
        firstSuspect?.plyIndex ??
        firstAmbigAmber?.plyIndex ??
        firstAmber?.plyIndex ??
        null,
    );
  }

  function handleNextAmbiguous() {
    if (!ocrReview) return;
    const issuePlies = ocrReview.plies.filter(
      (p) => p.status === "red" || p.status === "suspect" || p.status === "amber",
    );
    if (issuePlies.length === 0) return;
    const curIdx = issuePlies.findIndex((p) => p.plyIndex === selectedReviewPly);
    const nextPly = issuePlies[(curIdx + 1) % issuePlies.length];
    setSelectedReviewPly(nextPly.plyIndex);
  }

  function handlePickCandidate(plyIndex: number, chosenSan: string) {
    if (!ocrReview) return;
    const cleaned = chosenSan.trim();
    if (!cleaned) return;
    setError(null);
    const next = applyOcrCandidateFix(ocrReview, plyIndex, cleaned);
    setOcrReview(next);
    setMovesText(next.validPgn);
    focusNextIssue(next);
    const summary = buildOcrSummaryText(next, "");
    setOcrNotice(summary);
  }

  function handleDropToken(plyIndex: number) {
    if (!ocrReview) return;
    setError(null);
    const next = dropOcrTokenAt(ocrReview, plyIndex);
    setOcrReview(next.plies.length > 0 ? next : null);
    setMovesText(next.validPgn);
    focusNextIssue(next);
    if (next.plies.length === 0) {
      setOcrNotice({
        tone: "info",
        text: "Dropped the last OCR token. Run Auto-Read again or edit raw SAN.",
      });
    } else {
      setOcrNotice(buildOcrSummaryText(next, ""));
    }
  }

  function handleValidateRawMoves() {
    setError(null);
    const tokens = tokenizeOcrMoves(movesText);
    if (tokens.length === 0) {
      setOcrReview(null);
      setSelectedReviewPly(null);
      return;
    }
    const review = validateAndRepairOcrTokens(tokens);
    setOcrReview(review);
    if (review.redCount === 0) {
      setMovesText(review.validPgn);
    }
    focusNextIssue(review);
    setOcrNotice(buildOcrSummaryText(review, ""));
  }

  async function handleAutoReadOcr() {
    if (!stagedPhoto || ocrBusy) return;
    setError(null);
    const byok = loadByokSettings();
    setOcrBusy(true);
    setOcrProgressLabel("Preparing image…");
    setOcrNotice(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(stagedPhoto.file);
      const res = await extractScoresheetMovesWithFallback({
        imageDataUrl: dataUrl,
        byok,
        onProgress: setOcrProgressLabel,
      });
      const populated: string[] = [];
      if (res.white) {
        setWhiteName(res.white);
        populated.push(`White: ${res.white}`);
      }
      if (res.black) {
        setBlackName(res.black);
        populated.push(`Black: ${res.black}`);
      }
      if (res.result && res.result !== "*") {
        setResult(res.result);
        populated.push(`Result: ${res.result}`);
      }
      if (res.event && !eventTitle.trim()) {
        setEventTitle(res.event);
        populated.push(`Event: ${res.event}`);
      }
      const metaSuffix = populated.length > 0 ? ` (${populated.join(" · ")})` : "";
      const enginePrefix = `[${res.engineLabel}] `;
      const isLocal = res.engine === "local";
      if (res.review.plies.length > 0) {
        setOcrReview(res.review);
        setMovesText(res.review.validPgn);
        focusNextIssue(res.review);
        const summary = buildOcrSummaryText(res.review, metaSuffix);
        setOcrNotice({
          ...summary,
          text: `${enginePrefix}${summary.text}`,
          needsByokKey: isLocal && !byok.apiKey.trim(),
          byokTipLabel: "Add Vision/BYOK key for higher handwritten accuracy →",
        });
      } else if (populated.length > 0) {
        setOcrReview(null);
        setSelectedReviewPly(null);
        setOcrNotice({
          tone: "warn",
          text: `${enginePrefix}Read header details${metaSuffix}, but no readable SAN moves were verified. Open Photo in Studio → to enter moves on the board.`,
          needsByokKey: isLocal && !byok.apiKey.trim(),
          byokTipLabel: "Add Vision/BYOK key for handwritten sheets →",
        });
      } else {
        setOcrReview(null);
        setSelectedReviewPly(null);
        setOcrNotice({
          tone: "warn",
          text: isLocal
            ? `${enginePrefix}Offline Browser OCR could not read handwritten moves clearly. Add a Vision/BYOK key (or server GEMINI_API_KEY) for handwritten sheets, or click "Open Photo in Studio →" to enter moves beside your photo.`
            : `${enginePrefix}No readable SAN moves detected in the photo. Open Photo in Studio → to enter moves on the board.`,
          needsByokKey: isLocal && !byok.apiKey.trim(),
          byokTipLabel: "Configure Vision/BYOK Key →",
        });
      }
    } catch (err) {
      setOcrNotice({
        tone: "warn",
        text:
          err instanceof Error
            ? err.message
            : "OCR request failed — you can still open the photo in Studio.",
      });
    } finally {
      setOcrBusy(false);
      setOcrProgressLabel(null);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (tab === "otb" && ocrReview && ocrReview.redCount > 0) {
      setError(
        "Fix the highlighted red move by tapping a legal suggestion chip above (or edit raw SAN).",
      );
      return;
    }

    const resolvedWhite = whiteName.trim() || defaultPlayerName || "White";
    const resolvedBlack = blackName.trim() || "Opponent";
    const resolvedEvent = eventTitle.trim() || "OTB Tournament";
    const todayIso = new Date().toISOString().slice(0, 10);
    const pgnDate = todayIso.replace(/-/g, ".");
    const headersOnlyPgn = `[Event "${resolvedEvent}"]\n[Date "${pgnDate}"]\n[White "${resolvedWhite}"]\n[Black "${resolvedBlack}"]\n[Result "${result}"]`;

    // Photo-only handoff: let the user open their scoresheet photo right inside Analysis Studio
    if (
      tab === "otb" &&
      stagedPhoto &&
      !movesText.trim() &&
      !(ocrReview && ocrReview.plies.length > 0)
    ) {
      const hid = setStudioHandoff({
        pgn: `${headersOnlyPgn}\n\n${result}`,
        title: resolvedEvent,
        white: resolvedWhite,
        black: resolvedBlack,
        result,
        date: todayIso,
        source: "otb",
        photoBlobId: stagedPhoto.id,
        photoFileName: stagedPhoto.fileName,
      });
      onClose();
      router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
      return;
    }

    const payloadText =
      tab === "otb"
        ? `${headersOnlyPgn}\n\n${movesText.trim()}`
        : rawPgnOrFen.trim();

    if (!payloadText || (tab === "otb" && !movesText.trim())) {
      setError(
        tab === "otb"
          ? "Upload a scoresheet photo to open it in Studio, or click Edit raw SAN / PGN to enter moves."
          : "Paste a PGN game or a single-line FEN string.",
      );
      return;
    }

    let plyCount = 0;
    let parsedHeaders: Record<string, string> = {};
    try {
      if (!payloadText.includes("\n") && payloadText.split("/").length === 8) {
        new Chess(payloadText);
      } else {
        const parsed = new Chess();
        parsed.loadPgn(payloadText);
        plyCount = parsed.history().length;
        parsedHeaders = parsed.getHeaders();
        if (plyCount === 0 && !parsedHeaders.FEN) {
          throw new Error("No valid chess moves detected.");
        }
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Illegal move or malformed notation.",
      );
      return;
    }

    const onlineNow =
      typeof navigator === "undefined" ? true : navigator.onLine;
    let syncedOnline = false;

    if (onlineNow) {
      setBusy(true);
      try {
        await apiFetch("/games/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: payloadText }),
        });
        syncedOnline = true;
      } catch {
        // Local chess.js validation already succeeded; queue for FIFO replay
      } finally {
        setBusy(false);
      }
    }

    const resolvedWhiteName =
      tab === "otb" ? resolvedWhite : parsedHeaders.White || "White";
    const resolvedBlackName =
      tab === "otb" ? resolvedBlack : parsedHeaders.Black || "Black";
    const resolvedResultVal =
      tab === "otb" ? result : parsedHeaders.Result || "*";
    let savedId: string | undefined;

    if (plyCount > 0) {
      const existing = loadSavedWorkbenchGames();
      savedId = `otb-${Date.now()}`;
      const entry: SavedWorkbenchGame = {
        id: savedId,
        title:
          tab === "otb"
            ? resolvedEvent
            : parsedHeaders.Event || "Imported Game",
        white: resolvedWhiteName,
        black: resolvedBlackName,
        result: resolvedResultVal,
        date: todayIso,
        pgn: payloadText,
        plyCount,
        savedAt: new Date().toISOString(),
      };
      persistSavedWorkbenchGames([entry, ...existing]);
      if (!syncedOnline) {
        enqueueOfflineMutation({
          kind: "otb_game",
          payload: { id: savedId, pgn: payloadText, title: entry.title },
          isOnline: false,
        });
      }
      window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
      if (tab === "otb" && stagedPhoto) {
        removeOfflineMutationByPhotoBlobId(stagedPhoto.id);
      }
    }

    const hid = setStudioHandoff({
      pgn: payloadText,
      title:
        tab === "otb"
          ? resolvedEvent
          : parsedHeaders.Event || "Imported Position",
      white: resolvedWhiteName,
      black: resolvedBlackName,
      result: resolvedResultVal,
      date: todayIso,
      source: savedId ? "otb" : "scratchpad",
      sourceGameId: savedId,
      photoBlobId: tab === "otb" ? stagedPhoto?.id : undefined,
      photoFileName: tab === "otb" ? stagedPhoto?.fileName : undefined,
    });
    onClose();
    router.push(`/studio?handoff=${encodeURIComponent(hid)}`);
  }

  return (
    <div
      className={
        inline
          ? "w-full"
          : "fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F1A]/75 p-3 backdrop-blur-xs sm:p-4"
      }
      onClick={(e) => {
        if (!inline && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role={inline ? "region" : "dialog"}
        aria-modal={inline ? undefined : "true"}
        aria-labelledby="import-modal-title"
        data-testid={inline ? "import-page-card" : "import-modal-card"}
        className={
          inline
            ? "mx-auto flex max-h-[calc(100dvh-128px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[#1E293B] shadow-2xl ring-1 ring-[#334155]"
            : "flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-[#1E293B] shadow-2xl ring-1 ring-[#334155]"
        }
      >
        {/* Pinned Header */}
        <div className="shrink-0 border-b border-[#334155]/70 px-5 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="import-modal-title"
                className="text-base font-bold tracking-tight text-[#F8FAFC] sm:text-lg"
              >
                Scan OTB Scoresheet or Import PGN
              </h2>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Snap a scoresheet photo offline, record SAN moves, and launch Analysis Studio.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="shrink-0 rounded-lg p-1.5 text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl bg-[#0F172A] p-1">
            <button
              type="button"
              onClick={() => {
                setTab("otb");
                setError(null);
              }}
              className={`min-h-[34px] rounded-lg py-1.5 text-xs font-semibold transition-all ${
                tab === "otb"
                  ? "bg-[#1E293B] text-[#FBBF24] ring-1 ring-[#334155]"
                  : "text-[#CBD5E1] hover:text-[#F8FAFC]"
              }`}
            >
              OTB Scoresheet
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("pgn");
                setError(null);
              }}
              className={`min-h-[34px] rounded-lg py-1.5 text-xs font-semibold transition-all ${
                tab === "pgn"
                  ? "bg-[#1E293B] text-[#FBBF24] ring-1 ring-[#334155]"
                  : "text-[#CBD5E1] hover:text-[#F8FAFC]"
              }`}
            >
              Raw PGN or FEN
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-5 py-3">
            {tab === "otb" ? (
              <>
                {/* Native Mobile Camera Capture & Offline IndexedDB Blob Staging (TC-OTB-01) */}
                <div className="rounded-xl border border-dashed border-[#F59E0B]/45 bg-[#0F172A]/80 p-2.5">
                  <input
                    ref={cameraInputRef}
                    id="otb-camera-input"
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleCameraCapture}
                    className="sr-only"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#F8FAFC]">
                        OTB Scoresheet Photo (Saved Offline)
                      </p>
                      <p className="text-[11px] leading-snug text-[#94A3B8]">
                        Auto-read works out of the box (Hosted Vision or Offline Browser OCR), then tap amber/red chips to fix.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="otb-capture-upload-btn"
                      onClick={() => cameraInputRef.current?.click()}
                      className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
                    >
                      📷 Capture / Upload Image
                    </button>
                  </div>

                  {stagedPhoto && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-[#334155] bg-[#1E293B] p-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          title="Click to zoom full scoresheet photo"
                          data-testid="otb-photo-thumb-btn"
                          onClick={() => {
                            setPhotoZoom(1);
                            setPhotoLightboxOpen(true);
                          }}
                          className="shrink-0 overflow-hidden rounded-md ring-1 ring-[#475569] transition-all hover:ring-[#F59E0B]"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={stagedPhoto.previewUrl}
                            alt="Staged OTB scoresheet preview"
                            className="h-12 w-12 object-cover"
                          />
                        </button>
                        <div className="min-w-0 flex-1 text-[11px]">
                          <p className="truncate font-semibold text-[#F8FAFC]">
                            {stagedPhoto.fileName}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-emerald-300">
                              ✓ Saved offline ({Math.max(1, Math.round(stagedPhoto.sizeBytes / 1024))} KB · On this device)
                            </p>
                            <button
                              type="button"
                              data-testid="otb-toggle-full-photo-btn"
                              onClick={() => setShowFullPhotoPreview((v) => !v)}
                              className="font-semibold text-[#FBBF24] underline hover:text-[#FCD34D]"
                            >
                              {showFullPhotoPreview ? "Hide Full Photo" : "View Full Photo"}
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid="otb-ocr-extract-btn"
                          disabled={ocrBusy}
                          onClick={() => void handleAutoReadOcr()}
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25 disabled:opacity-60"
                        >
                          {ocrBusy ? (ocrProgressLabel || "Reading…") : "✨ Auto-Read Moves (Vision OCR)"}
                        </button>
                      </div>
                      {showFullPhotoPreview && (
                        <div
                          data-testid="otb-full-photo-preview"
                          className="max-h-56 overflow-auto rounded-lg border border-[#334155] bg-[#0F172A] p-1"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={stagedPhoto.previewUrl}
                            alt="Full OTB scoresheet reference"
                            onClick={() => {
                              setPhotoZoom(1);
                              setPhotoLightboxOpen(true);
                            }}
                            title="Click to open zoomable lightbox"
                            className="mx-auto w-full cursor-zoom-in rounded object-contain"
                          />
                        </div>
                      )}
                      {ocrNotice && (
                        <p
                          data-testid="otb-ocr-notice"
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug ${
                            ocrNotice.tone === "ok"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                              : ocrNotice.tone === "warn"
                                ? "border-amber-500/40 bg-amber-950/35 text-amber-200"
                                : "border-[#F59E0B]/35 bg-[#0F172A] text-[#CBD5E1]"
                          }`}
                        >
                          {ocrNotice.text}
                          {ocrNotice.needsByokKey && (
                            <>
                              {" "}
                              <Link
                                href="/settings?tab=agent"
                                data-testid="otb-ocr-configure-byok-link"
                                onClick={onClose}
                                className="font-semibold text-[#FBBF24] underline hover:text-[#FCD34D]"
                              >
                                {ocrNotice.byokTipLabel || "Configure BYOK Key →"}
                              </Link>
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                    Tournament &amp; Round
                  </label>
                  <input
                    type="text"
                    value={eventTitle}
                    onChange={(e) => setEventTitle(e.target.value)}
                    placeholder="Tournament name & round"
                    className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  />
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                      White
                    </label>
                    <input
                      type="text"
                      value={whiteName}
                      onChange={(e) => setWhiteName(e.target.value)}
                      placeholder={defaultPlayerName || "White player"}
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                      Black
                    </label>
                    <input
                      type="text"
                      value={blackName}
                      onChange={(e) => setBlackName(e.target.value)}
                      placeholder="Opponent name"
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                      Result
                    </label>
                    <select
                      value={result}
                      onChange={(e) =>
                        setResult(
                          e.target.value as "1-0" | "0-1" | "1/2-1/2" | "*",
                        )
                      }
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-base font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                    >
                      <option value="1-0">1-0 (White)</option>
                      <option value="0-1">0-1 (Black)</option>
                      <option value="1/2-1/2">½-½ (Draw)</option>
                      <option value="*">In progress (*)</option>
                    </select>
                  </div>
                </div>

                {/* Minimal-Input Full-Sheet OCR Review Flow */}
                <div className="space-y-2 rounded-xl border border-[#334155] bg-[#0F172A]/70 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums">
                      {ocrReview && ocrReview.plies.length > 0 ? (
                        <>
                          <span className="rounded-full border border-[#475569] bg-[#1E293B] px-2 py-0.5 text-[#E2E8F0]">
                            {ocrReview.rawTokens.length} Read
                          </span>
                          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                            ✓ {ocrReview.greenCount} Verified
                          </span>
                          <span className="rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2 py-0.5 text-[#FBBF24]">
                            ~ {ocrReview.amberCount} Repaired
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 ${
                              ocrReview.redCount + ocrReview.suspectCount > 0
                                ? "border-rose-500/50 bg-rose-500/20 text-rose-300"
                                : "border-[#334155] bg-[#1E293B] text-[#64748B]"
                            }`}
                          >
                            ! {ocrReview.redCount + ocrReview.suspectCount} Ambiguous
                          </span>
                        </>
                      ) : (
                        <span className="text-[11px] font-medium text-[#94A3B8]">
                          All moves extracted &amp; validated automatically after Auto-Read OCR.
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid="otb-toggle-raw-editor-btn"
                      onClick={() => setShowRawEditor((v) => !v)}
                      className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#1E293B] px-2 py-1 text-[10px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                    >
                      {showRawEditor ? "Hide raw SAN / PGN" : "Edit raw SAN / PGN"}
                    </button>
                  </div>

                  {ocrReview && ocrReview.plies.length > 0 && (
                    <div
                      data-testid="otb-ocr-review-strip"
                      className="space-y-2"
                    >
                      <div className="flex max-h-36 flex-wrap items-center gap-1 overflow-y-auto rounded-lg border border-[#334155]/80 bg-[#0F172A] p-2">
                        {ocrReview.plies.map((ply) => {
                          const isSelected = selectedReviewPly === ply.plyIndex;
                          const displayToken = ply.san ?? ply.rawToken;
                          const prefix =
                            ply.status === "red"
                              ? "! "
                              : ply.status === "suspect"
                                ? "? "
                                : "";
                          const label = `${ply.color === "w" ? `${ply.moveNumber}. ` : ""}${prefix}${displayToken}`;
                          const chipClass =
                            ply.status === "green"
                              ? isSelected
                                ? "border-emerald-400 bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400"
                                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                              : ply.status === "amber"
                                ? isSelected
                                  ? "border-[#F59E0B] bg-[#F59E0B]/25 text-[#FDE68A] ring-1 ring-[#F59E0B]"
                                  : "border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FBBF24] hover:bg-[#F59E0B]/25"
                                : ply.status === "red"
                                  ? isSelected
                                    ? "border-rose-400 bg-rose-500/35 text-rose-100 ring-1 ring-rose-400"
                                    : "border-rose-500/70 bg-rose-500/25 text-rose-200 hover:bg-rose-500/35"
                                  : ply.status === "suspect"
                                    ? isSelected
                                      ? "border-dashed border-amber-300 bg-amber-500/30 text-amber-100 ring-1 ring-amber-300"
                                      : "border-dashed border-amber-400/80 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                                    : isSelected
                                      ? "border-slate-300 bg-slate-700/80 text-white ring-1 ring-slate-300"
                                      : "border-[#334155] bg-[#1E293B]/60 text-[#CBD5E1] hover:border-[#64748B]";
                          return (
                            <button
                              key={ply.plyIndex}
                              type="button"
                              data-testid={`otb-ply-chip-${ply.plyIndex}`}
                              data-status={ply.status}
                              title={ply.repairReason ?? `Verified legal (${ply.rawToken}) — click to edit`}
                              onClick={() =>
                                setSelectedReviewPly(
                                  isSelected ? null : ply.plyIndex,
                                )
                              }
                              className={`cursor-pointer rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold transition-colors ${chipClass}`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>

                      {(() => {
                        const activePly =
                          selectedReviewPly !== null
                            ? ocrReview.plies.find((p) => p.plyIndex === selectedReviewPly)
                            : null;
                        if (!activePly) return null;
                        const totalIssues = ocrReview.plies.filter(
                          (p) => p.status === "red" || p.status === "suspect" || p.status === "amber",
                        ).length;
                        const inlineEditSan =
                          inlineEditDraft?.plyIndex === activePly.plyIndex
                            ? inlineEditDraft.value
                            : (activePly.san ?? activePly.rawToken);
                        return (
                          <div
                            ref={fixPanelRef}
                            data-testid="otb-fix-panel"
                            className={`space-y-1.5 rounded-lg border p-2 ${
                              activePly.status === "red"
                                ? "border-rose-500/45 bg-rose-950/30"
                                : activePly.status === "suspect" || activePly.status === "amber"
                                  ? "border-[#F59E0B]/45 bg-amber-950/25"
                                  : "border-[#334155] bg-[#1E293B]/70"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <p className="font-semibold text-[#F8FAFC]">
                                Move {activePly.moveNumber}
                                {activePly.color === "w" ? "." : "..."}{" "}
                                <span className="font-mono text-[#FBBF24]">
                                  {activePly.rawToken}
                                </span>
                                <span className="ml-1.5 font-normal text-[#CBD5E1]">
                                  — {activePly.repairReason ?? "Verified legal — edit if OCR read a different move"}
                                </span>
                              </p>
                              <div className="flex shrink-0 items-center gap-2">
                                {totalIssues > 1 && (
                                  <button
                                    type="button"
                                    data-testid="otb-next-ambiguous-btn"
                                    onClick={handleNextAmbiguous}
                                    className="rounded border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                                  >
                                    Next ambiguous →
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setSelectedReviewPly(null)}
                                  className="text-[10px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
                                >
                                  Dismiss
                                </button>
                              </div>
                            </div>

                            {activePly.candidates.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {activePly.candidates.map((cand, idx) => (
                                  <button
                                    key={cand}
                                    type="button"
                                    data-testid={`otb-candidate-chip-${cand}`}
                                    onClick={() => {
                                      setInlineEditDraft(null);
                                      handlePickCandidate(activePly.plyIndex, cand);
                                    }}
                                    className={`rounded-lg px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                                      idx === 0
                                        ? "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
                                        : "border border-[#475569] bg-[#1E293B] text-[#F8FAFC] hover:border-[#F59E0B]/70 hover:text-[#FBBF24]"
                                    }`}
                                  >
                                    {cand}
                                  </button>
                                ))}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                data-testid="otb-inline-edit-input"
                                value={inlineEditSan}
                                onChange={(e) =>
                                  setInlineEditDraft({
                                    plyIndex: activePly.plyIndex,
                                    value: e.target.value,
                                  })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    setInlineEditDraft(null);
                                    handlePickCandidate(activePly.plyIndex, inlineEditSan);
                                  }
                                }}
                                placeholder="Type SAN (e.g. Nd7)"
                                className="w-28 rounded-lg border border-[#475569] bg-[#0F172A] px-2 py-1 font-mono text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none"
                              />
                              <button
                                type="button"
                                data-testid="otb-inline-edit-apply"
                                onClick={() => {
                                  setInlineEditDraft(null);
                                  handlePickCandidate(activePly.plyIndex, inlineEditSan);
                                }}
                                className="rounded-lg border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                              >
                                Apply
                              </button>
                              <button
                                type="button"
                                data-testid="otb-drop-token-btn"
                                onClick={() => handleDropToken(activePly.plyIndex)}
                                className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1 text-[11px] font-semibold text-rose-200 transition-colors hover:border-rose-400 hover:bg-rose-900/50"
                              >
                                Drop stray token
                              </button>
                              <span className="text-[10px] text-[#94A3B8]">
                                One tap re-checks remaining moves
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {showRawEditor && (
                    <div className="space-y-1.5 pt-1">
                      <textarea
                        rows={3}
                        data-testid="otb-raw-san-textarea"
                        value={movesText}
                        onChange={(e) => setMovesText(e.target.value)}
                        placeholder="Enter SAN moves from scoresheet…"
                        className="w-full rounded-xl border border-[#475569] bg-[#0F172A] p-2.5 font-mono text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          data-testid="otb-validate-raw-btn"
                          onClick={handleValidateRawMoves}
                          className="rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-bold text-[#FBBF24] hover:bg-[#F59E0B]/25"
                        >
                          Validate SAN
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                  PGN or FEN String
                </label>
                <textarea
                  rows={6}
                  value={rawPgnOrFen}
                  onChange={(e) => setRawPgnOrFen(e.target.value)}
                  placeholder="Paste a full PGN scoresheet or a single-line FEN position..."
                  className="w-full rounded-xl border border-[#475569] bg-[#0F172A] p-2.5 font-mono text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                />
              </div>
            )}

            {error && (
              <p className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-medium text-[#F87171]">
                {error}
              </p>
            )}
          </div>

          {/* Pinned Single-Row Footer */}
          <div className="flex shrink-0 flex-nowrap items-center justify-end gap-2 border-t border-[#334155]/70 bg-[#1E293B] px-5 py-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] shrink-0 whitespace-nowrap rounded-xl border border-[#334155] bg-[#0F172A] px-3.5 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:bg-[#334155] hover:text-[#F8FAFC]"
            >
              Cancel
            </button>
            {tab === "otb" &&
              stagedPhoto &&
              !movesText.trim() &&
              !(ocrReview && ocrReview.plies.length > 0) && (
                <button
                  type="button"
                  data-testid="import-save-offline-btn"
                  onClick={onClose}
                  className="min-h-[36px] shrink-0 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
                >
                  Save Offline
                </button>
              )}
            <button
              type="submit"
              disabled={busy}
              data-testid="import-submit-btn"
              className="min-h-[36px] shrink-0 whitespace-nowrap rounded-xl bg-[#F59E0B] px-3.5 py-1.5 text-xs font-bold text-[#0F172A] shadow-xs transition-colors hover:bg-[#D97706] disabled:opacity-60"
            >
              {busy
                ? "Validating…"
                : tab === "otb" &&
                    stagedPhoto &&
                    !movesText.trim() &&
                    !(ocrReview && ocrReview.plies.length > 0)
                  ? "Open Photo in Studio →"
                  : "Validate & Open in Studio →"}
            </button>
          </div>
        </form>
      </div>

      {photoLightboxOpen && stagedPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full scoresheet photo viewer"
          data-testid="otb-photo-lightbox"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPhotoLightboxOpen(false);
          }}
          className="fixed inset-0 z-[70] flex flex-col bg-[#0B0F1A]/90 p-4 backdrop-blur-xs"
        >
          <div className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-[#334155] bg-[#1E293B] px-3.5 py-2">
            <span className="truncate text-xs font-bold text-[#F8FAFC]">
              Scoresheet Photo · {stagedPhoto.fileName}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {([1, 1.5, 2] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  data-testid={`otb-lightbox-zoom-${level}`}
                  onClick={() => setPhotoZoom(level)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold transition-colors ${
                    photoZoom === level
                      ? "bg-[#F59E0B] text-[#0F172A]"
                      : "border border-[#475569] bg-[#0F172A] text-[#CBD5E1] hover:text-[#F8FAFC]"
                  }`}
                >
                  {level}×
                </button>
              ))}
              <button
                type="button"
                data-testid="otb-lightbox-close-btn"
                onClick={() => setPhotoLightboxOpen(false)}
                className="ml-1 rounded-lg border border-[#475569] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
              >
                Close
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-[#334155] bg-[#0F172A] p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={stagedPhoto.previewUrl}
              alt="Full OTB scoresheet zoomed view"
              style={{ width: `${photoZoom * 100}%`, maxWidth: "none" }}
              className="mx-auto block rounded-lg"
            />
          </div>
        </div>
      )}
    </div>
  );
}
