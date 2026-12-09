import { NextResponse, type NextRequest } from "next/server";

import {
  LICHESS_PKCE_COOKIE,
  buildLichessAuthorizeUrl,
  computeCodeChallenge,
  generateCodeVerifier,
  generateOAuthState,
  sanitizeNextPath,
} from "@/lib/auth/pkce";

/** Initiates Lichess OAuth 2.0 Authorization Code + PKCE (S256) flow. */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const next = sanitizeNextPath(request.nextUrl.searchParams.get("next"), "/dashboard");
  const redirectUri = `${origin}/api/auth/lichess/callback`;

  const verifier = generateCodeVerifier();
  const codeChallenge = computeCodeChallenge(verifier);
  const state = generateOAuthState();

  const authorizeUrl = buildLichessAuthorizeUrl({
    redirectUri,
    codeChallenge,
    state,
    scope: "preference:read",
  });

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(
    LICHESS_PKCE_COOKIE,
    JSON.stringify({ state, verifier, next }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 600,
    },
  );
  return response;
}
