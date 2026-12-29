import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getLockedSectionKeyForPath,
  isGuestAllowedPath,
} from "@/lib/auth/guestAccess";

const PUBLIC_PATHS = ["/login"];

/** Refreshes the Supabase session cookie and gates the app behind login. */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const path = request.nextUrl.pathname;

  // Auth callbacks and password reset are reached before any session cookie exists.
  if (path.startsWith("/reset-password") || path.startsWith("/auth/callback")) {
    return response;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => {
        cookies.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookies.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // getClaims() verifies the JWT cryptographically against cached JWKS locally (<1ms)
  // instead of hitting the remote Supabase Auth server on every route prefetch/navigation.
  const { data: claimsData } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(claimsData?.claims?.sub);

  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p));
  const wantsDemoParam = request.nextUrl.searchParams.get("demo") === "1";
  const hasDemoCookie = request.cookies.get("vyuham_guest_demo")?.value === "1";

  if (!isAuthenticated && (wantsDemoParam || hasDemoCookie)) {
    if (isGuestAllowedPath(path)) {
      if (wantsDemoParam && !hasDemoCookie) {
        response.cookies.set("vyuham_guest_demo", "1", {
          path: "/",
          sameSite: "lax",
        });
      }
      return response;
    }
    if (!isPublic) {
      const url = request.nextUrl.clone();
      url.pathname = "/studio";
      url.search = "";
      url.searchParams.set("locked", getLockedSectionKeyForPath(path));
      const redirectResp = NextResponse.redirect(url);
      redirectResp.cookies.set("vyuham_guest_demo", "1", {
        path: "/",
        sameSite: "lax",
      });
      return redirectResp;
    }
  }

  if (!isAuthenticated && !isPublic) {
    const url = request.nextUrl.clone();
    const intended = `${path}${request.nextUrl.search}`;
    url.pathname = "/login";
    url.search = "";
    if (path !== "/" && !path.startsWith("/login")) {
      url.searchParams.set("next", intended);
    }
    return NextResponse.redirect(url);
  }
  if (isAuthenticated && isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }
  return response;
}
