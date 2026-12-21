import { Chess, DEFAULT_POSITION } from "chess.js";

export type MoveQualityKind =
  | "brilliant"
  | "best"
  | "great"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "blunder";

export interface MoveClassification {
  quality: MoveQualityKind;
  label: string;
  glyph: string;
  badgeClass: string;
  cpLoss: number | null;
  explanation: string;
}

export interface EvalPoint {
  cp?: number;
  mate?: number;
}

export function evalPointToWhiteCp(ev?: EvalPoint | null): number | null {
  if (!ev) return null;
  if (typeof ev.mate === "number") {
    return ev.mate >= 0 ? 1000 : -1000;
  }
  if (typeof ev.cp === "number") {
    return ev.cp;
  }
  return null;
}

export function computeCpLossForSide(
  evalBefore?: EvalPoint | null,
  evalAfter?: EvalPoint | null,
  side: "white" | "black" = "white",
): { cpLoss: number | null; allowedMate: boolean } {
  const sign = side === "white" ? 1 : -1;
  if (typeof evalAfter?.mate === "number") {
    const mateForMover = evalAfter.mate * sign;
    const hadMateAgainst =
      typeof evalBefore?.mate === "number" && evalBefore.mate * sign < 0;
    if (mateForMover < 0 && !hadMateAgainst) {
      return { cpLoss: 900, allowedMate: true };
    }
  }
  const b = evalPointToWhiteCp(evalBefore);
  const a = evalPointToWhiteCp(evalAfter);
  if (b === null || a === null) {
    return { cpLoss: null, allowedMate: false };
  }
  return {
    cpLoss: Math.max(0, Math.round(b * sign - a * sign)),
    allowedMate: false,
  };
}

export function formatEvalPawnDelta(cpLoss: number | null): string {
  if (cpLoss === null) return "";
  return `-${(cpLoss / 100).toFixed(1)}`;
}

const BADGE_STYLES: Record<MoveQualityKind, { label: string; glyph: string; badgeClass: string }> = {
  brilliant: {
    label: "Brilliant",
    glyph: "!!",
    badgeClass: "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/45",
  },
  best: {
    label: "Best",
    glyph: "★",
    badgeClass: "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/45",
  },
  great: {
    label: "Great",
    glyph: "!",
    badgeClass: "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/45",
  },
  good: {
    label: "Good",
    glyph: "✓",
    badgeClass: "bg-[#334155]/70 text-[#CBD5E1] ring-1 ring-[#475569]/60",
  },
  inaccuracy: {
    label: "Inaccuracy",
    glyph: "?!",
    badgeClass: "bg-[#F59E0B]/20 text-[#FBBF24] ring-1 ring-[#F59E0B]/45",
  },
  mistake: {
    label: "Mistake",
    glyph: "?",
    badgeClass: "bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/45",
  },
  blunder: {
    label: "Blunder",
    glyph: "??",
    badgeClass: "bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/45",
  },
};

