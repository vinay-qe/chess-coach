"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Chess } from "chess.js";
import { apiFetch } from "@/lib/api/client";
import {
  loadSavedWorkbenchGames,
  persistSavedWorkbenchGames,
  type SavedWorkbenchGame,
} from "@/lib/chess/workbench";
import { OPENINGS_EVENT, setStudioHandoff } from "@/lib/training/hub";

interface ImportScanModalProps {
  open: boolean;
  onClose: () => void;
  defaultPlayerName: string;
}

type ModalTab = "otb" | "pgn";

export function ImportScanModal({
  open,
  onClose,
  defaultPlayerName,
}: ImportScanModalProps) {
  const router = useRouter();
  const [tab, setTab] = useState<ModalTab>("otb");
  const [eventTitle, setEventTitle] = useState("");
  const [federation, setFederation] = useState<"CFC" | "FIDE">("CFC");
  const [whiteName, setWhiteName] = useState(defaultPlayerName);
  const [blackName, setBlackName] = useState("");
  const [result, setResult] = useState<"1-0" | "0-1" | "1/2-1/2" | "*">("*");
  const [movesText, setMovesText] = useState("");
  const [rawPgnOrFen, setRawPgnOrFen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const resolvedWhite = whiteName.trim() || defaultPlayerName || "White";
    const resolvedBlack = blackName.trim() || "Black";
    const resolvedEvent = eventTitle.trim() || "OTB Tournament";

    const payloadText =
      tab === "otb"
        ? `[Event "${resolvedEvent} (${federation})"]\n[Date "${new Date().toISOString().slice(0, 10).replace(/-/g, ".")}"]\n[White "${resolvedWhite}"]\n[Black "${resolvedBlack}"]\n[Result "${result}"]\n\n${movesText.trim()}`
        : rawPgnOrFen.trim();

    if (!payloadText || (tab === "otb" && !movesText.trim())) {
      setError(
        tab === "otb"
          ? "Enter the SAN moves from your OTB scoresheet."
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

    setBusy(true);
    try {
      await apiFetch("/games/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: payloadText }),
      });
    } catch {
      // Local chess.js validation already succeeded
    }
    setBusy(false);

    const resolvedWhiteName =
      tab === "otb" ? resolvedWhite : parsedHeaders.White || "White";
    const resolvedBlackName =
      tab === "otb" ? resolvedBlack : parsedHeaders.Black || "Black";
    const resolvedResultVal =
      tab === "otb" ? result : parsedHeaders.Result || "*";
    const todayIso = new Date().toISOString().slice(0, 10);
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
      window.dispatchEvent(new CustomEvent(OPENINGS_EVENT));
    }

    setStudioHandoff({
      pgn: payloadText,
      title: tab === "otb" ? `${resolvedEvent} (${federation})` : parsedHeaders.Event || "Imported Position",
      white: resolvedWhiteName,
      black: resolvedBlackName,
      result: resolvedResultVal,
      date: todayIso,
      source: savedId ? "otb" : "scratchpad",
      sourceGameId: savedId,
    });
    onClose();
    router.push("/studio");
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F1A]/65 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        className="w-full max-w-lg rounded-2xl bg-[#1E293B] p-6 shadow-2xl ring-1 ring-[#334155]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="import-modal-title"
              className="text-lg font-bold tracking-tight text-[#F8FAFC]"
            >
              Import Game or OTB Scoresheet
            </h2>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Validate moves, save to Games, and open in Analysis Studio.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#94A3B8] transition-colors hover:bg-[#334155] hover:text-[#F8FAFC]"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-[#0F172A] p-1">
          <button
            type="button"
            onClick={() => {
              setTab("otb");
              setError(null);
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition-all ${
              tab === "otb"
                ? "bg-[#1E293B] text-[#F8FAFC] shadow-2xs"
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
            className={`rounded-lg py-2 text-xs font-semibold transition-all ${
              tab === "pgn"
                ? "bg-[#1E293B] text-[#F8FAFC] shadow-2xs"
                : "text-[#CBD5E1] hover:text-[#F8FAFC]"
            }`}
          >
            Raw PGN or FEN
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {tab === "otb" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                    Tournament &amp; Round
                  </label>
                  <input
                    type="text"
                    value={eventTitle}
                    onChange={(e) => setEventTitle(e.target.value)}
                    placeholder="Event name & round"
                    className="w-full rounded-xl border border-[#475569] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none focus:ring-3 focus:ring-[#F59E0B]/20"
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
                    className="w-full rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  >
                    <option value="CFC">CFC</option>
                    <option value="FIDE">FIDE</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                    White
                  </label>
                  <input
                    type="text"
                    value={whiteName}
                    onChange={(e) => setWhiteName(e.target.value)}
                    placeholder={defaultPlayerName || "White player"}
                    className="w-full rounded-xl border border-[#475569] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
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
                    placeholder="Black player"
                    className="w-full rounded-xl border border-[#475569] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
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
                    className="w-full rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 font-mono text-xs font-semibold text-[#F8FAFC] focus:border-[#F59E0B] focus:outline-none"
                  >
                    <option value="1-0">1-0</option>
                    <option value="0-1">0-1</option>
                    <option value="1/2-1/2">1/2-1/2</option>
                    <option value="*">*</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                  Scoresheet Moves (SAN)
                </label>
                <textarea
                  rows={5}
                  value={movesText}
                  onChange={(e) => setMovesText(e.target.value)}
                  placeholder="1. e4 e5 2. Nf3 Nc6 ..."
                  className="w-full rounded-xl border border-[#475569] p-3 font-mono text-xs text-[#F8FAFC] placeholder-slate-400 focus:border-[#F59E0B] focus:outline-none focus:ring-3 focus:ring-[#F59E0B]/20"
                />
              </div>
            </>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#E2E8F0]">
                PGN or Single-Line FEN
              </label>
              <textarea
                rows={7}
                value={rawPgnOrFen}
                onChange={(e) => setRawPgnOrFen(e.target.value)}
                placeholder="Paste PGN game or FEN string..."
                className="w-full rounded-xl border border-[#475569] p-3 font-mono text-xs text-[#F8FAFC] placeholder-slate-400 focus:border-[#F59E0B] focus:outline-none focus:ring-3 focus:ring-[#F59E0B]/20"
              />
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs font-medium text-[#F87171] ring-1 ring-rose-500/35"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-semibold text-[#CBD5E1] hover:bg-[#334155]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0F172A] shadow-xs transition-colors hover:bg-[#D97706] disabled:opacity-60"
            >
              {busy ? "Validating…" : "Save & Open in Studio →"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
