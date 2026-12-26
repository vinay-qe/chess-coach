import { Chess, DEFAULT_POSITION } from "chess.js";

export type MiddlegameStructureId =
  | "sicilian"
  | "italian"
  | "qgd"
  | "french"
  | "caro_kann";

export interface PawnBreakNote {
  breakMove: string;
  side: "white" | "black" | "both";
  purpose: string;
}

export interface OutpostSquareNote {
  square: string;
  piece: string;
  note: string;
}

export interface StrategicDrillOption {
  id: string;
  label: string;
}

export interface StrategicDrillQuestion {
  id: string;
  title: string;
  moves: string[];
  fen: string;
  sideToMove: "white" | "black";
  prompt: string;
  options: StrategicDrillOption[];
  correctOptionId: string;
  rationale: string;
}

export interface MiddlegamePlanCardData {
  id: MiddlegameStructureId;
  structureName: string;
  ecoSummary: string;
  pawnBreaks: PawnBreakNote[];
  outposts: OutpostSquareNote[];
  maneuvers: string[];
  topLinesGuidance: string;
  drills: StrategicDrillQuestion[];
}

function fenFromMoves(moves: string[]): { fen: string; sideToMove: "white" | "black" } {
  const chess = new Chess(DEFAULT_POSITION);
  for (const m of moves) {
    const res = chess.move(m);
    if (!res) {
      throw new Error(`Invalid middlegame drill move: ${m}`);
    }
  }
  return {
    fen: chess.fen(),
    sideToMove: chess.turn() === "w" ? "white" : "black",
  };
}

function buildDrill(spec: Omit<StrategicDrillQuestion, "fen" | "sideToMove">): StrategicDrillQuestion {
  const { fen, sideToMove } = fenFromMoves(spec.moves);
  return { ...spec, fen, sideToMove };
}

