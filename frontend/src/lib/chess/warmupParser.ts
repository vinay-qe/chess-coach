import { Chess, DEFAULT_POSITION } from "chess.js";

export interface WarmupMatchCandidate {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  keyLinePgn: string;
}

export interface WarmupSpec {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  colorExplicit: boolean;
  opponent?: string;
  movesSan: string[];
  movesUci: string[];
  pgn: string;
  terminalFen: string;
  matchedNodeId?: string;
}

export type WarmupParseResult =
  | { kind: "none" }
  | { kind: "ok"; spec: WarmupSpec }
  | { kind: "error"; message: string; eco?: string; rawMoves?: string };

const MAX_WARMUP_PLIES = 40;
const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/i;

/**
 * Extracts individual SAN or UCI move tokens from URL `?moves=` strings.
 * Accepts:
 *  - Space-separated SAN: `e4 e5 Nf3 Nc6 Bc4`
 *  - Comma/underscore-separated SAN: `e4,e5,Nf3,Nc6` or `e4_e5_Nf3`
 *  - Numbered PGN snippets: `1. e4 e5 2. Nf3 Nc6 3. Bc4`
 *  - UCI moves: `e2e4 e7e5 g1f3 b8c6`
 */
export function tokenizeMoveParam(raw: string): string[] {
  const cleaned = raw
    .replace(/\[[^\]]*\]/g, " ") // strip PGN headers if pasted
    .replace(/\{[^}]*\}/g, " ") // strip PGN comments
    .replace(/\$\d+/g, " ") // strip numeric NAGs
    .replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, " ") // strip game results
    .replace(/\d+\.{1,3}/g, " ") // strip move numbers like 1. or 1...
    .replace(/[;,_]+/g, " ") // normalize comma / semicolon / underscore delimiters
    .trim();

  if (!cleaned) return [];
  return cleaned
    .split(/\s+/)
    .map((t) => t.replace(/[!?]+$/g, "").trim())
    .filter(Boolean);
}

function extractUciLineFromPgn(pgn: string): string[] {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    return chess
      .history({ verbose: true })
      .map((m) => `${m.from}${m.to}${m.promotion ?? ""}`);
  } catch {
    return [];
  }
}

function buildDeterministicWarmupId(
  eco: string,
  color: "white" | "black",
  movesSan: string[],
): string {
  const ecoSlug = eco.replace(/[^a-zA-Z0-9]+/g, "").toLowerCase() || "warm";
  const movesSlug = movesSan
    .slice(0, 10)
    .join("-")
    .replace(/[^a-zA-Z0-9-]+/g, "")
    .toLowerCase();
  return `warmup-${ecoSlug}-${color}-${movesSlug || "line"}`;
}

function parseColorParam(raw: string | null): "white" | "black" | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "white" || v === "w") return "white";
  if (v === "black" || v === "b") return "black";
  return null;
}

function findMatchingNodeByMoves(
  movesUci: string[],
  eco: string | null,
  color: "white" | "black" | null,
  candidates: WarmupMatchCandidate[],
): WarmupMatchCandidate | undefined {
  if (candidates.length === 0) return undefined;
  const targetPrefix = movesUci.join(" ");

  let best: { node: WarmupMatchCandidate; score: number } | null = null;
  for (const node of candidates) {
    const nodeUci = extractUciLineFromPgn(node.keyLinePgn);
    if (nodeUci.length === 0) continue;
    const nodeStr = nodeUci.join(" ");

    const exact = nodeStr === targetPrefix;
    const prefixMatch =
      !exact &&
      (nodeStr.startsWith(`${targetPrefix} `) ||
        targetPrefix.startsWith(`${nodeStr} `));
    if (!exact && !prefixMatch) continue;

    let score = exact ? 100 : 50;
    if (color && node.color === color) score += 20;
    if (eco && node.eco.toUpperCase() === eco.toUpperCase()) score += 10;
    if (!best || score > best.score) {
      best = { node, score };
    }
  }
  return best?.node;
}

/**
 * Parses `/openings?eco=...&moves=...&color=...&name=...&opponent=...` into a validated
 * single-branch warm-up drill specification. Rejects illegal moves deterministically.
 */
