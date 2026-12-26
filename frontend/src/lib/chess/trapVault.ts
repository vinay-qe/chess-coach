import { Chess, DEFAULT_POSITION } from "chess.js";
import {
  MS_PER_DAY,
  computeSm2Review,
  isNodeDue,
  normalizeSm2State,
  type Sm2State,
} from "../training/sm2.ts";
import type { MistakePuzzleItem, OpeningMasteryNode } from "@/lib/training/hub";

export const PERSONAL_TRAP_VAULT_KEY = "vyuham_personal_trap_vault_v1";
export const TRAP_VAULT_EVENT = "vyuham-trap-vault-updated";
export const MAX_OPENING_TRAP_MOVE_NUMBER = 12;
export const MIN_TRAP_CP_LOSS = 100;
export const WEEKLY_TRAP_CADENCE_DAYS = 7;
export const ANTI_TRAP_SCAN_SECONDS = 10;

export type TrapArchetype =
  | "early_queen_attack"
  | "poisoned_pawn"
  | "pin_defender_removal"
  | "central_f2_f7_fork";

export interface TrapArchetypeMeta {
  id: TrapArchetype;
  label: string;
  shortLabel: string;
  badgeClass: string;
  checklistPrompt: string;
  dangerHint: string;
}

export const TRAP_ARCHETYPE_META: Record<TrapArchetype, TrapArchetypeMeta> = {
  early_queen_attack: {
    id: "early_queen_attack",
    label: "Early Queen Attack",
    shortLabel: "Early Q",
    badgeClass:
      "border-rose-500/40 bg-rose-500/15 text-rose-200",
    checklistPrompt: "Check direct queen threats on f2/f7, e5/e4, or h5/h4.",
    dangerHint: "An active queen eyes weak king-adjacent squares or loose center pawns.",
  },
  poisoned_pawn: {
    id: "poisoned_pawn",
    label: "Poisoned Pawn",
    shortLabel: "Poisoned",
    badgeClass:
      "border-amber-500/40 bg-amber-500/15 text-amber-200",
    checklistPrompt: "Verify if a 'free' pawn leaves your piece trapped or opens a lethal file.",
    dangerHint: "Grabbing material before castling concedes decisive tempo or a trapping tactic.",
  },
  pin_defender_removal: {
    id: "pin_defender_removal",
    label: "Pin / Defender Removal",
    shortLabel: "Pin/Def",
    badgeClass:
      "border-violet-500/40 bg-violet-500/15 text-violet-200",
    checklistPrompt: "Scan pinned knights and overworked defenders before capturing.",
    dangerHint: "Moving or trading the defender releases a pin or exposes the back piece.",
  },
  central_f2_f7_fork: {
    id: "central_f2_f7_fork",
    label: "Central f2/f7 Fork",
    shortLabel: "f2/f7 Fork",
    badgeClass:
      "border-sky-500/40 bg-sky-500/15 text-sky-200",
    checklistPrompt: "Inspect f2/f7 vulnerability to knight/bishop double attacks and checks.",
    dangerHint: "Only the king guards f2/f7 early — watch for fork squares and tempo checks.",
  },
};

export interface AntiTrapChecklistItem {
  id: TrapArchetype;
  label: string;
  prompt: string;
}

export const ANTI_TRAP_CHECKLIST: AntiTrapChecklistItem[] = [
  {
    id: "early_queen_attack",
    label: "Early Queen Scan",
    prompt: "Is an opponent queen targeting f2/f7, a loose pawn, or my uncastled king?",
  },
  {
    id: "poisoned_pawn",
    label: "Poisoned Pawn Check",
    prompt: "If I grab a pawn, does it trap a piece or surrender castling tempo?",
  },
  {
    id: "pin_defender_removal",
    label: "Pin & Defender Check",
    prompt: "Are any pieces pinned, overloaded, or losing their sole defender?",
  },
  {
    id: "central_f2_f7_fork",
    label: "f2/f7 Fork Check",
    prompt: "Can a knight, bishop, or check hit f2/f7 or fork king and rook/queen?",
  },
];

export interface PersonalTrapRecord {
  trapKey: string;
  archetype: TrapArchetype;
  fen: string;
  eco: string;
  openingName: string;
  moveNumber: number;
  sideToMove: "white" | "black";
  playedSan: string;
  playedUci: string;
  dangerSignalMissed: string;
  safeCanonicalResponse: string;
  safeResponseUci: string;
  safeResponseSource: "repertoire" | "top_lines" | "blueprint";
  cpLoss: number | null;
  frequency: number;
  sourceGame: string;
  isStarterBlueprint: boolean;
  sm2: Sm2State;
  isDue: boolean;
  pgnForStudio: string;
}

