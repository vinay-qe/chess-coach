import { Chess } from "chess.js";
import type { ByokSettings } from "../aow/byokStorage";

export interface SanitizedOcrResult {
  validPgn: string;
  validSanMoves: string[];
  flaggedToken: string | null;
}

export type OcrGameResult = "1-0" | "0-1" | "1/2-1/2" | "*";

export interface ParsedOcrScoresheet extends SanitizedOcrResult {
  white: string | null;
  black: string | null;
  result: OcrGameResult | null;
  event: string | null;
}

function normalizeOcrName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/^["']|["']$/g, "").trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (
    lower === "?" ||
    lower === "white" ||
    lower === "black" ||
    lower === "unknown" ||
    lower === "tbd" ||
    lower === "n/a" ||
    lower === "none"
  ) {
    return null;
  }
  return cleaned;
}

function normalizeOcrResult(value: unknown): OcrGameResult | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/^["']|["']$/g, "").replace(/½/g, "1/2");
  if (cleaned === "1-0" || cleaned === "0-1" || cleaned === "1/2-1/2" || cleaned === "*") {
    return cleaned;
  }
  if (/^1\s*-\s*0$/.test(cleaned)) return "1-0";
  if (/^0\s*-\s*1$/.test(cleaned)) return "0-1";
  if (/^1\/2\s*-\s*1\/2$/.test(cleaned) || /^0\.5\s*-\s*0\.5$/.test(cleaned)) {
    return "1/2-1/2";
  }
  return null;
}

/**
 * Strips markdown fences, move numbers, comments, and OCR noise, normalizes
 * castling zeros (`0-0` -> `O-O`, `0-0-0` -> `O-O-O`), and replays through
 * chess.js to return the longest valid legal move sequence.
 */