export function parseWarmupQuery(
  search: string | URLSearchParams,
  existingNodes: WarmupMatchCandidate[] = [],
): WarmupParseResult {
  const params =
    typeof search === "string" ? new URLSearchParams(search) : search;

  const rawEco = params.get("eco")?.trim() ?? "";
  const rawMoves = params.get("moves")?.trim() ?? "";
  const rawName = params.get("name")?.trim() ?? "";
  const rawOpponent = params.get("opponent")?.trim() ?? "";
  const explicitColor = parseColorParam(params.get("color"));

  if (!rawEco && !rawMoves) {
    return { kind: "none" };
  }

  const normalizedEco = rawEco ? rawEco.toUpperCase() : "";

  // Case A: `?eco=C50` without explicit `?moves=` -> match existing repertoire node by ECO.
  if (!rawMoves) {
    const ecoMatch = existingNodes.find(
      (n) =>
        n.eco.toUpperCase() === normalizedEco &&
        (!explicitColor || n.color === explicitColor),
    );
    if (!ecoMatch) {
      return {
        kind: "error",
        eco: normalizedEco,
        message: `No saved repertoire branch found for ECO ${normalizedEco}. Add &moves=e4+e5+Nf3+Nc6+Bc4 to drill a custom warm-up line.`,
      };
    }

    const replay = new Chess();
    try {
      replay.loadPgn(ecoMatch.keyLinePgn);
    } catch {
      return {
        kind: "error",
        eco: normalizedEco,
        message: `Saved line for ECO ${normalizedEco} has an unreadable PGN.`,
      };
    }
    const verbose = replay.history({ verbose: true });
    if (verbose.length === 0) {
      return {
        kind: "error",
        eco: normalizedEco,
        message: `Saved line for ECO ${normalizedEco} has no moves to drill.`,
      };
    }

    return {
      kind: "ok",
      spec: {
        id: ecoMatch.id,
        eco: ecoMatch.eco,
        name: rawName || ecoMatch.name,
        color: explicitColor ?? ecoMatch.color,
        colorExplicit: explicitColor !== null,
        opponent: rawOpponent || undefined,
        movesSan: verbose.map((m) => m.san),
        movesUci: verbose.map((m) => `${m.from}${m.to}${m.promotion ?? ""}`),
        pgn: replay.pgn(),
        terminalFen: replay.fen(),
        matchedNodeId: ecoMatch.id,
      },
    };
  }

  // Case B: `?moves=...` (with optional `?eco=`)
  const tokens = tokenizeMoveParam(rawMoves).slice(0, MAX_WARMUP_PLIES);
  if (tokens.length === 0) {
    return {
      kind: "error",
      eco: normalizedEco || undefined,
      rawMoves,
      message: "No playable moves found in the ?moves= parameter.",
    };
  }

  const chess = new Chess(DEFAULT_POSITION);
  const movesSan: string[] = [];
  const movesUci: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    let moved = null;
    try {
      moved = chess.move(token);
    } catch {
      moved = null;
    }

    if (!moved && UCI_PATTERN.test(token)) {
      const from = token.slice(0, 2).toLowerCase();
      const to = token.slice(2, 4).toLowerCase();
      const promotion = token.length === 5 ? token[4].toLowerCase() : undefined;
      try {
        moved = chess.move({ from, to, promotion });
      } catch {
        moved = null;
      }
    }

    if (!moved) {
      return {
        kind: "error",
        eco: normalizedEco || undefined,
        rawMoves,
        message: `Illegal or unrecognized move "${token}" at ply ${i + 1} in warm-up line.`,
      };
    }

    movesSan.push(moved.san);
    movesUci.push(`${moved.from}${moved.to}${moved.promotion ?? ""}`);
  }

  const matched = findMatchingNodeByMoves(
    movesUci,
    normalizedEco || null,
    explicitColor,
    existingNodes,
  );

  const color: "white" | "black" = explicitColor ?? matched?.color ?? "white";
  const eco = normalizedEco || matched?.eco || "WARM";
  const name =
    rawName ||
    matched?.name ||
    (normalizedEco ? `${normalizedEco} Warm-Up Line` : "Targeted Warm-Up Line");
  const id = matched?.id ?? buildDeterministicWarmupId(eco, color, movesSan);

  return {
    kind: "ok",
    spec: {
      id,
      eco,
      name,
      color,
      colorExplicit: explicitColor !== null,
      opponent: rawOpponent || undefined,
      movesSan,
      movesUci,
      pgn: chess.pgn(),
      terminalFen: chess.fen(),
      matchedNodeId: matched?.id,
    },
  };
}

/**
 * Builds a shareable / Opponent-Scout-compatible `/openings?eco=...&moves=...` URL.
 */
export function buildWarmupUrl(params: {
  eco?: string;
  moves: string[] | string;
  color?: "white" | "black";
  name?: string;
  opponent?: string;
}): string {
  const qs = new URLSearchParams();
  if (params.eco && params.eco.trim()) {
    qs.set("eco", params.eco.trim().toUpperCase());
  }
  const moveStr = Array.isArray(params.moves)
    ? params.moves.join(" ")
    : tokenizeMoveParam(params.moves).join(" ");
  if (moveStr) {
    qs.set("moves", moveStr);
  }
  if (params.color) {
    qs.set("color", params.color);
  }
  if (params.name && params.name.trim()) {
    qs.set("name", params.name.trim());
  }
  if (params.opponent && params.opponent.trim()) {
    qs.set("opponent", params.opponent.trim());
  }
  return `/openings?${qs.toString()}`;
}
