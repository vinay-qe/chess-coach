import { NextRequest, NextResponse } from "next/server";
import { detectCountryCode } from "@/lib/training/federation";

export async function GET(request: NextRequest) {
  const headerCountry =
    request.headers.get("x-vercel-ip-country") ??
    request.headers.get("cf-ipcountry") ??
    null;
  const locale = request.headers.get("accept-language") ?? null;
  const countryCode = detectCountryCode({ headerCountry, locale });

  return NextResponse.json(
    { countryCode },
    {
      headers: {
        "Cache-Control": "private, max-age=3600",
      },
    },
  );
}
