import test from "node:test";
import assert from "node:assert/strict";
import {
  callServerVisionProvider,
  checkOcrRateLimit,
  detectServerOcrProvider,
  MAX_OCR_IMAGE_DATA_URL_CHARS,
  resetOcrRateLimitStore,
  validateImageDataUrl,
} from "./serverOcr.ts";

test("detectServerOcrProvider respects priority Gemini > OpenAI > OpenRouter > Anthropic", () => {
  assert.equal(detectServerOcrProvider({}), null);

  assert.deepEqual(
    detectServerOcrProvider({
      GEMINI_API_KEY: "gem-key",
      OPENAI_API_KEY: "oa-key",
      OPENROUTER_API_KEY: "or-key",
      ANTHROPIC_API_KEY: "an-key",
    }),
    { provider: "gemini", apiKey: "gem-key", model: "gemini-2.5-flash" },
  );

  assert.deepEqual(
    detectServerOcrProvider({
      OPENAI_API_KEY: "oa-key",
      OPENAI_OCR_MODEL: "gpt-4o",
      OPENROUTER_API_KEY: "or-key",
      ANTHROPIC_API_KEY: "an-key",
    }),
    { provider: "openai", apiKey: "oa-key", model: "gpt-4o" },
  );

  assert.deepEqual(
    detectServerOcrProvider({
      OPENROUTER_API_KEY: "or-key",
      ANTHROPIC_API_KEY: "an-key",
    }),
    { provider: "openrouter", apiKey: "or-key", model: "openai/gpt-4o-mini" },
  );

  assert.deepEqual(
    detectServerOcrProvider({
      ANTHROPIC_API_KEY: "an-key",
    }),
    { provider: "anthropic", apiKey: "an-key", model: "claude-3-5-haiku-latest" },
  );
});

test("validateImageDataUrl accepts valid images and rejects malformed or oversized payloads", () => {
  const validPng = "data:image/png;base64,iVBORw0KGgo=";
  const ok = validateImageDataUrl(validPng);
  assert.ok(!("error" in ok));
  assert.equal(ok.mimeType, "image/png");
  assert.equal(ok.base64, "iVBORw0KGgo=");

  const validJpg = validateImageDataUrl("data:image/jpg;base64,/9j/4AAQ");
  assert.ok(!("error" in validJpg));
  assert.equal(validJpg.mimeType, "image/jpeg");

  const missing = validateImageDataUrl("");
  assert.ok("error" in missing);
  assert.equal(missing.status, 400);

  const badMime = validateImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=");
  assert.ok("error" in badMime);
  assert.equal(badMime.status, 400);

  const tooBig = validateImageDataUrl(
    `data:image/jpeg;base64,${"A".repeat(MAX_OCR_IMAGE_DATA_URL_CHARS)}`,
  );
  assert.ok("error" in tooBig);
  assert.equal(tooBig.status, 413);
});

test("checkOcrRateLimit enforces per-IP UTC daily cap and resets next day", () => {
  resetOcrRateLimitStore();
  const day1 = Date.parse("2026-12-27T12:00:00Z");
  const day2 = Date.parse("2026-12-28T00:01:00Z");

  const r1 = checkOcrRateLimit("203.0.113.10", 2, day1);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);

  const r2 = checkOcrRateLimit("203.0.113.10", 2, day1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);

  const r3 = checkOcrRateLimit("203.0.113.10", 2, day1);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);

  // Separate IP unaffected
  const otherIp = checkOcrRateLimit("203.0.113.11", 2, day1);
  assert.equal(otherIp.allowed, true);

  // Next UTC day resets count
  const nextDay = checkOcrRateLimit("203.0.113.10", 2, day2);
  assert.equal(nextDay.allowed, true);
  assert.equal(nextDay.remaining, 1);
  resetOcrRateLimitStore();
});

test("callServerVisionProvider builds correct Gemini, OpenAI, and Anthropic payloads", async () => {
  const image = {
    mimeType: "image/jpeg",
    base64: "QUJDRA==",
    dataUrl: "data:image/jpeg;base64,QUJDRA==",
  };

  // Gemini
  let capturedUrl = "";
  let capturedBody = "";
  const geminiText = await callServerVisionProvider(
    { provider: "gemini", apiKey: "gem-test", model: "gemini-2.5-flash" },
    image,
    (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{"white":"A","black":"B","result":"*","event":"","moves":"1. e4 e5"}' }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch,
  );
  assert.ok(capturedUrl.includes("generativelanguage.googleapis.com"));
  assert.ok(capturedUrl.includes("key=gem-test"));
  assert.ok(capturedBody.includes('"inlineData"'));
  assert.ok(geminiText.includes("1. e4 e5"));

  // Anthropic
  let capturedHeaders: Record<string, string> = {};
  const anthropicText = await callServerVisionProvider(
    { provider: "anthropic", apiKey: "an-test", model: "claude-3-5-haiku-latest" },
    image,
    (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          content: [{ type: "text", text: '{"moves":"1. d4 d5"}' }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch,
  );
  assert.equal(capturedUrl, "https://api.anthropic.com/v1/messages");
  assert.equal(capturedHeaders["x-api-key"], "an-test");
  assert.ok(capturedBody.includes('"media_type":"image/jpeg"'));
  assert.ok(anthropicText.includes("1. d4 d5"));

  // OpenAI
  const openaiText = await callServerVisionProvider(
    { provider: "openai", apiKey: "oa-test", model: "gpt-4o-mini" },
    image,
    (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"moves":"1. c4 e5"}' } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch,
  );
  assert.equal(capturedUrl, "https://api.openai.com/v1/chat/completions");
  assert.equal(capturedHeaders.Authorization, "Bearer oa-test");
  assert.ok(capturedBody.includes('"image_url"'));
  assert.ok(openaiText.includes("1. c4 e5"));
});
