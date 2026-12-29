import type { LichessSyncPayload, OtbRatingConfig } from "./hub.ts";

export const GATE0_RATING_THRESHOLD = 1200;

export type LearnTabId = "endgame" | "calc" | "gate0";

function toValidRating(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded > 0 ? rounded : null;
}

/**
 * Resolves the player's best available rating estimate from OTB config or synced Lichess data.
 * Priority: OTB rating -> Classical -> Rapid -> Internal TPR -> Blitz -> recent game user_rating.
 */
export function resolvePlayerEstimatedRating(
  syncData: LichessSyncPayload | null | undefined,
  otbConfig?: OtbRatingConfig | null,
): number | null {
  const candidates: Array<number | null | undefined> = [
    otbConfig?.rating,
    syncData?.classical?.rating,
    syncData?.rapid?.rating,
    syncData?.internal_tpr,
    syncData?.blitz?.rating,
  ];
  for (const c of candidates) {
    const valid = toValidRating(c);
    if (valid !== null) return valid;
  }
  const games = syncData?.recent_games ?? [];
  for (const game of games) {
    const valid = toValidRating(game.user_rating);
    if (valid !== null) return valid;
  }
  return null;
}

/**
 * Gate 0 Socratic Track is hidden by default for 1200+ players, unrated players, and Guest Mode.
 * It is shown only when the explicit Settings toggle is enabled or when a non-guest player has
 * a verified rating strictly below 1200.
 */
export function shouldShowGate0Track(params: {
  estimatedRating: number | null;
  isGuestMode: boolean;
  showGate0Foundation: boolean;
}): boolean {
  if (params.showGate0Foundation) return true;
  if (params.isGuestMode) return false;
  return (
    params.estimatedRating !== null &&
    params.estimatedRating < GATE0_RATING_THRESHOLD
  );
}

/**
 * Resolves the active /learn tab respecting Gate 0 visibility.
 * Defaults to Endgame Conversion Lab unless Gate 0 is enabled for this player.
 */
export function resolveLearnTab(
  requestedTab: string | null | undefined,
  showGate0: boolean,
): LearnTabId {
  if (requestedTab === "calc") return "calc";
  if (requestedTab === "endgame") return "endgame";
  if (requestedTab === "gate0") return showGate0 ? "gate0" : "endgame";
  return showGate0 ? "gate0" : "endgame";
}
