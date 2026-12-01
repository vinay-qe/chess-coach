"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";

type BackendState =
  | { kind: "loading" }
  | { kind: "ok"; id: string; email: string | null }
  | { kind: "error"; message: string };

export default function DashboardPage() {
  const router = useRouter();
  const [state, setState] = useState<BackendState>({ kind: "loading" });

  useEffect(() => {
    apiFetch<{ id: string; email: string | null }>("/me")
      .then((me) => setState({ kind: "ok", ...me }))
      .catch((e: Error) => setState({ kind: "error", message: e.message }));
  }, []);

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <section className="rounded border border-neutral-400 p-4 text-sm">
        <h2 className="mb-1 font-medium">Backend connection</h2>
        {state.kind === "loading" && <p>Contacting server (a free host may take up to a minute to wake)…</p>}
        {state.kind === "ok" && (
          <p className="text-emerald-700">Authenticated as {state.email ?? state.id}</p>
        )}
        {state.kind === "error" && (
          <p role="alert" className="text-red-600">Backend error: {state.message}</p>
        )}
      </section>
      <button onClick={signOut} className="self-start text-sm underline">
        Sign out
      </button>
    </main>
  );
}
