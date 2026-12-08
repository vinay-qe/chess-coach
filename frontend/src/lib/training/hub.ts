import { apiFetch } from "@/lib/api/client";

export interface PerfStat {
  games: number;
  rating: number | null;
  prog: number;
  prov: boolean;
}

export interface SyncedLichessGame {
  id: string;
  url: string;
  speed: string;
  rated: boolean;
  status: string;
  user_color: "white" | "black";
  result_for_user: "win" | "loss" | "draw";
  user_rating?: number | null;
  opponent_name: string;
  opponent_rating?: number | null;
  eco?: string | null;
  opening_name?: string | null;
  created_at: number;
  pgn?: string | null;
  inaccuracies?: number | null;
  mistakes?: number | null;
  blunders?: number | null;
  acpl?: number | null;
}

export interface OpeningAggregate {
  eco: string;
  name: string;
  color: "white" | "black";
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
}

export interface LichessSyncPayload {
  username: string;
  profile_url: string;
  total_games: number;
  wins: number;
  losses: number;
  draws: number;
  rapid: PerfStat;
  classical: PerfStat;
  blitz: PerfStat;
  puzzle: PerfStat;
  internal_tpr: number | null;
  blunder_rate_per_game: number | null;
  recent_games: SyncedLichessGame[];
  top_openings: OpeningAggregate[];
  synced_at: string;
}

export interface OtbRatingConfig {
  federation: "CFC" | "FIDE";
  rating: number | null;
  targetRating: number;
}

export interface MistakePuzzleItem {
  id: string;
  sourceGame: string;
  opening: string;
  eco: string;
  severity: "blunder" | "mistake" | "inaccuracy";
  sideToMove: "white" | "black";
  fen: string;
  playedSan: string;
  playedUci: string;
  bestSan: string;
  acceptedUci: string[];
  coachExplanation: string;
  evalBeforeAfter: string;
  solved: boolean;
}

export interface OpeningMasteryNode {
  id: string;
  eco: string;
  name: string;
  color: "white" | "black";
  gate: 1 | 2 | 3;
  gateTitle: string;
  masteryPct: number;
  locked: boolean;
  unlockRequirement?: string;
  keyLinePgn: string;
  studyHintId?: string;
}

/** Real positions extracted from @NagunV's Lichess PracticeGames study (JTzqfI9V). */
export const NAGUNV_MISTAKE_SEEDS: Omit<MistakePuzzleItem, "solved">[] = [
  {
    id: "m-g2-17",
    sourceGame: "PracticeGame2 · Nagun vs BotB",
    opening: "Italian Game: Giuoco Pianissimo, Canal",
    eco: "C50",
    severity: "blunder",
    sideToMove: "white",
    fen: "r2q1k1r/pp3p1p/4bp2/bB1pp3/8/2PP1N1P/PP2QPP1/2KR3R w - - 1 17",
    playedSan: "17. Qe3??",
    playedUci: "e2e3",
    bestSan: "17. Kb1",
    acceptedUci: ["c1b1"],
    coachExplanation:
      "17. Qe3?? walks into ...a6 and ...d4 tempo gains (-1.61). 17. Kb1 steps off the c-file proactively before contesting the center.",
    evalBeforeAfter: "+0.07 → -1.61",
  },
  {
    id: "m-g1-4",
    sourceGame: "PracticeGame1 · Bot vs Nagun",
    opening: "Italian Game: Two Knights Defense",
    eco: "C55",
    severity: "mistake",
    sideToMove: "white",
    fen: "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
    playedSan: "4. Nc3?",
    playedUci: "b1c3",
    bestSan: "4. d3 (or 4. Ng5)",
    acceptedUci: ["d2d3", "f3g5"],
    coachExplanation:
      "4. Nc3 allows Black's 4...Nxe4! Center Fork Trick (5. Nxe4 d5 regaining the piece with easy equality). Play 4. d3 or 4. Ng5.",
    evalBeforeAfter: "+0.21 → -0.21",
  },
  {
    id: "m-g1-9",
    sourceGame: "PracticeGame1 · Bot vs Nagun",
    opening: "Italian Game: Two Knights Defense",
    eco: "C55",
    severity: "inaccuracy",
    sideToMove: "white",
    fen: "r1bq1rk1/ppp2ppp/2nb4/4p3/4B3/5N2/PPPP1PPP/R1BQ1RK1 w - - 3 9",
    playedSan: "9. d4?!",
    playedUci: "d2d4",
    bestSan: "9. Re1",
    acceptedUci: ["f1e1"],
    coachExplanation:
      "9. d4?! opens the center prematurely while behind in development. 9. Re1 solidifies e4 and keeps the structure controlled.",
    evalBeforeAfter: "-0.22 → -0.80",
  },
  {
    id: "m-g2-24",
    sourceGame: "PracticeGame2 · Nagun vs BotB",
    opening: "Italian Game: Giuoco Pianissimo",
    eco: "C50",
    severity: "inaccuracy",
    sideToMove: "white",
    fen: "2r3qr/4kp1p/p3bp1Q/b3p3/2Pp4/1B5P/PP1N1PP1/2KR3R w - - 3 24",
    playedSan: "24. g4?!",
    playedUci: "g2g4",
    bestSan: "24. Ne4",
    acceptedUci: ["d2e4"],
    coachExplanation:
      "24. Ne4 activates the passive d2-knight immediately against f6 and c5 instead of loosening kingside squares with g4.",
    evalBeforeAfter: "-2.30 → -3.04",
  },
  {
    id: "m-g2-26",
    sourceGame: "PracticeGame2 · Nagun vs BotB",
    opening: "Italian Game: Giuoco Pianissimo",
    eco: "C50",
    severity: "inaccuracy",
    sideToMove: "white",
    fen: "2r4r/4kp2/p3bpp1/b3p3/2Pp2P1/1B5P/PP1N1P2/2KR3R w - - 0 26",
    playedSan: "26. Kb1?!",
    playedUci: "c1b1",
    bestSan: "26. f3",
    acceptedUci: ["f2f3"],
    coachExplanation:
      "26. f3 bolsters g4 and prepares Ne4 before Black can exchange off the d2-knight with ...Bxd2.",
    evalBeforeAfter: "-3.12 → -4.53",
  },
  {
    id: "m-g1-31",
    sourceGame: "PracticeGame1 · Bot vs Nagun",
    opening: "Italian Game Endgame",
    eco: "C55",
    severity: "inaccuracy",
    sideToMove: "white",
    fen: "5bk1/5p2/4b1pp/1pp5/r1Pp4/Pr1B1PP1/1B1R3P/2R3K1 w - - 0 31",
    playedSan: "31. Rb1?!",
    playedUci: "c1b1",
    bestSan: "31. cxb5",
    acceptedUci: ["c4b5"],
    coachExplanation:
      "31. Rb1?! drops the d3-bishop to 31...Rxd3! Capture 31. cxb5 first to relieve queenside tension.",
    evalBeforeAfter: "-4.50 → -5.93",
  },
];

