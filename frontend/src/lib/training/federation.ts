export type OtbFederation = "CFC" | "USCF" | "ECF" | "FIDE";
export type DomesticFederation = "CFC" | "USCF" | "ECF";

export interface CountryOption {
  code: string;
  label: string;
}

export const COUNTRY_OPTIONS: CountryOption[] = [
  { code: "CA", label: "Canada (CFC)" },
  { code: "US", label: "United States (USCF)" },
  { code: "GB", label: "United Kingdom (ECF)" },
  { code: "IN", label: "India (FIDE)" },
  { code: "DE", label: "Germany (FIDE)" },
  { code: "FR", label: "France (FIDE)" },
  { code: "AU", label: "Australia (FIDE)" },
  { code: "INTL", label: "Other / International (FIDE)" },
];

export interface FederationMeta {
  countryCode: string;
  domesticFederation: DomesticFederation | null;
  primaryFederation: OtbFederation;
  domesticLabel: string | null;
  idPlaceholder: string;
  supportsAutoLookup: boolean;
}

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "America/Montreal": "CA",
  "America/Edmonton": "CA",
  "America/Winnipeg": "CA",
  "America/Halifax": "CA",
  "America/St_Johns": "CA",
  "America/Regina": "CA",
  "America/Moncton": "CA",
  "America/Whitehorse": "CA",
  "America/Yellowknife": "CA",
  "America/Iqaluit": "CA",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
  "America/Phoenix": "US",
  "America/Anchorage": "US",
  "America/Detroit": "US",
  "America/Indiana/Indianapolis": "US",
  "Pacific/Honolulu": "US",
  "Europe/London": "GB",
  "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN",
  "Europe/Berlin": "DE",
  "Europe/Paris": "FR",
};

const SAFE_ID_RE = /^[A-Za-z0-9_-]+$/;
const ISO2_RE = /^[A-Za-z]{2}$/;

export function normalizeCountryCode(raw?: string | null): string {
  if (!raw) return "INTL";
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === "XX" || trimmed === "T1" || trimmed === "UK") {
    return trimmed === "UK" ? "GB" : "INTL";
  }
  return ISO2_RE.test(trimmed) ? trimmed : "INTL";
}

function extractLocaleRegion(locale?: string | null): string | null {
  if (!locale) return null;
  const first = locale.split(",")[0]?.split(";")[0]?.trim() ?? "";
  const parts = first.split(/[-_]/);
  if (parts.length < 2) return null;
  const region = parts[parts.length - 1].toUpperCase();
  return ISO2_RE.test(region) ? region : null;
}

/**
 * Detects an ISO-2 country code using deterministic priority:
 * 1. Explicit edge/proxy header country (e.g. x-vercel-ip-country / cf-ipcountry)
 * 2. IANA timezone mapping
 * 3. Browser/Accept-Language locale region subtag
 * 4. "INTL" fallback (defaults to FIDE)
 */
export function detectCountryCode(hints?: {
  headerCountry?: string | null;
  timeZone?: string | null;
  locale?: string | null;
}): string {
  if (hints?.headerCountry) {
    const normalized = normalizeCountryCode(hints.headerCountry);
    if (normalized !== "INTL") return normalized;
  }

  const tz = hints?.timeZone?.trim();
  if (tz) {
    if (TIMEZONE_TO_COUNTRY[tz]) return TIMEZONE_TO_COUNTRY[tz];
    if (tz.startsWith("Australia/")) return "AU";
    if (tz.startsWith("Canada/")) return "CA";
    if (tz.startsWith("US/")) return "US";
  }

  const localeRegion = extractLocaleRegion(hints?.locale);
  if (localeRegion) {
    return normalizeCountryCode(localeRegion);
  }

  return "INTL";
}

export function getFederationMetaForCountry(countryCode: string): FederationMeta {
  const code = normalizeCountryCode(countryCode);
  if (code === "CA") {
    return {
      countryCode: "CA",
      domesticFederation: "CFC",
      primaryFederation: "CFC",
      domesticLabel: "CFC",
      idPlaceholder: "e.g. 176542",
      supportsAutoLookup: true,
    };
  }
  if (code === "US") {
    return {
      countryCode: "US",
      domesticFederation: "USCF",
      primaryFederation: "USCF",
      domesticLabel: "USCF",
      idPlaceholder: "e.g. 12345678",
      supportsAutoLookup: false,
    };
  }
  if (code === "GB") {
    return {
      countryCode: "GB",
      domesticFederation: "ECF",
      primaryFederation: "ECF",
      domesticLabel: "ECF",
      idPlaceholder: "e.g. 123456A",
      supportsAutoLookup: false,
    };
  }
  return {
    countryCode: code,
    domesticFederation: null,
    primaryFederation: "FIDE",
    domesticLabel: null,
    idPlaceholder: "e.g. 1503014",
    supportsAutoLookup: true,
  };
}

export function getFederationProfileUrl(
  fed: OtbFederation,
  playerId?: string | null,
): string | null {
  const clean = playerId?.trim() ?? "";
  if (!clean || !SAFE_ID_RE.test(clean)) return null;
  const enc = encodeURIComponent(clean);
  switch (fed) {
    case "CFC":
      return `https://www.chess.ca/en/ratings/p/?id=${enc}`;
    case "USCF":
      return `https://www.uschess.org/msa/MbrDtlMain.php?${enc}`;
    case "ECF":
      return `https://www.ecfrating.org.uk/v2/new/player.php?ECF_code=${enc}`;
    case "FIDE":
      return `https://ratings.fide.com/profile/${enc}`;
    default:
      return null;
  }
}

export function isSupportedFederation(value: unknown): value is OtbFederation {
  return value === "CFC" || value === "USCF" || value === "ECF" || value === "FIDE";
}