export interface PersonalTrapVaultStore {
  version: 1;
  traps: Record<string, { sm2: Sm2State; frequencyOverride?: number }>;
  weeklyDrillCompletedAt: string | null;
  weeklyDrillTrapKey: string | null;
}

export interface WeeklyTrapSelection {
  trap: PersonalTrapRecord | null;
  completedThisWeek: boolean;
  nextEligibleAt: string | null;
  daysUntilNext: number;
}

export interface ModelGameRecord {
  id: string;
  title: string;
  eco: string;
  ecoPrefixes: string[];
  structure: string;
  players: string;
  year: number;
  orientation: "white" | "black";
  planSummary: string;
  keyMoments: string[];
  pgn: string;
}

export const MODEL_GAMES: ModelGameRecord[] = [
  {
    id: "model-carlsbad-qgd",
    title: "Minority Attack in the Carlsbad",
    eco: "D35",
    ecoPrefixes: ["D0", "D1", "D2", "D3", "D4", "D5", "D6"],
    structure: "Carlsbad Structure",
    players: "Classical Master Study",
    year: 1951,
    orientation: "white",
    planSummary:
      "Prepare b4–b5 to create a backward c6 pawn or isolated d5 weakness, while keeping e4 blocked against Black's kingside counterplay.",
    keyMoments: [
      "4. cxd5 exd5 defines the asymmetrical Carlsbad center",
      "11. Rab1 & 12. a3 mobilize the queenside minority attack",
      "16. b4 axb4 17. axb4 opens the a-file and fixes c6",
    ],
    pgn: "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. cxd5 exd5 5. Bg5 Be7 6. e3 c6 7. Bd3 Nbd7 8. Qc2 O-O 9. Nf3 Re8 10. O-O Nf8 11. Rab1 a5 12. a3 Ne4 13. Bxe7 Qxe7 14. Bxe4 dxe4 15. Nd2 f5 16. b4 axb4 17. axb4",
  },
  {
    id: "model-iqp-caro-panov",
    title: "Central Outpost vs. Isolated Queen Pawn",
    eco: "B13",
    ecoPrefixes: ["B1", "C0", "C1", "D3"],
    structure: "IQP (Isolated Queen Pawn)",
    players: "Strategic Endgame Model",
    year: 1966,
    orientation: "black",
    planSummary:
      "Blockade the isolated d4-pawn with a piece on d5, trade minor pieces to dilute attacking chances, and pressure the static central weakness.",
    keyMoments: [
      "4. c4 introduces tension targeting the d5 center",
      "7... Nxd5 establishes the textbook blockade outpost",
      "12... Bxd4 13. Nxd4 Nxd4 simplifies into an active structure",
    ],
    pgn: "1. e4 c6 2. d4 d5 3. exd5 cxd5 4. c4 Nf6 5. Nc3 e6 6. Nf3 Bb4 7. cxd5 Nxd5 8. Bd2 Nc6 9. Bd3 O-O 10. O-O Be7 11. Re1 Bf6 12. Ne4 Bxd4 13. Nxd4 Nxd4",
  },
  {
    id: "model-sicilian-open",
    title: "Opposite Castling & c-File Counterplay",
    eco: "B20",
    ecoPrefixes: ["B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"],
    structure: "Sicilian Open Center",
    players: "Dynamic Counterattack Model",
    year: 1993,
    orientation: "black",
    planSummary:
      "Balance White's kingside pawn storm by accelerating ...b5–b4, ...Nc5 pressure, and timing central breaks to exploit the uncastled White king.",
    keyMoments: [
      "7... b5 launches rapid queenside expansion",
      "11... b4 challenges the c3 defender and opens lines",
      "13... Nc5 & 14... Nxa4 disrupt White's attacking geometry",
    ],
    pgn: "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e6 7. f3 b5 8. Qd2 Nbd7 9. g4 h6 10. O-O-O Bb7 11. h4 b4 12. Na4 Qa5 13. b3 Nc5 14. a3 Nxa4",
  },
  {
    id: "model-italian-open",
    title: "Prophylactic Center & Maneuvering in the Italian",
    eco: "C50",
    ecoPrefixes: ["C4", "C5", "C6", "C7", "C8", "C9"],
    structure: "Italian / Giuoco Piano",
    players: "Positional Maneuver Model",
    year: 2018,
    orientation: "white",
    planSummary:
      "Maintain flexible central pawns with c3 and d3 while rerouting the queenside knight via d2–f1–g3 to prepare either d4 or f5 pressure.",
    keyMoments: [
      "4. c3 & 5. d3 establish a solid central scaffold",
      "8. Nbd2 & 10. Nf1 begin the classic kingside knight reroute",
      "13. Be3 Bxe3 14. Rxe3 secures central control and e-file activity",
    ],
    pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O a6 7. Re1 Ba7 8. Nbd2 O-O 9. h3 h6 10. Nf1 Be6 11. Bb3 Qd7 12. Ng3 Rfe8 13. Be3 Bxe3 14. Rxe3",
  },
  {
    id: "model-french-chain",
    title: "Attacking the d4 Base of the French Chain",
    eco: "C02",
    ecoPrefixes: ["C0", "C1"],
    structure: "French Pawn Chain",
    players: "Pawn-Chain Strategy Model",
    year: 1974,
    orientation: "black",
    planSummary:
      "Pile up on the d4 base with ...c5, ...Nc6, and ...Qb6; once the center locks, maneuver knights toward c4/a4 while preparing ...f6.",
    keyMoments: [
      "3... c5 strikes immediately at the base of the e5–d4 chain",
      "5... Qb6 adds diagonal pressure against d4 and b2",
      "6... c4 fixes the queenside and opens the c8–h3 / knight routes",
    ],
    pgn: "1. e4 e6 2. d4 d5 3. e5 c5 4. c3 Nc6 5. Nf3 Qb6 6. a3 c4 7. Nbd2 Na5 8. Be2 Bd7 9. O-O Ne7 10. Rb1 Qc7 11. Re1 Nc8 12. Nf1 Nb6",
  },
  {
    id: "model-kid-kingside",
    title: "Opposite-Wing Races in the King's Indian",
    eco: "E61",
    ecoPrefixes: ["E6", "E7", "E8", "E9", "A4", "A5", "A6", "A7"],
    structure: "King's Indian / Locked Center",
    players: "Dynamic Imbalance Model",
    year: 1988,
    orientation: "black",
    planSummary:
      "When the center closes with d5, launch ...f5–f4 and ...g5 on the kingside before White's c5 queenside break crashes through.",
    keyMoments: [
      "6... e5 & 8. d5 lock the center and define each side's flank",
      "10... f5 & 11... f4 clamp White's dark squares and gain space",
      "12... g5 prepares the classic pawn storm while Rc1/c5 race",
    ],
    pgn: "1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O 6. Be2 e5 7. O-O Nc6 8. d5 Ne7 9. Ne1 Nd7 10. Be3 f5 11. f3 f4 12. Bf2 g5 13. Rc1 Ng6 14. c5 Nf6",
  },
];

