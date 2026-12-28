import type { LichessSyncPayload, MistakePuzzleItem } from "./hub";

export interface BlunderRateSummary {
  ratePerGame: number;
  totalBlunders: number;
  analyzedGames: number;
  lichessAnalyzedGames: number;
  localAnalyzedGames: number;
  unanalyzedLichessGames: number;
  label: string;
  tooltip: string;
}

const MISTAKE_LICHESS_ID_RE = /^(?:lichess-mistake|wasm|dev)-([a-z0-9]{8})(?:-|$)/i;

function extractLichessGameIdFromMistake(mistakeId: string): string | null {
  const match = mistakeId.trim().match(MISTAKE_LICHESS_ID_RE);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Computes a blended blunder rate across Lichess server-analyzed games AND
 * Study / OTB / locally analyzed games from the Mistake Queue, deduplicating
 * overlapping Lichess games and surfacing sample size (`n=...`) plus source
 * breakdown tooltip copy.
 */
export function computeBlunderRateSummary(
  syncData: LichessSyncPayload | null,
  mistakes: MistakePuzzleItem[],
): BlunderRateSummary | null {
  const seenLichessIds = new Set<string>();
  const seenGameKeys = new Set<string>();
  let lichessAnalyzedGames = 0;
  let unanalyzedLichessGames = 0;
  let totalBlunders = 0;

  for (const g of syncData?.recent_games ?? []) {
    if (typeof g.blunders === "number" && Number.isFinite(g.blunders) && g.blunders >= 0) {
      lichessAnalyzedGames += 1;
      totalBlunders += Math.max(0, Math.round(g.blunders));
      if (g.id) {
        seenLichessIds.add(g.id.trim().toLowerCase());
      }
      const key = `lichess ${g.speed} vs ${g.opponent_name}`.trim().toLowerCase();
      if (key) {
        seenGameKeys.add(key);
      }
    } else {
      unanalyzedLichessGames += 1;
    }
  }

  const localGames = new Map<string, number>();

  for (const m of mistakes) {
    if (m.tacticalMotif === "opening_deviation" && m.engineVerified === false) {
      continue;
    }

    const lichessId = extractLichessGameIdFromMistake(m.id);
    if (lichessId && seenLichessIds.has(lichessId)) {
      continue;
    }

    const sourceKey = m.sourceGame.trim().toLowerCase();
    if (sourceKey && seenGameKeys.has(sourceKey)) {
      continue;
    }

    const gameKey = sourceKey || m.id.trim().toLowerCase();
    const prevBlunders = localGames.get(gameKey) ?? 0;
    const isBlunder =
      m.severity === "blunder" || (typeof m.cpLoss === "number" && m.cpLoss >= 200);
    localGames.set(gameKey, prevBlunders + (isBlunder ? 1 : 0));
  }

  const localAnalyzedGames = localGames.size;
  for (const count of localGames.values()) {
    totalBlunders += count;
  }

  if (lichessAnalyzedGames === 0 && localAnalyzedGames === 0) {
    if (
      typeof syncData?.blunder_rate_per_game === "number" &&
      Number.isFinite(syncData.blunder_rate_per_game) &&
      syncData.blunder_rate_per_game >= 0
    ) {
      const rate = Math.round(syncData.blunder_rate_per_game * 100) / 100;
      const estBlunders = Math.round(rate);
      const unanalyzedSuffix =
        unanalyzedLichessGames > 0
          ? ` · ${unanalyzedLichessGames} recent Lichess game${unanalyzedLichessGames === 1 ? "" : "s"} unanalyzed`
          : "";
      return {
        ratePerGame: rate,
        totalBlunders: estBlunders,
        analyzedGames: 1,
        lichessAnalyzedGames: 1,
        localAnalyzedGames: 0,
        unanalyzedLichessGames,
        label: `${rate.toFixed(1)} / game · n=1`,
        tooltip: `Based on cached Lichess server analysis (1 game)${unanalyzedSuffix}`,
      };
    }
    return null;
  }

  const analyzedGames = lichessAnalyzedGames + localAnalyzedGames;
  const ratePerGame = Math.round((totalBlunders / analyzedGames) * 100) / 100;
  const sourceClause =
    lichessAnalyzedGames > 0 && localAnalyzedGames > 0
      ? `${lichessAnalyzedGames} Lichess + ${localAnalyzedGames} Study/OTB/local`
      : lichessAnalyzedGames > 0
        ? `${lichessAnalyzedGames} Lichess server-analyzed`
        : `${localAnalyzedGames} Study/OTB/local`;
  const unanalyzedSuffix =
    unanalyzedLichessGames > 0
      ? ` · ${unanalyzedLichessGames} recent Lichess game${unanalyzedLichessGames === 1 ? "" : "s"} unanalyzed`
      : "";

  return {
    ratePerGame,
    totalBlunders,
    analyzedGames,
    lichessAnalyzedGames,
    localAnalyzedGames,
    unanalyzedLichessGames,
    label: `${ratePerGame.toFixed(1)} / game · n=${analyzedGames}`,
    tooltip: `${totalBlunders} blunder${totalBlunders === 1 ? "" : "s"} across ${analyzedGames} analyzed game${analyzedGames === 1 ? "" : "s"} (${sourceClause})${unanalyzedSuffix}`,
  };
}
