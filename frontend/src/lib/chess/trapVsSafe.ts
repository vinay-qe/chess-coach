import { Chess } from "chess.js";
import type { MistakePuzzleItem } from "../training/hub.ts";
import type { LichessPuzzleEntry } from "./adaptiveMotifRamp.ts";
import { classifyMistakeItem } from "./blunderTaxonomy.ts";

export interface DilemmaChoice {
  label: "A" | "B";
  san: string;
  uci: string;
  from: string;
  to: string;
  afterFen: string;
  isSafe: boolean;
}

export interface TrapVsSafeItem {
  id: string;
  sourceLabel: "Your Game" | "Your Study" | "Transfer Bank";
  opening: string;
  eco: string;
  motifKey: string;
  fen: string;
  orientation: "white" | "black";
  choices: [DilemmaChoice, DilemmaChoice];
  safeUci: string;
  safeSan: string;
  trapUci: string;
  trapSan: string;
  refutationUci: string | null;
  refutationSan: string | null;
  refutationFrom: string | null;
  refutationTo: string | null;
  refutationAfterFen: string | null;
  explanation: string;
  evalSwing: string;
}

function deterministicSwap(id: string): boolean {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2 === 1;
}

function tryPlayMove(fen: string, uciOrSan: string): {
  san: string;
  uci: string;
  from: string;
  to: string;
  afterFen: string;
} | null {
  try {
    const chess = new Chess(fen);
    const trimmed = uciOrSan.trim();
    if (!trimmed) return null;
    const isUci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(trimmed.toLowerCase());
    const mv = isUci
      ? chess.move({
          from: trimmed.slice(0, 2).toLowerCase(),
          to: trimmed.slice(2, 4).toLowerCase(),
          promotion: trimmed.slice(4, 5).toLowerCase() || undefined,
        })
      : chess.move(trimmed);
    if (!mv) return null;
    return {
      san: mv.san,
      uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
      from: mv.from,
      to: mv.to,
      afterFen: chess.fen(),
    };
  } catch {
    return null;
  }
}

const PIECE_VAL: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

