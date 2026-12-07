"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { MiniPuzzle } from "@/components/auth/MiniPuzzle";

type Mode = "signin" | "signup" | "forgot";
type Banner = { kind: "error" | "success"; text: string } | null;

const KNIGHT_PATH =
  "M19 22H5v-2h14v2M17.16 8.26A4.96 4.96 0 0 0 15 5.19V3h-3v2.26c-1.16.32-2.22.97-3.04 1.88L6.5 9.83c-.64.7-.99 1.61-.99 2.56V14h3.5l1.5-2h2.5l-1.5 4.5H7v2h11v-2h-1.88l1.64-4.92c.38-1.14.12-2.4-.6-3.32Z";

function Logo({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={KNIGHT_PATH} />
    </svg>
  );
}

function strength(pw: string): { level: 0 | 1 | 2 | 3; label: string } {
  if (pw.length === 0)
    return { level: 0, label: "Must be at least 8 characters" };
  if (pw.length < 8)
    return { level: 1, label: `${8 - pw.length} more character(s) needed` };
  if (pw.length < 11 || !/[0-9!@#$%^&*]/.test(pw))
    return { level: 2, label: "Good" };
  return { level: 3, label: "Strong" };
}

const inputClass =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 transition-all focus:border-emerald-600 focus:outline-none focus:ring-4 focus:ring-emerald-600/10";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);
  // false on the server, true once React is running in the browser.
  // If the page keeps showing "Starting…", scripts are not executing.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const isSignUp = mode === "signup";
  const isForgot = mode === "forgot";
  const str = strength(password);

  function switchMode(next: Mode) {
    setMode(next);
    setBanner(null);
    setEmailErr(null);
    setPwErr(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const trimmed = email.trim();
    const eErr = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
      ? null
      : "Please enter a valid email address.";
    const pErr =
      isForgot || password.length >= 8
        ? null
        : "Password must be at least 8 characters long.";
    setEmailErr(eErr);
    setPwErr(pErr);
    if (eErr || pErr) return;

    setBusy(true);
    const supabase = createClient();

    if (isForgot) {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      setBusy(false);
      // Same message whether or not the account exists, so emails can't be probed.
      setBanner(
        error
          ? { kind: "error", text: error.message }
          : {
              kind: "success",
              text: "If an account exists for that email, a reset link is on its way.",
            },
      );
      return;
    }

    const { data, error } = isSignUp
      ? await supabase.auth.signUp({
          email: trimmed,
          password,
          options: { data: { display_name: displayName.trim() } },
        })
      : await supabase.auth.signInWithPassword({ email: trimmed, password });
    setBusy(false);

    if (error) return setBanner({ kind: "error", text: error.message });
    if (data.session) {
      router.replace("/dashboard");
      router.refresh();
    } else {
      setBanner({
        kind: "success",
        text: "Check your email to confirm your account, then sign in.",
      });
    }
  }

  const segBase = "rounded-lg py-2 text-sm transition-all";
  const segOn = "bg-white font-semibold text-slate-900 shadow-sm";
  const segOff = "font-medium text-slate-600 hover:text-slate-900";

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      {/* Left: brand panel (large screens only) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-slate-800/80 bg-slate-950 p-10 text-white lg:flex lg:w-1/2 xl:w-[52%] xl:p-14">
        <div className="pointer-events-none absolute -left-28 -top-28 h-96 w-96 rounded-full bg-emerald-600/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -right-24 h-[28rem] w-[28rem] rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 shadow-lg ring-1 ring-emerald-400/30">
            <Logo className="h-6 w-6 text-white" />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight">
              Chess Coach
            </span>
            <span className="block text-[11px] font-medium uppercase tracking-widest text-emerald-400">
              Personal training portal
            </span>
          </div>
        </div>

        <div className="relative z-10 mx-auto my-auto w-full max-w-lg py-8">
          <MiniPuzzle />
          <div className="mt-8 space-y-3">
            <h2 className="text-2xl font-bold leading-snug tracking-tight xl:text-3xl">
              Turn your games into training.
            </h2>
            <p className="text-sm leading-relaxed text-slate-400">
              Review your games with an engine, drill the lines from your
              coach&apos;s Lichess studies, and practice puzzles built from your
              own mistakes.
            </p>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between border-t border-slate-800/80 pt-6 text-xs text-slate-400">
          <span>Game review · Study training · Puzzles</span>
          <span className="text-slate-500">Work in progress</span>
        </div>
      </aside>

      {/* Right: auth card */}
      <main className="flex flex-1 flex-col items-center justify-center bg-slate-50 px-4 py-8 text-slate-900 sm:px-8 lg:px-12">
        <div className="mb-6 flex flex-col items-center text-center lg:hidden">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 shadow-md shadow-emerald-600/20">
            <Logo className="h-6 w-6 text-white" />
          </div>
          <span className="text-xs font-semibold uppercase tracking-widest text-emerald-700">
            Chess Coach
          </span>
        </div>

        <div className="w-full max-w-[420px] rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xl shadow-slate-200/70 sm:p-8">
          <div
            className="mb-6 grid grid-cols-2 rounded-xl bg-slate-100 p-1"
            role="tablist"
            aria-label="Authentication mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isSignUp}
              onClick={() => switchMode("signin")}
              className={`${segBase} ${!isSignUp ? segOn : segOff}`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSignUp}
              onClick={() => switchMode("signup")}
              className={`${segBase} ${isSignUp ? segOn : segOff}`}
            >
              Create account
            </button>
          </div>

          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight">
              {isForgot
                ? "Reset your password"
                : isSignUp
                  ? "Create your account"
                  : "Welcome back"}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {isForgot
                ? "Enter your email and we'll send you a link to choose a new password."
                : isSignUp
                  ? "Start reviewing games and building your training."
                  : "Sign in to access your games, studies and puzzles."}
            </p>
          </div>

          {banner && (
            <div
              role="alert"
              className={`mb-5 rounded-xl border p-3.5 text-sm leading-snug ${
                banner.kind === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-900"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              {banner.text}
            </div>
          )}

          <form onSubmit={submit} className="space-y-4" noValidate>
            {isSignUp && (
              <div className="space-y-1.5">
                <label
                  htmlFor="display-name"
                  className="block text-sm font-medium text-slate-700"
                >
                  Display name{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="display-name"
                  type="text"
                  autoComplete="nickname"
                  placeholder="e.g. MagnusFan99"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className={inputClass}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="email"
                className="block text-sm font-medium text-slate-700"
              >
                Email address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={!!emailErr}
                className={`${inputClass} ${emailErr ? "border-rose-500" : ""}`}
              />
              {emailErr && (
                <p className="text-xs font-medium text-rose-600">{emailErr}</p>
              )}
            </div>

            {!isForgot && (
              <div className="space-y-1.5">
                <label
                  htmlFor="password"
                  className="block text-sm font-medium text-slate-700"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPw ? "text" : "password"}
                    autoComplete={
                      isSignUp ? "new-password" : "current-password"
                    }
                    placeholder="Password (8+ characters)"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={!!pwErr}
                    className={`${inputClass} pr-16 ${pwErr ? "border-rose-500" : ""}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((s) => !s)}
                    aria-label={showPw ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-slate-500 hover:text-slate-800 focus:outline-none"
                  >
                    {showPw ? "Hide" : "Show"}
                  </button>
                </div>
                {isSignUp && (
                  <div className="space-y-1 pt-1">
                    <div className="flex h-1 gap-1">
                      {[1, 2, 3].map((n) => (
                        <div
                          key={n}
                          className={`flex-1 rounded-full transition-colors ${
                            str.level >= n
                              ? str.level === 1
                                ? "bg-rose-500"
                                : str.level === 2
                                  ? "bg-amber-400"
                                  : "bg-emerald-500"
                              : "bg-slate-200"
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500">{str.label}</p>
                  </div>
                )}
                {pwErr && (
                  <p className="text-xs font-medium text-rose-600">{pwErr}</p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="mt-2 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-emerald-600/20 transition-all hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-600/25 active:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {busy ? (
                <>
                  <svg
                    className="h-4 w-4 animate-spin"
                    fill="none"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    />
                  </svg>
                  {isForgot
                    ? "Sending…"
                    : isSignUp
                      ? "Creating account…"
                      : "Signing in…"}
                </>
              ) : isForgot ? (
                "Send reset link"
              ) : isSignUp ? (
                "Create account"
              ) : (
                "Sign in"
              )}
            </button>
          </form>

          {!isSignUp && (
            <p className="mt-6 text-center text-sm text-slate-600">
              {isForgot ? (
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className="font-semibold text-emerald-700 underline underline-offset-4 hover:text-emerald-600 focus:outline-none"
                >
                  Back to sign in
                </button>
              ) : (
                <>
                  <span className="text-slate-500">
                    Having trouble signing in?
                  </span>
                  <button
                    type="button"
                    onClick={() => switchMode("forgot")}
                    className="ml-1 font-semibold text-emerald-700 underline underline-offset-4 hover:text-emerald-600 focus:outline-none"
                  >
                    Forgot password?
                  </button>
                </>
              )}
            </p>
          )}
        </div>
        <p className="mt-4 text-[11px] text-slate-400" aria-live="polite">
          {hydrated ? "● Page ready" : "○ Starting…"}
        </p>
      </main>
    </div>
  );
}
