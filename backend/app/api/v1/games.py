"""PGN and FEN validation via python-chess."""

import io

import chess
import chess.pgn
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.v1.deps import current_user
from app.core.blunder_classifier import (
    BlunderClassification,
    BlunderClassificationInput,
    BlunderDnaSummary,
    classify_mistake,
    summarize_blunder_dna,
)
from app.core.sanitization import sanitize_pgn_text_field
from app.core.security import AuthUser

router = APIRouter(prefix="/games", tags=["games"])


class ValidateGameRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=100_000, description="PGN text or FEN string")


class GameHeaders(BaseModel):
    event: str | None = None
    site: str | None = None
    date: str | None = None
    white: str | None = None
    black: str | None = None
    result: str | None = None
    eco: str | None = None
    opening: str | None = None


class ValidateGameResponse(BaseModel):
    kind: str  # "pgn" | "fen"
    valid: bool
    initial_fen: str
    final_fen: str
    ply_count: int
    san_moves: list[str]
    normalized_pgn: str
    headers: GameHeaders
    warnings: list[str] = []


def _try_parse_fen(raw: str) -> ValidateGameResponse | None:
    """Return a validated FEN response if raw looks like a single-line FEN, else None."""
    line = raw.strip()
    if "\n" in line or line.count("/") != 7:
        return None
    try:
        board = chess.Board(line)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid FEN: {exc}",
        ) from exc

    if not board.is_valid():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Illegal board position (check king counts or pawns on back ranks).",
        )

    game = chess.pgn.Game()
    game.setup(board)
    exporter = chess.pgn.StringExporter(headers=True, variations=False, comments=False)
    fen_str = board.fen()
    return ValidateGameResponse(
        kind="fen",
        valid=True,
        initial_fen=fen_str,
        final_fen=fen_str,
        ply_count=0,
        san_moves=[],
        normalized_pgn=game.accept(exporter).strip(),
        headers=GameHeaders(),
    )


@router.post("/validate", response_model=ValidateGameResponse)
def validate_game(
    payload: ValidateGameRequest,
    _user: AuthUser = Depends(current_user),
) -> ValidateGameResponse:
    raw = payload.text.strip()
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Input cannot be empty.",
        )

    fen_result = _try_parse_fen(raw)
    if fen_result is not None:
        return fen_result

    game = chess.pgn.read_game(io.StringIO(raw))
    if game is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not parse PGN.",
        )

    warnings = [str(err) for err in game.errors]
    board = game.board()
    if not board.is_valid():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="PGN starting FEN is not a legal chess position.",
        )

    initial_fen = board.fen()
    san_moves: list[str] = []
    for node in game.mainline():
        move = node.move
        if move not in board.legal_moves:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Illegal move at ply {len(san_moves) + 1}: {move.uci()}",
            )
        san_moves.append(board.san(move))
        board.push(move)

    if not san_moves and warnings:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=warnings[0],
        )

    if not san_moves and not game.headers.get("FEN"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="No legal chess moves found in input.",
        )

    h = game.headers
    exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
    raw_exported = game.accept(exporter).strip()
    return ValidateGameResponse(
        kind="pgn",
        valid=True,
        initial_fen=initial_fen,
        final_fen=board.fen(),
        ply_count=len(san_moves),
        san_moves=san_moves,
        normalized_pgn=sanitize_pgn_text_field(raw_exported) or "",
        headers=GameHeaders(
            event=sanitize_pgn_text_field(h.get("Event")),
            site=sanitize_pgn_text_field(h.get("Site")),
            date=sanitize_pgn_text_field(h.get("Date")),
            white=sanitize_pgn_text_field(h.get("White")),
            black=sanitize_pgn_text_field(h.get("Black")),
            result=sanitize_pgn_text_field(h.get("Result")),
            eco=sanitize_pgn_text_field(h.get("ECO")),
            opening=sanitize_pgn_text_field(h.get("Opening")),
        ),
        warnings=warnings,
    )


class ClassifyMistakesRequest(BaseModel):
    items: list[BlunderClassificationInput] = Field(
        ...,
        min_length=1,
        max_length=100,
        description="Mistake positions to classify into the 9-family taxonomy.",
    )


class ClassifyMistakesResponse(BaseModel):
    classifications: list[BlunderClassification]
    dna_summary: BlunderDnaSummary


@router.post("/classify-mistakes", response_model=ClassifyMistakesResponse)
def classify_mistakes(
    payload: ClassifyMistakesRequest,
    _user: AuthUser = Depends(current_user),
) -> ClassifyMistakesResponse:
    classifications: list[BlunderClassification] = []
    for item in payload.items:
        try:
            classifications.append(classify_mistake(item))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Invalid position FEN: {exc}",
            ) from exc

    dna_summary = summarize_blunder_dna(classifications)
    return ClassifyMistakesResponse(
        classifications=classifications,
        dna_summary=dna_summary,
    )

