"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useIsClient } from "@/lib/clientHydration";
import {
  COUNTRY_OPTIONS,
  detectCountryCode,
  getFederationMetaForCountry,
} from "@/lib/training/federation";
import {
  clearUserSessionLocalCache,
  saveOtbConfig,
  switchActiveSessionUser,
  type OtbRatingConfig,
} from "@/lib/training/hub";
import { clearAllOfflineDbStores } from "@/lib/storage/offlineDb";
import { MiniPuzzle } from "@/components/auth/MiniPuzzle";
import { CrownedKingEmblem } from "@/components/brand/CrownedKing";
import { AgentDrawer } from "@/components/aow/AgentDrawer";
import {
  disableGuestDemoCookie,
  enableGuestDemoCookie,
} from "@/lib/aow/byokStorage";
import {
  emitProfileUpdated,
  getDefaultAccountSettings,
  saveAccountSettings,
  saveActiveViewMode,
  type UserAccountRole,
} from "@/lib/settings/accountSettings";
import { sanitizeNextPath } from "@/lib/auth/pkce";

type Mode = "signin" | "signup" | "forgot";
type Banner = { kind: "error" | "success" | "info"; text: string } | null;

const COACH_TITLE_OPTIONS = [
  "None",
  "GM",
  "IM",
  "FM",
  "CM",
  "WGM",
  "WIM",
  "WFM",
  "NM",
  "FIDE Trainer",
  "Club Coach",
] as const;

function strength(pw: string): { level: 0 | 1 | 2 | 3; label: string } {
  if (pw.length === 0) return { level: 0, label: "8+ characters" };
  if (pw.length < 8)
    return { level: 1, label: `${8 - pw.length} more character(s) needed` };
  if (pw.length < 11 || !/[0-9!@#$%^&*]/.test(pw))
    return { level: 2, label: "Good" };
  return { level: 3, label: "Strong" };
}

const inputClass =
  "w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-midnight placeholder-stone-400 transition-all focus:border-royal focus:outline-none focus:ring-4 focus:ring-royal/15";

function GoogleIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z" />
      <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84Z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z" />
    </svg>
  );
}

function LichessIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 50 50" fill="currentColor" aria-hidden="true">
      <path d="M38.96 18.9c.93 2.05 1.05 4.65.33 7.82-1.1 4.86-3.9 9.72-8.37 14.58-.33.36-.12.94.37.97 7.1.49 11.44-4.1 13.05-13.79C46.3 18.6 40.98 7.96 28.26 4.55c-1.46-.4-2.95-.6-4.47-.6-3.05 0-5.97.82-8.75 2.47-.4.24-.43.81-.05 1.09 1.32.96 2.37 2.1 3.16 3.43.14.24.04.55-.22.66-6.2 2.6-10.96 7.47-14.3 14.6-.17.36.09.77.49.77h4.56c.21 0 .4-.12.49-.31 1.91-4 4.47-7.03 7.67-9.08.33-.21.77 0 .82.38.4 3.03-.14 6.27-1.6 9.73-.13.3.03.65.35.74 3.52.98 6.9-.55 10.12-4.58.2-.25.57-.27.79-.04 2.26 2.31 3.56 4.88 3.9 7.7.05.37.43.59.78.45 3.95-1.59 6.29-4.98 7.03-10.17.04-.3-.17-.58-.47-.62l-.58-.08Z" />
    </svg>
  );
}

