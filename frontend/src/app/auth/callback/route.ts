import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { sanitizeNextPath } from "@/lib/auth/pkce";

/** Exchanges the Supabase OAuth PKCE code for a session cookie and redirects. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const oauthError = searchParams.get("error");
  const oauthErrorDesc = searchParams.get("error_description");
  const code = searchParams.get("code");
  const next = sanitizeNextPath(searchParams.get("next"), "/dashboard");
  const requestedRole = searchParams.get("role") === "coach" ? "coach" : null;

  if (oauthError) {
    const msg =
      oauthError === "access_denied"
        ? "Google sign-in was cancelled."
        : oauthErrorDesc || oauthError;
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(msg)}`, origin),
    );
  }

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=missing_oauth_code", origin));
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.redirect(
      new URL(
        `/login?error=${encodeURIComponent("Supabase environment variables are missing on this deployment.")}`,
        origin,
      ),
    );
  }

  const response = NextResponse.redirect(new URL(next, origin));

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const { data: exchangeData, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(error.message)}`, origin),
    );
  }

  if (requestedRole === "coach" && exchangeData?.user) {
    try {
      await Promise.allSettled([
        supabase.auth.updateUser({ data: { account_role: "coach" } }),
        supabase.from("profiles").upsert(
          { user_id: exchangeData.user.id, account_role: "coach" },
          { onConflict: "user_id" },
        ),
      ]);
    } catch {
      // Non-blocking if profiles migration is not yet applied
    }
  }

  response.cookies.set("vyuham_guest_demo", "", {
    path: "/",
    maxAge: 0,
    sameSite: "lax",
  });

  return response;
}
