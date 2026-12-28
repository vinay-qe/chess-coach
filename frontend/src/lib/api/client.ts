import { createClient } from "@/lib/supabase/client";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "";


export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Fetch against the FastAPI backend with the current Supabase JWT attached. */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let accessToken: string | undefined;
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    try {
      const {
        data: { session },
      } = await createClient().auth.getSession();
      accessToken = session?.access_token;
    } catch {
      accessToken = undefined;
    }
  }

  const res = await fetch(`${API_URL}/api/v1${path}`, {
    ...init,
    headers: {
      ...init.headers,
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  });
  if (!res.ok) {
    const raw = await res.text();
    let message = res.statusText || `Request failed (${res.status})`;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { detail?: unknown; message?: unknown };
        if (typeof parsed.detail === "string" && parsed.detail.trim()) {
          message = parsed.detail.trim();
        } else if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
          const first = parsed.detail[0] as { msg?: string };
          message = first?.msg || raw;
        } else if (typeof parsed.message === "string" && parsed.message.trim()) {
          message = parsed.message.trim();
        } else {
          message = raw;
        }
      } catch {
        message = raw;
      }
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}
