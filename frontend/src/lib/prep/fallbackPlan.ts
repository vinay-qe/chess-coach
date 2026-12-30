import { getMaiaBotPersona } from "../chess/maiaSparring.ts";

export interface ScoutRatingsInput {
  classical: number | null;
  rapid: number | null;
  blitz: number | null;
}

export type FallbackMaiaElo = 1100 | 1500 | 1900 | 2200;

export interface RatingBandFallbackPlan {
  primaryRating: number | null;
  bandLabel: string;
  maiaElo: FallbackMaiaElo;
  ratingBreakdown: Array<{ label: "Standard" | "Rapid" | "Blitz"; value: number }>;
  ratingSpreadNote: string;
  prepChecklist: string[];
}

export interface OtbPublicLookupLink {
  label: string;
  href: string;
  hint: string;
}

export interface DossierMarkdownOpening {
  eco: string;
  name: string;
  games: number;
  weighted_share_pct: number;
  win_rate: number;
}

export interface DossierMarkdownInput {
  platform: "lichess" | "chesscom" | "otb";
  username: string;
  federation?: string | null;
  federation_id?: string | null;
  ratings: ScoutRatingsInput;
  total_games_sampled: number;
  recent_30d_games: number;
  recent_form: {
    wins: number;
    draws: number;
    losses: number;
    win_rate: number;
  };
  avg_acpl: number | null;
  blunder_rate_per_game: number | null;
  as_white: DossierMarkdownOpening[];
  as_black: DossierMarkdownOpening[];
  style_notes: string[];
  hall_notes?: string;
}

function roundToNearestTen(value: number): number {
  return Math.round(value / 10) * 10;
}

function mapRatingToMaiaElo(rating: number | null): FallbackMaiaElo {
  if (rating === null || !Number.isFinite(rating)) return 1500;
  if (rating < 1300) return 1100;
  if (rating < 1700) return 1500;
  if (rating < 2050) return 1900;
  return 2200;
}

export function buildRatingBandFallbackPlan(
  ratings: ScoutRatingsInput,
): RatingBandFallbackPlan {
  const breakdown: Array<{ label: "Standard" | "Rapid" | "Blitz"; value: number }> = [];
  if (typeof ratings.classical === "number" && Number.isFinite(ratings.classical)) {
    breakdown.push({ label: "Standard", value: ratings.classical });
  }
  if (typeof ratings.rapid === "number" && Number.isFinite(ratings.rapid)) {
    breakdown.push({ label: "Rapid", value: ratings.rapid });
  }
  if (typeof ratings.blitz === "number" && Number.isFinite(ratings.blitz)) {
    breakdown.push({ label: "Blitz", value: ratings.blitz });
  }

  const primaryRating =
    ratings.classical ?? ratings.rapid ?? ratings.blitz ?? null;
  const maiaElo = mapRatingToMaiaElo(primaryRating);

  let bandLabel = "Unrated / General OTB";
  if (breakdown.length >= 2) {
    const values = breakdown.map((item) => item.value);
    const min = roundToNearestTen(Math.min(...values));
    const max = roundToNearestTen(Math.max(...values));
    bandLabel = min === max ? `~${min} OTB Band` : `${min}–${max} OTB Band`;
  } else if (breakdown.length === 1) {
    bandLabel = `~${roundToNearestTen(breakdown[0].value)} OTB Band`;
  }

  let ratingSpreadNote =
    "No public games are parsed yet — anchor preparation on your own core repertoire, clean tactics, and endgame conversion rather than assuming opponent tendencies.";
  if (
    typeof ratings.rapid === "number" &&
    typeof ratings.classical === "number" &&
    ratings.rapid - ratings.classical >= 60
  ) {
    ratingSpreadNote =
      `Rapid (${ratings.rapid}) sits ${ratings.rapid - ratings.classical} points above Standard (${ratings.classical}), suggesting practical tactical alertness. Favor sound structure and clock discipline over speculative complications.`;
  } else if (
    typeof ratings.classical === "number" &&
    typeof ratings.blitz === "number" &&
    ratings.classical - ratings.blitz >= 80
  ) {
    ratingSpreadNote =
      `Standard (${ratings.classical}) sits ${ratings.classical - ratings.blitz} points above Blitz (${ratings.blitz}), pointing to stronger calculated play than fast intuition. Keep steady practical pressure and stay attentive in time trouble.`;
  }

  const personaLabel = getMaiaBotPersona(maiaElo).label;
  const prepChecklist = [
    "Stick to your own highest-confidence White and Black core lines — avoid guessing unverified opponent sidelines.",
    `Calibrate pre-round practice around ${personaLabel} with a pre-move checks, captures, and threats scan.`,
    "Aim for healthy piece activity and clean endgame conversion when stepping out of opening theory.",
  ];

  return {
    primaryRating,
    bandLabel,
    maiaElo,
    ratingBreakdown: breakdown,
    ratingSpreadNote,
    prepChecklist,
  };
}

function isSafeHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function buildOtbPublicLookupLinks(params: {
  name: string;
  federation?: string | null;
  federationId?: string | null;
  profileUrl?: string | null;
}): OtbPublicLookupLink[] {
  const cleanName = params.name.trim();
  const fed = (params.federation ?? "").trim().toUpperCase();
  const fedId = (params.federationId ?? "").trim();
  const links: OtbPublicLookupLink[] = [];

  if (isSafeHttpsUrl(params.profileUrl)) {
    links.push({
      label: fed ? `${fed} Profile` : "Official Profile",
      href: params.profileUrl,
      hint: "Official federation rating card",
    });
  } else if (fed === "FIDE" && fedId) {
    links.push({
      label: "FIDE Profile",
      href: `https://ratings.fide.com/profile/${encodeURIComponent(fedId)}`,
      hint: "Official FIDE rating card",
    });
  } else if (fed === "CFC" && fedId) {
    links.push({
      label: "CFC Profile",
      href: `https://www.chess.ca/en/ratings/p/?id=${encodeURIComponent(fedId)}`,
      hint: "Official CFC rating card",
    });
  }

  links.push({
    label: "Chess-Results",
    href: "https://chess-results.com/SpielerSuche.aspx?lan=1",
    hint: "Recent pairings, sections, and crosstables",
  });

  if (fed !== "CFC") {
    links.push({
      label: "CFC Ratings",
      href: "https://www.chess.ca/en/ratings/",
      hint: "Cross-check Canadian regular/active ratings",
    });
  }

  if (cleanName) {
    links.push({
      label: "Lichess Search",
      href: `https://lichess.org/player/search?q=${encodeURIComponent(cleanName)}`,
      hint: "Search for a public Lichess handle manually",
    });
  }

  links.push({
    label: "ChessBase DB",
    href: "https://database.chessbase.com/",
    hint: "Check published broadcast PGNs",
  });

  return links;
}

export function formatOpponentDisplayName(
  platform: "lichess" | "chesscom" | "otb" | undefined,
  username: string,
): string {
  const clean = username.trim();
  if (!clean) return "Opponent";
  if (platform === "otb" || !platform || clean.includes("(@") || clean.startsWith("@")) {
    return clean;
  }
  return `@${clean}`;
}

export function buildDossierMarkdown(report: DossierMarkdownInput): string {
  const plan = buildRatingBandFallbackPlan(report.ratings);
  const titleName = formatOpponentDisplayName(report.platform, report.username);
  const lines: string[] = [
    `# Pre-Round Dossier: ${titleName}`,
    "",
    `- **Source:** ${report.platform.toUpperCase()}${report.federation ? ` (${report.federation}${report.federation_id ? ` #${report.federation_id}` : ""})` : ""}`,
    `- **Primary Rating:** ${plan.primaryRating ?? "Unrated"}`,
  ];

  if (plan.ratingBreakdown.length > 0) {
    const ratingSummary = plan.ratingBreakdown
      .map((item) => `${item.label} ${item.value}`)
      .join(" / ");
    lines.push(`- **Rating Breakdown:** ${ratingSummary}`);
  }

  lines.push(
    `- **Games Sampled:** ${report.total_games_sampled} (${report.recent_30d_games} in last 30 days)`,
    `- **Recent Form:** ${report.recent_form.wins}W / ${report.recent_form.draws}D / ${report.recent_form.losses}L (${report.recent_form.win_rate}%)`,
  );

  if (report.avg_acpl !== null) {
    lines.push(`- **Avg ACPL:** ${report.avg_acpl}`);
  }
  if (report.blunder_rate_per_game !== null) {
    lines.push(`- **Blunder Rate:** ${report.blunder_rate_per_game.toFixed(1)}/game`);
  }

  const cleanNotes = (report.hall_notes ?? "").trim();
  if (cleanNotes) {
    lines.push("", "## Hall Notes", cleanNotes);
  }

  if (report.total_games_sampled === 0) {
    const personaLabel = getMaiaBotPersona(plan.maiaElo).label;
    lines.push(
      "",
      "## Rating-Band Fallback Practice Plan",
      `- **Band:** ${plan.bandLabel}`,
      `- **Suggested Bot Tier:** ${personaLabel}`,
      `- **Assessment:** ${plan.ratingSpreadNote}`,
      ...plan.prepChecklist.map((item) => `- ${item}`),
    );
  }

  lines.push("", "## As White");
  if (report.as_white.length === 0) {
    lines.push("_Unverified — 0 games parsed._");
  } else {
    for (const op of report.as_white.slice(0, 6)) {
      lines.push(
        `- **${op.eco} ${op.name}** — ${op.games} games (${op.weighted_share_pct}% share, ${op.win_rate}% score)`,
      );
    }
  }

  lines.push("", "## As Black");
  if (report.as_black.length === 0) {
    lines.push("_Unverified — 0 games parsed._");
  } else {
    for (const op of report.as_black.slice(0, 6)) {
      lines.push(
        `- **${op.eco} ${op.name}** — ${op.games} games (${op.weighted_share_pct}% share, ${op.win_rate}% score)`,
      );
    }
  }

  if (report.style_notes.length > 0) {
    lines.push("", "## Style Notes");
    for (const n of report.style_notes) lines.push(`- ${n}`);
  }

  return lines.join("\n");
}
