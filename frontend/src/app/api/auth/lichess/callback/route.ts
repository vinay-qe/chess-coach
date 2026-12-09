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

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

  const {
    data: { user: existingUser },
  } = await supabase.auth.getUser();

  let activeUser = existingUser;

  if (!activeUser) {
    if (!serviceKey || !supabaseUrl) {
      return clearAndRedirect(
        new URL(
          `/login?lichess_linked=${encodeURIComponent(handle)}&lichess_signin=needs_service_key`,
          origin,
        ),
      );
    }

    const admin = createSupabaseAdmin(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const syntheticEmail = `${handle.toLowerCase()}@lichess.vyuham.app`;

    // Create the user if they don't exist yet (ignore duplicate-email error).
    await admin.auth.admin.createUser({
      email: syntheticEmail,
      email_confirm: true,
      user_metadata: {
        display_name: handle,
        lichess_username: handle,
        lichess_handles: [handle],
        auth_provider: "lichess",
      },
    });

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: syntheticEmail,
    });
    const tokenHash = linkData?.properties?.hashed_token;
    if (linkErr || !tokenHash) {
      return clearAndRedirect(new URL("/login?lichess_error=session_init_failed", origin));
    }

    const { data: otpData, error: otpErr } = await supabase.auth.verifyOtp({
      type: "magiclink",
      token_hash: tokenHash,
    });
    if (otpErr || !otpData.user) {
      return clearAndRedirect(new URL("/login?lichess_error=session_verify_failed", origin));
    }
    activeUser = otpData.user;
  }

  // Merge handle into profiles.lichess_handles and keep user_metadata aligned.
  const dbClient =
    serviceKey && supabaseUrl
      ? createSupabaseAdmin(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : supabase;

  const { data: existingProfile } = await dbClient
    .from("profiles")
    .select("lichess_handles")
    .eq("user_id", activeUser.id)
    .maybeSingle();

  const currentHandles: string[] = Array.isArray(existingProfile?.lichess_handles)
    ? existingProfile.lichess_handles
    : [];
  const mergedHandles = currentHandles.some((h) => h.toLowerCase() === handle.toLowerCase())
    ? currentHandles
    : [...currentHandles, handle];

  await dbClient.from("profiles").upsert(
    {
      user_id: activeUser.id,
      display_name: activeUser.user_metadata?.display_name || handle,
      lichess_handles: mergedHandles,
    },
    { onConflict: "user_id" },
  );

  await supabase.auth.updateUser({
    data: { lichess_username: handle, lichess_handles: mergedHandles },
  });

  // Store access_token in linked_accounts via service role when configured
  // (client roles cannot write access_token due to column-level RLS grants).
  if (serviceKey && supabaseUrl) {
    await dbClient.from("linked_accounts").upsert(
      {
        user_id: activeUser.id,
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
        user_id: activeUser.id,
        provider: "lichess",
        handle,
        scopes,
      },
      { onConflict: "user_id,provider,handle" },
    );
  }

  return response;
}