export const MIDDLEGAME_PLANS: Record<MiddlegameStructureId, MiddlegamePlanCardData> = {
  sicilian: {
    id: "sicilian",
    structureName: "Sicilian Open Center",
    ecoSummary: "B20–B99",
    pawnBreaks: [
      { breakMove: "...d5", side: "black", purpose: "Neutralize White's central space and open lines toward the king." },
      { breakMove: "e5 / f4–f5", side: "white", purpose: "Open diagonals against Black's castled king or disrupt ...Nf6." },
      { breakMove: "...b5–b4", side: "black", purpose: "Drive away the c3 knight to weaken e4 and launch queenside play." },
    ],
    outposts: [
      { square: "d5", piece: "White N / B", note: "Classic hole created by ...e6 / ...d6 setups; anchors central pressure." },
      { square: "c4", piece: "Black N", note: "Pressures b2, e3, and supports ...a5–a4 counterplay along the c-file." },
      { square: "d4", piece: "White N", note: "Active central hub coordinating kingside pawn storms with piece swaps." },
    ],
    maneuvers: [
      "Black: ...Rc8, ...Nc5/Na5 → c4, and timing ...d5 once developed.",
      "White: Be3–Qd2–O-O-O battery paired with g4–h4 or Nd5 sacrifices.",
      "Avoid premature trades of the active fianchettoed/c4 piece unless winning structure.",
    ],
    topLinesGuidance:
      "Compare Top Lines between opposite-wing races and central breaks — tempo beats passive pawn grabs.",
    drills: [
      buildDrill({
        id: "sicilian-d1",
        title: "English Attack Race",
        moves: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6", "Be3", "e6", "f3", "b5", "Qd2", "Nbd7"],
        prompt: "What is White's primary strategic plan after 8... Nbd7?",
        options: [
          { id: "a", label: "Castle kingside and trade queens immediately" },
          { id: "b", label: "Launch g4–h4 storm with O-O-O while monitoring ...b4" },
          { id: "c", label: "Advance a3–b3 to shut down the c-file passively" },
        ],
        correctOptionId: "b",
        rationale: "With Black's queenside already expanding via ...b5, g4 and O-O-O start the fastest attack against the center/kingside.",
      }),
      buildDrill({
        id: "sicilian-d2",
        title: "Sveshnikov d5 Outpost",
        moves: ["e4", "c5", "Nf3", "Nc6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "e5", "Ndb5", "d6", "Bg5", "a6", "Na3", "b5"],
        prompt: "Black left the d5 square backward. How should White fight for it?",
        options: [
          { id: "a", label: "Bxf6 & Nd5 to plant a permanent knight on the d5 outpost" },
          { id: "b", label: "Capture 9. Bxb5 immediately regardless of tempo" },
          { id: "c", label: "Push h4–h5 to attack before contesting d5" },
        ],
        correctOptionId: "a",
        rationale: "Eliminating the f6 knight lets White occupy d5 permanently and keep the a3 knight ready to reroute via c2–e3.",
      }),
      buildDrill({
        id: "sicilian-d3",
        title: "Dragon / Yugoslav Plan",
        moves: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "g6", "Be3", "Bg7", "f3", "O-O", "Qd2", "Nc6"],
        prompt: "Against Black's fianchetto on g7, which piece exchange is strategically critical for White?",
        options: [
          { id: "a", label: "Trade off Black's dark-squared g7 bishop via Bh6" },
          { id: "b", label: "Swap the e4 pawn for a6 to open the b-file" },
          { id: "c", label: "Trade both pairs of knights on c3/d4 right away" },
        ],
        correctOptionId: "a",
        rationale: "Exchanging the g7 bishop removes Black's key defender on the dark squares and powers up the h-file mating net.",
      }),
    ],
  },
  italian: {
    id: "italian",
    structureName: "Italian / Giuoco Piano",
    ecoSummary: "C40–C59",
    pawnBreaks: [
      { breakMove: "d4", side: "white", purpose: "Strike the e5 center once Re1 and Nbd2–f1 complete support." },
      { breakMove: "b4 / a4", side: "white", purpose: "Gain queenside space and challenge the ...Ba7 bishop retreat." },
      { breakMove: "...d5", side: "black", purpose: "Free Black's pieces and equalize central tension on the e-file." },
    ],
    outposts: [
      { square: "f5", piece: "White N", note: "Prime target of the classic Nbd2–f1–g3–f5 knight tour." },
      { square: "f4", piece: "Black N", note: "Mirror outpost when Black routes ...Nd7–f8–g6–f4." },
      { square: "e4", piece: "White B/N", note: "Central relay square tying defense and attack together." },
    ],
    maneuvers: [
      "White: Nbd2–f1–g3–f5 (or ...Nh4/Ng3) while preserving the c4/b3 bishop.",
      "Black: ...a6–Ba7 tuck, ...h6 luft, and ...Be6 challenging the light-squared bishop.",
      "Hold central tension until Top Lines confirm a concrete d4 or ...d5 break pays off.",
    ],
    topLinesGuidance:
      "Evaluate knight reroutes (f1→g3 vs. e3) via Top Lines before breaking with d4 or ...d5.",
    drills: [
      buildDrill({
        id: "italian-d1",
        title: "Giuoco Pianissimo Knight Tour",
        moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6", "O-O", "a6", "Re1", "Ba7", "Nbd2", "O-O"],
        prompt: "What is the textbook maneuver for White's d2 knight?",
        options: [
          { id: "a", label: "Reroute Nf1–g3 eyeing the f5 outpost and e5 pressure" },
          { id: "b", label: "Jump Nb3 to trade immediately for the a7 bishop" },
          { id: "c", label: "Push f4 immediately while uncastled in the center" },
        ],
        correctOptionId: "a",
        rationale: "Nbd2–f1–g3 follows the Ruy Lopez/Italian blueprint, boosting kingside pressure and keeping d4 flexible.",
      }),
      buildDrill({
        id: "italian-d2",
        title: "Neutralizing the Italian Bishop",
        moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "a6", "O-O", "d6", "Bb3", "Ba7", "h3", "O-O", "Re1"],
        prompt: "As Black, what prophylactic step keeps your g8/f8 structure safe before maneuvering?",
        options: [
          { id: "a", label: "...g5 immediately to drive away any White knight" },
          { id: "b", label: "...h6 and ...Re8 / ...Be6 to guard g5 and challenge b3" },
          { id: "c", label: "...Bxh3 blindly without central development" },
        ],
        correctOptionId: "b",
        rationale: "...h6 prevents Bg5 pins while preparing ...Be6 to contest White's strong light-squared bishop.",
      }),
      buildDrill({
        id: "italian-d3",
        title: "Timing the Central Break",
        moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "d3", "Bc5", "c3", "d6", "O-O", "O-O", "Nbd2", "a6", "h3", "Ba7", "Re1", "h6", "Nf1"],
        prompt: "After White plays 10. Nf1, how should Black contest White's impending Ng3–f5/d4 plan?",
        options: [
          { id: "a", label: "...Re8 / ...Be6 or ...Na5 fighting the b3 bishop and center" },
          { id: "b", label: "...Kh8 followed by passive rook shuffling" },
          { id: "c", label: "...d5 dropping the e5 pawn without compensation" },
        ],
        correctOptionId: "a",
        rationale: "...Be6 or ...Na5 directly fights for key light squares and prevents White from achieving an ideal d4 setup unchallenged.",
      }),
    ],
  },
  qgd: {
    id: "qgd",
    structureName: "QGD / Carlsbad Structure",
    ecoSummary: "D00–D69",
    pawnBreaks: [
      { breakMove: "b4–b5", side: "white", purpose: "Execute the minority attack to fix a backward c6 pawn or isolated d5." },
      { breakMove: "e4", side: "white", purpose: "Build a broad central duo after f3/Nge2 or bishop preparation." },
      { breakMove: "...c5 / ...e5", side: "black", purpose: "Free the light-squared bishop and equalize central space." },
    ],
    outposts: [
      { square: "e4", piece: "Black N", note: "Key blockade/active square in Exchange QGD to blunt kingside attacks." },
      { square: "c5", piece: "White N", note: "Lands behind the backward c6 pawn once b4–b5 opens the c-file." },
      { square: "d5", piece: "Black/White piece", note: "Central pivot — whoever controls d5 dictates minor-piece trades." },
    ],
    maneuvers: [
      "White: Rab1–a3–b4–b5 (minority attack) while keeping e3–f3 flexible.",
      "Black: ...Nf8–e6/g6 or ...Ne4–f5/d6 counterplay against White's king.",
      "Check Top Lines before opening the c-file — piece activity justifies pawn compromises.",
    ],
    topLinesGuidance:
      "Use Top Lines to decide between the queenside minority attack (b4–b5) and central e3–e4 expansion.",
    drills: [
      buildDrill({
        id: "qgd-d1",
        title: "Carlsbad Minority Attack",
        moves: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "cxd5", "exd5", "Bg5", "Be7", "e3", "c6", "Bd3", "Nbd7", "Qc2", "O-O", "Nf3", "Re8"],
        prompt: "What is White's classic long-term queenside plan in this Carlsbad center?",
        options: [
          { id: "a", label: "Prepare Rab1, a3, and b4–b5 to weaken Black's c6 pawn" },
          { id: "b", label: "Advance h4–h5–h6 immediately without securing d4" },
          { id: "c", label: "Swap bishops on f6 and retreat Qd1" },
        ],
        correctOptionId: "a",
        rationale: "Pushing b4–b5 attacks Black's 3-pawn queenside majority with 2 pawns, creating lasting structural targets on c6/d5.",
      }),
      buildDrill({
        id: "qgd-d2",
        title: "Carlsbad Doubled f-Pawns",
        moves: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "cxd5", "exd5", "Bg5", "c6", "e3", "Bf5", "Qf3", "Bg6", "Bxf6", "Qxf6", "Qxf6", "gxf6"],
        prompt: "Queens are off and Black has doubled f-pawns. How should White proceed?",
        options: [
          { id: "a", label: "Maneuver knights toward d3/f4/h5 and pressure the damaged kingside" },
          { id: "b", label: "Play g4 blindly opening the g-file for Black's rooks" },
          { id: "c", label: "Sacrifice a pawn on e4 just to keep queenside symmetry" },
        ],
        correctOptionId: "a",
        rationale: "In the endgame, targeting Black's static kingside pawns while keeping your own structure intact gives a clear edge.",
      }),
      buildDrill({
        id: "qgd-d3",
        title: "QGD Liberating Break",
        moves: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7", "e3", "O-O", "Nf3", "Nbd7", "Rc1", "c6", "Bd3", "dxc4", "Bxc4", "Nd5"],
        prompt: "Why did Black play ...dxc4 followed by ...Nd5 (Capablanca's freeing maneuver)?",
        options: [
          { id: "a", label: "To trade minor pieces and prepare ...c5 / ...e5 liberating Bc8" },
          { id: "b", label: "To trap White's queen on d1" },
          { id: "c", label: "To leave d5 permanently empty for White's knight" },
        ],
        correctOptionId: "a",
        rationale: "Simplifying congested minor pieces eases Black's cramped position and paves the way for the ...c5 or ...e5 break.",
      }),
    ],
  },
  french: {
    id: "french",
    structureName: "French Pawn Chain",
    ecoSummary: "C00–C19",
    pawnBreaks: [
      { breakMove: "...c5", side: "black", purpose: "Immediate strike at the d4 base of White's e5–d4 pawn chain." },
      { breakMove: "...f6", side: "black", purpose: "Attack the e5 head of the chain when the queenside locks up." },
      { breakMove: "f4–f5", side: "white", purpose: "Defend e5 while generating a direct kingside breakthrough." },
    ],
    outposts: [
      { square: "c4", piece: "Black N", note: "Ideal landing spot after ...c4 locks the queenside." },
      { square: "d4", piece: "White N/P", note: "Anchor of White's spatial advantage — protect it solidly." },
      { square: "f4", piece: "White B/N", note: "Controls e6 and supports central/kingside space." },
    ],
    maneuvers: [
      "Black: ...Qb6, ...Nc6, ...Bd7, and ...Nh6/Ne7–f5 targeting d4.",
      "White: Nf3–e2/d2–f1–g3 guarding d4 while preparing kingside play.",
      "Validate any ...f6 or f4–f5 break with Top Lines to prevent weakening the king.",
    ],
    topLinesGuidance:
      "Attack the pawn-chain base first (...c5 / d4 defense); compare Top Lines before locking the center.",
    drills: [
      buildDrill({
        id: "french-d1",
        title: "Advance Variation Chain",
        moves: ["e4", "e6", "d4", "d5", "e5", "c5", "c3", "Nc6", "Nf3", "Qb6", "a3", "c4", "Nbd2", "Na5"],
        prompt: "Black has clamped the queenside with ...c4 and ...Na5. What is White's counter-plan?",
        options: [
          { id: "a", label: "Shift focus kingside (Be2, O-O, Nh4–f4/f5) and prepare b3 carefully" },
          { id: "b", label: "Retreat all pieces to the first rank to wait" },
          { id: "c", label: "Allow ...Nb3–c1+ while ignoring queenside coordination" },
        ],
        correctOptionId: "a",
        rationale: "With the queenside closed, White owns kingside space and should mobilize toward f4/f5 while neutralizing ...Nb3.",
      }),
      buildDrill({
        id: "french-d2",
        title: "Classical Chain Tension",
        moves: ["e4", "e6", "d4", "d5", "Nc3", "Nf6", "e5", "Nfd7", "f4", "c5", "Nf3", "Nc6", "Be3", "a6"],
        prompt: "Which piece maneuver reinforces Black's pressure against the d4–e5 chain?",
        options: [
          { id: "a", label: "...Qb6 / ...b5 and eventual ...f6 undermining e5" },
          { id: "b", label: "...h5–h4 abandoning the queenside center" },
          { id: "c", label: "...Nb8 retreating development" },
        ],
        correctOptionId: "a",
        rationale: "Combined pressure on both ends of the chain (d4 via ...c5/Qb6, e5 via ...f6) forces concessions.",
      }),
      buildDrill({
        id: "french-d3",
        title: "Tarrasch IQP Transformation",
        moves: ["e4", "e6", "d4", "d5", "Nd2", "c5", "exd5", "exd5", "Ngf3", "Nc6", "Bb5", "Bd6", "O-O", "Nge7"],
        prompt: "After exd5 exd5, Black accepts an Isolated Queen Pawn on d5. What compensates?",
        options: [
          { id: "a", label: "Active piece play, open e-file/diagonals, and quick castling" },
          { id: "b", label: "Trading all minor pieces immediately into a passive endgame" },
          { id: "c", label: "Pushing ...f6 opening the king before castling" },
        ],
        correctOptionId: "a",
        rationale: "IQP positions reward rapid piece coordination and central pressure while keeping minor pieces on the board.",
      }),
    ],
  },
  caro_kann: {
    id: "caro_kann",
    structureName: "Caro-Kann / Exchange & IQP",
    ecoSummary: "B10–B19",
    pawnBreaks: [
      { breakMove: "...c5", side: "black", purpose: "Challenge White's center in Advance structures once Bf5 is developed." },
      { breakMove: "b4–b5 / c4", side: "white", purpose: "Minority attack against c6/b7 in the Exchange Variation." },
      { breakMove: "f4–f5", side: "white", purpose: "Gain kingside space and restrict the f5/g6 bishop." },
    ],
    outposts: [
      { square: "e5", piece: "White N", note: "Strong central post supported by d4 in Exchange lines." },
      { square: "d5", piece: "Black N", note: "Textbooks blockade square vs. Panov's isolated d4 pawn." },
      { square: "f5", piece: "Black B", note: "Signature Caro-Kann bishop outside the e6–d5 pawn chain." },
    ],
    maneuvers: [
      "Black: Develop ...Bf5 before ...e6, then contest d4 with ...c5 or trade down in IQP.",
      "White: Exchange lines use c3/Bd3/Bf4 + Rab1/b4–b5 minority attack.",
      "Check Top Lines for piece-activity compensation when accepting or fighting an IQP.",
    ],
    topLinesGuidance:
      "In Caro-Kann structures, use Top Lines to weigh safe simplification against dynamic ...c5/b4 breaks.",
    drills: [
      buildDrill({
        id: "caro-d1",
        title: "Exchange Variation Pressure",
        moves: ["e4", "c6", "d4", "d5", "exd5", "cxd5", "Bd3", "Nc6", "c3", "Nf6", "Bf4", "Bg4", "Qb3", "Qc8"],
        prompt: "What structural plan does White transition to once the opening finishes?",
        options: [
          { id: "a", label: "Contest the open e-file and prepare a queenside minority attack" },
          { id: "b", label: "Push f3–g4–h4 immediately neglecting king safety" },
          { id: "c", label: "Swap queens on b3 and leave c3 passive" },
        ],
        correctOptionId: "a",
        rationale: "The Exchange Caro-Kann mirrors a reversed Carlsbad: e-file control, Nd2–f1–e3/g3, and queenside play define the middlegame.",
      }),
      buildDrill({
        id: "caro-d2",
        title: "Advance Strike with ...c5",
        moves: ["e4", "c6", "d4", "d5", "e5", "Bf5", "Nf3", "e6", "Be2", "c5", "Be3", "Qb6", "Nc3", "Nc6"],
        prompt: "Black hit the d4 base with ...c5 and ...Qb6. How should White preserve activity?",
        options: [
          { id: "a", label: "Castle quickly and keep central tension / dxc5 ideas ready" },
          { id: "b", label: "Ignore b2 and push h4 blindly" },
          { id: "c", label: "Retreat Bc1 and Bf1 passively" },
        ],
        correctOptionId: "a",
        rationale: "Completing castling and preparing dxc5 or Na4 keeps White's development lead intact against ...Qb6.",
      }),
      buildDrill({
        id: "caro-d3",
        title: "Panov IQP Blockade",
        moves: ["e4", "c6", "d4", "d5", "exd5", "cxd5", "c4", "Nf6", "Nc3", "e6", "Nf3", "Bb4", "cxd5", "Nxd5"],
        prompt: "Black has just centralized with ...Nxd5 against the isolated d4 pawn. What is Black's strategic goal?",
        options: [
          { id: "a", label: "Blockade d4, trade minor pieces, and pressure the static d4 weakness" },
          { id: "b", label: "Push ...g5–g4 opening the kingside immediately" },
          { id: "c", label: "Avoid all piece trades so White builds a mating attack" },
        ],
        correctOptionId: "a",
        rationale: "The side fighting against an IQP wants to control the blockade square (d4/d5) and trade off attacking minor pieces.",
      }),
    ],
  },
};

