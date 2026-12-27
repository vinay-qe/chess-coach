import { Chess } from "chess.js";
import type { ByokSettings } from "../aow/byokStorage";

export interface SanitizedOcrResult {
  validPgn: string;
  validSanMoves: string[];
  flaggedToken: string | null;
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

/** Compresses an uploaded image file client-side to a bounded JPEG data URL for Vision OCR. */
export async function fileToCompressedDataUrl(
  file: File,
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
 * to transcribe handwritten/printed SAN moves from a scoresheet photo.
 */
export async function extractScoresheetMovesWithByok(
  imageDataUrl: string,
  byok: ByokSettings,
): Promise<SanitizedOcrResult & { rawText: string }> {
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
            "You are a chess scoresheet OCR engine. Transcribe only the chess moves in standard algebraic notation (SAN) in numbered order (e.g., '1. e4 e5 2. Nf3 Nc6'). Do not add explanations, commentary, or markdown fences. Stop before unreadable signatures.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Transcribe all chess moves from this OTB scoresheet image in clean SAN.",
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

  const sanitized = sanitizeOcrMoveSequence(rawText);
  return { ...sanitized, rawText };
}