export function classifyMoveQuality(params: {
  san: string;
  side: "white" | "black";
  ply: number;
  evalBefore?: EvalPoint | null;
  evalAfter?: EvalPoint | null;
  bestSan?: string | null;
  bestLineSan?: string[] | null;
  nag?: string | null;
  comment?: string | null;
}): MoveClassification {
  const {
    san,
    side,
    evalBefore,
    evalAfter,
    bestSan,
    bestLineSan,
    nag,
    comment,
  } = params;

  const { cpLoss, allowedMate } = computeCpLossForSide(evalBefore, evalAfter, side);
  const lineText =
    bestLineSan && bestLineSan.length > 0 ? bestLineSan.slice(0, 4).join(" ") : null;
  const cleanComment = comment?.trim() || "";

  const makeResult = (
    quality: MoveQualityKind,
    explanation: string,
  ): MoveClassification => {
    const meta = BADGE_STYLES[quality];
    return {
      quality,
      label: meta.label,
      glyph: meta.glyph,
      badgeClass: meta.badgeClass,
      cpLoss,
      explanation,
    };
  };

  // Explicit brilliant NAG or tactical surge maintaining clear advantage
  const bWhite = evalPointToWhiteCp(evalBefore);
  const aWhite = evalPointToWhiteCp(evalAfter);
  const sign = side === "white" ? 1 : -1;
  const gain =
    bWhite !== null && aWhite !== null ? aWhite * sign - bWhite * sign : null;

  if (nag === "!!") {
    return makeResult(
      "brilliant",
      cleanComment || `${san} is a brilliant tactical resource that seizes the initiative.`,
    );
  }
  if (allowedMate || nag === "??" || (cpLoss !== null && cpLoss >= 200)) {
    const why = allowedMate
      ? `${san} walks into a forced mating attack.`
      : `${san} drops ${formatEvalPawnDelta(cpLoss)} pawns in evaluation.`;
    const rec = bestSan
      ? ` Better was ${bestSan}${lineText ? ` (${lineText})` : ""}.`
      : lineText
        ? ` Top Line: ${lineText}.`
        : "";
    return makeResult("blunder", cleanComment || `${why}${rec}`);
  }
  if (nag === "?" || (cpLoss !== null && cpLoss >= 100)) {
    const rec = bestSan
      ? ` Consider ${bestSan}${lineText ? ` (${lineText})` : ""} to keep control.`
      : lineText
        ? ` Stronger was ${lineText}.`
        : "";
    return makeResult(
      "mistake",
      cleanComment ||
        `${san} weakens your position (${formatEvalPawnDelta(cpLoss)} swing).${rec}`,
    );
  }
  if (nag === "?!" || (cpLoss !== null && cpLoss >= 50)) {
    const rec = bestSan
      ? ` Better was ${bestSan}${lineText ? ` (${lineText})` : ""}, preserving flexibility.`
      : lineText
        ? ` Top Line prefers ${lineText}.`
        : "";
    return makeResult(
      "inaccuracy",
      cleanComment ||
        `${san} gives up a slight edge${cpLoss !== null ? ` (${formatEvalPawnDelta(cpLoss)})` : ""}.${rec}`,
    );
  }

  if (gain !== null && gain >= 120 && aWhite !== null && aWhite * sign >= 150) {
    return makeResult(
      "brilliant",
      cleanComment ||
        `${san} unleashes a decisive tactical improvement (+${(gain / 100).toFixed(1)} swing).`,
    );
  }

  if (
    (bestSan && bestSan.replace(/[+#!?]+$/g, "") === san.replace(/[+#!?]+$/g, "")) ||
    (cpLoss !== null && cpLoss <= 15)
  ) {
    return makeResult(
      "best",
      cleanComment ||
        `${san} matches the engine's top choice${lineText ? ` (${lineText})` : ""}.`,
    );
  }

  if (nag === "!" || (cpLoss !== null && cpLoss <= 45)) {
    return makeResult(
      "great",
      cleanComment ||
        `${san} is a strong, practical move that keeps your position sound.`,
    );
  }

  return makeResult(
    "good",
    cleanComment || `${san} maintains balance. Run Analyze Game for full Stockfish Top Lines.`,
  );
}

export interface GameAccuracySummary {
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  whiteCounts: { blunder: number; mistake: number; inaccuracy: number };
  blackCounts: { blunder: number; mistake: number; inaccuracy: number };
  flaggedPlies: number[];
}

function cpLossToAccuracy(avgCpLoss: number): number {
  // Smooth chess-accuracy curve bounded cleanly in [5, 100]
  const raw = 103.1668 * Math.exp(-0.004354 * Math.max(0, avgCpLoss)) - 3.1669;
  return Math.max(5, Math.min(100, Math.round(raw)));
}

export function summarizeGameAccuracy(
  items: Array<{
    ply: number;
    side: "white" | "black";
    quality: MoveQualityKind;
    cpLoss: number | null;
  }>,
): GameAccuracySummary {
  const whiteLosses: number[] = [];
  const blackLosses: number[] = [];
  const whiteCounts = { blunder: 0, mistake: 0, inaccuracy: 0 };
  const blackCounts = { blunder: 0, mistake: 0, inaccuracy: 0 };
  const flaggedPlies: number[] = [];

  for (const item of items) {
    const bucket = item.side === "white" ? whiteCounts : blackCounts;
    if (
      item.quality === "blunder" ||
      item.quality === "mistake" ||
      item.quality === "inaccuracy"
    ) {
      bucket[item.quality] += 1;
      flaggedPlies.push(item.ply);
    }
    if (item.cpLoss !== null) {
      if (item.side === "white") whiteLosses.push(item.cpLoss);
      else blackLosses.push(item.cpLoss);
    }
  }

  const avg = (arr: number[]) =>
    arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const wAvg = avg(whiteLosses);
  const bAvg = avg(blackLosses);

  return {
    whiteAccuracy: wAvg !== null ? cpLossToAccuracy(wAvg) : null,
    blackAccuracy: bAvg !== null ? cpLossToAccuracy(bAvg) : null,
    whiteCounts,
    blackCounts,
    flaggedPlies,
  };
}

export function parseDirectFenOrPgnInput(raw: string):
  | {
      kind: "fen" | "pgn";
      initialFen: string;
      pgn: string;
      movesSan: string[];
      headers: Record<string, string>;
    }
  | { kind: "error"; message: string } {
  const cleaned = raw.trim();
  if (!cleaned) {
    return { kind: "error", message: "Paste a valid FEN string or PGN text." };
  }

  // Single-line FEN detection (8 slash-separated ranks)
  if (!cleaned.includes("\n") && cleaned.split("/").length === 8) {
    try {
      const board = new Chess(cleaned);
      const fen = board.fen();
      return {
        kind: "fen",
        initialFen: fen,
        pgn: `[SetUp "1"]\n[FEN "${fen}"]\n\n*`,
        movesSan: [],
        headers: { FEN: fen },
      };
    } catch {
      return {
        kind: "error",
        message: "Invalid FEN position — check piece counts, turn, and castling fields.",
      };
    }
  }

  // Otherwise parse as PGN (with or without headers)
  try {
    const parsed = new Chess();
    parsed.loadPgn(cleaned);
    const hdrsRaw = parsed.getHeaders();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(hdrsRaw)) {
      if (typeof v === "string" && v.trim()) headers[k] = v.trim();
    }
    const initialFen = headers.FEN || DEFAULT_POSITION;
    const movesSan = parsed.history();
    if (movesSan.length === 0 && !headers.FEN) {
      return {
        kind: "error",
        message: "No legal chess moves found. Paste a FEN or PGN moves.",
      };
    }
    return {
      kind: "pgn",
      initialFen,
      pgn: parsed.pgn(),
      movesSan,
      headers,
    };
  } catch {
    return {
      kind: "error",
      message: "Could not parse PGN/FEN. Verify move notation or check FEN formatting.",
    };
  }
}