export default function LoginPage() {
  const isClient = useIsClient();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [signupRole, setSignupRole] = useState<UserAccountRole>("player");
  const [nextPath, setNextPath] = useState<string>("");
  const [coachAcademy, setCoachAcademy] = useState("");
  const [coachTitle, setCoachTitle] = useState<string>("None");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [agentDrawerOpen, setAgentDrawerOpen] = useState(false);
  const [manualCountry, setManualCountry] = useState<string | null>(null);
  const [geoCountry, setGeoCountry] = useState<string | null>(null);
  const [fedId, setFedId] = useState("");
  const [fedRating, setFedRating] = useState("");

  const detectedCountry = useMemo(() => {
    if (!isClient) return "INTL";
    let timeZone: string | null = null;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
    } catch {
      timeZone = null;
    }
    const locale = typeof navigator !== "undefined" ? navigator.language : null;
    return detectCountryCode({ timeZone, locale });
  }, [isClient]);

  const countryCode = manualCountry ?? geoCountry ?? detectedCountry;
  const fedMeta = useMemo(
    () => getFederationMetaForCountry(countryCode),
    [countryCode],
  );

  useEffect(() => {
    let active = true;
    void fetch("/api/geo")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { countryCode?: string } | null) => {
        if (
          active &&
          data?.countryCode &&
          data.countryCode !== "INTL"
        ) {
          setGeoCountry(data.countryCode);
        }
      })
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const lichessLinked = params.get("lichess_linked");
    const lichessSignin = params.get("lichess_signin");
    const lichessError = params.get("lichess_error");
    const oauthError = params.get("error");
    const requestedMode = params.get("mode");
    const requestedRole = params.get("role");
    const safeNext = sanitizeNextPath(params.get("next"), "");

    let nextBanner: Banner = null;
    if (lichessError) {
      nextBanner = { kind: "error", text: `Lichess sign-in failed (${lichessError}). Please try again.` };
    } else if (oauthError) {
      nextBanner = { kind: "error", text: oauthError };
    } else if (lichessLinked && lichessSignin === "needs_service_key") {
      nextBanner = {
        kind: "info",
        text: `Lichess authorized @${lichessLinked}. To enable 1-click Lichess sign-in, configure your server-side auth secret in Vercel—or sign in with email first, then link Lichess from the top bar.`,
      };
    } else if (safeNext.includes("tab=coach") && safeNext.includes("inviteCoach=")) {
      nextBanner = {
        kind: "info",
        text: "Sign in to your Player account to review and approve your coach's access request.",
      };
    }
    const id = window.setTimeout(() => {
      if (safeNext) setNextPath(safeNext);
      if (requestedRole === "coach") {
        setSignupRole("coach");
        setMode("signup");
      } else if (requestedMode === "signup") {
        setMode("signup");
      }
      if (nextBanner) setBanner(nextBanner);
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(id);
    };
  }, []);

  const isSignUp = mode === "signup";
  const isForgot = mode === "forgot";
  const isCoachSignup = isSignUp && signupRole === "coach";
  const str = strength(password);

  function switchMode(next: Mode) {
    setMode(next);
    setBanner(null);
    setEmailErr(null);
    setPwErr(null);
  }

  async function signInWithGoogle() {
    setBanner(null);
    disableGuestDemoCookie();
    clearUserSessionLocalCache({ clearOwner: true });
    void clearAllOfflineDbStores();
    const callbackParams = new URLSearchParams();
    if (nextPath) {
      callbackParams.set("next", nextPath);
    } else if (isSignUp && signupRole === "coach") {
      callbackParams.set("next", "/coach");
      callbackParams.set("role", "coach");
    }
    const qs = callbackParams.toString();
    const redirectTo = `${window.location.origin}/auth/callback${qs ? `?${qs}` : ""}`;
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo },
    });
    if (error) {
      setBanner({
        kind: "error",
        text: error.message.toLowerCase().includes("provider")
          ? "Google sign-in isn't enabled for this project yet. Use email for now."
          : error.message,
      });
    }
  }

  function signInWithLichess() {
    setBanner(null);
    disableGuestDemoCookie();
    clearUserSessionLocalCache({ clearOwner: true });
    void clearAllOfflineDbStores();
    window.location.assign(`${window.location.origin}/api/auth/lichess/start?next=/dashboard`);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const trimmed = email.trim();
    const eErr = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
      ? null
      : "Please enter a valid email address.";
    let pErr: string | null = null;
    if (isSignUp && password.length < 8) {
      pErr = "Use 8+ characters.";
    } else if (!isSignUp && !isForgot && password.length === 0) {
      pErr = "Enter your password.";
    }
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

    const cleanFedId = fedId.trim();
    const parsedFedRating = Number.parseInt(fedRating, 10);
    const validRating =
      Number.isFinite(parsedFedRating) &&
      parsedFedRating >= 100 &&
      parsedFedRating <= 3500
        ? parsedFedRating
        : null;
    const isoCountry =
      countryCode !== "INTL" && /^[A-Z]{2}$/.test(countryCode)
        ? countryCode
        : undefined;
    const shouldSeedOtb =
      isSignUp &&
      signupRole === "player" &&
      (Boolean(isoCountry) || Boolean(cleanFedId) || validRating !== null);
    const signupOtb: OtbRatingConfig | undefined = shouldSeedOtb
      ? {
          federation: fedMeta.primaryFederation,
          countryCode: isoCountry ?? "INTL",
          playerId: cleanFedId || undefined,
          rating: validRating,
          targetRating: null,
          byFederation:
            cleanFedId || validRating !== null
              ? {
                  [fedMeta.primaryFederation]: {
                    playerId: cleanFedId || undefined,
                    rating: validRating,
                    targetRating: null,
                  },
                }
              : undefined,
        }
      : undefined;

    const fedIdKey = `${fedMeta.primaryFederation.toLowerCase()}_id`;
    const cleanAcademy = coachAcademy.trim();
    const cleanTitle = coachTitle !== "None" ? coachTitle : "";
    const signupData: Record<string, unknown> = {
      display_name: displayName.trim(),
      account_role: signupRole,
      ...(isoCountry ? { country_code: isoCountry } : {}),
      primary_federation: fedMeta.primaryFederation,
      ...(signupRole === "player" && cleanFedId ? { [fedIdKey]: cleanFedId } : {}),
      ...(signupOtb ? { otb_config: signupOtb } : {}),
      ...(signupRole === "coach" && cleanAcademy ? { coach_academy: cleanAcademy } : {}),
      ...(signupRole === "coach" && cleanTitle ? { coach_title: cleanTitle } : {}),
    };

    const { data, error } = isSignUp
      ? await supabase.auth.signUp({
          email: trimmed,
          password,
          options: { data: signupData },
        })
      : await supabase.auth.signInWithPassword({ email: trimmed, password });
    setBusy(false);

    if (error) return setBanner({ kind: "error", text: error.message });

    let resolvedRole: UserAccountRole = isSignUp
      ? signupRole
      : data.user?.user_metadata?.account_role === "coach"
        ? "coach"
        : "player";

    if (data.user?.id) {
      await switchActiveSessionUser(data.user.id);
    }

    if (!isSignUp && data.user?.id) {
      try {
        const { data: profileRow, error: profileErr } = await supabase
          .from("profiles")
          .select("account_role")
          .eq("user_id", data.user.id)
          .maybeSingle();
        if (!profileErr && profileRow?.account_role === "coach") {
          resolvedRole = "coach";
        } else if (!profileErr && profileRow?.account_role === "player") {
          resolvedRole = "player";
        }
      } catch {
        // Fallback to auth metadata
      }
    }

    if (isSignUp && signupRole === "coach" && data.session && data.user?.id) {
      try {
        await supabase.from("profiles").upsert(
          {
            user_id: data.user.id,
            display_name: displayName.trim() || trimmed.split("@")[0],
            account_role: "coach",
            coach_academy: cleanAcademy || null,
            coach_title: cleanTitle || null,
          },
          { onConflict: "user_id" },
        );
      } catch {
        // Non-blocking if profiles migration isn't yet present
      }
    }

    const defaults = getDefaultAccountSettings();
    saveAccountSettings({ ...defaults, role: resolvedRole });
    saveActiveViewMode(null);
    emitProfileUpdated();
    if (isSignUp && signupOtb) {
      saveOtbConfig(signupOtb);
    }

    if (data.session) {
      disableGuestDemoCookie();
      router.replace(nextPath || (resolvedRole === "coach" ? "/coach" : "/dashboard"));
      router.refresh();
    } else {
      setBanner({
        kind: "success",
        text: "Check your email to confirm your account, then sign in.",
      });
    }
  }

  const segBase = "rounded-lg py-2 text-sm transition-all";
  const segOn = "bg-white font-semibold text-midnight shadow-sm";
  const segOff = "font-medium text-stone-500 hover:text-midnight";

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      {/* Left: showcase panel (large screens only) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-midnight via-midnight to-midnight-2 p-10 text-white lg:flex lg:w-1/2 xl:w-[52%] xl:p-14">
        <div className="pointer-events-none absolute -left-28 -top-28 h-96 w-96 rounded-full bg-royal/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -right-24 h-[28rem] w-[28rem] rounded-full bg-gold/10 blur-3xl" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-midnight-2 ring-1 ring-gold/40">
            <CrownedKingEmblem className="h-7 w-7" />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight">Vyuham</span>
            <span className="block text-[11px] font-medium uppercase tracking-widest text-gold-light">
              Structured Chess Mastery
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
              Your own mistakes become puzzles, your repertoire unlocks gate by
              gate, and your OTB and online ratings live in one ledger.
            </p>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 border-t border-white/10 pt-6 text-xs text-slate-400">
          <span>Mistake queue</span>
          <span className="text-gold/70">·</span>
          <span>Gated openings</span>
          <span className="text-gold/70">·</span>
          <span>OTB scoresheets</span>
        </div>
      </aside>

      {/* Right: auth card */}
      <main className="flex flex-1 flex-col items-center justify-center bg-alabaster px-4 py-8 text-midnight sm:px-8 lg:px-12">
        <div className="mb-6 flex flex-col items-center text-center lg:hidden">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-midnight ring-1 ring-gold/40">
            <CrownedKingEmblem className="h-7 w-7" />
          </div>
          <span className="text-xs font-semibold uppercase tracking-widest text-midnight">
            Vyuham Chess
          </span>
        </div>

        <div className="w-full max-w-[420px] rounded-2xl border border-stone-200/80 bg-white p-6 shadow-xl shadow-stone-200/70 sm:p-8">
          <div
            className="mb-6 grid grid-cols-2 rounded-xl bg-stone-100 p-1"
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
              Sign up
            </button>
          </div>

          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight">
              {isForgot
                ? "Reset your password"
                : isCoachSignup
                  ? "Create Coach Account"
                  : isSignUp
                    ? "Sign up"
                    : "Sign in"}
            </h1>
            <p className="mt-1 text-sm text-stone-500">
              {isForgot
                ? "Enter your email and we'll send you a link to choose a new password."
                : isCoachSignup
                  ? "Manage your student roster, consent-gated analytics, and custom drill queues."
                  : isSignUp
                    ? "Start turning your games into training."
                    : "Pick up your training where you left off."}
            </p>
          </div>

          {banner && (
            <div
              role="alert"
              className={`mb-5 rounded-xl border p-3.5 text-sm leading-snug ${
                banner.kind === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-900"
                  : banner.kind === "info"
                    ? "border-gold/40 bg-amber-50 text-amber-950"
                    : "border-indigo-200 bg-indigo-50 text-indigo-950"
              }`}
            >
              {banner.text}
            </div>
          )}

          {!isForgot && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  className="flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm font-semibold text-midnight transition-colors hover:bg-stone-50 focus:outline-none focus:ring-4 focus:ring-royal/15"
                >
                  <GoogleIcon />
                  Google
                </button>
                <button
                  type="button"
                  onClick={signInWithLichess}
                  className="flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm font-semibold text-midnight transition-colors hover:bg-stone-50 focus:outline-none focus:ring-4 focus:ring-royal/15"
                >
                  <LichessIcon />
                  Lichess
                </button>
              </div>
              <div className="my-5 flex items-center gap-3 text-xs text-stone-400">
                <span className="h-px flex-1 bg-stone-200" />
                or with email
                <span className="h-px flex-1 bg-stone-200" />
              </div>
            </>
          )}

          <form onSubmit={submit} className="space-y-4" noValidate>
            {isSignUp && (
              <>
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold uppercase tracking-wider text-stone-600">
                    Account Type
                  </span>
                  <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Account role">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={signupRole === "player"}
                      data-testid="signup-role-player"
                      onClick={() => setSignupRole("player")}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        signupRole === "player"
                          ? "border-royal bg-indigo-50/70 text-midnight ring-2 ring-royal/15"
                          : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
                      }`}
                    >
                      <span className="block text-xs font-bold">Player</span>
                      <span className="mt-0.5 block text-[10px] leading-snug text-stone-500">
                        Personal training &amp; OTB ledger
                      </span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={signupRole === "coach"}
                      data-testid="signup-role-coach"
                      onClick={() => setSignupRole("coach")}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        signupRole === "coach"
                          ? "border-amber-500 bg-amber-50/80 text-midnight ring-2 ring-amber-500/20"
                          : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
                      }`}
                    >
                      <span className="block text-xs font-bold">Coach</span>
                      <span className="mt-0.5 block text-[10px] leading-snug text-stone-500">
                        Student roster, consent analytics &amp; drills
                      </span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="display-name" className="block text-sm font-medium text-stone-700">
                    {isCoachSignup ? "Coach / Display name" : "Display name"}{" "}
                    <span className="font-normal text-stone-400">(optional)</span>
                  </label>
                  <input
                    id="display-name"
                    type="text"
                    autoComplete="nickname"
                    placeholder={isCoachSignup ? "e.g. IM Arjun Rao" : "Display name"}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className={inputClass}
                  />
                </div>

                {isCoachSignup ? (
                  <div
                    data-testid="signup-coach-profile"
                    className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/50 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-amber-950">
                        Coaching Profile
                      </span>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        Consent-Gated
                      </span>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="signup-coach-academy" className="block text-xs font-medium text-stone-700">
                        Academy / Club <span className="font-normal text-stone-400">(opt.)</span>
                      </label>
                      <input
                        id="signup-coach-academy"
                        type="text"
                        placeholder="e.g. Maple Leaf Chess Academy"
                        value={coachAcademy}
                        onChange={(e) => setCoachAcademy(e.target.value)}
                        className={inputClass}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label htmlFor="signup-coach-title" className="block text-xs font-medium text-stone-700">
                          Title / Credential
                        </label>
                        <select
                          id="signup-coach-title"
                          value={coachTitle}
                          onChange={(e) => setCoachTitle(e.target.value)}
                          className={inputClass}
                        >
                          {COACH_TITLE_OPTIONS.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="signup-country" className="block text-xs font-medium text-stone-700">
                          Country / Fed
                        </label>
                        <select
                          id="signup-country"
                          value={
                            COUNTRY_OPTIONS.some((o) => o.code === countryCode)
                              ? countryCode
                              : "INTL"
                          }
                          onChange={(e) => setManualCountry(e.target.value)}
                          className={inputClass}
                        >
                          {COUNTRY_OPTIONS.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <p className="text-[11px] leading-snug text-stone-600">
                      Students own their data. Games, Mistake Queues, and Blunder DNA only unlock after a student approves your invite in Coach Access &amp; Consent.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50/80 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                        Tournament Profile
                      </span>
                      <span
                        data-testid="signup-fed-hint"
                        className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
                      >
                        {fedMeta.domesticFederation
                          ? `${countryCode} → ${fedMeta.domesticFederation} + FIDE`
                          : "Global → FIDE"}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="signup-country" className="block text-xs font-medium text-stone-700">
                        Country / Federation
                      </label>
                      <select
                        id="signup-country"
                        value={
                          COUNTRY_OPTIONS.some((o) => o.code === countryCode)
                            ? countryCode
                            : "INTL"
                        }
                        onChange={(e) => setManualCountry(e.target.value)}
                        className={inputClass}
                      >
                        {COUNTRY_OPTIONS.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label htmlFor="signup-fed-id" className="block text-xs font-medium text-stone-700">
                          {fedMeta.primaryFederation} ID{" "}
                          <span className="font-normal text-stone-400">(opt.)</span>
                        </label>
                        <input
                          id="signup-fed-id"
                          type="text"
                          placeholder={fedMeta.idPlaceholder}
                          value={fedId}
                          onChange={(e) => setFedId(e.target.value)}
                          className={inputClass}
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="signup-fed-rating" className="block text-xs font-medium text-stone-700">
                          {fedMeta.primaryFederation} Rating{" "}
                          <span className="font-normal text-stone-400">(opt.)</span>
                        </label>
                        <input
                          id="signup-fed-rating"
                          type="number"
                          min={100}
                          max={3500}
                          placeholder="e.g. 1650"
                          value={fedRating}
                          onChange={(e) => setFedRating(e.target.value)}
                          className={inputClass}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="space-y-1.5">
              <label htmlFor="email" className="block text-sm font-medium text-stone-700">
                Email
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
              {emailErr && <p className="text-xs font-medium text-rose-600">{emailErr}</p>}
            </div>

            {!isForgot && (
              <div className="space-y-1.5">
                <label htmlFor="password" className="block text-sm font-medium text-stone-700">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPw ? "text" : "password"}
                    autoComplete={isSignUp ? "new-password" : "current-password"}
                    placeholder={isSignUp ? "8+ characters" : "Password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={!!pwErr}
                    className={`${inputClass} pr-16 ${pwErr ? "border-rose-500" : ""}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((s) => !s)}
                    aria-label={showPw ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-stone-500 hover:text-midnight focus:outline-none"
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
                                  ? "bg-gold-light"
                                  : "bg-royal"
                              : "bg-stone-200"
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-stone-500">{str.label}</p>
                  </div>
                )}
                {pwErr && <p className="text-xs font-medium text-rose-600">{pwErr}</p>}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              data-testid="auth-submit-btn"
              className="mt-2 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-royal px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-royal/25 transition-all hover:bg-royal-hover focus:outline-none focus:ring-4 focus:ring-royal/25 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {busy && (
                <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              )}
              {isForgot
                ? busy ? "Sending…" : "Send reset link"
                : isCoachSignup
                  ? busy ? "Creating account…" : "Create Coach Account"
                  : isSignUp
                    ? busy ? "Signing up…" : "Sign up"
                    : busy ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <div className="mt-6 text-center text-sm">
            {isForgot ? (
              <button
                type="button"
                onClick={() => switchMode("signin")}
                className="font-semibold text-royal underline-offset-4 hover:underline focus:outline-none"
              >
                Back to Sign in
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode("forgot")}
                className="font-semibold text-royal underline-offset-4 hover:underline focus:outline-none"
              >
                Forgot password?
              </button>
            )}
          </div>
          <div className="mt-5 border-t border-stone-200 pt-4">
            <p className="mb-2 text-center text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              Open Agentic Web · No Login Required
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                id="guest-demo-btn"
                type="button"
                onClick={async () => {
                  clearUserSessionLocalCache();
                  enableGuestDemoCookie();
                  try {
                    await createClient().auth.signOut();
                  } catch {
                    // ignore offline/no-session errors when entering guest demo
                  }
                  enableGuestDemoCookie();
                  router.push("/studio?demo=1");
                }}
                className="flex cursor-pointer items-center justify-center rounded-xl border border-amber-500/50 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100"
              >
                Launch Guest Demo
              </button>
              <button
                id="login-agent-drawer-btn"
                type="button"
                onClick={() => setAgentDrawerOpen(true)}
                className="flex cursor-pointer items-center justify-center rounded-xl border border-slate-300 bg-slate-900 px-3 py-2 text-xs font-semibold text-amber-400 transition-colors hover:bg-slate-800"
              >
                Open AI Agent Coach
              </button>
            </div>
          </div>
        </div>
        <footer className="mt-8 text-center text-[11px] text-stone-400">
          Vyuham Chess ·{" "}
          <span className="uppercase tracking-widest">Structured Chess Mastery</span>
        </footer>
      </main>
      <AgentDrawer open={agentDrawerOpen} onClose={() => setAgentDrawerOpen(false)} />
    </div>
  );
}