export function normalizeFenKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(" ");
}

export function getFullmoveNumberFromFen(fen: string): number | null {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 6) return null;
  const n = Number.parseInt(parts[5], 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return n;
}

export function createEmptyTrapVaultStore(): PersonalTrapVaultStore {
  return {
    version: 1,
    traps: {},
    weeklyDrillCompletedAt: null,
    weeklyDrillTrapKey: null,
  };
}

export function loadPersonalTrapVault(): PersonalTrapVaultStore {
  if (typeof window === "undefined") return createEmptyTrapVaultStore();
  try {
    const raw = window.localStorage.getItem(PERSONAL_TRAP_VAULT_KEY);
    if (!raw) return createEmptyTrapVaultStore();
    const parsed = JSON.parse(raw) as Partial<PersonalTrapVaultStore>;
    if (!parsed || typeof parsed !== "object") {
      return createEmptyTrapVaultStore();
    }
    return {
      version: 1,
      traps:
        parsed.traps && typeof parsed.traps === "object" ? parsed.traps : {},
      weeklyDrillCompletedAt:
        typeof parsed.weeklyDrillCompletedAt === "string"
          ? parsed.weeklyDrillCompletedAt
          : null,
      weeklyDrillTrapKey:
        typeof parsed.weeklyDrillTrapKey === "string"
          ? parsed.weeklyDrillTrapKey
          : null,
    };
  } catch {
    return createEmptyTrapVaultStore();
  }
}

