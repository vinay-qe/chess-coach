"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_POSITION } from "chess.js";
import { AgentSettingsDrawer } from "@/components/aow/AgentSettingsDrawer";
import {
  BYOK_PROVIDER_PRESETS,
  loadByokSettings,
  type ByokSettings,
} from "@/lib/aow/byokStorage";
import { mountVyuhamSiteActionsBridge } from "@/lib/aow/siteActionsBridge";
import { formatToolSummary } from "@/lib/aow/formatToolSummary";

interface TraceEvent {
  type: string;
  agent?: string;
  from?: string;
  to?: string;
  tool?: string;
  status?: string;
  mode?: string;
  reason?: string;
  error?: string;
}

interface RuntimeInstance {
  load: () => Promise<unknown>;
  run: (opts: {
    prompt: string;
    byok?: { baseUrl: string; model: string; apiKey: string } | null;
    onTrace?: (evt: TraceEvent) => void;
    onConfirmWrite?: (req: { tool: string; args: Record<string, unknown> }) => Promise<boolean>;
  }) => Promise<{
    ok: boolean;
    mode: string;
    agent: string;
    tool?: string | null;
    toolResult?: Record<string, unknown> | null;
    answer: string;
  }>;
  invokeTool: (
    toolName: string,
    args: Record<string, unknown>,
    context: {
      onConfirmWrite?: (req: { tool: string; args: Record<string, unknown> }) => Promise<boolean>;
      onTrace?: (evt: TraceEvent) => void;
    },
  ) => Promise<{
    status: string;
    tool: string;
    result?: Record<string, unknown>;
    reason?: string;
    error?: string;
  }>;
}

interface RuntimeModule {
  VyuhamAgentRuntime: new (opts?: Record<string, unknown>) => RuntimeInstance;
}

interface PendingConfirmation {
  tool: string;
  args: Record<string, unknown>;
  resolve: (approved: boolean) => void;
}

interface DrawerMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  agent?: string;
  mode?: string;
  tool?: string | null;
  toolPayload?: unknown;
  trace?: TraceEvent[];
}

interface AgentDrawerProps {
  open: boolean;
  onClose: () => void;
}

const WELCOME_MSG: DrawerMessage = {
  id: "welcome",
  role: "system",
  text: "Open Agentic Web (MVP Profile 0.3) coach ready. Run deterministic Stockfish, Mistake Queue, Repertoire, or Public Scout tools with zero API key — or connect your own Mozilla Otari key in Settings.",
};