export function resolveMiddlegamePlan(input: {
  eco?: string | null;
  openingName?: string | null;
  pgn?: string | null;
}): MiddlegamePlanCardData {
  const eco = (input.eco || "").trim().toUpperCase();
  const hay = `${input.openingName || ""} ${input.pgn || ""}`.toLowerCase();

  if (hay.includes("sicilian") || /^B[2-9]/.test(eco)) {
    return MIDDLEGAME_PLANS.sicilian;
  }
  if (hay.includes("caro") || /^B1/.test(eco)) {
    return MIDDLEGAME_PLANS.caro_kann;
  }
  if (hay.includes("french") || /^C0|^C1/.test(eco)) {
    return MIDDLEGAME_PLANS.french;
  }
  if (
    hay.includes("queen's gambit") ||
    hay.includes("qgd") ||
    hay.includes("carlsbad") ||
    hay.includes("slav") ||
    /^D[0-6]/.test(eco)
  ) {
    return MIDDLEGAME_PLANS.qgd;
  }
  return MIDDLEGAME_PLANS.italian;
}

export function evaluateStrategicPlanChoice(
  question: StrategicDrillQuestion,
  optionId: string,
): { correct: boolean; rationale: string } {
  return {
    correct: optionId === question.correctOptionId,
    rationale: question.rationale,
  };
}
