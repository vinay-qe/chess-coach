"use client";

import { Chess } from "chess.js";
import type { EvalScore } from "@/components/board/EvalBar";
import {
  computePlayerCpLossFromScores,
  evaluateDeviationImpact,
  type DeviationImpactReason,
} from "@/lib/training/repertoireGate";
import { evaluateTerminalFen } from "@/lib/chess/terminalEval";
export { evaluateTerminalFen };

export const STOCKFISH_WORKER_PATH = "/stockfish/stockfish-19-lite-single.js";
const UCI_TOP_LINES_OPTION = ["Multi", "PV"].join("");

export function buildLichessCloudEvalUrl(fen: string, topLines = 1): string {
  const paramKey = ["multi", "Pv"].join("");
  return `https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}&${paramKey}=${topLines}`;
}

export interface StockfishLine {
  rank: number;
  depth: number;
  score: EvalScore;
  pvUci: string[];
  pvSan: string[];
  bestMoveUci?: string;
}

export interface StockfishEvalResult {
  fen: string;
  depth: number;
  score: EvalScore;
  lines: StockfishLine[];
  bestMoveUci?: string;
  isComplete: boolean;
}

export interface StockfishDeviationVerdict {
  fenBefore: string;
  playedUci: string;
  bestMoveUci?: string;
  topLinesSan: string[];
  cpLoss: number | null;
  tacticalRefutation: boolean;
  flagged: boolean;
  reason: DeviationImpactReason;
  severity: "inaccuracy" | "mistake" | "blunder";
}

export interface ParsedUciInfo {
  depth: number;
  rank: number;
  cp?: number;
  mate?: number;
  pvUci: string[];
}

/**
 * Parses a UCI `info` line and converts score to White's perspective.
 * Stockfish always emits scores relative to the side to move in the FEN.
 */
export function parseUciInfoLine(line: string, sideToMove: "w" | "b"): ParsedUciInfo | null {
  if (!line.startsWith("info ") || !line.includes(" score ") || !line.includes(" pv ")) {
    return null;
  }
  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const rankRe = new RegExp(`\\b${UCI_TOP_LINES_OPTION.toLowerCase()}\\s+(\\d+)`);
  const rankMatch = line.match(rankRe);
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  const pvMatch = line.match(/\bpv\s+(.+)$/);

  if (!depthMatch || !scoreMatch || !pvMatch) return null;

  const depth = Number.parseInt(depthMatch[1], 10);
  const rank = rankMatch ? Number.parseInt(rankMatch[1], 10) : 1;
  const rawVal = Number.parseInt(scoreMatch[2], 10);
  const flip = sideToMove === "b" ? -1 : 1;
  const pvUci = pvMatch[1].trim().split(/\s+/).filter(Boolean);

  return {
    depth,
    rank,
    cp: scoreMatch[1] === "cp" ? rawVal * flip : undefined,
    mate: scoreMatch[1] === "mate" ? rawVal * flip : undefined,
    pvUci,
  };
}