export function savePersonalTrapVault(store: PersonalTrapVaultStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PERSONAL_TRAP_VAULT_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent(TRAP_VAULT_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

function buildPgnFromMoves(moves: string[], result = "*"): string {
  const chess = new Chess(DEFAULT_POSITION);
  for (const m of moves) {
    chess.move(m);
  }
  const history = chess.history();
  const tokens: string[] = [];
  for (let i = 0; i < history.length; i += 2) {
    const num = Math.floor(i / 2) + 1;
    tokens.push(`${num}. ${history[i]}${history[i + 1] ? ` ${history[i + 1]}` : ""}`);
  }
  return `${tokens.join(" ")} ${result}`.trim();
}

function buildStudioPgnForFen(fen: string, playedSan: string, safeSan: string): string {
  return `[SetUp "1"]\n[FEN "${fen}"]\n[Result "*"]\n\n{Avoid ${playedSan} — prefer ${safeSan}} *`;
}

function resolveMoveDetails(
  fen: string,
  sanOrUci: string,
): { san: string; uci: string } | null {
  const trimmed = sanOrUci.trim();
  if (!trimmed) return null;
  try {
    const c = new Chess(fen);
    const direct = c.move(trimmed);
    if (direct) {
      return {
        san: direct.san,
        uci: `${direct.from}${direct.to}${direct.promotion ?? ""}`,
      };
    }
  } catch {
    // try UCI fallback
  }
  if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(trimmed)) {
    try {
      const c = new Chess(fen);
      const res = c.move({
        from: trimmed.slice(0, 2),
        to: trimmed.slice(2, 4),
        promotion: trimmed[4] as "q" | "r" | "b" | "n" | undefined,
      });
      if (res) {
        return {
          san: res.san,
          uci: `${res.from}${res.to}${res.promotion ?? ""}`,
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function classifyTrapArchetype(input: {
  fen: string;
  playedSan: string;
  playedUci: string;
  bestSan?: string;
  coachExplanation?: string;
  tacticalMotif?: string;
}): { archetype: TrapArchetype; dangerSignalMissed: string } {
  const { fen, playedSan, playedUci, coachExplanation = "", tacticalMotif = "" } = input;
  const hay = `${tacticalMotif} ${coachExplanation} ${playedSan}`.toLowerCase();

  let isCapture = playedSan.includes("x");
  let movedPiece = "";
  let toSquare = playedUci.slice(2, 4);
  let givesOpponentQueenThreat = false;
  let allowsF2F7Hit = false;
  let movedDefenderOfPin = false;
  let capturedPawn = false;

  try {
    const board = new Chess(fen);
    const oppColor = board.turn() === "w" ? "b" : "w";
    const moveInfo = resolveMoveDetails(fen, playedSan || playedUci);
    if (moveInfo) {
      toSquare = moveInfo.uci.slice(2, 4);
      const fromSq = moveInfo.uci.slice(0, 2);
      const pieceBefore = board.get(fromSq as Parameters<Chess["get"]>[0]);
      movedPiece = pieceBefore?.type ?? "";
      const targetBefore = board.get(toSquare as Parameters<Chess["get"]>[0]);
      if (targetBefore) {
        isCapture = true;
        capturedPawn = targetBefore.type === "p";
      }

      const after = new Chess(fen);
      after.move({
        from: fromSq,
        to: toSquare,
        promotion: moveInfo.uci[4] as "q" | "r" | "b" | "n" | undefined,
      });

      const weakSq = oppColor === "b" ? "f7" : "f2";
      const oppWeakSq = oppColor === "b" ? "f2" : "f7";
      const oppMoves = after.moves({ verbose: true });
      givesOpponentQueenThreat = oppMoves.some(
        (m) => m.piece === "q" && (m.to === oppWeakSq || m.san.includes("#") || m.san.includes("+")),
      );
      allowsF2F7Hit = oppMoves.some(
        (m) =>
          (m.to === oppWeakSq || m.to === weakSq) &&
          (m.piece === "n" || m.piece === "b") &&
          m.captured !== undefined,
      );
      if (
        (movedPiece === "n" || movedPiece === "b" || movedPiece === "p") &&
        oppMoves.some((m) => m.captured === "q" || m.san.includes("#"))
      ) {
        movedDefenderOfPin = true;
      }
    }

    // Check if an enemy queen is already placed aggressively on the board.
    const flat = board.board().flat();
    const enemyQueenEarly = flat.some(
      (sq) =>
        sq &&
        sq.type === "q" &&
        sq.color === oppColor &&
        ((oppColor === "w" && sq.square[1] >= "4") ||
          (oppColor === "b" && sq.square[1] <= "5")),
    );
    if (enemyQueenEarly && !givesOpponentQueenThreat) {
      givesOpponentQueenThreat =
        hay.includes("queen") || hay.includes("qh5") || hay.includes("qh4") || hay.includes("qa5");
    }
  } catch {
    // keep heuristic fallback below
  }

  if (
    givesOpponentQueenThreat ||
    hay.includes("early queen") ||
    hay.includes("qh5") ||
    hay.includes("qh4") ||
    hay.includes("scholar")
  ) {
    return {
      archetype: "early_queen_attack",
      dangerSignalMissed: "Missed an active enemy queen targeting unguarded king-side squares.",
    };
  }

  if (
    allowsF2F7Hit ||
    hay.includes("f7") ||
    hay.includes("f2") ||
    hay.includes("fried liver") ||
    hay.includes("fork")
  ) {
    return {
      archetype: "central_f2_f7_fork",
      dangerSignalMissed: "Left f2/f7 or a central fork square exposed to a forcing double attack.",
    };
  }

  if (
    movedDefenderOfPin ||
    hay.includes("pin") ||
    hay.includes("defend") ||
    hay.includes("overload") ||
    hay.includes("skewer") ||
    hay.includes("discovered")
  ) {
    return {
      archetype: "pin_defender_removal",
      dangerSignalMissed: "Removed or shifted a key defender while tactical pin pressure remained active.",
    };
  }

  if (isCapture && (capturedPawn || hay.includes("pawn") || hay.includes("poisoned") || hay.includes("tempo"))) {
    return {
      archetype: "poisoned_pawn",
      dangerSignalMissed: `Grabbed material (${playedSan}) at the cost of development, lines, or piece safety.`,
    };
  }

  if (movedPiece === "q" || toSquare === "h5" || toSquare === "h4") {
    return {
      archetype: "early_queen_attack",
      dangerSignalMissed: "Committed the queen early while central development and king safety lagged.",
    };
  }

  return {
    archetype: "pin_defender_removal",
    dangerSignalMissed: "Allowed a tactical refutation by neglecting a pinned or overloaded defender.",
  };
}

/**
 * Search the player's canonical repertoire (Gate 1–2 lines) for a safe book move
 * matching the trap FEN. Never relies on hardcoded FEN literals.
 */
export function findSafeCanonicalResponseFromRepertoire(
  fen: string,
  repertoireNodes: OpeningMasteryNode[],
): { san: string; uci: string } | null {
  const targetKey = normalizeFenKey(fen);
  for (const node of repertoireNodes) {
    const pgn = node.fullLinePgn ?? node.keyLinePgn;
    if (!pgn) continue;
    const parsed = new Chess(DEFAULT_POSITION);
    try {
      parsed.loadPgn(pgn);
    } catch {
      continue;
    }
    const history = parsed.history({ verbose: true });
    const replay = new Chess(DEFAULT_POSITION);
    for (const step of history.slice(0, MAX_OPENING_TRAP_MOVE_NUMBER * 2)) {
      if (normalizeFenKey(replay.fen()) === targetKey) {
        return {
          san: step.san,
          uci: `${step.from}${step.to}${step.promotion ?? ""}`,
        };
      }
      replay.move({ from: step.from, to: step.to, promotion: step.promotion });
    }
  }
  return null;
}

function buildTrapsSort(a: PersonalTrapRecord, b: PersonalTrapRecord): number {
  if (a.isStarterBlueprint !== b.isStarterBlueprint) {
    return a.isStarterBlueprint ? 1 : -1;
  }
  if (b.frequency !== a.frequency) return b.frequency - a.frequency;
  if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
  return (b.cpLoss ?? 0) - (a.cpLoss ?? 0);
}

/**
 * Auto-extract opening blunders occurring on moves 1–12 (cp_loss >= 100 or tactical refutation)
 * from the user's mistake queue into structured PersonalTrapRecords.
 */
export function extractPersonalTrapsFromMistakes(
  mistakes: MistakePuzzleItem[],
  repertoireNodes: OpeningMasteryNode[],
  existingStore: PersonalTrapVaultStore,
  nowMs: number = Date.now(),
): PersonalTrapRecord[] {
  const nowIso = new Date(nowMs).toISOString();
  const byKey = new Map<string, PersonalTrapRecord>();

  for (const m of mistakes) {
    if (!m.fen) continue;
    const moveNumber = getFullmoveNumberFromFen(m.fen);
    if (moveNumber === null || moveNumber < 1 || moveNumber > MAX_OPENING_TRAP_MOVE_NUMBER) {
      continue;
    }
    const qualifiesByEval =
      typeof m.cpLoss === "number" && Number.isFinite(m.cpLoss) && m.cpLoss >= MIN_TRAP_CP_LOSS;
    const qualifiesByFlag = Boolean(m.tacticalRefutation) || m.severity === "blunder";
    if (!qualifiesByEval && !qualifiesByFlag) continue;

    // Validate FEN is legal before storing.
    try {
      new Chess(m.fen);
    } catch {
      continue;
    }

    const playedDetails = resolveMoveDetails(m.fen, m.playedSan || m.playedUci);
    const playedSan = playedDetails?.san ?? m.playedSan;
    const playedUci = playedDetails?.uci ?? m.playedUci;

    const classification = classifyTrapArchetype({
      fen: m.fen,
      playedSan,
      playedUci,
      bestSan: m.bestSan,
      coachExplanation: m.coachExplanation,
      tacticalMotif: m.tacticalMotif,
    });

    const normFen = normalizeFenKey(m.fen);
    const trapKey = `${normFen}::${classification.archetype}`;
    const existing = byKey.get(trapKey);
    if (existing) {
      existing.frequency += 1;
      if ((m.cpLoss ?? 0) > (existing.cpLoss ?? 0)) {
        existing.cpLoss = m.cpLoss ?? existing.cpLoss;
      }
      continue;
    }

    const repMatch = findSafeCanonicalResponseFromRepertoire(m.fen, repertoireNodes);
    const fallbackMove =
      resolveMoveDetails(m.fen, m.bestSan) ??
      (m.acceptedUci?.[0] ? resolveMoveDetails(m.fen, m.acceptedUci[0]) : null);

    const safeCanonicalResponse = repMatch?.san ?? fallbackMove?.san ?? m.bestSan;
    const safeResponseUci = repMatch?.uci ?? fallbackMove?.uci ?? m.acceptedUci?.[0] ?? "";
    const safeResponseSource: PersonalTrapRecord["safeResponseSource"] = repMatch
      ? "repertoire"
      : "top_lines";

    const persisted = existingStore.traps[trapKey];
    const sm2 = normalizeSm2State(persisted?.sm2, nowIso);
    const baseFrequency = persisted?.frequencyOverride ?? 1;

    byKey.set(trapKey, {
      trapKey,
      archetype: classification.archetype,
      fen: m.fen,
      eco: (m.eco || "GEN").toUpperCase(),
      openingName: m.opening || "Opening Position",
      moveNumber,
      sideToMove: m.sideToMove,
      playedSan,
      playedUci,
      dangerSignalMissed: classification.dangerSignalMissed,
      safeCanonicalResponse,
      safeResponseUci,
      safeResponseSource,
      cpLoss: typeof m.cpLoss === "number" ? Math.round(m.cpLoss) : null,
      frequency: baseFrequency,
      sourceGame: m.sourceGame || "Opening Game",
      isStarterBlueprint: false,
      sm2,
      isDue: isNodeDue(sm2, nowMs),
      pgnForStudio: buildStudioPgnForFen(m.fen, playedSan, safeCanonicalResponse),
    });
  }

  return [...byKey.values()].sort(buildTrapsSort);
}

interface StarterTrapSpec {
  id: string;
  archetype: TrapArchetype;
  eco: string;
  openingName: string;
  moves: string[];
  blunderSan: string;
  safeSan: string;
  dangerSignalMissed: string;
}

const STARTER_TRAP_SPECS: StarterTrapSpec[] = [
  {
    id: "starter-early-queen-c20",
    archetype: "early_queen_attack",
    eco: "C20",
    openingName: "Wayward Queen Attack",
    moves: ["e4", "e5", "Qh5", "Nc6", "Bc4"],
    blunderSan: "Nf6",
    safeSan: "g6",
    dangerSignalMissed: "The queen and bishop team up on f7 — developing blindly allows Qxf7#.",
  },
  {
    id: "starter-poisoned-pawn-c54",
    archetype: "poisoned_pawn",
    eco: "C54",
    openingName: "Blackburne Shilling Trap",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nd4"],
    blunderSan: "Nxe5",
    safeSan: "Nxd4",
    dangerSignalMissed: "The e5 pawn is poisoned — grabbing it opens the g5 queen raid toward g2 and f2.",
  },
  {
    id: "starter-pin-defender-d31",
    archetype: "pin_defender_removal",
    eco: "D31",
    openingName: "QGD Elephant Trap",
    moves: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Nbd7", "cxd5", "exd5"],
    blunderSan: "Nxd5",
    safeSan: "e3",
    dangerSignalMissed: "The pinned f6 knight hides a counter-tactic: Nxd5 loses a piece to Bb4+.",
  },
  {
    id: "starter-f7-fork-c57",
    archetype: "central_f2_f7_fork",
    eco: "C57",
    openingName: "Two Knights Defense: f7 Fork",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5"],
    blunderSan: "Nxe4",
    safeSan: "d5",
    dangerSignalMissed: "Ignoring the f7 pressure allows Bxf7+ or Nxf7 forking queen and rook.",
  },
];

/**
 * Build canonical starter blueprint traps strictly via chess.js move replay
 * (zero hardcoded FEN literals). Prioritizes archetypes matching the player's
 * configured ECO families.
 */
export function buildStarterOpeningTraps(
  repertoireNodes: OpeningMasteryNode[],
  existingStore: PersonalTrapVaultStore,
  nowMs: number = Date.now(),
  limit: number = 3,
): PersonalTrapRecord[] {
  const nowIso = new Date(nowMs).toISOString();
  const ecoPrefixes = new Set(
    repertoireNodes.map((n) => (n.eco || "").toUpperCase().slice(0, 2)).filter(Boolean),
  );

  const scored = STARTER_TRAP_SPECS.map((spec, idx) => {
    const matchesEco = ecoPrefixes.has(spec.eco.slice(0, 2));
    return { spec, score: matchesEco ? 100 - idx : 10 - idx };
  }).sort((a, b) => b.score - a.score);

  const results: PersonalTrapRecord[] = [];
  for (const { spec } of scored.slice(0, Math.max(1, limit))) {
    const replay = new Chess(DEFAULT_POSITION);
    for (const mv of spec.moves) {
      replay.move(mv);
    }
    const fen = replay.fen();
    const played = resolveMoveDetails(fen, spec.blunderSan);
    const safe = resolveMoveDetails(fen, spec.safeSan);
    if (!played || !safe) continue;

    const trapKey = `blueprint::${spec.id}`;
    const persisted = existingStore.traps[trapKey];
    const sm2 = normalizeSm2State(persisted?.sm2, nowIso);
    const moveNumber = getFullmoveNumberFromFen(fen) ?? Math.ceil((spec.moves.length + 1) / 2);

    results.push({
      trapKey,
      archetype: spec.archetype,
      fen,
      eco: spec.eco,
      openingName: spec.openingName,
      moveNumber,
      sideToMove: replay.turn() === "w" ? "white" : "black",
      playedSan: played.san,
      playedUci: played.uci,
      dangerSignalMissed: spec.dangerSignalMissed,
      safeCanonicalResponse: safe.san,
      safeResponseUci: safe.uci,
      safeResponseSource: "blueprint",
      cpLoss: null,
      frequency: 1,
      sourceGame: "Starter Blueprint",
      isStarterBlueprint: true,
      sm2,
      isDue: isNodeDue(sm2, nowMs),
      pgnForStudio: buildPgnFromMoves([...spec.moves, spec.safeSan]),
    });
  }

  return results;
}

/**
 * Enforces max 1 high-frequency personal trap drill per 7-day window.
 */
export function selectWeeklyTrapDrill(
  traps: PersonalTrapRecord[],
  store: PersonalTrapVaultStore,
  nowMs: number = Date.now(),
): WeeklyTrapSelection {
  if (traps.length === 0) {
    return {
      trap: null,
      completedThisWeek: false,
      nextEligibleAt: null,
      daysUntilNext: 0,
    };
  }

  const completedMs = store.weeklyDrillCompletedAt
    ? Date.parse(store.weeklyDrillCompletedAt)
    : Number.NaN;
  const windowMs = WEEKLY_TRAP_CADENCE_DAYS * MS_PER_DAY;
  if (Number.isFinite(completedMs) && nowMs - completedMs < windowMs) {
    const nextMs = completedMs + windowMs;
    const daysUntilNext = Math.max(1, Math.ceil((nextMs - nowMs) / MS_PER_DAY));
    return {
      trap:
        traps.find((t) => t.trapKey === store.weeklyDrillTrapKey) ??
        traps[0] ??
        null,
      completedThisWeek: true,
      nextEligibleAt: new Date(nextMs).toISOString(),
      daysUntilNext,
    };
  }

  const sorted = [...traps].sort(buildTrapsSort);
  const nextTrap = sorted.find((t) => t.isDue) ?? sorted[0] ?? null;
  return {
    trap: nextTrap,
    completedThisWeek: false,
    nextEligibleAt: null,
    daysUntilNext: 0,
  };
}

/**
 * Applies SM-2 review scheduling for a trap drill with a minimum 7-day interval
 * on pass so traps respect the calm 1/week habit cadence.
 */
export function recordTrapSm2Drill(
  store: PersonalTrapVaultStore,
  trap: PersonalTrapRecord,
  accuracyPct: number,
  nowMs: number = Date.now(),
): { nextStore: PersonalTrapVaultStore; nextSm2: Sm2State; passed: boolean } {
  const outcome = computeSm2Review(trap.sm2, accuracyPct, { nowMs });
  const passed = outcome.passed;
  const intervalDays = passed
    ? Math.max(WEEKLY_TRAP_CADENCE_DAYS, outcome.next.intervalDays)
    : outcome.next.intervalDays;
  const nextSm2: Sm2State = {
    ...outcome.next,
    intervalDays,
    dueAt: new Date(nowMs + intervalDays * MS_PER_DAY).toISOString(),
  };

  const nowIso = new Date(nowMs).toISOString();
  const nextStore: PersonalTrapVaultStore = {
    version: 1,
    traps: {
      ...store.traps,
      [trap.trapKey]: {
        sm2: nextSm2,
        frequencyOverride: trap.frequency,
      },
    },
    weeklyDrillCompletedAt: passed ? nowIso : store.weeklyDrillCompletedAt,
    weeklyDrillTrapKey: passed ? trap.trapKey : store.weeklyDrillTrapKey,
  };

  return { nextStore, nextSm2, passed };
}

/**
 * Match 2–3 annotated model games to the player's 2–4 configured openings and
 * pawn structures, falling back cleanly to balanced foundational structures.
 */
export function getStructureLinkedModelGames(
  repertoireNodes: OpeningMasteryNode[],
  limit: number = 3,
): ModelGameRecord[] {
  const maxItems = Math.max(1, Math.min(MODEL_GAMES.length, limit));
  const activeNodes = repertoireNodes.filter(
    (n) => n.canonicalSource !== "warmup",
  );
  const ecos = (activeNodes.length > 0 ? activeNodes : repertoireNodes)
    .map((n) => (n.eco || "").toUpperCase())
    .filter(Boolean);
  const nameHay = (activeNodes.length > 0 ? activeNodes : repertoireNodes)
    .map((n) => `${n.name} ${n.eco}`.toLowerCase())
    .join(" ");

  const scored = MODEL_GAMES.map((game, idx) => {
    let score = 0;
    for (const eco of ecos) {
      if (eco === game.eco) score += 6;
      else if (game.ecoPrefixes.some((prefix) => eco.startsWith(prefix))) {
        score += 4;
      } else if (eco[0] === game.eco[0]) {
        score += 1;
      }
    }
    if (nameHay.includes("sicilian") && game.id === "model-sicilian-open") score += 5;
    if (nameHay.includes("caro") && game.id === "model-iqp-caro-panov") score += 5;
    if (nameHay.includes("italian") && game.id === "model-italian-open") score += 5;
    if (nameHay.includes("scotch") && game.id === "model-italian-open") score += 4;
    if (nameHay.includes("french") && game.id === "model-french-chain") score += 5;
    if (
      (nameHay.includes("queen's gambit") || nameHay.includes("qgd")) &&
      game.id === "model-carlsbad-qgd"
    ) {
      score += 5;
    }
    if (nameHay.includes("indian") && game.id === "model-kid-kingside") score += 5;
    return { game, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, maxItems).map((item) => item.game);
}
