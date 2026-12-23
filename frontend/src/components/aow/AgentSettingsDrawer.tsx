"use client";

import { useEffect, useState } from "react";
import {
  BYOK_PROVIDER_PRESETS,
  BYOK_STORAGE_KEY,
  clearByokSettings,
  loadByokSettings,
  saveByokSettings,
  type ByokProviderId,
  type ByokSettings,
} from "@/lib/aow/byokStorage";

interface AgentSettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  onSettingsChange?: (settings: ByokSettings) => void;
}

const PROVIDER_ORDER: ByokProviderId[] = [
  "otari_global",
  "otari_eu",
  "openrouter",
  "openai",
  "anthropic",
];

export function AgentSettingsDrawer({
  open,
  onClose,
  onSettingsChange,
}: AgentSettingsDrawerProps) {
  const [draft, setDraft] = useState<ByokSettings>(() => loadByokSettings());
  const [showKey, setShowKey] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      setDraft(loadByokSettings());
      setStatusMsg(null);
      setShowKey(false);
    }, 0);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!open) return null;

  const preset = BYOK_PROVIDER_PRESETS[draft.provider];

  function handleSelectProvider(providerId: ByokProviderId) {
    const nextPreset = BYOK_PROVIDER_PRESETS[providerId];
    setDraft((prev) => ({
      ...prev,
      provider: providerId,
      baseUrl: nextPreset.baseUrl,
      model: nextPreset.defaultModel,
    }));
    setStatusMsg(null);
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const cleaned: ByokSettings = {
      provider: draft.provider,
      baseUrl: draft.baseUrl.trim() || preset.baseUrl,
      model: draft.model.trim() || preset.defaultModel,
      apiKey: draft.apiKey.trim(),
    };
    saveByokSettings(cleaned);
    onSettingsChange?.(cleaned);
    setStatusMsg(
      cleaned.apiKey
        ? `Saved locally in browser (${BYOK_STORAGE_KEY}).`
        : "Saved provider preset without key (Guest Demo Mode active).",
    );
  }

  function handleClear() {
    clearByokSettings();
    const reset = loadByokSettings();
    setDraft(reset);
    onSettingsChange?.(reset);
    setStatusMsg("Cleared local API key. Returned to Guest Demo Mode.");
  }

  return (
    <div
      data-testid="agent-settings-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="BYOK & Mozilla Otari Settings"
      className="absolute inset-0 z-10 flex flex-col overflow-hidden bg-[#0F172A]"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#334155] bg-[#1E293B] px-4 py-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-bold text-[#F8FAFC]">
            AI Model &amp; BYOK Settings
          </h3>
          <p className="truncate text-[11px] text-[#94A3B8]">
            Browser-direct router · Zero server storage
          </p>
        </div>
        <button
          id="agent-settings-close-btn"
          type="button"
          onClick={onClose}
          aria-label="Close BYOK Settings"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#334155] hover:text-[#F8FAFC]"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Form */}
      <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {/* Privacy Guarantee Banner */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs leading-relaxed text-emerald-100">
            <p className="font-semibold text-emerald-300">Strict Browser-Local Isolation</p>
            <p className="mt-0.5 text-[11px] text-emerald-100/90">
              Your API key is stored only in this browser&apos;s{" "}
              <code className="rounded bg-[#0F172A]/70 px-1 py-0.5 font-mono text-[10px]">
                localStorage
              </code>{" "}
              and sent directly to your selected LLM router. It is never sent to
              Vyuham FastAPI or Supabase.
            </p>
          </div>

          {/* Provider Selector */}
          <fieldset className="space-y-1.5">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              LLM Router Provider
            </legend>
            <div className="grid grid-cols-1 gap-1.5">
              {PROVIDER_ORDER.map((pid) => {
                const item = BYOK_PROVIDER_PRESETS[pid];
                const active = draft.provider === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    data-testid={`byok-provider-${pid}`}
                    onClick={() => handleSelectProvider(pid)}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-left transition-colors ${
                      active
                        ? "border-[#F59E0B] bg-[#F59E0B]/12 text-[#F8FAFC]"
                        : "border-[#334155] bg-[#1E293B] text-[#CBD5E1] hover:border-[#475569]"
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block truncate text-xs font-semibold">
                        {item.label}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-[#94A3B8]">
                        {item.baseUrl}
                      </span>
                    </div>
                    {pid === "otari_global" && (
                      <span className="shrink-0 rounded-full bg-[#F59E0B]/20 px-2 py-0.5 text-[10px] font-semibold text-[#FBBF24]">
                        Default
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Model Name */}
          <div className="space-y-1">
            <label
              htmlFor="byok-model-input"
              className="block text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]"
            >
              Model
            </label>
            <input
              id="byok-model-input"
              type="text"
              value={draft.model}
              onChange={(e) => setDraft((prev) => ({ ...prev, model: e.target.value }))}
              placeholder={preset.defaultModel}
              className="w-full rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 font-mono text-xs text-[#F8FAFC] placeholder-[#64748B] focus:border-[#F59E0B] focus:outline-none"
            />
          </div>

          {/* Base URL (read-only display with hint) */}
          <div className="space-y-1">
            <label
              htmlFor="byok-baseurl-input"
              className="block text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]"
            >
              Router Base URL
            </label>
            <input
              id="byok-baseurl-input"
              type="url"
              value={draft.baseUrl}
              onChange={(e) => setDraft((prev) => ({ ...prev, baseUrl: e.target.value }))}
              className="w-full rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 font-mono text-xs text-[#CBD5E1] focus:border-[#F59E0B] focus:outline-none"
            />
            <p className="text-[11px] text-[#94A3B8]">{preset.keyHint}</p>
          </div>

          {/* API Key Input */}
          <div className="space-y-1">
            <label
              htmlFor="byok-apikey-input"
              className="block text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]"
            >
              API Key (optional — leave blank for Guest Demo Mode)
            </label>
            <div className="relative">
              <input
                id="byok-apikey-input"
                type={showKey ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                value={draft.apiKey}
                onChange={(e) => setDraft((prev) => ({ ...prev, apiKey: e.target.value }))}
                placeholder="Enter provider API key…"
                className="w-full rounded-xl border border-[#334155] bg-[#1E293B] py-2 pl-3 pr-14 font-mono text-xs text-[#F8FAFC] placeholder-[#64748B] focus:border-[#F59E0B] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute inset-y-0 right-2 px-2 text-[11px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
              >
                {showKey ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          {statusMsg && (
            <div
              role="status"
              className="rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 text-[11px] font-medium text-[#FBBF24]"
            >
              {statusMsg}
            </div>
          )}
        </div>

        {/* Pinned Footer Actions */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#334155] bg-[#1E293B] px-4 py-3">
          <button
            id="byok-clear-btn"
            type="button"
            onClick={handleClear}
            className="rounded-xl border border-[#334155] bg-[#1E293B] px-3 py-2 text-xs font-semibold text-[#CBD5E1] hover:bg-[#334155] hover:text-[#F8FAFC]"
          >
            Clear Key
          </button>
          <button
            id="byok-save-btn"
            type="submit"
            className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#D97706]"
          >
            Save Key Locally
          </button>
        </div>
      </form>
    </div>
  );
}