export function sanitizeOcrMoveSequence(rawText: string): SanitizedOcrResult {
  const cleaned = rawText
    .replace(/```[a-z]*\s*/gi, " ")
    .replace(/```/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .trim();

  if (!cleaned) {
    return { validPgn: "", validSanMoves: [], flaggedToken: null };
  }

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const chess = new Chess();
  const validSanMoves: string[] = [];
  let flaggedToken: string | null = null;

  for (let tok of rawTokens) {
    // Strip move number prefixes like "1." or "12..." or standalone "1."
    if (/^\d+\.+$/.test(tok)) continue;
    tok = tok.replace(/^\d+\.+/, "");
    // Stop cleanly at result markers
    if (/^(1-0|0-1|1\/2-1\/2|½-½|\*)$/.test(tok)) break;
    // Strip trailing punctuation/NAGs from OCR
    tok = tok.replace(/[!?]+$/g, "").replace(/[,;:]+$/g, "");
    if (!tok) continue;

    // Normalize digit zeros in castling to letter O
    if (/^0-0-0([+#])?$/.test(tok)) {
      tok = tok.replace(/^0-0-0/, "O-O-O");
    } else if (/^0-0([+#])?$/.test(tok)) {
      tok = tok.replace(/^0-0/, "O-O");
    }

    try {
      const moved = chess.move(tok);
      if (moved) {
        validSanMoves.push(moved.san);
      } else {
        flaggedToken = tok;
        break;
      }
    } catch {
      flaggedToken = tok;
      break;
    }
  }

  const pairs: string[] = [];
  for (let i = 0; i < validSanMoves.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const white = validSanMoves[i];
    const black = validSanMoves[i + 1];
    pairs.push(black ? `${moveNum}. ${white} ${black}` : `${moveNum}. ${white}`);
  }

  return {
    validPgn: pairs.join(" "),
    validSanMoves,
    flaggedToken,
  };
}

/**
 * Parses a Vision OCR response into structured header metadata (`white`, `black`,
 * `result`, `event`) plus sanitized legal SAN moves. Accepts JSON (with or without
 * markdown code fences), PGN tag headers, or labeled `White:`/`Black:` lines.
 */
export function parseOcrScoresheetResponse(rawText: string): ParsedOcrScoresheet {
  const unfenced = rawText
    .replace(/```(?:json|pgn|text)?\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  if (!unfenced) {
    return {
      white: null,
      black: null,
      result: null,
      event: null,
      validPgn: "",
      validSanMoves: [],
      flaggedToken: null,
    };
  }

  // 1. Prefer JSON object payload when present
  const jsonStart = unfenced.indexOf("{");
  const jsonEnd = unfenced.lastIndexOf("}");
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(unfenced.slice(jsonStart, jsonEnd + 1)) as Record<
        string,
        unknown
      >;
      if (parsed && typeof parsed === "object") {
        const movesField =
          typeof parsed.moves === "string"
            ? parsed.moves
            : typeof parsed.pgn === "string"
              ? parsed.pgn
              : "";
        const sanitized = sanitizeOcrMoveSequence(movesField);
        return {
          white: normalizeOcrName(parsed.white),
          black: normalizeOcrName(parsed.black),
          result: normalizeOcrResult(parsed.result),
          event: normalizeOcrName(parsed.event),
          ...sanitized,
        };
      }
    } catch {
      // Fall through to PGN / labeled-line parser
    }
  }

  // 2. Fallback: extract PGN tag headers `[Key "Value"]` and labeled header lines
  let white: string | null = null;
  let black: string | null = null;
  let result: OcrGameResult | null = null;
  let event: string | null = null;
  const moveLines: string[] = [];

  for (const line of unfenced.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const pgnTag = trimmed.match(/^\[(White|Black|Result|Event)\s+"([^"]*)"\]$/i);
    if (pgnTag) {
      const key = pgnTag[1].toLowerCase();
      const val = pgnTag[2];
      if (key === "white") white = normalizeOcrName(val);
      else if (key === "black") black = normalizeOcrName(val);
      else if (key === "result") result = normalizeOcrResult(val);
      else if (key === "event") event = normalizeOcrName(val);
      continue;
    }

    const labelLine = trimmed.match(/^(White|Black|Result|Event)\s*:\s*(.+)$/i);
    if (labelLine) {
      const key = labelLine[1].toLowerCase();
      const val = labelLine[2];
      if (key === "white") white = normalizeOcrName(val);
      else if (key === "black") black = normalizeOcrName(val);
      else if (key === "result") result = normalizeOcrResult(val);
      else if (key === "event") event = normalizeOcrName(val);
      continue;
    }

    moveLines.push(trimmed);
  }

  const moveSource = moveLines.join(" ");
  if (!result) {
    const trailingRes = moveSource.match(/\b(1-0|0-1|1\/2-1\/2|½-½)\s*$/);
    if (trailingRes) {
      result = normalizeOcrResult(trailingRes[1]);
    }
  }

  const sanitized = sanitizeOcrMoveSequence(moveSource);
  return {
    white,
    black,
    result,
    event,
    ...sanitized,
  };
}

/** Compresses an uploaded image file or Blob client-side to a bounded JPEG data URL for Vision OCR. */
export async function fileToCompressedDataUrl(
  file: Blob,
  maxDim = 1600,
): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image file."));
      el.src = objectUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Calls an OpenAI-compatible Vision endpoint using the user's configured BYOK key
 * to transcribe header metadata and handwritten/printed SAN moves from a scoresheet photo.
 */
export async function extractScoresheetMovesWithByok(
  imageDataUrl: string,
  byok: ByokSettings,
): Promise<ParsedOcrScoresheet & { rawText: string }> {
  const apiKey = byok.apiKey.trim();
  if (!apiKey) {
    throw new Error("No BYOK API key configured.");
  }
  const baseUrl = byok.baseUrl.replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: byok.model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            'You are a chess scoresheet OCR engine. Return ONLY a JSON object with keys {"white":"","black":"","result":"*","event":"","moves":""}. Set "white" and "black" to player names if readable on the header (otherwise ""). Set "result" to "1-0", "0-1", "1/2-1/2", or "*". Set "event" to the tournament/round label if readable (otherwise ""). Set "moves" to numbered SAN moves only (e.g. "1. e4 e5 2. Nf3 Nc6"). No commentary or markdown fences. Stop moves before unreadable signatures.',
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Extract the scoresheet header (white, black, result, event) and all chess moves in clean SAN as JSON.",
            },
            {
              type: "image_url",
              image_url: { url: imageDataUrl },
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Vision OCR request failed (${response.status})${detail ? `: ${detail.slice(0, 120)}` : ""}`,
    );
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  const rawText =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part) => part.text ?? "").join(" ")
        : "";

  const parsed = parseOcrScoresheetResponse(rawText);
  return { ...parsed, rawText };
}
