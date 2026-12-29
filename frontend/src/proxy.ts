import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Skip API (verified by FastAPI via bearer token), static assets, PWA files and Next internals.
  matcher: [
    "/((?!api/|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|stockfish/|data/|agent-manifest\\.json|vyuham_coach\\.network\\.json|links\\.json|agent-mcp\\.json|site-actions\\.js|runtime/|bridge/|\\.well-known/).*)",
  ],

};