export const DEFAULT_OPENING_TREE: OpeningMasteryNode[] = [
  {
    id: "op-italian-g1",
    eco: "C50",
    name: "Italian Game: Giuoco Pianissimo",
    color: "white",
    gate: 2,
    gateTitle: "Gate 2 · Canal Pin & Queenside Castling",
    masteryPct: 86,
    locked: false,
    keyLinePgn:
      "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 5. Nc3 d6 6. Bg5 h6 7. Bxf6 Qxf6 8. Nd5 Qd8 9. c3",
    studyHintId: "JTzqfI9V",
  },
  {
    id: "op-twoknights-g2",
    eco: "C55",
    name: "Italian: Two Knights (Anti-Fork Trick)",
    color: "white",
    gate: 1,
    gateTitle: "Gate 1 · Avoiding 4. Nc3 Nxe4! Trap",
    masteryPct: 68,
    locked: false,
    keyLinePgn:
      "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Be7 5. O-O O-O 6. Re1 d6 7. a4",
    studyHintId: "JTzqfI9V",
  },
  {
    id: "op-scandi-b01",
    eco: "B01",
    name: "Anti-Scandinavian: Mieses-Kotroc",
    color: "white",
    gate: 3,
    gateTitle: "Gate 3 · Tournament Gold Mastery",
    masteryPct: 92,
    locked: false,
    keyLinePgn:
      "1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. d4 Nf6 5. Nf3 c6 6. Bc4 Bf5 7. Bd2 e6",
  },
  {
    id: "op-modern-b06",
    eco: "B06",
    name: "Modern / Pirc: Austrian & 150 Attack",
    color: "white",
    gate: 2,
    gateTitle: "Gate 2 · e5 Central Break",
    masteryPct: 75,
    locked: false,
    keyLinePgn:
      "1. e4 d6 2. d4 g6 3. Nf3 Bg7 4. Nc3 a6 5. Be3 b5 6. Qd2 Nd7 7. Bh6",
    studyHintId: "uRb1MH8x",
  },
  {
    id: "op-qpawn-d00",
    eco: "D00",
    name: "Black vs 1. d4: Classical d5 Setup",
    color: "black",
    gate: 1,
    gateTitle: "Gate 1 · Light-Square Bishop Development",
    masteryPct: 80,
    locked: false,
    keyLinePgn:
      "1. d4 d5 2. Bf4 Nf6 3. e3 c5 4. c3 Nc6 5. Nd2 Bf5 6. Ngf3 e6",
  },
  {
    id: "op-evans-gate3",
    eco: "C51",
    name: "Italian Master Gate: c3-d4 Central Storm",
    color: "white",
    gate: 3,
    gateTitle: "Gate 3 · Locked (Requires 85% on Two Knights)",
    masteryPct: 40,
    locked: true,
    unlockRequirement: "Reach 85% mastery on Italian Two Knights (currently 68%)",
    keyLinePgn:
      "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. e5 d5 7. Bb5 Ne4 8. cxd4 Bb6",
  },
];