export function AgentDrawer({ open, onClose }: AgentDrawerProps) {
  const router = useRouter();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [byok, setByok] = useState<ByokSettings>(() => loadByokSettings());
  const [messages, setMessages] = useState<DrawerMessage[]>([WELCOME_MSG]);
  const [prompt, setPrompt] = useState("");
  const [scoutHandle, setScoutHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const runtimeRef = useRef<RuntimeInstance | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const ensureRuntime = useCallback(async (): Promise<RuntimeInstance> => {
    mountVyuhamSiteActionsBridge({
      onNavigate: (href) => {
        if (window.location.pathname !== href) {
          router.push(href);
          onClose();
        }
      },
    });
    if (runtimeRef.current) return runtimeRef.current;

    const runtimeUrl = "/runtime/runtime.js";
    const mod = (await import(
      /* webpackIgnore: true */ runtimeUrl
    )) as RuntimeModule;
    const instance = new mod.VyuhamAgentRuntime({
      originUrl: window.location.origin,
      siteActions: window.__VYUHUM_SITE_ACTIONS__,
    });
    await instance.load();
    runtimeRef.current = instance;
    setRuntimeReady(true);
    setRuntimeError(null);
    return instance;
  }, [onClose, router]);

  useEffect(() => {
    if (!open) return;
    setByok(loadByokSettings());
    let active = true;
    ensureRuntime().catch((err: unknown) => {
      if (!active) return;
      setRuntimeError(
        err instanceof Error ? err.message : "Failed to initialize agent runtime.",
      );
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [ensureRuntime, onClose, open, settingsOpen]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pendingConfirm]);

  const requestWriteConfirmation = useCallback(
    (req: { tool: string; args: Record<string, unknown> }) =>
      new Promise<boolean>((resolve) => {
        setPendingConfirm({ tool: req.tool, args: req.args, resolve });
      }),
    [],
  );

  function resolveConfirmation(approved: boolean) {
    if (!pendingConfirm) return;
    const current = pendingConfirm;
    setPendingConfirm(null);
    current.resolve(approved);
  }

  async function runDirectAction(params: {
    label: string;
    agent: string;
    tool: string;
    args: Record<string, unknown>;
  }) {
    if (busy) return;
    setBusy(true);
    const trace: TraceEvent[] = [
      { type: "agent.start", agent: "coach_front_man", mode: "deterministic" },
      { type: "agent.delegate", from: "coach_front_man", to: params.agent },
    ];
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text: params.label },
    ]);
    try {
      const runtime = await ensureRuntime();
      const res = await runtime.invokeTool(params.tool, params.args, {
        onConfirmWrite: requestWriteConfirmation,
        onTrace: (evt) => trace.push(evt),
      });
      trace.push({ type: "agent.complete", agent: params.agent, mode: "deterministic" });

      let text: string;
      if (res.status === "cancelled") {
        text = `Cancelled ${params.tool} — no workspace state was changed.`;
      } else if (res.status === "succeeded") {
        text = `${params.agent} executed ${params.tool} successfully.`;
      } else {
        text = res.reason || res.error || `${params.tool} returned status: ${res.status}.`;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text,
          agent: params.agent,
          mode: "Guest Demo",
          tool: params.tool,
          toolPayload: res.result ?? res,
          trace,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          text: err instanceof Error ? err.message : "Action failed.",
          agent: params.agent,
          mode: "Error",
          trace,
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function handlePromptSubmit(e: React.FormEvent) {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || busy) return;
    setPrompt("");
    setBusy(true);
    const trace: TraceEvent[] = [];
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text },
    ]);

    try {
      const runtime = await ensureRuntime();
      const activeByok = loadByokSettings();
      const hasKey = Boolean(activeByok.apiKey.trim());
      const res = await runtime.run({
        prompt: text,
        byok: hasKey
          ? {
              baseUrl: activeByok.baseUrl,
              model: activeByok.model,
              apiKey: activeByok.apiKey,
            }
          : null,
        onTrace: (evt) => trace.push(evt),
        onConfirmWrite: requestWriteConfirmation,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.answer,
          agent: res.agent,
          mode: hasKey
            ? `BYOK · ${BYOK_PROVIDER_PRESETS[activeByok.provider].shortLabel}`
            : "Guest Demo",
          tool: res.tool ?? null,
          toolPayload: res.toolResult ?? null,
          trace,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          text: err instanceof Error ? err.message : "Agent request failed.",
          mode: "Error",
          trace,
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  const hasByokKey = Boolean(byok.apiKey.trim());
  const providerLabel = BYOK_PROVIDER_PRESETS[byok.provider].shortLabel;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close AI Agent backdrop"
        onClick={onClose}
        className="fixed inset-0 bg-[#0B0F1A]/65 backdrop-blur-xs"
      />

      {/* Slide-over Panel */}
      <aside
        data-testid="agent-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Vyuham Agent Coach"
        className="relative flex h-full w-full max-w-[500px] flex-col overflow-hidden border-l border-[#334155] bg-[#0F172A] shadow-2xl"
      >
        {/* Top Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#334155] bg-[#1E293B] px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-bold text-[#F8FAFC]">
                Vyuham Agent Coach
              </h2>
              <span
                data-testid="agent-mode-badge"
                className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  hasByokKey
                    ? "bg-[#F59E0B]/15 text-[#FBBF24] ring-1 ring-[#F59E0B]/40"
                    : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                }`}
              >
                {hasByokKey ? `BYOK · ${providerLabel}` : "Guest Demo"}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-[#94A3B8]">
              {runtimeError
                ? runtimeError
                : runtimeReady
                  ? "4-agent Neuro SAN network active (local browser)"
                  : "Loading MVP Profile 0.3 runtime…"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              id="agent-settings-btn"
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="BYOK & Mozilla Otari Settings"
              aria-label="Open BYOK Settings"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-[#FBBF24]"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065Z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Agent Drawer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* 2×2 Deterministic Quick Tools */}
        <div className="shrink-0 border-b border-[#334155] bg-[#0B0F1A]/60 px-4 py-2.5">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
            Deterministic Tools (Zero Key Required)
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              id="agent-chip-eval"
              type="button"
              disabled={busy}
              title="Evaluate position locally with Stockfish 19 WASM Top Lines (zero key)"
              onClick={() =>
                runDirectAction({
                  label: "Eval Position",
                  agent: "tactical_auditor",
                  tool: "website_evaluate_fen",
                  args: { fen: DEFAULT_POSITION, depth: 8, topLines: 2 },
                })
              }
              className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-center text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24] disabled:opacity-50"
            >
              Eval Position
            </button>
            <button
              id="agent-chip-mistakes"
              type="button"
              disabled={busy}
              title="Inspect unsolved mistakes with spoiler protection enabled"
              onClick={() =>
                runDirectAction({
                  label: "Mistake Queue",
                  agent: "tactical_auditor",
                  tool: "website_get_mistake_queue",
                  args: { limit: 5, unsolvedOnly: true },
                })
              }
              className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-center text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24] disabled:opacity-50"
            >
              Mistake Queue
            </button>
            <button
              id="agent-chip-repertoire"
              type="button"
              disabled={busy}
              title="Check canonical opening lines, gate status, and SM-2 due count"
              onClick={() =>
                runDirectAction({
                  label: "Repertoire Gate",
                  agent: "repertoire_drillmaster",
                  tool: "website_get_repertoire_line",
                  args: {},
                })
              }
              className="rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-center text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#F59E0B]/60 hover:text-[#FBBF24] disabled:opacity-50"
            >
              Repertoire Gate
            </button>
            <button
              id="agent-chip-stage"
              type="button"
              disabled={busy}
              title="Preview browser-owned write confirmation before staging a position in Analysis Studio"
              onClick={() =>
                runDirectAction({
                  label: "Stage to Studio",
                  agent: "coach_front_man",
                  tool: "website_load_study_fen",
                  args: {
                    fen: DEFAULT_POSITION,
                    title: "Agent Staged Starting Position",
                    orientation: "white",
                  },
                })
              }
              className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 py-1.5 text-center text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20 disabled:opacity-50"
            >
              Stage to Studio
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const handle = scoutHandle.trim();
              if (!handle || busy) return;
              runDirectAction({
                label: `Scout Public Profile: @${handle.replace(/^@/, "")}`,
                agent: "prep_scout",
                tool: "website_scout_profile",
                args: { username: handle.replace(/^@/, ""), platform: "lichess" },
              });
            }}
            className="mt-2 flex items-center gap-1.5"
          >
            <input
              id="agent-scout-handle-input"
              type="text"
              value={scoutHandle}
              onChange={(e) => setScoutHandle(e.target.value)}
              placeholder="Public Lichess handle to scout…"
              className="min-w-0 flex-1 rounded-lg border border-[#334155] bg-[#1E293B] px-2.5 py-1.5 text-[11px] text-[#F8FAFC] placeholder-[#64748B] focus:border-[#F59E0B] focus:outline-none"
            />
            <button
              id="agent-chip-scout"
              type="submit"
              disabled={busy || !scoutHandle.trim()}
              title="Fetch public Lichess ratings with zero auth tokens"
              className="shrink-0 whitespace-nowrap rounded-lg border border-[#334155] bg-[#1E293B] px-3 py-1.5 text-[11px] font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24] disabled:opacity-45"
            >
              Scout
            </button>
          </form>
        </div>

        {/* Scrollable Message & Trace Feed */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden p-4">
          {messages.map((msg) => {
            const hasPayload = msg.toolPayload !== undefined && msg.toolPayload !== null;
            const summary = hasPayload ? formatToolSummary(msg.tool, msg.toolPayload) : null;
            return (
              <div
                key={msg.id}
                className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
                  msg.role === "user"
                    ? "ml-6 border-[#F59E0B]/40 bg-[#F59E0B]/12 text-[#F8FAFC]"
                    : msg.role === "system"
                      ? "border-[#334155] bg-[#1E293B]/65 text-[#CBD5E1]"
                      : "mr-2 border-[#334155] bg-[#1E293B] text-[#E2E8F0]"
                }`}
              >
                {(msg.agent || msg.mode) && (
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                    {msg.agent && (
                      <span className="rounded bg-[#0F172A] px-1.5 py-0.5 font-mono text-[#FBBF24]">
                        {msg.agent}
                      </span>
                    )}
                    {msg.mode && (
                      <span className="rounded bg-[#0F172A] px-1.5 py-0.5 text-[#94A3B8]">
                        {msg.mode}
                      </span>
                    )}
                  </div>
                )}
                <p className="break-words">{msg.text}</p>

                {summary && (
                  <div
                    data-testid="agent-tool-summary"
                    className="mt-2 rounded-lg border border-[#334155] bg-[#0B0F1A]/85 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#F8FAFC]">
                        {summary.headline}
                      </p>
                      {msg.tool && (
                        <span className="shrink-0 rounded bg-[#1E293B] px-1.5 py-0.5 font-mono text-[9px] text-[#94A3B8]">
                          {msg.tool}
                        </span>
                      )}
                    </div>
                    {summary.detail && (
                      <p className="mt-1 break-words text-[11px] text-[#94A3B8]">
                        {summary.detail}
                      </p>
                    )}
                  </div>
                )}

                {hasPayload && (
                  <details
                    data-testid="agent-raw-json-toggle"
                    className="mt-2 text-[10px] text-[#94A3B8]"
                  >
                    <summary className="cursor-pointer select-none font-semibold hover:text-[#CBD5E1]">
                      View raw JSON
                    </summary>
                    <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-[#334155] bg-[#0B0F1A] p-2.5 font-mono text-[10px] leading-relaxed text-emerald-300">
                      {JSON.stringify(msg.toolPayload, null, 2)}
                    </pre>
                  </details>
                )}

                {msg.trace && msg.trace.length > 0 && (
                  <details className="mt-1.5 text-[10px] text-[#94A3B8]">
                    <summary className="cursor-pointer select-none font-semibold hover:text-[#CBD5E1]">
                      Trace ({msg.trace.length} events)
                    </summary>
                    <ul className="mt-1 space-y-0.5 pl-2 font-mono">
                      {msg.trace.map((evt, idx) => (
                        <li key={idx} className="break-all">
                          {evt.type}
                          {evt.from && evt.to ? `: ${evt.from} → ${evt.to}` : ""}
                          {evt.tool ? `: ${evt.tool}` : ""}
                          {evt.agent && !evt.from ? `: ${evt.agent}` : ""}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            );
          })}

          {/* Inline Write Confirmation Card */}
          {pendingConfirm && (
            <div
              data-testid="agent-write-confirm"
              className="rounded-xl border border-[#F59E0B] bg-[#1E293B] p-3 shadow-lg"
            >
              <p className="text-xs font-bold text-[#FBBF24]">
                Confirm Write Action
              </p>
              <p className="mt-1 text-[11px] text-[#CBD5E1]">
                The agent requests permission to execute{" "}
                <code className="rounded bg-[#0F172A] px-1 py-0.5 font-mono text-[10px] text-[#F8FAFC]">
                  {pendingConfirm.tool}
                </code>
                .
              </p>
              <pre className="mt-2 max-h-28 overflow-auto rounded-lg border border-[#334155] bg-[#0B0F1A] p-2 font-mono text-[10px] text-[#CBD5E1]">
                {JSON.stringify(pendingConfirm.args, null, 2)}
              </pre>
              <div className="mt-2.5 flex items-center justify-end gap-2">
                <button
                  id="agent-confirm-cancel-btn"
                  type="button"
                  onClick={() => resolveConfirmation(false)}
                  className="rounded-lg border border-[#334155] bg-[#0F172A] px-3 py-1.5 text-[11px] font-semibold text-[#CBD5E1] hover:bg-[#334155]"
                >
                  Cancel
                </button>
                <button
                  id="agent-confirm-approve-btn"
                  type="button"
                  onClick={() => resolveConfirmation(true)}
                  className="rounded-lg bg-[#F59E0B] px-3 py-1.5 text-[11px] font-bold text-[#0F172A] hover:bg-[#D97706]"
                >
                  Confirm Action
                </button>
              </div>
            </div>
          )}

          {busy && !pendingConfirm && (
            <div className="flex items-center gap-2 rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 text-xs text-[#CBD5E1]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#F59E0B]" />
              <span>Running agent network…</span>
            </div>
          )}
          <div ref={feedEndRef} />
        </div>

        {/* Footer Prompt Composer + Manifest Links */}
        <div className="shrink-0 border-t border-[#334155] bg-[#1E293B] p-3">
          <form onSubmit={handlePromptSubmit} className="flex items-center gap-2">
            <input
              id="agent-prompt-input"
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                hasByokKey
                  ? "Ask your BYOK agent coach…"
                  : "Ask in Guest Demo Mode…"
              }
              className="min-w-0 flex-1 rounded-xl border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:border-[#F59E0B] focus:outline-none"
            />
            <button
              id="agent-send-btn"
              type="submit"
              disabled={busy || !prompt.trim()}
              className="shrink-0 rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706] disabled:opacity-45"
            >
              Send
            </button>
          </form>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#94A3B8]">
            <a
              href="/agent-manifest.json"
              target="_blank"
              rel="noreferrer"
              title="Open MVP Profile 0.3 agent manifest (CORS: *)"
              className="hover:text-[#FBBF24] hover:underline"
            >
              agent-manifest.json
            </a>
            <a
              href="/vyuham_coach.network.json"
              target="_blank"
              rel="noreferrer"
              title="Open 4-agent Neuro SAN network definition (CORS: *)"
              className="hover:text-[#FBBF24] hover:underline"
            >
              vyuham_coach.network.json
            </a>
            <a
              href="/.well-known/nsdeploy.json"
              target="_blank"
              rel="noreferrer"
              title="Open nsdeploy/v1 autodiscovery index (CORS: *)"
              className="hover:text-[#FBBF24] hover:underline"
            >
              nsdeploy.json
            </a>
          </div>
        </div>

        {/* Nested BYOK Settings Drawer */}
        <AgentSettingsDrawer
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onSettingsChange={(next) => setByok(next)}
        />
      </aside>
    </div>
  );
}
