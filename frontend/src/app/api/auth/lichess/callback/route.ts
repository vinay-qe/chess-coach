import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import {
  LICHESS_ACCOUNT_URL,
  LICHESS_CLIENT_ID,
  LICHESS_PKCE_COOKIE,
  LICHESS_TOKEN_URL,
  VYUHAM_USER_AGENT,
  sanitizeNextPath,
} from "@/lib/auth/pkce";

interface PkceCookiePayload {
  state: string;
  verifier: string;
  next?: string;
}

/** Handles the Lichess OAuth PKCE callback, stores token in linked_accounts, and updates profiles.lichess_handles. */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const oauthError = searchParams.get("error");

  const rawCookie = request.cookies.get(LICHESS_PKCE_COOKIE)?.value;
  let parsed: PkceCookiePayload | null = null;
  if (rawCookie) {
    try {
      parsed = JSON.parse(rawCookie) as PkceCookiePayload;
    } catch {
      parsed = null;
    }
  }

  const next = sanitizeNextPath(parsed?.next ?? null, "/dashboard");
  const clearAndRedirect = (dest: URL) => {
    const res = NextResponse.redirect(dest);
    res.cookies.set(LICHESS_PKCE_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 0,
    });
    return res;
  };

  if (oauthError) {
    return clearAndRedirect(
      new URL(`${next}?lichess_error=${encodeURIComponent(oauthError)}`, origin),
    );
  }
  if (!code || !state || !parsed || parsed.state !== state || !parsed.verifier) {
    return clearAndRedirect(new URL(`${next}?lichess_error=invalid_pkce_state`, origin));
  }

  // Exchange authorization code + verifier for Lichess access token.
  const tokenRes = await fetch(LICHESS_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": VYUHAM_USER_AGENT,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: parsed.verifier,
      redirect_uri: `${origin}/api/auth/lichess/callback`,
      client_id: LICHESS_CLIENT_ID,
    }),
  });

  if (!tokenRes.ok) {
    return clearAndRedirect(new URL(`${next}?lichess_error=token_exchange_failed`, origin));
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    scope?: string;
  };
  const accessToken = tokenData.access_token;
  if (!accessToken) {
    return clearAndRedirect(new URL(`${next}?lichess_error=missing_access_token`, origin));
  }

  // Fetch the linked Lichess account username.
  const accountRes = await fetch(LICHESS_ACCOUNT_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": VYUHAM_USER_AGENT,
      Accept: "application/json",
    },
  });
  if (!accountRes.ok) {
    return clearAndRedirect(new URL(`${next}?lichess_error=account_fetch_failed`, origin));
  }
  const accountData = (await accountRes.json()) as { username?: string; id?: string };
  const handle = (accountData.username ?? accountData.id ?? "").trim();
  if (!handle) {
    return clearAndRedirect(new URL(`${next}?lichess_error=missing_username`, origin));
  }

  const scopes = (tokenData.scope ?? "")
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const dest = new URL(`${next}?lichess_linked=${encodeURIComponent(handle)}`, origin);
  const response = NextResponse.redirect(dest);
  response.cookies.set(LICHESS_PKCE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 0,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return clearAndRedirect(
      new URL(`/login?lichess_linked=${encodeURIComponent(handle)}`, origin),
    );
  }

  // Merge handle into profiles.lichess_handles and keep user_metadata aligned.
  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("lichess_handles")
    .eq("user_id", user.id)
    .maybeSingle();

  const currentHandles: string[] = Array.isArray(existingProfile?.lichess_handles)
    ? existingProfile.lichess_handles
    : [];
  const mergedHandles = currentHandles.some((h) => h.toLowerCase() === handle.toLowerCase())
    ? currentHandles
    : [...currentHandles, handle];

  await supabase.from("profiles").upsert(
    {
      user_id: user.id,
      lichess_handles: mergedHandles,
    },
    { onConflict: "user_id" },
  );

  await supabase.auth.updateUser({
    data: { lichess_username: handle, lichess_handles: mergedHandles },
  });

  // Store access_token in linked_accounts via service role when configured
  // (client roles cannot write access_token due to column-level RLS grants).
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    const admin = createSupabaseAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await admin.from("linked_accounts").upsert(
      {
        user_id: user.id,
        provider: "lichess",
        handle,
        access_token: accessToken,
        scopes,
      },
      { onConflict: "user_id,provider,handle" },
    );
  } else {
    await supabase.from("linked_accounts").upsert(
      {
        user_id: user.id,
        provider: "lichess",
        handle,
        scopes,
      },
      { onConflict: "user_id,provider,handle" },
    );
  }

  return response;
}
