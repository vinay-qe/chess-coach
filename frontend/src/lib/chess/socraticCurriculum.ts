import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

export const GATE0_CURRICULUM_STORAGE_KEY = "vyuham_gate0_curriculum_v1";
export const GATE0_CURRICULUM_EVENT = "vyuham:gate0-updated";

export type SocraticStepNumber = 1 | 2 | 3 | 4 | 5;

export interface SocraticStepOption {
  id: string;
  label: string;
  feedback: string;
}

export interface SocraticQuestionStep {
  step: 1 | 2 | 3 | 4;
  title: string;
  shortLabel: string;
  prompt: string;
  options: SocraticStepOption[];
  correctOptionId: string;
}

export interface SocraticLesson {
  id: string;
  order: number;
  gateLabel: string;
  title: string;
  foundationSkill: string;
  summary: string;
  orientation: "white" | "black";
  fen: string;
  lastMove?: [Square, Square];
  opponentLastMoveSan: string;
  solutionSan: string;
  solutionUci: string;
  hintArrows: Array<{ orig: Square; dest: Square; brush: "green" | "yellow" | "red" }>;
  steps: [
    SocraticQuestionStep,
    SocraticQuestionStep,
    SocraticQuestionStep,
    SocraticQuestionStep,
  ];
  step5Instruction: string;
  completionTakeaway: string;
}

export interface Gate0LessonRecord {
  completedAt: string;
  mistakesMade: number;
}

export interface Gate0CurriculumProgress {
  lessons: Record<string, Gate0LessonRecord>;
  totalAttempts: number;
  updatedAt: string | null;
}

interface PieceSpec {
  square: Square;
  type: PieceSymbol;
  color: Color;
}

function replayMoves(moves: string[]): {
  fen: string;
  lastMove?: [Square, Square];
  lastMoveSan: string;
} {
  const chess = new Chess();
  let lastMove: [Square, Square] | undefined;
  let lastMoveSan = "";
  for (const san of moves) {
    const moved = chess.move(san);
    if (!moved) {
      throw new Error(`Invalid Gate 0 setup move: ${san}`);
    }
    lastMove = [moved.from as Square, moved.to as Square];
    lastMoveSan = moved.san;
  }
  return { fen: chess.fen(), lastMove, lastMoveSan };
}

function buildBoardFromSpecs(
  pieces: PieceSpec[],
  turn: Color,
): string {
  const chess = new Chess();
  chess.clear();
  for (const p of pieces) {
    const ok = chess.put({ type: p.type, color: p.color }, p.square);
    if (!ok) {
      throw new Error(`Failed placing ${p.color}${p.type} on ${p.square}`);
    }
  }
  const parts = chess.fen().split(" ");
  parts[1] = turn;
  parts[2] = "-";
  parts[3] = "-";
  parts[4] = "0";
  parts[5] = "1";
  const nextFen = parts.join(" ");
  // Validate legality via chess.js loader
  const check = new Chess(nextFen);
  return check.fen();
}

function applyOneLastMove(
  piecesBefore: PieceSpec[],
  opponentTurn: Color,
  moveSan: string,
): { fen: string; lastMove: [Square, Square]; lastMoveSan: string } {
  const beforeFen = buildBoardFromSpecs(piecesBefore, opponentTurn);
  const chess = new Chess(beforeFen);
  const moved = chess.move(moveSan);
  if (!moved) {
    throw new Error(`Invalid Gate 0 last move ${moveSan} in lesson builder`);
  }
  return {
    fen: chess.fen(),
    lastMove: [moved.from as Square, moved.to as Square],
    lastMoveSan: moved.san,
  };
}

function resolveSolutionUci(fen: string, san: string): string {
  const chess = new Chess(fen);
  const moved = chess.move(san);
  if (!moved) {
    throw new Error(`Gate 0 solution move "${san}" is illegal for constructed position`);
  }
  return `${moved.from}${moved.to}${moved.promotion ?? ""}`;
}

let cachedLessons: SocraticLesson[] | null = null;

