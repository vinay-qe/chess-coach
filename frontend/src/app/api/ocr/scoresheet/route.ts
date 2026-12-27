import { NextRequest, NextResponse } from "next/server";
import { parseOcrScoresheetResponse } from "@/lib/chess/scoresheetOcr";
import {
  callServerVisionProvider,
  checkOcrRateLimit,
  detectServerOcrProvider,
  validateImageDataUrl,
} from "@/lib/chess/serverOcr";

export const maxDuration = 30;

function extractClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || "local";
}

export async function GET() {
  const provider = detectServerOcrProvider();
  return NextResponse.json(
    {
      serverConfigured: Boolean(provider),
      provider: provider?.provider ?? null,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function POST(request: NextRequest) {
  const provider = detectServerOcrProvider();
  if (!provider) {
    return NextResponse.json(
      {
        code: "NO_SERVER_KEY",
        error: "Hosted Vision OCR is not configured on this server.",
      },
      { status: 503 },
    );
  }

  const rate = checkOcrRateLimit(extractClientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        error:
          "Daily hosted Vision OCR limit reached. Falling back to Offline Browser OCR.",
        remaining: rate.remaining,
        limit: rate.limit,
      },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON", error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const imageDataUrl =
    body && typeof body === "object"
      ? (body as Record<string, unknown>).imageDataUrl
      : undefined;
  const validated = validateImageDataUrl(imageDataUrl);
  if ("error" in validated) {
    return NextResponse.json(
      { code: "INVALID_IMAGE", error: validated.error },
      { status: validated.status },
    );
  }

  try {
    const rawText = await callServerVisionProvider(provider, validated);
    const parsed = parseOcrScoresheetResponse(rawText);
    return NextResponse.json(
      {
        provider: provider.provider,
        model: provider.model,
        rawText,
        parsed,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (err) {
    return NextResponse.json(
      {
        code: "UPSTREAM_ERROR",
        error:
          err instanceof Error
            ? err.message
            : "Hosted Vision OCR request failed.",
      },
      { status: 502 },
    );
  }
}
