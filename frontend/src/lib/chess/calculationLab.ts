import { Chess } from "chess.js";
import type { MistakePuzzleItem, SyncedLichessGame } from "../training/hub.ts";
import { buildLineFromNode, type StoredStudy } from "./studies.ts";

export type CalculationSourceType = "mistake" | "study" | "game";
export type CalculationFocus = "calculation" | "prophylaxis";

export interface CalculationDrillPosition {
  id: string;
  sourceType: CalculationSourceType;
  sourceLabel: string;
  focus: CalculationFocus;
  title: string;
  fen: string;
  orientation: "white" | "black";
  lastMove?: [string, string];
  opponentThreats: string[];
  targetUci?: string;
  targetSan?: string;
  playedSan?: string;
  coachNote: string;
  opening?: string;
  gameUrl?: string;
  studyPgn?: string;
}

const PIECE_RANK: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

function fenKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(" ");
}

/**
 * Inspects the position as if the opponent were to move right now and returns up to
 * 3 concrete forcing threats (checks or favorable/major captures) for prophylaxis training.
 */
export function extractOpponentThreats(fen: string): string[] {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return [];
  const flipped = [...parts];
  flipped[1] = parts[1] === "w" ? "b" : "w";
  flipped[3] = "-";

  let oppChess: Chess;
  try {
    oppChess = new Chess(flipped.join(" "));
  } catch {
    return [];
  }

  // If flipping the turn puts the opponent's king illegally in check, skip threat probe.
  if (oppChess.inCheck()) return [];

  const moves = oppChess.moves({ verbose: true });
  const scored: Array<{ san: string; score: number }> = [];

  for (const m of moves) {
    const isCheck = m.san.includes("+") || m.san.includes("#");
    const isCapture = Boolean(m.captured);
    if (!isCheck && !isCapture) continue;

    let score = 0;
    if (m.san.includes("#")) score += 1000;
    else if (isCheck) score += 20;

    if (m.captured) {
      const capVal = PIECE_RANK[m.captured] ?? 1;
      const moveVal = PIECE_RANK[m.piece] ?? 1;
      // Emphasize captures of non-pawns or favorable trades
      if (capVal >= 3 || capVal > moveVal) {
        score += 12 + (capVal - moveVal) * 3;
      } else {
        score += 4;
      }
    }

    if (score >= 12) {
      scored.push({ san: m.san, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of scored) {
    if (seen.has(item.san)) continue;
    seen.add(item.san);
    out.push(item.san);
    if (out.length >= 3) break;
  }
  return out;
}

function resolveUciFromSan(fen: string, san: string): string | undefined {
  try {
    const chess = new Chess(fen);
    const moved = chess.move(san);
    if (!moved) return undefined;
    return `${moved.from}${moved.to}${moved.promotion ?? ""}`;
  } catch {
    return undefined;
  }
}

function inferFocusFromMoveAndThreats(
  bestSan: string | undefined,
  cpLoss: number | null | undefined,
  opponentThreats: string[],
): CalculationFocus {
  if (typeof cpLoss === "number" && cpLoss >= 200) return "calculation";
  if (bestSan && (bestSan.includes("x") || bestSan.includes("+") || bestSan.includes("#"))) {
    return "calculation";
  }
  if (opponentThreats.length >= 1) return "prophylaxis";
  return "calculation";
}

/**
 * Builds Calculation & Prophylaxis Lab positions strictly from the player's own
 * mistake queue, stored studies, and synced games (zero hardcoded static puzzles).
 */
export function extractCalculationPositions(input: {
  mistakes?: MistakePuzzleItem[];
  studies?: StoredStudy[];
  syncedGames?: SyncedLichessGame[];
  maxItems?: number;
}): CalculationDrillPosition[] {
  const maxItems = input.maxItems ?? 12;
  const results: CalculationDrillPosition[] = [];
  const seenFens = new Set<string>();

  const pushUnique = (item: CalculationDrillPosition): boolean => {
    const key = fenKey(item.fen);
    if (seenFens.has(key)) return false;
    seenFens.add(key);
    results.push(item);
    return results.length >= maxItems;
  };

  // Priority 1: Mistake Queue turning points (unsolved first, then solved)
  const sortedMistakes = [...(input.mistakes ?? [])].sort(
    (a, b) => Number(a.solved) - Number(b.solved),
  );
  for (const m of sortedMistakes) {
    if (!m.fen) continue;
    try {
      new Chess(m.fen);
    } catch {
      continue;
    }
    const targetUci = m.acceptedUci?.[0] || (m.bestSan ? resolveUciFromSan(m.fen, m.bestSan) : undefined);
    if (!targetUci && !m.bestSan) continue;
    const threats = extractOpponentThreats(m.fen);
    const focus = inferFocusFromMoveAndThreats(m.bestSan, m.cpLoss, threats);
    const sourceDetail = m.sourceDetail ? ` · ${m.sourceDetail}` : "";
    const full = pushUnique({
      id: `calc-mistake-${m.id}`,
      sourceType: "mistake",
      sourceLabel: `Mistake Turning Point · ${m.sourceGame}${sourceDetail}`,
      focus,
      title: m.opening || `${m.eco || "Game"} Critical Moment`,
      fen: m.fen,
      orientation: m.sideToMove,
      opponentThreats: threats,
      targetUci,
      targetSan: m.bestSan,
      playedSan: m.playedSan,
      coachNote:
        m.coachExplanation ||
        `You played ${m.playedSan} in the game. Compare with ${m.bestSan || "the engine's top move"}.`,
      opening: m.opening || undefined,
    });
    if (full) return results;
  }

  // Priority 2: Stored Study chapters (annotated or branching middlegame moments)
  for (const study of input.studies ?? []) {
    for (const ch of study.chapters ?? []) {
      const line = buildLineFromNode(ch.nodes ?? {}, ch.root_id || "root");
      if (line.length < 2) continue;

      let bestNodeId: string | null = null;
      let bestScore = -1;

      for (let i = 0; i < line.length - 1; i++) {
        const node = ch.nodes[line[i]];
        const nextNode = ch.nodes[line[i + 1]];
        if (!node?.fen || !nextNode?.san) continue;

        let chess: Chess;
        try {
          chess = new Chess(node.fen);
        } catch {
          continue;
        }
        const turnColor = chess.turn() === "w" ? "white" : "black";
        if (turnColor !== ch.orientation) continue;
        if (node.ply < 8) continue;

        let score = 0;
        if (node.comment?.trim() || nextNode.comment?.trim()) score += 4;
        if (node.nag || nextNode.nag) score += 2;
        if ((node.children?.length ?? 0) > 1) score += 3;
        if (node.ply >= 12 && node.ply <= 36) score += 2;

        if (score > bestScore) {
          bestScore = score;
          bestNodeId = node.id;
        }
      }

      if (!bestNodeId) continue;
      const nodeIdx = line.indexOf(bestNodeId);
      const node = ch.nodes[bestNodeId];
      const nextNode = ch.nodes[line[nodeIdx + 1]];
      if (!node || !nextNode?.san) continue;

      const targetUci = nextNode.uci || resolveUciFromSan(node.fen, nextNode.san);
      if (!targetUci) continue;
      const threats = extractOpponentThreats(node.fen);
      const focus = inferFocusFromMoveAndThreats(nextNode.san, null, threats);
      const note =
        nextNode.comment?.trim() ||
        node.comment?.trim() ||
        `From your study "${study.name}" — find the planned move (${nextNode.san}) after checking opponent threats.`;

      const full = pushUnique({
        id: `calc-study-${study.local_id}-${ch.index}-${node.ply}`,
        sourceType: "study",
        sourceLabel: `Study · ${study.name} — ${ch.name}`,
        focus,
        title: ch.opening || ch.name || study.name,
        fen: node.fen,
        orientation: ch.orientation,
        opponentThreats: threats,
        targetUci,
        targetSan: nextNode.san,
        coachNote: note,
        opening: ch.opening || undefined,
        studyPgn: ch.pgn || undefined,
      });
      if (full) return results;
    }
  }

  // Priority 3: Synced Games (highest-tension middlegame/endgame decision point per game)
  for (const game of input.syncedGames ?? []) {
    if (!game.pgn?.trim()) continue;
    const replay = new Chess();
    try {
      replay.loadPgn(game.pgn);
    } catch {
      continue;
    }
    const verboseMoves = replay.history({ verbose: true });
    if (verboseMoves.length < 16) continue;

    const scan = new Chess();
    let bestCandidate: {
      fen: string;
      ply: number;
      playedSan: string;
      lastMove?: [string, string];
      threats: string[];
      score: number;
    } | null = null;

    for (let i = 0; i < verboseMoves.length; i++) {
      const m = verboseMoves[i];
      const ply = i + 1;
      const sideToMove = scan.turn() === "w" ? "white" : "black";

      if (ply >= 14 && ply <= 48 && sideToMove === game.user_color) {
        const fen = scan.fen();
        const legal = scan.moves({ verbose: true });
        const forcingChecks = legal.filter((lm) => lm.san.includes("+") || lm.san.includes("#")).length;
        const forcingCaps = legal.filter((lm) => Boolean(lm.captured)).length;
        const threats = extractOpponentThreats(fen);
        const tensionScore = forcingChecks * 3 + forcingCaps * 2 + threats.length * 4;
        const prev = i > 0 ? verboseMoves[i - 1] : undefined;

        if (!bestCandidate || tensionScore > bestCandidate.score) {
          bestCandidate = {
            fen,
            ply,
            playedSan: m.san,
            lastMove: prev ? [prev.from, prev.to] : undefined,
            threats,
            score: tensionScore,
          };
        }
      }

      scan.move(m);
    }

    if (!bestCandidate) continue;
    const focus: CalculationFocus = bestCandidate.threats.length >= 2 ? "prophylaxis" : "calculation";
    const moveNo = Math.ceil(bestCandidate.ply / 2);
    const full = pushUnique({
      id: `calc-game-${game.id}-${bestCandidate.ply}`,
      sourceType: "game",
      sourceLabel: `Synced Game · vs ${game.opponent_name} (${game.speed})`,
      focus,
      title: `${game.opening_name || game.eco || "Game"} · Move ${moveNo}`,
      fen: bestCandidate.fen,
      orientation: game.user_color,
      lastMove: bestCandidate.lastMove,
      opponentThreats: bestCandidate.threats,
      playedSan: bestCandidate.playedSan,
      coachNote: `In your game vs ${game.opponent_name}, you played ${bestCandidate.playedSan}. Check opponent threats first, play your candidate move, then verify with Stockfish 19 WASM.`,
      opening: game.opening_name || undefined,
      gameUrl: game.url || undefined,
      studyPgn: game.pgn || undefined,
    });
    if (full) return results;
  }

  return results;
}