export function buildGate0Lessons(): SocraticLesson[] {
  if (cachedLessons) return cachedLessons;

  // Lesson 1: Center & Development Tempo (move replay)
  const l1Pos = replayMoves(["e4", "e5", "Nf3", "Nc6", "Bc4", "h6"]);
  const l1Sol = "d4";
  const l1Uci = resolveSolutionUci(l1Pos.fen, l1Sol);

  // Lesson 2: Spot the Undefended Piece (Black pushes ...b6? leaving Nc6? No, ...Bd7? Better: Black moves queen away leaving knight on c6? Actually ...Nb4? No, undefended Bishop on c5)
  const l2Pos = applyOneLastMove(
    [
      { square: "e1", type: "k", color: "w" },
      { square: "d1", type: "q", color: "w" },
      { square: "a1", type: "r", color: "w" },
      { square: "h1", type: "r", color: "w" },
      { square: "c4", type: "b", color: "w" },
      { square: "f3", type: "n", color: "w" },
      { square: "e4", type: "p", color: "w" },
      { square: "d2", type: "p", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "d8", type: "q", color: "b" },
      { square: "a8", type: "r", color: "b" },
      { square: "h8", type: "r", color: "b" },
      { square: "f8", type: "b", color: "b" },
      { square: "f6", type: "n", color: "b" },
      { square: "c6", type: "n", color: "b" },
      { square: "e5", type: "p", color: "b" },
      { square: "d7", type: "p", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "b",
    "Ng4",
  );
  // After ...Ng4, wait e5 is undefended or g4? d1 queen doesn't hit g4; try ...Nh5? No, f3 knight can take e5. Even cleaner: White bishop/queen attacks the loose piece directly.
  // Re-build Lesson 2 with unmistakable loose piece: Black plays ...Bc5 leaving b5? No, Black plays ...Qd7->...Qa4? No, Black plays ...Nb4?? Wait: Black plays ...Nf6-h5->...e5?
  // Let's use a super clean tactical capture: Black plays ...Nd4?? -> no, ...Bd6 -> e5 pawn. Better: Queen captures undefended bishop on h5 or knight on e4!
  const l2Clean = applyOneLastMove(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "d2", type: "q", color: "w" },
      { square: "f1", type: "r", color: "w" },
      { square: "c4", type: "b", color: "w" },
      { square: "f3", type: "n", color: "w" },
      { square: "c3", type: "n", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "e4", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "d8", type: "q", color: "b" },
      { square: "f8", type: "r", color: "b" },
      { square: "g4", type: "b", color: "b" },
      { square: "c6", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
      { square: "d6", type: "p", color: "b" },
      { square: "e5", type: "p", color: "b" },
    ],
    "b",
    "Bxf3",
  );
  // Better yet: a pure loose piece with zero defenders! Black plays ...Bd7->...Be6? No, ...c6?
  void l2Pos;
  void l2Clean;
  const l2Loose = applyOneLastMove(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "e2", type: "q", color: "w" },
      { square: "d1", type: "r", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "d4", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "b6", type: "q", color: "b" },
      { square: "d8", type: "r", color: "b" },
      { square: "e4", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "b",
    "Qe6",
  );
  // Wait: Qe6 defends e4! Move Queen to b4 -> doesn't defend e4, White plays Qxe4!
  const l2Actual = applyOneLastMove(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "e2", type: "q", color: "w" },
      { square: "d1", type: "r", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "b2", type: "p", color: "w" },
      { square: "a2", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "d5", type: "q", color: "b" },
      { square: "d8", type: "r", color: "b" },
      { square: "e4", type: "n", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "b",
    "Qa5",
  );
  const l2Sol = "Qxe4";
  const l2Uci = resolveSolutionUci(l2Actual.fen, l2Sol);

  // Lesson 3: Royal Fork & Double Attack (Knight forks King & Queen on c7!)
  const l3Pos = applyOneLastMove(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "d1", type: "r", color: "w" },
      { square: "b5", type: "n", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "e6", type: "q", color: "b" },
      { square: "a8", type: "r", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "b",
    "Qd5",
  );
  // Wait: from c7 a knight hits e8 (king) and a8 (rook). Better: fork King on e8 and Queen on d6 -> Nf5? No, f5 hits e7, d6, g7. Fork King on e8 and Queen on e6 -> Nc7+ hits e8, e6, a8!
  void l3Pos;
  const l3Fork = applyOneLastMove(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "f1", type: "r", color: "w" },
      { square: "b5", type: "n", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "d7", type: "q", color: "b" },
      { square: "a8", type: "r", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "b",
    "Qe6",
  );
  const l3Sol = "Nc7+";
  const l3Uci = resolveSolutionUci(l3Fork.fen, l3Sol);

  // Lesson 4: Absolute Pin along the e-file (Re1 pins Black Knight on e6 to King on e8)
  const l4Pos = applyOneLastMove(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "d1", type: "r", color: "w" },
      { square: "c2", type: "q", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "e8", type: "k", color: "b" },
      { square: "e6", type: "n", color: "b" },
      { square: "a8", type: "r", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
      { square: "a7", type: "p", color: "b" },
      { square: "b7", type: "p", color: "b" },
    ],
    "b",
    "Rd8",
  );
  // After ...Rd8, White plays Re1! pinning the undefended knight on e6 to the king on e8!
  const l4Sol = "Re1";
  const l4Uci = resolveSolutionUci(l4Pos.fen, l4Sol);

  // Lesson 5: Back-Rank Mate & King Safety Check
  const l5Pos = applyOneLastMove(
    [
      { square: "g1", type: "k", color: "w" },
      { square: "d1", type: "r", color: "w" },
      { square: "f2", type: "p", color: "w" },
      { square: "g2", type: "p", color: "w" },
      { square: "h2", type: "p", color: "w" },
      { square: "a2", type: "p", color: "w" },
      { square: "b2", type: "p", color: "w" },
      { square: "g8", type: "k", color: "b" },
      { square: "a6", type: "r", color: "b" },
      { square: "f7", type: "p", color: "b" },
      { square: "g7", type: "p", color: "b" },
      { square: "h7", type: "p", color: "b" },
    ],
    "b",
    "Ra3",
  );
  const l5Sol = "Rd8#";
  const l5Uci = resolveSolutionUci(l5Pos.fen, l5Sol);

  // Silence unused warning for intermediate draft variable
  void l2Loose;

  cachedLessons = [
    {
      id: "gate0-center-tempo",
      order: 1,
      gateLabel: "Gate 0",
      title: "Center & Development Tempo",
      foundationSkill: "Opening Principles",
      summary: "Punish slow flank pawn moves by striking the center while your pieces are already active.",
      orientation: "white",
      fen: l1Pos.fen,
      lastMove: l1Pos.lastMove,
      opponentLastMoveSan: l1Pos.lastMoveSan,
      solutionSan: l1Sol,
      solutionUci: l1Uci,
      hintArrows: [
        { orig: "d2", dest: "d4", brush: "green" },
        { orig: "c4", dest: "f7", brush: "yellow" },
      ],
      steps: [
        {
          step: 1,
          title: "What Changed?",
          shortLabel: "1. Changed",
          prompt: "Black just played 3...h6. What did that move change in the position?",
          options: [
            {
              id: "a",
              label: "It wasted a tempo without fighting for the center or developing a piece.",
              feedback: "Exact read. 3...h6 prevents Ng5, but leaves Black behind in central control and development.",
            },
            {
              id: "b",
              label: "It created an immediate checkmate threat against White's king.",
              feedback: "Check the king safety—h6 doesn't attack any White piece or threaten mate.",
            },
            {
              id: "c",
              label: "It defended the e5 pawn with a second piece.",
              feedback: "Re-scan the board: only the knight on c6 defends e5 right now.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 2,
          title: "Checks-Captures-Threats (CCT)",
          shortLabel: "2. CCT",
          prompt: "Scan your forcing options. Which move immediately creates central tension and opens lines for your pieces?",
          options: [
            {
              id: "a",
              label: "Playing h3 to copy Black's flank move.",
              feedback: "Copying a slow move throws away your development lead.",
            },
            {
              id: "b",
              label: "Challenging e5 with a pawn break (d4) to open the center while ahead in development.",
              feedback: "Strong CCT scan! Opening the d-file and Bc1 diagonal puts pressure on Black immediately.",
            },
            {
              id: "c",
              label: "Retreating Bc4 back to e2.",
              feedback: "The bishop on c4 already targets f7; retreating gives back tempo.",
            },
          ],
          correctOptionId: "b",
        },
        {
          step: 3,
          title: "Candidate Moves",
          shortLabel: "3. Candidates",
          prompt: "Pick the strongest candidate move that directly fights for the center.",
          options: [
            {
              id: "a",
              label: "a3",
              feedback: "Too passive—it ignores the central opportunity.",
            },
            {
              id: "b",
              label: "d4",
              feedback: "Yes! d4 opens lines, attacks e5, and prepares rapid castling.",
            },
            {
              id: "c",
              label: "Na3",
              feedback: "Knights belong near the center (c3), not stranded on the rim.",
            },
          ],
          correctOptionId: "b",
        },
        {
          step: 4,
          title: "Calculation Validation",
          shortLabel: "4. Validate",
          prompt: "If Black captures 4...exd4, why is White still clearly better?",
          options: [
            {
              id: "a",
              label: "White recaptures with Nxd4 and has two active center pieces plus a lead in development.",
              feedback: "Clean validation. After Nxd4, White controls the center and can castle quickly.",
            },
            {
              id: "b",
              label: "White is forced to resign because the e4 pawn falls.",
              feedback: "White's e4 pawn is fine after Nxd4, and White leads in piece activity.",
            },
            {
              id: "c",
              label: "White loses the c4 bishop automatically.",
              feedback: "Check the diagonals—Bc4 is completely safe after exd4.",
            },
          ],
          correctOptionId: "a",
        },
      ],
      step5Instruction: "Board unlocked! Play the central strike (d2 to d4) on the board.",
      completionTakeaway: "When your opponent plays a slow flank move, respond by contesting the center and opening lines.",
    },
    {
      id: "gate0-undefended-piece",
      order: 2,
      gateLabel: "Gate 0",
      title: "Spot the Undefended Piece",
      foundationSkill: "Loose Piece Detection",
      summary: "Before calculating anything fancy, check whether your opponent's last move abandoned a defender.",
      orientation: "white",
      fen: l2Actual.fen,
      lastMove: l2Actual.lastMove,
      opponentLastMoveSan: l2Actual.lastMoveSan,
      solutionSan: l2Sol,
      solutionUci: l2Uci,
      hintArrows: [
        { orig: "e2", dest: "e4", brush: "green" },
        { orig: "d5", dest: "a5", brush: "red" },
      ],
      steps: [
        {
          step: 1,
          title: "What Changed?",
          shortLabel: "1. Changed",
          prompt: "Black's queen just left d5 and moved to a5. Which square lost its defender?",
          options: [
            {
              id: "a",
              label: "The Black knight on e4 is now completely undefended.",
              feedback: "Spot on! Moving the queen off the 5th rank/d5 abandoned the e4 knight.",
            },
            {
              id: "b",
              label: "The g7 pawn became undefended.",
              feedback: "The g8 king still protects g7. Look at the center knight on e4.",
            },
            {
              id: "c",
              label: "The d8 rook lost its defender.",
              feedback: "White isn't even attacking d8 cleanly yet—e4 is hanging right now.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 2,
          title: "Checks-Captures-Threats (CCT)",
          shortLabel: "2. CCT",
          prompt: "Which CCT category wins material immediately here?",
          options: [
            {
              id: "a",
              label: "A quiet pawn push to protect b2.",
              feedback: "Don't miss a free piece while playing passively!",
            },
            {
              id: "b",
              label: "A direct capture of the loose knight on e4.",
              feedback: "Correct! Always inspect forcing captures against undefended pieces.",
            },
            {
              id: "c",
              label: "A rook check on the back rank.",
              feedback: "Rd8+ would just be recaptured by the rook on d8.",
            },
          ],
          correctOptionId: "b",
        },
        {
          step: 3,
          title: "Candidate Moves",
          shortLabel: "3. Candidates",
          prompt: "Which candidate wins the loose piece cleanly?",
          options: [
            {
              id: "a",
              label: "Qxe4",
              feedback: "Yes—White's queen scoops up the undefended knight with zero compensation.",
            },
            {
              id: "b",
              label: "Rd4",
              feedback: "Rd4 attacks the knight, giving Black time to defend or move it away.",
            },
            {
              id: "c",
              label: "Kf1",
              feedback: "Unnecessary king move that misses a free piece.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 4,
          title: "Calculation Validation",
          shortLabel: "4. Validate",
          prompt: "After Qxe4, can Black recapture the White queen safely?",
          options: [
            {
              id: "a",
              label: "Yes, ...Rd8 takes on e4.",
              feedback: "Rooks move along files and ranks, not diagonals.",
            },
            {
              id: "b",
              label: "No—no Black piece attacks e4, and Black's rook on d8 is defended only by nothing.",
              feedback: "Verified! Qxe4 wins a clean knight with zero tactical backfire.",
            },
            {
              id: "c",
              label: "Yes, ...Qa5 takes e4 along the a-file.",
              feedback: "From a5 to e4 is a knight-like jump, not a queen line.",
            },
          ],
          correctOptionId: "b",
        },
      ],
      step5Instruction: "Board unlocked! Capture the undefended knight (e2 to e4).",
      completionTakeaway: "Every time your opponent moves a queen or rook, check which piece it stopped defending.",
    },
    {
      id: "gate0-royal-fork",
      order: 3,
      gateLabel: "Gate 0",
      title: "Royal Fork & Double Attack",
      foundationSkill: "Fork Awareness",
      summary: "Spot knight squares that strike the king and queen simultaneously.",
      orientation: "white",
      fen: l3Fork.fen,
      lastMove: l3Fork.lastMove,
      opponentLastMoveSan: l3Fork.lastMoveSan,
      solutionSan: l3Sol,
      solutionUci: l3Uci,
      hintArrows: [
        { orig: "b5", dest: "c7", brush: "green" },
        { orig: "c7", dest: "e8", brush: "yellow" },
        { orig: "c7", dest: "e6", brush: "yellow" },
      ],
      steps: [
        {
          step: 1,
          title: "What Changed?",
          shortLabel: "1. Changed",
          prompt: "Black just moved the queen to e6. Notice the alignment of the Black king, queen, and rook—which knight fork jumps out?",
          options: [
            {
              id: "a",
              label: "Nc7+ forks the king on e8, the queen on e6, and the rook on a8 all at once.",
              feedback: "Royal family fork! Nc7+ checks the king and hits the queen and rook at once.",
            },
            {
              id: "b",
              label: "Nd6+ checks the king on e8, though it misses the queen on e6 and rook on a8.",
              feedback: "Nd6+ gives check, but it leaves Black's queen on e6 untouched.",
            },
            {
              id: "c",
              label: "Nd4 centralizes the knight without giving check.",
              feedback: "Nd4 is quiet and gives Black time to move the queen to safety.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 2,
          title: "Checks-Captures-Threats (CCT)",
          shortLabel: "2. CCT",
          prompt: "Why do checks come FIRST in a CCT scan?",
          options: [
            {
              id: "a",
              label: "Because checks force the opponent to respond to the king, leaving forked pieces hanging.",
              feedback: "Exact logic! Because Nc7+ is check, Black cannot move the queen to safety first.",
            },
            {
              id: "b",
              label: "Because checks always end the game immediately.",
              feedback: "Not always mate, but forcing tempo prevents counterplay.",
            },
            {
              id: "c",
              label: "Because knights cannot attack queens without giving check.",
              feedback: "Knights can attack queens anytime—check just removes Black's escape tempo.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 3,
          title: "Candidate Moves",
          shortLabel: "3. Candidates",
          prompt: "Choose the knight jump that executes the triple fork.",
          options: [
            {
              id: "a",
              label: "Nd4",
              feedback: "Check what covers d4—and it doesn't give check to the king on e8.",
            },
            {
              id: "b",
              label: "Nc7+",
              feedback: "Yes! Nc7+ delivers check and traps the queen on e6.",
            },
            {
              id: "c",
              label: "Nd6+",
              feedback: "Check carefully: d6 attacks the queen? No, d6 hits f7, c8, e8—not e6.",
            },
          ],
          correctOptionId: "b",
        },
        {
          step: 4,
          title: "Calculation Validation",
          shortLabel: "4. Validate",
          prompt: "Is the c7 square attacked by any Black piece (king, queen, rook, or pawn)?",
          options: [
            {
              id: "a",
              label: "Yes, the queen on e6 captures on c7.",
              feedback: "Verify knight distance: from e6 to c7 is a knight move, so a queen cannot capture there.",
            },
            {
              id: "b",
              label: "No! Neither the king, queen, rook, nor any pawn controls c7.",
              feedback: "Solid check. After Black moves the king out of check, White plays Nxe6.",
            },
            {
              id: "c",
              label: "Yes, the rook on a8 takes c7.",
              feedback: "Rooks only move along rank 8 and file a—they don't control c7.",
            },
          ],
          correctOptionId: "b",
        },
      ],
      step5Instruction: "Board unlocked! Deliver the royal fork (b5 to c7).",
      completionTakeaway: "Always look for knight squares that simultaneously check the king and attack an undefended high-value piece.",
    },
    {
      id: "gate0-absolute-pin",
      order: 4,
      gateLabel: "Gate 0",
      title: "Absolute Pin Along the File",
      foundationSkill: "Pin & Skewer Awareness",
      summary: "Immobilize an undefended piece in front of the opponent's king using an open file.",
      orientation: "white",
      fen: l4Pos.fen,
      lastMove: l4Pos.lastMove,
      opponentLastMoveSan: l4Pos.lastMoveSan,
      solutionSan: l4Sol,
      solutionUci: l4Uci,
      hintArrows: [
        { orig: "d1", dest: "e1", brush: "green" },
        { orig: "e1", dest: "e8", brush: "yellow" },
      ],
      steps: [
        {
          step: 1,
          title: "What Changed?",
          shortLabel: "1. Changed",
          prompt: "Black just played ...Rd8 to contest the d-file. Look at the e-file instead—what alignment exists?",
          options: [
            {
              id: "a",
              label: "Black's knight on e6 sits directly in front of the king on e8 with no pawn shielding it.",
              feedback: "Great board vision! An open e-file lines up the knight directly with the king.",
            },
            {
              id: "b",
              label: "Black's f8 rook is pinned to the h7 pawn.",
              feedback: "There is no bishop or diagonal attacker hitting f8 right now.",
            },
            {
              id: "c",
              label: "White's king on g1 is in immediate danger on the e-file.",
              feedback: "White's king is safely tucked on g1 behind f2-g2-h2.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 2,
          title: "Checks-Captures-Threats (CCT)",
          shortLabel: "2. CCT",
          prompt: "What kind of tactical threat locks the e6 knight in place?",
          options: [
            {
              id: "a",
              label: "An absolute pin on the e-file, making the knight legally unable to move.",
              feedback: "Exactly! Moving a pinned piece off the e-file would expose the Black king to check.",
            },
            {
              id: "b",
              label: "A back-rank smothered mate.",
              feedback: "There is no smothered mate setup here.",
            },
            {
              id: "c",
              label: "Trading rooks on d8 immediately.",
              feedback: "Rxd8+ trades off your strongest attacker instead of pinning and winning the knight.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 3,
          title: "Candidate Moves",
          shortLabel: "3. Candidates",
          prompt: "Pick the move that establishes the absolute pin immediately.",
          options: [
            {
              id: "a",
              label: "Re1",
              feedback: "Re1 pins the knight on e6 directly to the Black king on e8.",
            },
            {
              id: "b",
              label: "Rxd8+",
              feedback: "After Rxd8+ Nxd8, Black rescues the knight safely.",
            },
            {
              id: "c",
              label: "Qe2",
              feedback: "Qe2 also pins, though check if putting the rook on e1 keeps the queen free to defend or double—Re1 is cleanest here.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 4,
          title: "Calculation Validation",
          shortLabel: "4. Validate",
          prompt: "After Re1, what is Black's critical defensive problem?",
          options: [
            {
              id: "a",
              label: "Black can simply play ...Nd4 to jump away.",
              feedback: "Illegal! The knight is absolutely pinned to the e8 king.",
            },
            {
              id: "b",
              label: "Black's knight is frozen, so Black must spend time defending e6—allowing White to add attackers (like Qe2 or f4-f5).",
              feedback: "Correct! With e6 immobilized, White can calmly double on the e-file or push pawns against the pinned piece.",
            },
            {
              id: "c",
              label: "Black can capture White's rook with ...Kxe1.",
              feedback: "The king only moves one square at a time.",
            },
          ],
          correctOptionId: "b",
        },
      ],
      step5Instruction: "Board unlocked! Pin the e6 knight to the king (d1 to e1).",
      completionTakeaway: "An absolute pin strips a piece of mobility—keep piling pressure onto the pinned piece.",
    },
    {
      id: "gate0-back-rank-mate",
      order: 5,
      gateLabel: "Gate 0",
      title: "Back-Rank & King Safety Check",
      foundationSkill: "Mate-in-1 & Back Rank",
      summary: "Spot kings trapped behind their own pawn wall with zero luft (escape square).",
      orientation: "white",
      fen: l5Pos.fen,
      lastMove: l5Pos.lastMove,
      opponentLastMoveSan: l5Pos.lastMoveSan,
      solutionSan: l5Sol,
      solutionUci: l5Uci,
      hintArrows: [
        { orig: "d1", dest: "d8", brush: "green" },
      ],
      steps: [
        {
          step: 1,
          title: "What Changed?",
          shortLabel: "1. Changed",
          prompt: "Black just left the 8th rank completely empty with ...Ra3. What vulnerability did that create?",
          options: [
            {
              id: "a",
              label: "The Black king on g8 is trapped behind f7-g7-h7 with no defender on the 8th rank.",
              feedback: "Classic back-rank weakness! Without luft, any enemy rook reaching rank 8 is checkmate.",
            },
            {
              id: "b",
              label: "White's b2 pawn is impossible to defend.",
              feedback: "Always check checks and mate BEFORE worrying about losing a pawn!",
            },
            {
              id: "c",
              label: "Black now threatens an immediate stalemate.",
              feedback: "Black has plenty of legal moves; stalemate isn't a factor.",
            },
          ],
          correctOptionId: "a",
        },
        {
          step: 2,
          title: "Checks-Captures-Threats (CCT)",
          shortLabel: "2. CCT",
          prompt: "What should your very first CCT scan check?",
          options: [
            {
              id: "a",
              label: "Whether pushing b3 saves the b2 pawn.",
              feedback: "A slow pawn defense throws away a forced checkmate!",
            },
            {
              id: "b",
              label: "Whether White has a forcing check on the 8th rank.",
              feedback: "Correct—always check for back-rank checks before anything else.",
            },
            {
              id: "c",
              label: "Whether the h2 pawn needs to move.",
              feedback: "Creating luft is great defensively, but mate-in-1 ends the game right now.",
            },
          ],
          correctOptionId: "b",
        },
        {
          step: 3,
          title: "Candidate Moves",
          shortLabel: "3. Candidates",
          prompt: "Which candidate delivers immediate checkmate?",
          options: [
            {
              id: "a",
              label: "b3",
              feedback: "Gives Black time to pull the rook back or make luft with h6.",
            },
            {
              id: "b",
              label: "Rd8#",
              feedback: "Yes! Rd8 attacks g8 along the 8th rank with zero escape squares.",
            },
            {
              id: "c",
              label: "Ra1",
              feedback: "Attacks a3 but misses mate on the spot.",
            },
          ],
          correctOptionId: "b",
        },
        {
          step: 4,
          title: "Calculation Validation",
          shortLabel: "4. Validate",
          prompt: "Can Black escape, capture the rook, or block Rd8#?",
          options: [
            {
              id: "a",
              label: "No—f7, g7, h7 block the king, and the rook on a3 cannot return to rank 8 in one move.",
              feedback: "Checkmate verified! Rd8# ends the game immediately.",
            },
            {
              id: "b",
              label: "Yes, ...Kh7 steps out of check.",
              feedback: "Black's own pawn occupies h7.",
            },
            {
              id: "c",
              label: "Yes, ...Ra8 blocks the check.",
              feedback: "The White rook on d8 sits between a8 and g8, so moving to a8 neither blocks the check nor captures the rook.",
            },
          ],
          correctOptionId: "a",
        },
      ],
      step5Instruction: "Board unlocked! Deliver back-rank checkmate (d1 to d8).",
      completionTakeaway: "Always check back-rank checks before defending pawns—and make luft (h6/h3) in your own games.",
    },
  ];

  return cachedLessons;
}

export function validateSocraticStepAnswer(
  lesson: SocraticLesson,
  step: 1 | 2 | 3 | 4,
  selectedOptionId: string,
): { correct: boolean; feedback: string } {
  const stepDef = lesson.steps.find((s) => s.step === step);
  if (!stepDef) {
    return { correct: false, feedback: "Step not found." };
  }
  const picked = stepDef.options.find((o) => o.id === selectedOptionId);
  if (!picked) {
    return { correct: false, feedback: "Choose one of the listed options." };
  }
  return {
    correct: selectedOptionId === stepDef.correctOptionId,
    feedback: picked.feedback,
  };
}

export function validateSocraticMoveExecution(
  lesson: SocraticLesson,
  orig: string,
  dest: string,
): {
  correct: boolean;
  playedSan: string | null;
  nextFen: string;
  feedback: string;
} {
  const chess = new Chess(lesson.fen);
  let moved = null;
  try {
    moved = chess.move({ from: orig, to: dest, promotion: "q" });
  } catch {
    return {
      correct: false,
      playedSan: null,
      nextFen: lesson.fen,
      feedback: "That move isn't legal here. Follow the validated candidate move.",
    };
  }
  if (!moved) {
    return {
      correct: false,
      playedSan: null,
      nextFen: lesson.fen,
      feedback: "That move isn't legal here.",
    };
  }
  const playedUci = `${moved.from}${moved.to}${moved.promotion ?? ""}`;
  const isMatch = moved.san === lesson.solutionSan || playedUci === lesson.solutionUci;
  if (!isMatch) {
    return {
      correct: false,
      playedSan: moved.san,
      nextFen: lesson.fen,
      feedback: `${moved.san} doesn't match the move you validated in Step 3 (${lesson.solutionSan}). Try again!`,
    };
  }
  return {
    correct: true,
    playedSan: moved.san,
    nextFen: chess.fen(),
    feedback: `Excellent! ${moved.san} executed cleanly. ${lesson.completionTakeaway}`,
  };
}

export function createEmptyGate0Progress(): Gate0CurriculumProgress {
  return {
    lessons: {},
    totalAttempts: 0,
    updatedAt: null,
  };
}

export function loadGate0Progress(): Gate0CurriculumProgress {
  if (typeof window === "undefined") return createEmptyGate0Progress();
  try {
    const raw = window.localStorage.getItem(GATE0_CURRICULUM_STORAGE_KEY);
    if (!raw) return createEmptyGate0Progress();
    const parsed = JSON.parse(raw) as Partial<Gate0CurriculumProgress>;
    return {
      lessons: parsed.lessons && typeof parsed.lessons === "object" ? parsed.lessons : {},
      totalAttempts: typeof parsed.totalAttempts === "number" ? parsed.totalAttempts : 0,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return createEmptyGate0Progress();
  }
}

export function saveGate0Progress(progress: Gate0CurriculumProgress): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GATE0_CURRICULUM_STORAGE_KEY, JSON.stringify(progress));
    window.dispatchEvent(new CustomEvent(GATE0_CURRICULUM_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function recordGate0LessonCompleted(
  lessonId: string,
  mistakesMade: number,
  current?: Gate0CurriculumProgress,
): Gate0CurriculumProgress {
  const base = current ?? loadGate0Progress();
  const prev = base.lessons[lessonId];
  const bestMistakes = prev ? Math.min(prev.mistakesMade, mistakesMade) : mistakesMade;
  const next: Gate0CurriculumProgress = {
    lessons: {
      ...base.lessons,
      [lessonId]: {
        completedAt: new Date().toISOString(),
        mistakesMade: bestMistakes,
      },
    },
    totalAttempts: base.totalAttempts + 1,
    updatedAt: new Date().toISOString(),
  };
  saveGate0Progress(next);
  return next;
}

export function computeGate0MasterySummary(
  progress: Gate0CurriculumProgress,
  totalLessons = buildGate0Lessons().length,
): { completed: number; total: number; pct: number } {
  const completed = Object.keys(progress.lessons).length;
  const clamped = Math.min(completed, totalLessons);
  const pct = totalLessons > 0 ? Math.round((clamped / totalLessons) * 100) : 0;
  return { completed: clamped, total: totalLessons, pct };
}

export function resetGate0Progress(): Gate0CurriculumProgress {
  const empty = createEmptyGate0Progress();
  saveGate0Progress(empty);
  return empty;
}