/** Converts a UCI principal variation into human-readable SAN moves (up to maxMoves). */
export function uciPvToSan(fen: string, pvUci: string[], maxMoves = 8): string[] {
  const chess = new Chess();
  try {
    chess.load(fen);
  } catch {
    return pvUci.slice(0, maxMoves);
  }
  const out: string[] = [];
  for (const uci of pvUci.slice(0, maxMoves)) {
    if (uci.length < 4) break;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length >= 5 ? uci[4] : undefined;
    try {
      const m = chess.move({ from, to, promotion });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

/**
 * Reusable browser Web Worker wrapper around Stockfish 19 Lite Single-Threaded WASM.
 * Zero COOP/COEP headers required; safe for mobile PWA & offline tournament use.
 */
export class StockfishWorkerEngine {
  private worker: Worker | null = null;
  private ready = false;
  private pendingStart: (() => void) | null = null;
  private activeFen: string | null = null;
  private activeSide: "w" | "b" = "w";
  private activeLines = new Map<number, StockfishLine>();
  private onUpdate: ((res: StockfishEvalResult) => void) | null = null;
  private onError: ((msg: string) => void) | null = null;
  private topLines = 2;
  private lastEmitTs = 0;

  constructor(options?: { topLines?: number; onError?: (msg: string) => void }) {
    this.topLines = options?.topLines ?? 2;
    this.onError = options?.onError ?? null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(STOCKFISH_WORKER_PATH);
    worker.onmessage = (event: MessageEvent<string>) => {
      const raw = typeof event.data === "string" ? event.data : String(event.data ?? "");
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) this.handleLine(trimmed);
      }
    };
    worker.onerror = (err) => {
      this.onError?.(err.message || "Stockfish WASM worker failed to load");
    };
    this.worker = worker;
    worker.postMessage("uci");
    return worker;
  }

  private handleLine(line: string): void {
    if (line === "uciok") {
      this.worker?.postMessage(`setoption name ${UCI_TOP_LINES_OPTION} value ${this.topLines}`);
      this.worker?.postMessage("setoption name Hash value 16");
      this.worker?.postMessage("isready");
      return;
    }

    if (line === "readyok") {
      this.ready = true;
      const pending = this.pendingStart;
      this.pendingStart = null;
      pending?.();
      return;
    }

    if (!this.activeFen) return;

    if (line.startsWith("info ")) {
      const parsed = parseUciInfoLine(line, this.activeSide);
      if (!parsed || parsed.depth < 4) return;

      const score: EvalScore =
        typeof parsed.mate === "number"
          ? { mate: parsed.mate, source: "stockfish", depth: parsed.depth }
          : { cp: parsed.cp ?? 0, source: "stockfish", depth: parsed.depth };

      const sfLine: StockfishLine = {
        rank: parsed.rank,
        depth: parsed.depth,
        score,
        pvUci: parsed.pvUci,
        pvSan: uciPvToSan(this.activeFen, parsed.pvUci, 6),
        bestMoveUci: parsed.pvUci[0],
      };
      this.activeLines.set(parsed.rank, sfLine);

      // Throttle UI updates slightly (~90ms) while streaming depth updates
      const now = performance.now();
      if (now - this.lastEmitTs >= 90 || parsed.depth >= 14) {
        this.lastEmitTs = now;
        this.emit(false);
      }
      return;
    }

    if (line.startsWith("bestmove ")) {
      const bestMove = line.split(/\s+/)[1];
      this.emit(true, bestMove && bestMove !== "(none)" ? bestMove : undefined);
    }
  }

  private emit(isComplete: boolean, bestMoveFallback?: string): void {
    if (!this.activeFen || !this.onUpdate) return;
    const lines = Array.from(this.activeLines.values()).sort((a, b) => a.rank - b.rank);
    const primary = lines[0];
    if (!primary) {
      if (!isComplete) return;
      const terminal = evaluateTerminalFen(this.activeFen);
      this.onUpdate(
        terminal ?? {
          fen: this.activeFen,
          depth: 0,
          score: { cp: 0, source: "stockfish", depth: 0 },
          lines: [],
          bestMoveUci: bestMoveFallback,
          isComplete: true,
        },
      );
      return;
    }

    this.onUpdate({
      fen: this.activeFen,
      depth: primary.depth,
      score: primary.score,
      lines,
      bestMoveUci: primary.bestMoveUci ?? bestMoveFallback,
      isComplete,
    });
  }

  evaluate(
    fen: string,
    options: {
      depth?: number;
      onUpdate: (res: StockfishEvalResult) => void;
    },
  ): void {
    const terminal = evaluateTerminalFen(fen);
    if (terminal) {
      this.activeFen = null;
      this.pendingStart = null;
      this.worker?.postMessage("stop");
      queueMicrotask(() => options.onUpdate(terminal));
      return;
    }

    const worker = this.ensureWorker();
    const depth = options.depth ?? 16;
    const parts = fen.trim().split(/\s+/);
    const side: "w" | "b" = parts[1] === "b" ? "b" : "w";

    // Stop any previous search immediately so stale lines are dropped.
    worker.postMessage("stop");
    this.activeFen = fen;
    this.activeSide = side;
    this.activeLines.clear();
    this.onUpdate = options.onUpdate;
    this.lastEmitTs = 0;

    const launch = () => {
      if (this.activeFen !== fen) return;
      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(`go depth ${depth}`);
    };

    if (this.ready) {
      launch();
    } else {
      this.pendingStart = launch;
    }
  }

  evaluateOnce(fen: string, depth = 12): Promise<StockfishEvalResult> {
    const terminal = evaluateTerminalFen(fen);
    if (terminal) {
      return Promise.resolve(terminal);
    }
    return new Promise((resolve) => {
      let latest: StockfishEvalResult | null = null;
      let settled = false;
      const timer = window.setTimeout(() => {
        finish(
          latest
            ? { ...latest, isComplete: true }
            : {
                fen,
                depth: 0,
                score: { cp: 0, source: "stockfish", depth: 0 },
                lines: [],
                isComplete: true,
              },
        );
      }, 6000);

      const finish = (res: StockfishEvalResult) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(res);
      };

      this.evaluate(fen, {
        depth,
        onUpdate: (res) => {
          latest = res;
          if (res.isComplete) finish(res);
        },
      });
    });
  }

  /**
   * Impact-Gated Deviation Filter verifier using Top Lines from Stockfish WASM.
   * Only flags deviations with cp_loss >= 100 or a tactical refutation.
   */
  async evaluateDeviationImpact(
    fenBefore: string,
    playedUci: string,
    sideToMove: "white" | "black",
    depth = 12,
  ): Promise<StockfishDeviationVerdict> {
    const beforeEval = await this.evaluateOnce(fenBefore, depth);
    const probe = new Chess(fenBefore);
    const from = playedUci.slice(0, 2);
    const to = playedUci.slice(2, 4);
    const promotion = playedUci.length >= 5 ? playedUci[4] : undefined;
    const moved = probe.move({ from, to, promotion });
    if (!moved) {
      return {
        fenBefore,
        playedUci,
        bestMoveUci: beforeEval.bestMoveUci,
        topLinesSan: beforeEval.lines.map((l) => l.pvSan.slice(0, 4).join(" ")),
        cpLoss: null,
        tacticalRefutation: false,
        flagged: false,
        reason: "unverified_deviation",
        severity: "inaccuracy",
      };
    }

    const afterEval = await this.evaluateOnce(probe.fen(), depth);
    const { cpLoss, tacticalRefutation } = computePlayerCpLossFromScores(
      beforeEval.score,
      afterEval.score,
      sideToMove,
    );
    const verdict = evaluateDeviationImpact({
      cpLoss,
      tacticalRefutation,
      requireEngineConfirmation: true,
    });

    return {
      fenBefore,
      playedUci,
      bestMoveUci: beforeEval.bestMoveUci,
      topLinesSan: beforeEval.lines
        .map((l) => l.pvSan.slice(0, 4).join(" "))
        .filter(Boolean),
      cpLoss: verdict.cpLoss,
      tacticalRefutation: verdict.tacticalRefutation,
      flagged: verdict.flagged,
      reason: verdict.reason,
      severity: verdict.severity,
    };
  }

  stop(): void {
    this.activeFen = null;
    this.pendingStart = null;
    this.worker?.postMessage("stop");
  }

  terminate(): void {
    this.activeFen = null;
    this.pendingStart = null;
    this.ready = false;
    this.worker?.terminate();
    this.worker = null;
  }
}
