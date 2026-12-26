"use client";

export const BYOK_STORAGE_KEY = "vyuham.aow.byok.v1";
export const GUEST_DEMO_COOKIE = "vyuham_guest_demo";

export type ByokProviderId =
  | "otari_global"
  | "otari_eu"
  | "openrouter"
  | "openai"
  | "anthropic";

export interface ByokProviderPreset {
  id: ByokProviderId;
  label: string;
  shortLabel: string;
  baseUrl: string;
  defaultModel: string;
  keyHint: string;
}

export const BYOK_PROVIDER_PRESETS: Record<ByokProviderId, ByokProviderPreset> = {
  otari_global: {
    id: "otari_global",
    label: "Mozilla Otari (Global)",
    shortLabel: "Otari",
    baseUrl: "https://api.otari.ai/api/v1",
    defaultModel: "alibaba/qwen3.8-flash",
    keyHint: "CORS-enabled default Open Agentic Web router.",
  },
  otari_eu: {
    id: "otari_eu",
    label: "Mozilla Otari (EU)",
    shortLabel: "Otari EU",
    baseUrl: "https://eu.api.otari.ai/api/v1",
    defaultModel: "alibaba/qwen3.8-flash",
    keyHint: "EU-hosted Mozilla Otari endpoint for European accounts.",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    shortLabel: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    keyHint: "Browser-direct OpenRouter OpenAI-compatible router.",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    shortLabel: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    keyHint: "Direct browser key sent only to OpenAI.",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic (OpenAI-compatible)",
    shortLabel: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-3-5-haiku-latest",
    keyHint: "Anthropic OpenAI-compatible endpoint.",
  },
};

export interface ByokSettings {
  provider: ByokProviderId;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export function getDefaultByokSettings(): ByokSettings {
  const preset = BYOK_PROVIDER_PRESETS.otari_global;
  return {
    provider: preset.id,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel,
    apiKey: "",
  };
}

export function loadByokSettings(): ByokSettings {
  const fallback = getDefaultByokSettings();
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ByokSettings>;
    const providerId =
      parsed.provider && parsed.provider in BYOK_PROVIDER_PRESETS
        ? parsed.provider
        : "otari_global";
    const preset = BYOK_PROVIDER_PRESETS[providerId];
    return {
      provider: providerId,
      baseUrl:
        typeof parsed.baseUrl === "string" && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim()
          : preset.baseUrl,
      model:
        typeof parsed.model === "string" && parsed.model.trim()
          ? parsed.model.trim()
          : preset.defaultModel,
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "",
    };
  } catch {
    return fallback;
  }
}

export function saveByokSettings(settings: ByokSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      BYOK_STORAGE_KEY,
      JSON.stringify({
        provider: settings.provider,
        baseUrl: settings.baseUrl.trim(),
        model: settings.model.trim(),
        apiKey: settings.apiKey.trim(),
      }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearByokSettings(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(BYOK_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function enableGuestDemoCookie(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${GUEST_DEMO_COOKIE}=1; path=/; SameSite=Lax`;
}

export function disableGuestDemoCookie(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${GUEST_DEMO_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

export function isGuestDemoCookieEnabled(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie
    .split(";")
    .some((part) => part.trim().startsWith(`${GUEST_DEMO_COOKIE}=1`));
}
