"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Chess } from "chess.js";
import { loadByokSettings } from "@/lib/aow/byokStorage";
import { apiFetch } from "@/lib/api/client";
import {
  extractScoresheetMovesWithByok,
  fileToCompressedDataUrl,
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

export function ImportScanModal({
  open,
  onClose,
  defaultPlayerName,
  inline = false,
}: ImportScanModalProps) {
  const router = useRouter();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<ModalTab>("otb");
  const [eventTitle, setEventTitle] = useState("");
  const [federation, setFederation] = useState<"CFC" | "FIDE">("CFC");
  const [whiteName, setWhiteName] = useState(defaultPlayerName);
  const [blackName, setBlackName] = useState("");
  const [result, setResult] = useState<"1-0" | "0-1" | "1/2-1/2" | "*">("*");
  const [movesText, setMovesText] = useState("");
  const [rawPgnOrFen, setRawPgnOrFen] = useState("");
  const [stagedPhoto, setStagedPhoto] = useState<{
    id: string;
    fileName: string;
    sizeBytes: number;
    previewUrl: string;
    file: File;
  } | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrNotice, setOcrNotice] = useState<{
    tone: "ok" | "info" | "warn";
    text: string;
    needsByokKey?: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleCameraCapture(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setOcrNotice(null);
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

  async function handleAutoReadOcr() {
    if (!stagedPhoto || ocrBusy) return;
    setError(null);
    const byok = loadByokSettings();
    if (!byok.apiKey.trim()) {
      setOcrNotice({
        tone: "info",
        needsByokKey: true,
        text: 'Add a Vision-capable BYOK key to auto-read player names, result & SAN moves from your photo — or click "Open Photo in Studio →" below to enter moves beside your photo.',
      });
      return;
    }
    setOcrBusy(true);
    setOcrNotice(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(stagedPhoto.file);
      const res = await extractScoresheetMovesWithByok(dataUrl, byok);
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
      if (res.validPgn) {
        setMovesText(res.validPgn);
        setOcrNotice({
          tone: res.flaggedToken ? "warn" : "ok",
          text: res.flaggedToken
            ? `Read ${res.validSanMoves.length} legal moves${metaSuffix} — stopped at unclear token "${res.flaggedToken}". Review & finish below.`
            : `✓ Read ${res.validSanMoves.length} legal moves${metaSuffix} — review & edit below.`,
        });
      } else if (populated.length > 0) {
        setOcrNotice({
          tone: "warn",
          text: `Read header details${metaSuffix}, but no readable SAN moves were verified. Open Photo in Studio → to enter moves on the board.`,
        });
      } else {
        setOcrNotice({
          tone: "warn",
          text: res.flaggedToken
            ? `Could not verify move "${res.flaggedToken}" from the photo. Open Photo in Studio → to enter moves directly on the board.`
            : "No readable SAN moves detected in the photo. Open Photo in Studio → to enter moves on the board.",
        });
      }
    } catch (err) {
      setOcrNotice({
        tone: "warn",
        text:
          err instanceof Error
            ? err.message
            : "Vision OCR request failed — you can still open the photo in Studio.",
      });
    } finally {
      setOcrBusy(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const resolvedWhite = whiteName.trim() || defaultPlayerName || "White";
    const resolvedBlack = blackName.trim() || "Opponent";
    const resolvedEvent = eventTitle.trim() || "OTB Tournament";
    const todayIso = new Date().toISOString().slice(0, 10);
    const pgnDate = todayIso.replace(/-/g, ".");
    const headersOnlyPgn = `[Event "${resolvedEvent} (${federation})"]\n[Date "${pgnDate}"]\n[White "${resolvedWhite}"]\n[Black "${resolvedBlack}"]\n[Result "${result}"]`;

    // Photo-only handoff: let the user open their scoresheet photo right inside Analysis Studio
    if (tab === "otb" && stagedPhoto && !movesText.trim()) {
      setStudioHandoff({
        pgn: `${headersOnlyPgn}\n\n${result}`,
        title: `${resolvedEvent} (${federation})`,
        white: resolvedWhite,
        black: resolvedBlack,
        result,
        date: todayIso,
        source: "otb",
        photoBlobId: stagedPhoto.id,
        photoFileName: stagedPhoto.fileName,
      });
      onClose();
      router.push("/studio");
      return;
    }

    const payloadText =
      tab === "otb"
        ? `${headersOnlyPgn}\n\n${movesText.trim()}`
        : rawPgnOrFen.trim();

    if (!payloadText || (tab === "otb" && !movesText.trim())) {
      setError(
        tab === "otb"
          ? "Upload a scoresheet photo to open it in Studio, or enter the SAN moves below."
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
            ? `${resolvedEvent} (${federation})`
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

    setStudioHandoff({
      pgn: payloadText,
      title:
        tab === "otb"
          ? `${resolvedEvent} (${federation})`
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
    router.push("/studio");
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
            ? "mx-auto flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[#1E293B] shadow-2xl ring-1 ring-[#334155]"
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
              OTB Scoresheet (CFC / FIDE)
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
                        Saved locally in IndexedDB. Auto-read header &amp; SAN moves with Vision/BYOK, or open beside the board.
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
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={stagedPhoto.previewUrl}
                          alt="Staged OTB scoresheet preview"
                          className="h-12 w-12 shrink-0 rounded-md object-cover ring-1 ring-[#475569]"
                        />
                        <div className="min-w-0 flex-1 text-[11px]">
                          <p className="truncate font-semibold text-[#F8FAFC]">
                            {stagedPhoto.fileName}
                          </p>
                          <p className="text-emerald-300">
                            ✓ Saved offline ({Math.max(1, Math.round(stagedPhoto.sizeBytes / 1024))} KB · IndexedDB)
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="otb-ocr-extract-btn"
                          disabled={ocrBusy}
                          onClick={() => void handleAutoReadOcr()}
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/25 disabled:opacity-60"
                        >
                          {ocrBusy ? "Reading…" : "✨ Auto-Read Moves (Vision OCR)"}
                        </button>
                      </div>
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
                                Configure BYOK Key →
                              </Link>
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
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
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                      Federation
                    </label>
                    <select
                      value={federation}
                      onChange={(e) =>
                        setFederation(e.target.value as "CFC" | "FIDE")
                      }
                      className="w-full rounded-xl border border-[#475569] bg-[#0F172A] px-3 py-1.5 text-base font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                    >
                      <option value="CFC">CFC</option>
                      <option value="FIDE">FIDE</option>
                    </select>
                  </div>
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

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                    Moves (SAN)
                  </label>
                  <textarea
                    rows={3}
                    value={movesText}
                    onChange={(e) => setMovesText(e.target.value)}
                    placeholder="Enter SAN moves from scoresheet…"
                    className="w-full rounded-xl border border-[#475569] bg-[#0F172A] p-2.5 font-mono text-base text-[#F8FAFC] placeholder:text-[#94A3B8] focus:border-[#F59E0B] focus:outline-none sm:text-xs"
                  />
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
            {tab === "otb" && stagedPhoto && !movesText.trim() && (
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
                : tab === "otb" && stagedPhoto && !movesText.trim()
                  ? "Open Photo in Studio →"
                  : "Validate & Open in Studio →"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
