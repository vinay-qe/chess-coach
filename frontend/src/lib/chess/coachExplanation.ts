export type ChessSide = "white" | "black";

export function getAdvantageRegime(
  evalTransition: string,
  sideToMove: ChessSide,
): string {
  const evaluations = Array.from(
    evalTransition.replace(/−/g, "-").matchAll(/[+-]?\d+(?:\.\d+)?/g),
    (match) => Number(match[0]),
  );
  if (evaluations.length < 2) {
    return "shifted the position in the opponent's favor";
  }

  const perspective = sideToMove === "white" ? 1 : -1;
  const before = evaluations[0] * perspective;
  const after = evaluations[1] * perspective;
  if (before > 0 && after > 0) return "reduced a decisive advantage";
  if (before >= 0 && after <= 0) return "surrendered the advantage";
  if (before < 0) return "deepened the disadvantage";
  return "shifted the position in the opponent's favor";
}

export function formatMistakeDiagnosis({
  sideToMove,
  playedMove,
  sourceGame,
  evalTransition,
  topContinuation,
  motif,
}: {
  sideToMove: ChessSide;
  playedMove: string;
  sourceGame: string;
  evalTransition: string;
  topContinuation?: string;
  motif?: string;
}): string {
  const side = sideToMove === "white" ? "White" : "Black";
  const transition = evalTransition ? ` (eval ${evalTransition})` : "";
  const diagnosis = getAdvantageRegime(evalTransition, sideToMove);
  const position = sourceGame ? ` in ${sourceGame}` : "";
  const move = playedMove ? `playing ${playedMove}` : "that move";
  const continuation = topContinuation
    ? `The engine's top continuation is ${topContinuation}.`
    : "Find the strongest continuation on the board.";
  const motifText = motif ? ` Motif: ${motif}.` : "";

  return `${side} to move${position}, ${move} ${diagnosis}${transition}. ${continuation}${motifText}`;
}

export interface StudioCoachExplanation {
  sideToMove: ChessSide;
  playedMove: string;
  bestMove?: string;
  evalSwingPawns: number | null;
  pv: string[];
  eco?: string;
  openingName?: string;
  quality?: string;
  coachNote?: string;
}

export function formatStudioCoachExplanation(
  payload: StudioCoachExplanation,
): string {
  const side = payload.sideToMove === "white" ? "White" : "Black";
  const opening = [payload.eco, payload.openingName]
    .filter(Boolean)
    .join(" ");
  const openingContext = opening ? ` in ${opening}` : "";
  const swing =
    payload.evalSwingPawns === null
      ? ""
      : `, with an eval swing of ${payload.evalSwingPawns.toFixed(1)} pawns`;
  const firstSentence = `${side} played ${payload.playedMove || "this move"}${openingContext}${swing}.`;

  const moveSummary = payload.bestMove
    ? `The stronger continuation was ${payload.bestMove}`
    : `This ${payload.quality ?? "move"} needs a closer look`;
  const note = payload.coachNote?.replace(/[.!?]+/g, "").trim();
  const noteText = note
    ? `; ${note.charAt(0).toLowerCase()}${note.slice(1)}`
    : "";
  const secondSentence = `${moveSummary}${noteText}.`;
  const line = payload.pv.slice(0, 3).filter(Boolean).join(" ");

  return `${firstSentence} ${secondSentence}\nLine: ${line || "Engine continuation not available yet."}`;
}
