import { Chess, type Square } from "chess.js";
import { loadByokSettings } from "../aow/byokStorage.ts";
import {
  buildStudioCoachCard,
  detectPositionFeature,
  formatMoverEvalTransition,
  type ChessSide,
} from "./coachExplanation.ts";
export interface StudioEvalLike {
  cp?: number;
  mate?: number;
}

export const COACH_PROMPT_VERSION = "v2";
export const COACH_ENGINE_VERSION = "sf19-wasm";

export type CoachExplanationSource = "llm" | "engine_pv" | "tactical_scan" | "fallback";

export interface CoachCacheKeyParams {
  fen: string;
  moveSan: string;
  engineVersion?: string;
  promptVersion?: string;
}

export function buildCoachCacheKey({
  fen,
  moveSan,
  engineVersion = COACH_ENGINE_VERSION,
  promptVersion = COACH_PROMPT_VERSION,
}: CoachCacheKeyParams): string {
  const normalizedFen = (fen || "").trim().replace(/\s+/g, " ");
  const normalizedMove = (moveSan || "").trim().replace(/[!?]+$/g, "");
  return `${promptVersion}|${engineVersion}|${normalizedFen}|${normalizedMove}`;
}

function stripMovePunctuation(token: string): string {
  return token.replace(/[+#!?]+$/g, "").trim();
}

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsToken(text: string, token: string): boolean {
  const clean = stripMovePunctuation(token);
  if (!clean) return false;
  const rx = new RegExp(`(^|[^a-z0-9])${escapeRegex(clean)}([^a-z0-9]|$)`, "i");
  return rx.test(text);
}

const CANNED_GENERIC_PATTERNS = [
  /concedes an advantage to the opponent/i,
  /run a checks, captures, and threats scan on the opponent's reply/i,
];

export function validateCoachOutput(
  text: string,
  constraints: { pvMoves?: string[]; targetSquares?: string[] } = {},
): { valid: boolean; reason?: string } {
  const trimmed = (text || "").trim();
  if (trimmed.length < 18) {
    return { valid: false, reason: "too_short" };
  }
  for (const pat of CANNED_GENERIC_PATTERNS) {
    if (pat.test(trimmed)) {
      return { valid: false, reason: "generic_template" };
    }
  }
  const pvMoves = (constraints.pvMoves ?? []).map(stripMovePunctuation).filter(Boolean);
  const targetSquares = (constraints.targetSquares ?? []).map((s) => s.trim()).filter(Boolean);
  if (pvMoves.length > 0 || targetSquares.length > 0) {
    const matchedMove = pvMoves.some((m) => mentionsToken(trimmed, m));
    const matchedSq = targetSquares.some((sq) => mentionsToken(trimmed, sq));
    if (!matchedMove && !matchedSq) {
      return { valid: false, reason: "missing_pv_or_square_grounding" };
    }
  }
  return { valid: true };
}

const PIECE_NAMES: Record<string, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

function extractTargetSquaresFromMoves(moves: string[]): string[] {
  const out: string[] = [];
  for (const mv of moves) {
    const m = stripMovePunctuation(mv).match(/([a-h][1-8])(?:=[QRBN])?$/);
    if (m?.[1] && !out.includes(m[1])) {
      out.push(m[1]);
    }
  }
  return out;
}

export interface DeterministicStudioCoachParams {
  prevFen?: string;
  afterFen: string;
  playedSan?: string;
  sideToMove: ChessSide;
  quality?: string;
  cpLoss?: number | null;
  bestMoveSan?: string;
  bestLineSan?: string[];
  refutationLineSan?: string[];
  afterEval?: StudioEvalLike;
  usableComment?: string;
}

export interface DeterministicStudioCoachResult {
  explanation: string;
  bestLine: string | null;
  badgeLabel: string;
  source: "engine_pv" | "tactical_scan" | "fallback";
  targetSquares: string[];
  pvMoves: string[];
  motifLabel?: string;
}

export function buildDeterministicStudioCoaching(
  params: DeterministicStudioCoachParams,
): DeterministicStudioCoachResult {
  const {
    prevFen,
    afterFen,
    playedSan,
    sideToMove,
    quality,
    cpLoss,
    bestMoveSan,
    bestLineSan,
    refutationLineSan,
    afterEval,
    usableComment,
  } = params;

  const evalSwingPawns = cpLoss === null || cpLoss === undefined ? null : cpLoss / 100;
  const pv = bestLineSan?.slice(0, 4).filter(Boolean) ?? [];
  const refPv = refutationLineSan?.slice(0, 4).filter(Boolean) ?? [];
  const combinedMoves = [
    ...(bestMoveSan ? [bestMoveSan] : []),
    ...pv,
    ...refPv,
  ];
  const targetSquares = extractTargetSquaresFromMoves(combinedMoves);

  // Preserve real non-redundant human study comments intact.
  if (usableComment && usableComment.trim()) {
    const card = buildStudioCoachCard({
      sideToMove,
      playedMove: playedSan ?? "",
      bestMove: bestMoveSan,
      evalSwingPawns,
      pv: pv.slice(0, 3),
      quality,
      coachNote: usableComment,
    });
    return {
      explanation: card.explanation,
      bestLine: card.bestLine,
      badgeLabel: card.badgeLabel,
      source: pv.length > 0 || refPv.length > 0 ? "engine_pv" : "tactical_scan",
      targetSquares,
      pvMoves: combinedMoves,
    };
  }

  let coachNote = "";
  let source: DeterministicStudioCoachResult["source"] = "fallback";
  let motifLabel: string | undefined;

  if (quality === "brilliant") {
    coachNote =
      pv.length > 1
        ? `Strong tactical find! Keeps full momentum with ${pv.slice(0, 3).join(" ")}.`
        : "Brilliant move — strongest tactical find in a critical position.";
    source = pv.length > 0 ? "engine_pv" : "tactical_scan";
  } else if (quality === "great") {
    coachNote = bestMoveSan
      ? `Accurate choice — ${bestMoveSan} keeps control of the position.`
      : "Great move — matches the engine's top choice.";
    source = bestMoveSan ? "engine_pv" : "tactical_scan";
  } else {
    const parts: string[] = [];
    const reply = refPv[0];
    const oppSide = sideToMove === "white" ? "Black" : "White";

    if (typeof afterEval?.mate === "number" && quality === "blunder") {
      parts.push(
        `Allows a forced checkmate in ${Math.abs(afterEval.mate)}${reply ? ` starting with ${reply}` : ""}.`,
      );
      source = "engine_pv";
      motifLabel = "Forced Mate";
    } else if (reply) {
      source = "engine_pv";
      const pvTail = refPv.length > 1 ? ` (${refPv.slice(0, 3).join(" ")})` : "";
      if (reply.includes("#")) {
        parts.push(`Walks into checkmate (${reply}).`);
        motifLabel = "Forced Mate";
      } else if (reply.includes("+")) {
        parts.push(`Allows a forcing check with ${reply}${pvTail}.`);
        motifLabel = "Forcing Check";
      } else if (reply.includes("x")) {
        let targetDesc = "";
        try {
          const afterBoard = new Chess(afterFen);
          const sqMatch = reply.match(/([a-h][1-8])/);
          if (sqMatch) {
            const piece = afterBoard.get(sqMatch[1] as Square);
            if (piece) {
              targetDesc = ` on ${sqMatch[1]} (${PIECE_NAMES[piece.type] ?? "piece"})`;
            }
          }
        } catch {
          // ignore
        }
        parts.push(`Leaves material vulnerable to ${reply}${targetDesc}${pvTail}.`);
        motifLabel = "Material Loss";
      } else {
        const isCastle = reply === "O-O" || reply === "O-O-O";
        const isCenterPush = /^[cde][45]$/.test(reply);
        const isPawnMove = /^[a-h][1-8]/.test(reply);
        const isQueenMove = reply.startsWith("Q");

        if (isCastle) {
          parts.push(`Lets ${oppSide} castle safely with ${reply}${pvTail}.`);
        } else if (isCenterPush) {
          parts.push(`Gives up central control — ${oppSide} can strike with ${reply}${pvTail}.`);
        } else if (isQueenMove) {
          parts.push(`Lets ${oppSide} activate the queen with ${reply}${pvTail}.`);
        } else if (isPawnMove) {
          parts.push(
            quality === "inaccuracy"
              ? `Slightly passive — ${oppSide} gains space with ${reply}${pvTail}.`
              : `Weakens your structure — ${oppSide} can push ${reply}${pvTail}.`,
          );
        } else {
          parts.push(
            quality === "inaccuracy"
              ? `Allows ${oppSide} to improve piece activity with ${reply}${pvTail}.`
              : `Lets ${oppSide} seize active play with ${reply}${pvTail}.`,
          );
        }
      }
    } else if (prevFen && playedSan) {
      // Tactical board scan fallback when opponent refutation PV is not yet evaluated
      const feature = detectPositionFeature({
        fen: prevFen,
        playedMove: playedSan,
        sideToMove,
        refutationLineSan: refPv,
      });
      motifLabel = feature.motifLabel;
      if (feature.targetSquare && !targetSquares.includes(feature.targetSquare)) {
        targetSquares.push(feature.targetSquare);
      }
      if (feature.refutationMove && !combinedMoves.includes(feature.refutationMove)) {
        combinedMoves.push(feature.refutationMove);
      }

      if (feature.kind === "back_rank") {
        parts.push(
          `Leaves your back rank exposed${feature.refutationMove ? ` to ${feature.refutationMove}` : ""}${feature.targetSquare ? ` via ${feature.targetSquare}` : ""}.`,
        );
        source = "tactical_scan";
      } else if (feature.kind === "hanging_piece") {
        parts.push(
          `Leaves your ${feature.detail ?? "piece"} vulnerable${feature.refutationMove ? ` to ${feature.refutationMove}` : ""}.`,
        );
        source = "tactical_scan";
      } else if (feature.kind === "fork_double_attack") {
        parts.push(`Allows a ${feature.detail ?? "double attack"}.`);
        source = "tactical_scan";
      } else if (feature.kind === "dropped_defender") {
        parts.push(
          `Pulls the defender off ${feature.abandonedSquare ?? "its post"}, exposing your ${feature.exposedTarget ?? "target square"}${feature.refutationMove ? ` to ${feature.refutationMove}` : ""}.`,
        );
        source = "tactical_scan";
      } else if (feature.kind === "rim_or_stranded") {
        parts.push(
          `Sidelines your ${feature.detail ?? "piece"}${feature.refutationMove ? ` where ${oppSide} can target it with ${feature.refutationMove}` : ""}.`,
        );
        source = "tactical_scan";
      } else if (feature.kind === "king_safety") {
        parts.push(
          `Weakens king safety${feature.refutationMove ? `, allowing ${feature.refutationMove}` : ""}.`,
        );
        source = "tactical_scan";
      } else if (feature.kind === "center_tension") {
        parts.push(`Releases central tension or slows development with ${playedSan}.`);
        source = "tactical_scan";
      } else if (bestMoveSan && bestMoveSan !== playedSan) {
        parts.push(`${playedSan} slips compared to ${bestMoveSan}.`);
        source = "tactical_scan";
      }
    }

    if (bestMoveSan && bestMoveSan !== playedSan) {
      const whyBetter = bestMoveSan.includes("#")
        ? "delivers checkmate"
        : bestMoveSan.includes("+")
          ? "keeps the initiative with check"
          : bestMoveSan.includes("x")
            ? "wins or recovers key material"
            : bestMoveSan === "O-O" || bestMoveSan === "O-O-O"
              ? "gets your king to safety"
              : "keeps a stronger structure and activity";
      const lineSuffix = pv.length > 1 ? ` (${pv.slice(0, 3).join(" ")})` : "";
      parts.push(`Better was ${bestMoveSan}, which ${whyBetter}${lineSuffix}.`);
      if (source === "fallback") source = "engine_pv";
    }

    coachNote = parts.join(" ");
  }

  const card = buildStudioCoachCard({
    sideToMove,
    playedMove: playedSan ?? "",
    bestMove: bestMoveSan,
    evalSwingPawns,
    pv: pv.slice(0, 3),
    quality,
    coachNote: coachNote || undefined,
  });

  if (!coachNote) {
    source = bestMoveSan ? "engine_pv" : "fallback";
  }

  return {
    explanation: card.explanation,
    bestLine: card.bestLine,
    badgeLabel: card.badgeLabel,
    source,
    targetSquares,
    pvMoves: combinedMoves,
    motifLabel,
  };
}

interface CachedCoachEntry {
  explanation: string;
  source: CoachExplanationSource;
  errorCode?: string;
  createdAt: number;
}

const byokCoachCache = new Map<string, CachedCoachEntry>();

export function clearCachedCoachEntry(cacheKey: string): void {
  byokCoachCache.delete(cacheKey);
}

export async function generateByokStudioCoachExplanation(params: {
  cacheKey: string;
  fen: string;
  prevFen?: string;
  playedSan: string;
  sideToMove: ChessSide;
  quality?: string;
  evalBeforeAfter?: string;
  bestMoveSan?: string;
  bestLineSan?: string[];
  refutationLineSan?: string[];
  motifLabel?: string;
  targetSquares?: string[];
  pieceDelta?: number;
  deterministicFallback: string;
  forceRegenerate?: boolean;
}): Promise<{
  ok: boolean;
  source: CoachExplanationSource;
  explanation: string;
  errorCode?: string;
  cacheKey: string;
}> {
  if (!params.forceRegenerate) {
    const cached = byokCoachCache.get(params.cacheKey);
    if (cached && cached.source === "llm") {
      return {
        ok: true,
        source: "llm",
        explanation: cached.explanation,
        cacheKey: params.cacheKey,
      };
    }
  } else {
    byokCoachCache.delete(params.cacheKey);
  }

  const byok = loadByokSettings();
  if (!byok.apiKey.trim()) {
    return {
      ok: false,
      source: "fallback",
      explanation: params.deterministicFallback,
      errorCode: "no_api_key",
      cacheKey: params.cacheKey,
    };
  }

  const moverEval = formatMoverEvalTransition(
    params.evalBeforeAfter,
    params.sideToMove,
  );
  const pvMoves = [
    ...(params.bestMoveSan ? [params.bestMoveSan] : []),
    ...(params.bestLineSan ?? []).slice(0, 4),
    ...(params.refutationLineSan ?? []).slice(0, 4),
  ];

  const factLines = [
    `FEN after move: ${params.fen}`,
    params.prevFen ? `FEN before move: ${params.prevFen}` : "",
    `Side who moved: ${params.sideToMove}`,
    `Played move: ${params.playedSan}${params.quality ? ` (${params.quality})` : ""}`,
    moverEval.display ? `Eval (mover POV): ${moverEval.display}` : "",
    params.bestMoveSan ? `Best move: ${params.bestMoveSan}` : "",
    params.bestLineSan?.length ? `Best PV: ${params.bestLineSan.slice(0, 4).join(" ")}` : "",
    params.refutationLineSan?.length
      ? `Opponent refutation PV: ${params.refutationLineSan.slice(0, 4).join(" ")}`
      : "",
    params.motifLabel ? `Detected motif: ${params.motifLabel}` : "",
    params.targetSquares?.length ? `Key squares: ${params.targetSquares.join(", ")}` : "",
    typeof params.pieceDelta === "number" ? `Material delta: ${params.pieceDelta}` : "",
  ].filter(Boolean);

  const endpoint = `${byok.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${byok.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: byok.model,
        temperature: 0.2,
        max_tokens: 140,
        messages: [
          {
            role: "system",
            content:
              "You are a concise chess coach. Explain the move in 1–2 crisp sentences referencing at least one concrete move or square from the provided engine facts. Avoid generic clichés.",
          },
          {
            role: "user",
            content: factLines.join("\n"),
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errorCode = `http_${res.status}`;
      console.debug("[Vyuham Coach]", {
        explanation_source: "fallback",
        error_code: errorCode,
        cache_key: params.cacheKey,
      });
      return {
        ok: false,
        source: "fallback",
        explanation: params.deterministicFallback,
        errorCode,
        cacheKey: params.cacheKey,
      };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content?.trim() ?? "";
    const validation = validateCoachOutput(content, {
      pvMoves,
      targetSquares: params.targetSquares,
    });
    if (!validation.valid) {
      const errorCode = `invalid_output_${validation.reason ?? "unknown"}`;
      console.debug("[Vyuham Coach]", {
        explanation_source: "fallback",
        error_code: errorCode,
        cache_key: params.cacheKey,
      });
      return {
        ok: false,
        source: "fallback",
        explanation: params.deterministicFallback,
        errorCode,
        cacheKey: params.cacheKey,
      };
    }

    byokCoachCache.set(params.cacheKey, {
      explanation: content,
      source: "llm",
      createdAt: Date.now(),
    });
    console.debug("[Vyuham Coach]", {
      explanation_source: "llm",
      cache_key: params.cacheKey,
    });
    return {
      ok: true,
      source: "llm",
      explanation: content,
      cacheKey: params.cacheKey,
    };
  } catch (err) {
    const errorCode =
      err instanceof Error && err.name === "AbortError" ? "timeout" : "network_error";
    console.debug("[Vyuham Coach]", {
      explanation_source: "fallback",
      error_code: errorCode,
      cache_key: params.cacheKey,
    });
    return {
      ok: false,
      source: "fallback",
      explanation: params.deterministicFallback,
      errorCode,
      cacheKey: params.cacheKey,
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}
