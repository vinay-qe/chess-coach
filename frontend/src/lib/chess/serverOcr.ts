export type ServerOcrProviderId = "gemini" | "openai" | "openrouter" | "anthropic";

export interface ServerOcrProviderConfig {
  provider: ServerOcrProviderId;
  apiKey: string;
  model: string;
}

export interface ValidatedImageDataUrl {
  mimeType: string;
  base64: string;
  dataUrl: string;
}

export interface OcrRateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
}

export const SCORESHEET_OCR_SYSTEM_PROMPT =
  'You are a chess scoresheet OCR engine. Scan ALL columns (left and right) of the entire scoresheet from move 1 to the final move. NEVER stop early if a move is messy or uncertain — output your best-guess SAN (or "?" if completely illegible) for that move and keep transcribing every remaining move through the end of the game. Stop only at empty rows or signatures. Return ONLY a JSON object with keys {"white":"","black":"","result":"*","event":"","moves":""}. Set "white" and "black" to player names if readable on the header (otherwise ""). Set "result" to "1-0", "0-1", "1/2-1/2", or "*". Set "event" to the tournament/round label if readable (otherwise ""). Set "moves" to numbered SAN moves only (e.g. "1. e4 e5 2. Nf3 Nc6"). No commentary or markdown fences.';

export const SCORESHEET_OCR_USER_PROMPT =
  "Read the entire scoresheet across all columns (move 1 to the final move). Never truncate on unclear moves — write your best guess (or '?') and continue. Extract header (white, black, result, event) and all moves in SAN as JSON.";

export const MAX_OCR_IMAGE_DATA_URL_CHARS = 6 * 1024 * 1024;

const IMAGE_DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

export function detectServerOcrProvider(
  env: Record<string, string | undefined> = process.env,
): ServerOcrProviderConfig | null {
  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: env.GEMINI_OCR_MODEL?.trim() || "gemini-2.5-flash",
    };
  }
  const openaiKey = env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    return {
      provider: "openai",
      apiKey: openaiKey,
      model: env.OPENAI_OCR_MODEL?.trim() || "gpt-4o-mini",
    };
  }
  const openrouterKey = env.OPENROUTER_API_KEY?.trim();
  if (openrouterKey) {
    return {
      provider: "openrouter",
      apiKey: openrouterKey,
      model: env.OPENROUTER_OCR_MODEL?.trim() || "openai/gpt-4o-mini",
    };
  }
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  if (anthropicKey) {
    return {
      provider: "anthropic",
      apiKey: anthropicKey,
      model: env.ANTHROPIC_OCR_MODEL?.trim() || "claude-3-5-haiku-latest",
    };
  }
  return null;
}

export function validateImageDataUrl(
  value: unknown,
): ValidatedImageDataUrl | { error: string; status: 400 | 413 } {
  if (typeof value !== "string" || !value.trim()) {
    return { error: "Missing imageDataUrl string.", status: 400 };
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_OCR_IMAGE_DATA_URL_CHARS) {
    return {
      error: "Image payload exceeds maximum size (~4.5 MB).",
      status: 413,
    };
  }
  const match = trimmed.match(IMAGE_DATA_URL_RE);
  if (!match) {
    return {
      error: "Invalid image data URL. Supported formats: JPEG, PNG, WebP.",
      status: 400,
    };
  }
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  const base64 = match[2].replace(/\s+/g, "");
  if (!base64) {
    return { error: "Image data URL payload is empty.", status: 400 };
  }
  return {
    mimeType,
    base64,
    dataUrl: `data:${mimeType};base64,${base64}`,
  };
}

const rateLimitStore = new Map<string, { day: string; count: number }>();

function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function resetOcrRateLimitStore(): void {
  rateLimitStore.clear();
}

export function checkOcrRateLimit(
  ip: string,
  dailyLimit?: number,
  nowMs: number = Date.now(),
): OcrRateLimitResult {
  const envLimit = Number(process.env.OCR_DAILY_LIMIT);
  const limit =
    typeof dailyLimit === "number" && Number.isFinite(dailyLimit) && dailyLimit > 0
      ? Math.floor(dailyLimit)
      : Number.isFinite(envLimit) && envLimit > 0
        ? Math.floor(envLimit)
        : 25;
  const day = utcDayKey(nowMs);
  const key = ip.trim() || "local";
  const existing = rateLimitStore.get(key);

  if (!existing || existing.day !== day) {
    rateLimitStore.set(key, { day, count: 1 });
    return { allowed: true, remaining: Math.max(0, limit - 1), limit };
  }
  if (existing.count >= limit) {
    return { allowed: false, remaining: 0, limit };
  }
  existing.count += 1;
  return { allowed: true, remaining: Math.max(0, limit - existing.count), limit };
}

export async function callServerVisionProvider(
  config: ServerOcrProviderConfig,
  image: ValidatedImageDataUrl,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (config.provider === "gemini") {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SCORESHEET_OCR_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [
              { text: SCORESHEET_OCR_USER_PROMPT },
              {
                inlineData: {
                  mimeType: image.mimeType,
                  data: image.base64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `Gemini Vision OCR failed (${response.status})${detail ? `: ${detail.slice(0, 140)}` : ""}`,
      );
    }
    const data = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const parts = data.candidates?.[0]?.content?.parts;
    return Array.isArray(parts)
      ? parts.map((p) => p.text ?? "").join(" ").trim()
      : "";
  }

  if (config.provider === "anthropic") {
    const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 1200,
        temperature: 0,
        system: SCORESHEET_OCR_SYSTEM_PROMPT,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: image.mimeType,
                  data: image.base64,
                },
              },
              {
                type: "text",
                text: SCORESHEET_OCR_USER_PROMPT,
              },
            ],
          },
        ],
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `Anthropic Vision OCR failed (${response.status})${detail ? `: ${detail.slice(0, 140)}` : ""}`,
      );
    }
    const data = (await response.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    return Array.isArray(data.content)
      ? data.content
          .filter((block) => block.type === "text" || typeof block.text === "string")
          .map((block) => block.text ?? "")
          .join(" ")
          .trim()
      : "";
  }

  const endpoint =
    config.provider === "openrouter"
      ? "https://openrouter.ai/api/v1/chat/completions"
      : "https://api.openai.com/v1/chat/completions";

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      messages: [
        { role: "system", content: SCORESHEET_OCR_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: SCORESHEET_OCR_USER_PROMPT },
            { type: "image_url", image_url: { url: image.dataUrl } },
          ],
        },
      ],
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const label = config.provider === "openrouter" ? "OpenRouter" : "OpenAI";
    throw new Error(
      `${label} Vision OCR failed (${response.status})${detail ? `: ${detail.slice(0, 140)}` : ""}`,
    );
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  return typeof content === "string"
    ? content.trim()
    : Array.isArray(content)
      ? content.map((part) => part.text ?? "").join(" ").trim()
      : "";
}
