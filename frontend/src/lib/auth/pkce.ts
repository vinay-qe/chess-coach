import { createHash, randomBytes } from "node:crypto";

export const LICHESS_CLIENT_ID = "vyuham-chess-web";
export const LICHESS_AUTHORIZE_URL = "https://lichess.org/oauth";
export const LICHESS_TOKEN_URL = "https://lichess.org/api/token";
export const LICHESS_ACCOUNT_URL = "https://lichess.org/api/account";
export const LICHESS_PKCE_COOKIE = "vyuham_lichess_pkce";
export const VYUHAM_USER_AGENT = "VyuhamChess/1.0 (contact: support@vyuhamchess.com)";

export function base64UrlEncode(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 7636 code verifier: 43..128 URL-safe characters. */
export function generateCodeVerifier(byteLength = 48): string {
  return base64UrlEncode(randomBytes(byteLength));
}

/** RFC 7636 S256 code challenge: BASE64URL(SHA256(ASCII(verifier))). */
export function computeCodeChallenge(verifier: string): string {
  return base64UrlEncode(createHash("sha256").update(verifier, "ascii").digest());
}

export function generateOAuthState(byteLength = 24): string {
  return base64UrlEncode(randomBytes(byteLength));
}

export function sanitizeNextPath(next: string | null, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback;
  return next;
}

export function buildLichessAuthorizeUrl(params: {
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scope?: string;
}): string {
  const url = new URL(LICHESS_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", LICHESS_CLIENT_ID);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("state", params.state);
  if (params.scope) {
    url.searchParams.set("scope", params.scope);
  }
  return url.toString();
}
