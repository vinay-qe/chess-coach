import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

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

  // getUser() validates the JWT with Supabase; don't trust getSession() here.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p));
  const isGuestDemoRoute =
    path === "/studio" || path.startsWith("/studio/") || path === "/prep" || path.startsWith("/prep/");
  const wantsDemoParam = request.nextUrl.searchParams.get("demo") === "1";
  const hasDemoCookie = request.cookies.get("vyuham_guest_demo")?.value === "1";

  if (!user && isGuestDemoRoute && (wantsDemoParam || hasDemoCookie)) {
    if (wantsDemoParam && !hasDemoCookie) {
      response.cookies.set("vyuham_guest_demo", "1", {
        path: "/",
        sameSite: "lax",
      });
    }
    return response;
  }

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  if (user && isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }
  return response;
}