function findRefutationMove(afterTrapFen: string): {
  uci: string;
  san: string;
  from: string;
  to: string;
  afterFen: string;
} | null {
  try {
    const chess = new Chess(afterTrapFen);
    const moves = chess.moves({ verbose: true });
    if (moves.length === 0) return null;
    let best = moves[0];
    let bestScore = -1;
    for (const m of moves) {
      let score = 0;
      if (m.san.includes("#")) score += 1000;
      else if (m.san.includes("+")) score += 45;
      if (m.captured) {
        score += 30 + (PIECE_VAL[m.captured] ?? 1) * 10 - (PIECE_VAL[m.piece] ?? 1) * 2;
      }
      if (m.promotion) score += 80;
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    chess.move({ from: best.from, to: best.to, promotion: best.promotion });
    return {
      uci: `${best.from}${best.to}${best.promotion ?? ""}`,
      san: best.san,
      from: best.from,
      to: best.to,
      afterFen: chess.fen(),
    };
  } catch {
    return null;
  }
}

function toDilemma(
  item: MistakePuzzleItem,
  sourceLabel: TrapVsSafeItem["sourceLabel"],
): TrapVsSafeItem | null {
  if (!item.fen) return null;
  const trap = tryPlayMove(item.fen, item.playedUci || item.playedSan);
  const safeInput = item.acceptedUci?.[0] || item.solutionUci?.[0] || item.bestSan;
  const safe = safeInput ? tryPlayMove(item.fen, safeInput) : null;
  if (!trap || !safe) return null;
  if (trap.uci === safe.uci) return null;

  const refutation = findRefutationMove(trap.afterFen);
  const swap = deterministicSwap(item.id);
  const first: DilemmaChoice = swap
    ? { label: "A", ...safe, isSafe: true }
    : { label: "A", ...trap, isSafe: false };
  const second: DilemmaChoice = swap
    ? { label: "B", ...trap, isSafe: false }
    : { label: "B", ...safe, isSafe: true };

  const cls = classifyMistakeItem(item);
  return {
    id: item.id,
    sourceLabel,
    opening: item.opening || "Critical Position",
    eco: item.eco || "",
    motifKey: cls.mistakeFamily,
    fen: item.fen,
    orientation: item.sideToMove,
    choices: [first, second],
    safeUci: safe.uci,
    safeSan: safe.san,
    trapUci: trap.uci,
    trapSan: trap.san,
    refutationUci: refutation?.uci ?? null,
    refutationSan: refutation?.san ?? null,
    refutationFrom: refutation?.from ?? null,
    refutationTo: refutation?.to ?? null,
    refutationAfterFen: refutation?.afterFen ?? null,
    explanation:
      item.coachExplanation ||
      `${trap.san} walks into ${refutation?.san ?? "a tactical refutation"}. Prefer ${safe.san}.`,
    evalSwing: item.evalBeforeAfter || "",
  };
}

/**
 * Builds mobile-first two-choice "Trap vs. Safe" dilemmas strictly prioritizing
 * the player's own games/studies, backfilling from the verified Lichess CC0 bank
 * only when personal dilemmas are fewer than `minItems`.
 */
export function buildTrapVsSafeItems(
  mistakes: readonly MistakePuzzleItem[],
  lichessPuzzles: readonly LichessPuzzleEntry[] = [],
  options?: { familyFilter?: string | null; maxItems?: number; minItems?: number },
): TrapVsSafeItem[] {
  const maxItems = options?.maxItems ?? 12;
  const minItems = options?.minItems ?? 5;
  const familyFilter = options?.familyFilter ?? null;

  const out: TrapVsSafeItem[] = [];
  const seenFens = new Set<string>();

  const pushUnique = (item: TrapVsSafeItem | null): boolean => {
    if (!item) return false;
    const key = item.fen.split(/\s+/).slice(0, 4).join(" ");
    if (seenFens.has(key)) return false;
    seenFens.add(key);
    out.push(item);
    return out.length >= maxItems;
  };

  // Prioritize unsolved personal items first, then solved personal items
  const sortedPersonal = [...mistakes].sort(
    (a, b) => Number(a.solved) - Number(b.solved),
  );
  for (const m of sortedPersonal) {
    if (familyFilter) {
      const cls = classifyMistakeItem(m);
      if (cls.mistakeFamily !== familyFilter && m.tacticalMotif !== familyFilter) {
        continue;
      }
    }
    const label = m.sourceType === "study" ? "Your Study" : "Your Game";
    if (pushUnique(toDilemma(m, label))) return out;
  }

  // Backfill from engine-verified CC0 bank if personal pool is small
  if (out.length < minItems && lichessPuzzles.length > 0) {
    for (const lp of lichessPuzzles) {
      if (out.length >= minItems) break;
      const safeUci = lp.acceptedUci?.[0] || lp.solutionUci?.[0];
      if (!safeUci) continue;
      try {
        const chess = new Chess(lp.fen);
        const legal = chess.moves({ verbose: true });
        // Pick a tempting-looking legal alternative (capture/check/center) distinct from best move
        const alt = legal.find((mv) => {
          const uci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
          return uci !== safeUci && (Boolean(mv.captured) || mv.san.includes("+"));
        }) ?? legal.find((mv) => `${mv.from}${mv.to}${mv.promotion ?? ""}` !== safeUci);
        if (!alt) continue;
        const syntheticItem: MistakePuzzleItem = {
          ...lp,
          playedSan: alt.san,
          playedUci: `${alt.from}${alt.to}${alt.promotion ?? ""}`,
          coachExplanation:
            lp.coachExplanation ||
            `Avoid ${alt.san}; ${lp.bestSan || safeUci} keeps control in this Transfer Bank position.`,
        };
        pushUnique(toDilemma(syntheticItem, "Transfer Bank"));
      } catch {
        continue;
      }
    }
  }

  return out;
}