const SYNC_KEY = "aichess_lichess_sync_v1";
const OTB_KEY = "aichess_otb_rating_v1";
const SOLVED_MISTAKES_KEY = "aichess_solved_mistakes_v1";
const OPENING_MASTERY_KEY = "aichess_opening_mastery_v1";
const STUDIO_HANDOFF_KEY = "aichess_studio_handoff_v1";

export const SYNC_EVENT = "aichess:sync-updated";
export const MISTAKES_EVENT = "aichess:mistakes-updated";

export function loadCachedLichessSync(): LichessSyncPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_KEY);
    return raw ? (JSON.parse(raw) as LichessSyncPayload) : null;
  } catch {
    return null;
  }
}

export async function runLiveLichessSync(
  username = "NagunV",
): Promise<LichessSyncPayload> {
  const res = await apiFetch<Omit<LichessSyncPayload, "synced_at">>(
    `/lichess/sync/${encodeURIComponent(username.trim() || "NagunV")}?max_games=15`,
  );
  const payload: LichessSyncPayload = {
    ...res,
    synced_at: new Date().toISOString(),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SYNC_KEY, JSON.stringify(payload));
      window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: payload }));
    } catch {
      // ignore quota errors
    }
  }
  return payload;
}

export function loadOtbConfig(): OtbRatingConfig {
  if (typeof window === "undefined") {
    return { federation: "CFC", rating: 1485, targetRating: 1650 };
  }
  try {
    const raw = window.localStorage.getItem(OTB_KEY);
    if (!raw) return { federation: "CFC", rating: 1485, targetRating: 1650 };
    return JSON.parse(raw) as OtbRatingConfig;
  } catch {
    return { federation: "CFC", rating: 1485, targetRating: 1650 };
  }
}

export function saveOtbConfig(cfg: OtbRatingConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OTB_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadSolvedMistakeIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(SOLVED_MISTAKES_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr as string[]) : new Set();
  } catch {
    return new Set();
  }
}

export function markMistakeSolved(id: string): Set<string> {
  const solved = loadSolvedMistakeIds();
  solved.add(id);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        SOLVED_MISTAKES_KEY,
        JSON.stringify(Array.from(solved)),
      );
      window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
    } catch {
      // ignore
    }
  }
  return solved;
}

export function resetSolvedMistakes(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SOLVED_MISTAKES_KEY);
  window.dispatchEvent(new CustomEvent(MISTAKES_EVENT));
}

export function getMistakeQueue(): MistakePuzzleItem[] {
  const solved = loadSolvedMistakeIds();
  return NAGUNV_MISTAKE_SEEDS.map((m) => ({
    ...m,
    solved: solved.has(m.id),
  }));
}

export function loadOpeningMastery(): OpeningMasteryNode[] {
  if (typeof window === "undefined") return DEFAULT_OPENING_TREE;
  try {
    const raw = window.localStorage.getItem(OPENING_MASTERY_KEY);
    if (!raw) return DEFAULT_OPENING_TREE;
    const overrides = JSON.parse(raw) as Record<string, number>;
    const twoKnightsPct = overrides["op-twoknights-g2"] ?? 68;
    return DEFAULT_OPENING_TREE.map((node) => {
      const pct = overrides[node.id] ?? node.masteryPct;
      if (node.id === "op-evans-gate3") {
        const unlocked = twoKnightsPct >= 85;
        return {
          ...node,
          masteryPct: pct,
          locked: !unlocked,
          gateTitle: unlocked
            ? "Gate 3 · Unlocked Master Line"
            : "Gate 3 · Locked (Requires 85% on Two Knights)",
        };
      }
      return { ...node, masteryPct: pct };
    });
  } catch {
    return DEFAULT_OPENING_TREE;
  }
}

export function bumpOpeningMastery(nodeId: string, accuracyPct: number): OpeningMasteryNode[] {
  if (typeof window === "undefined") return DEFAULT_OPENING_TREE;
  try {
    const raw = window.localStorage.getItem(OPENING_MASTERY_KEY);
    const overrides = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    const base =
      DEFAULT_OPENING_TREE.find((n) => n.id === nodeId)?.masteryPct ?? 60;
    const prev = overrides[nodeId] ?? base;
    overrides[nodeId] = Math.min(100, Math.max(prev, accuracyPct));
    window.localStorage.setItem(OPENING_MASTERY_KEY, JSON.stringify(overrides));
  } catch {
    // ignore
  }
  return loadOpeningMastery();
}

export interface StudioHandoffPayload {
  pgn: string;
  title?: string;
  orientation?: "white" | "black";
}

export function setStudioHandoff(payload: StudioHandoffPayload): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STUDIO_HANDOFF_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

export function consumeStudioHandoff(): StudioHandoffPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STUDIO_HANDOFF_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(STUDIO_HANDOFF_KEY);
    return JSON.parse(raw) as StudioHandoffPayload;
  } catch {
    return null;
  }
}
