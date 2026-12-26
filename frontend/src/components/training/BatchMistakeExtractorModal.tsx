"use client";

import { useEffect, useRef, useState } from "react";
import { StockfishWorkerEngine } from "@/lib/chess/stockfishWorker";
import {
  COGNITIVE_FAILURE_TAG_META,
  COGNITIVE_FAILURE_TAG_ORDER,
  createEmptyTagCounts,
  extractBatchMistakesFromPgns,
  isCognitiveFailureTag,
  splitMultiGamePgn,
  type BatchExtractProgress,
  type CognitiveFailureTag,
} from "@/lib/chess/wasmMistakeExtractor";
import { formatFigurineSan } from "@/lib/chess/workbench";
import {
  saveWasmExtractedMistakes,
  type MistakePuzzleItem,
} from "@/lib/training/hub";
import { GoldButton, SlateButton } from "@/components/ui/vyuham/VyuhamPrimitives";

interface BatchMistakeExtractorModalProps {
  open: boolean;
  onClose: () => void;
  onExtracted: (mistakes: MistakePuzzleItem[]) => void;
}

export function BatchMistakeExtractorModal({
  open,
  onClose,
  onExtracted,
}: BatchMistakeExtractorModalProps) {
  const [rawPgn, setRawPgn] = useState("");
  const [sideFilter, setSideFilter] = useState<"both" | "white" | "black">("both");
  const [depth, setDepth] = useState<10 | 12>(10);
  const [minCpLoss, setMinCpLoss] = useState<100 | 150 | 200>(100);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<BatchExtractProgress | null>(null);
  const [tagCounts, setTagCounts] = useState<Record<CognitiveFailureTag, number>>(
    createEmptyTagCounts(),
  );
  const [extracted, setExtracted] = useState<MistakePuzzleItem[]>([]);
  const [scanMeta, setScanMeta] = useState<{
    gamesScanned: number;
    pliesEvaluated: number;
    aborted: boolean;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const engineRef = useRef<StockfishWorkerEngine | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !scanning) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open, scanning]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      engineRef.current?.terminate();
      engineRef.current = null;
    };
  }, []);

  if (!open) return null;

  const detectedGames = rawPgn.trim() ? splitMultiGamePgn(rawPgn).length : 0;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      setRawPgn((prev) => (prev.trim() ? `${prev.trim()}\n\n${text.trim()}` : text));
    } catch {
      setError("Could not read that PGN file. Please paste the PGN text directly.");
    } finally {
      e.target.value = "";
    }
  }

  async function handleRunScan() {
    if (scanning) return;
    if (!rawPgn.trim() || detectedGames === 0) {
      setError("Paste or upload at least one valid PGN game before running the scan.");
      return;
    }

    setError(null);
    setScanning(true);
    setExtracted([]);
    setScanMeta(null);
    setTagCounts(createEmptyTagCounts());
    setProgress(null);

    const controller = new AbortController();
    abortRef.current = controller;
    let engine: StockfishWorkerEngine | null = null;

    try {
      engine = new StockfishWorkerEngine({
        topLines: 2,
        onError: (msg) => {
          setError(`Stockfish WASM error: ${msg}`);
        },
      });
      engineRef.current = engine;

      const summary = await extractBatchMistakesFromPgns(
        rawPgn,
        {
          evaluatePosition: async (fen, evalDepth) => {
            const res = await engine!.evaluateOnce(fen, evalDepth);
            return {
              score: res.score,
              bestMoveUci: res.bestMoveUci,
              pvUci: res.lines[0]?.pvUci ?? [],
              topLinesSan: res.lines
                .map((l) => l.pvSan.slice(0, 4).join(" "))
                .filter(Boolean),
              depth: res.depth,
            };
          },
        },
        {
          sideFilter,
          minCpLoss,
          depth,
          signal: controller.signal,
          onProgress: (p) => {
            setProgress(p);
            setTagCounts(p.tagCounts);
          },
        },
      );

      setTagCounts(summary.tagCounts);
      setExtracted(summary.mistakes);
      setScanMeta({
        gamesScanned: summary.gamesScanned,
        pliesEvaluated: summary.pliesEvaluated,
        aborted: summary.aborted,
      });

      if (summary.mistakes.length > 0) {
        saveWasmExtractedMistakes(summary.mistakes);
        onExtracted(summary.mistakes);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Batch Stockfish WASM scan failed unexpectedly.",
      );
    } finally {
      engine?.terminate();
      engineRef.current = null;
      abortRef.current = null;
      setScanning(false);
    }
  }

  function handleCancel() {
    abortRef.current?.abort();
  }

  const pct =
    progress && progress.totalPlies > 0
      ? Math.min(
          100,
          Math.round(
            ((progress.gameIndex - 1 + progress.plyIndex / progress.totalPlies) /
              Math.max(1, progress.totalGames)) *
              100,
          ),
        )
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#020617]/80 p-4 backdrop-blur-xs"
      onClick={() => {
        if (!scanning) onClose();
      }}
    >
      <div
        id="batch-mistake-extractor-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Client-Side Stockfish WASM Batch Mistake Extractor"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#334155] bg-[#1E293B] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#334155] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-sm font-bold uppercase tracking-wider text-[#FBBF24]">
              Batch Mistake Extractor · Stockfish 19 WASM
            </h2>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              100% client-side Top Lines scan with 4 cognitive failure tags — zero server cost.
            </p>
          </div>
          <button
            type="button"
            disabled={scanning}
            aria-label="Close Batch Mistake Extractor"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#334155] bg-[#0F172A] text-xs font-bold text-[#CBD5E1] transition-colors hover:border-[#F59E0B] hover:text-[#FBBF24] disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          {/* Upload + PGN Textarea */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="batch-pgn-textarea"
                className="text-xs font-semibold text-[#F8FAFC]"
              >
                Multi-Game PGN Input{" "}
                <span className="font-mono text-[11px] font-normal tabular-nums text-[#94A3B8]">
                  ({detectedGames} {detectedGames === 1 ? "game" : "games"} detected)
                </span>
              </label>
              <label className="cursor-pointer rounded-lg border border-[#334155] bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:border-[#F59E0B]">
                Upload .pgn / .txt
                <input
                  id="batch-pgn-file-input"
                  type="file"
                  accept=".pgn,.txt,text/plain"
                  disabled={scanning}
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            </div>
            <textarea
              id="batch-pgn-textarea"
              value={rawPgn}
              disabled={scanning}
              onChange={(e) => {
                setRawPgn(e.target.value);
                setError(null);
              }}
              rows={5}
              placeholder="Paste one or more PGNs (clock annotations [%clk ...] unlock Panic detection)…"
              className="w-full rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 font-mono text-xs text-[#E2E8F0] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none disabled:opacity-60"
            />
          </div>

          {/* Scan Options */}
          <div className="grid gap-2.5 rounded-xl border border-[#334155] bg-[#0F172A]/75 p-3 sm:grid-cols-3">
            <label className="space-y-1 text-[11px]">
              <span className="block font-semibold uppercase tracking-wide text-[#94A3B8]">
                Side to Analyze
              </span>
              <select
                value={sideFilter}
                disabled={scanning}
                onChange={(e) =>
                  setSideFilter(e.target.value as "both" | "white" | "black")
                }
                className="w-full rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                <option value="both">Both sides</option>
                <option value="white">White only</option>
                <option value="black">Black only</option>
              </select>
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="block font-semibold uppercase tracking-wide text-[#94A3B8]">
                Engine Depth
              </span>
              <select
                value={depth}
                disabled={scanning}
                onChange={(e) => setDepth(Number(e.target.value) as 10 | 12)}
                className="w-full rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                <option value={10}>Fast (Depth 10)</option>
                <option value={12}>Balanced (Depth 12)</option>
              </select>
            </label>

            <label className="space-y-1 text-[11px]">
              <span className="block font-semibold uppercase tracking-wide text-[#94A3B8]">
                Flag Threshold
              </span>
              <select
                value={minCpLoss}
                disabled={scanning}
                onChange={(e) =>
                  setMinCpLoss(Number(e.target.value) as 100 | 150 | 200)
                }
                className="w-full rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
              >
                <option value={100}>≥ 100 cp (Mistakes+)</option>
                <option value={150}>≥ 150 cp (Sharp+)</option>
                <option value={200}>≥ 200 cp (Blunders)</option>
              </select>
            </label>
          </div>

          {/* 4 Cognitive Failure Tag Pills (Live Summary) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {COGNITIVE_FAILURE_TAG_ORDER.map((tag) => {
              const meta = COGNITIVE_FAILURE_TAG_META[tag];
              const count = tagCounts[tag];
              return (
                <span
                  key={tag}
                  title={meta.shortHint}
                  data-testid={`batch-tag-pill-${tag.toLowerCase().replaceAll(" ", "-")}`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${
                    count > 0
                      ? meta.badgeClass
                      : "border-[#334155] bg-[#0F172A]/60 text-[#94A3B8]"
                  }`}
                >
                  <span>{meta.label}</span>
                  <span className="font-mono font-bold tabular-nums">{count}</span>
                </span>
              );
            })}
          </div>

          {/* Progress Bar */}
          {scanning && (
            <div
              data-testid="batch-scan-progress"
              className="space-y-1.5 rounded-xl border border-[#F59E0B]/40 bg-[#0F172A]/85 p-3"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-semibold text-[#FBBF24]">
                  {progress
                    ? `Scanning Game ${progress.gameIndex}/${progress.totalGames} · Ply ${progress.plyIndex}/${progress.totalPlies}`
                    : "Initializing Stockfish 19 WASM worker…"}
                </span>
                <span className="shrink-0 font-mono font-bold tabular-nums text-[#F8FAFC]">
                  {pct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                <div
                  className="h-full rounded-full bg-[#F59E0B] transition-all duration-200"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/45 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          {/* Extracted Results */}
          {scanMeta && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#F8FAFC]">
                  {scanMeta.aborted ? "Scan stopped — " : "Scan complete — "}
                  <span className="font-mono tabular-nums text-[#FBBF24]">
                    {extracted.length}
                  </span>{" "}
                  flagged across{" "}
                  <span className="font-mono tabular-nums">
                    {scanMeta.gamesScanned}
                  </span>{" "}
                  {scanMeta.gamesScanned === 1 ? "game" : "games"} (
                  <span className="font-mono tabular-nums">
                    {scanMeta.pliesEvaluated}
                  </span>{" "}
                  plies)
                </span>
              </div>

              {extracted.length > 0 ? (
                <div
                  data-testid="batch-extracted-list"
                  className="max-h-56 space-y-1.5 overflow-y-auto pr-1"
                >
                  {extracted.map((item) => {
                    const tag = isCognitiveFailureTag(item.cognitiveCause)
                      ? item.cognitiveCause
                      : null;
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-mono font-bold text-[#F87171]">
                              {formatFigurineSan(item.playedSan)}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-[#94A3B8]">
                              {item.evalBeforeAfter}
                            </span>
                            <span className="truncate text-[11px] text-[#CBD5E1]">
                              {item.eco} · {item.sourceGame}
                            </span>
                          </div>
                          {tag && (
                            <span
                              title={COGNITIVE_FAILURE_TAG_META[tag].shortHint}
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${COGNITIVE_FAILURE_TAG_META[tag].badgeClass}`}
                            >
                              {tag}
                            </span>
                          )}
                        </div>
                        {item.topLinesSan && item.topLinesSan.length > 0 && (
                          <p className="mt-1 truncate font-mono text-[10px] text-[#94A3B8]">
                            Top Lines: {item.topLinesSan[0]}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A]/60 px-3 py-4 text-center text-xs text-[#94A3B8]">
                  No blunders met the ≥{minCpLoss} cp threshold in the scanned moves.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#334155] px-5 py-3">
          <div className="flex items-center gap-2">
            {scanning ? (
              <SlateButton onClick={handleCancel}>Cancel Scan</SlateButton>
            ) : (
              <GoldButton
                id="run-batch-extract-btn"
                disabled={detectedGames === 0}
                onClick={() => void handleRunScan()}
              >
                Run Stockfish WASM Scan
              </GoldButton>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!scanning && extracted.length > 0 ? (
              <GoldButton
                data-testid="practice-extracted-btn"
                onClick={() => {
                  onExtracted(extracted);
                  onClose();
                }}
              >
                Practice Extracted ({extracted.length}) →
              </GoldButton>
            ) : (
              <SlateButton disabled={scanning} onClick={onClose}>
                Close
              </SlateButton>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
