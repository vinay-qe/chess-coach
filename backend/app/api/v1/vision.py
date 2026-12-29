"""Board-Vision & Threat-Observation bitboard API (Task 3.10 / R42).

Uses python-chess bitboard masks (BB_LIGHT_SQUARES, BB_DARK_SQUARES, BB_CENTER,
ray/between masks, attackers/defenders) with zero hardcoded FEN literals.
"""

from __future__ import annotations

import random
from typing import Literal

import chess
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

router = APIRouter(prefix="/vision", tags=["vision"])


class CoordinateTarget(BaseModel):
    square: str
    color: Literal["light", "dark"]
    is_center: bool
    file_index: int
    rank_index: int
    bitboard_mask: str


class CoordinateSprintResponse(BaseModel):
    count: int
    seed: int | None = None
    targets: list[CoordinateTarget]


class VisionAnalyzeRequest(BaseModel):
    fen: str = Field(..., min_length=10, max_length=120)
    last_move_uci: str | None = Field(default=None, max_length=8)


class LoosePieceInfo(BaseModel):
    square: str
    piece: str
    color: Literal["white", "black"]
    attackers: int
    defenders: int
    is_hanging: bool
    is_pinned: bool


class BatteryRayInfo(BaseModel):
    from_square: str
    to_square: str
    piece: str
    color: Literal["white", "black"]
    ray_squares: list[str]


class VisionAnalyzeResponse(BaseModel):
    fen: str
    turn: Literal["white", "black"]
    loose_pieces: list[LoosePieceInfo]
    battery_rays: list[BatteryRayInfo]
    opened_lines: list[str]


def _square_metadata(sq: chess.Square) -> CoordinateTarget:
    bb = chess.BB_SQUARES[sq]
    is_light = bool(bb & chess.BB_LIGHT_SQUARES)
    is_center = bool(bb & chess.BB_CENTER)
    return CoordinateTarget(
        square=chess.square_name(sq),
        color="light" if is_light else "dark",
        is_center=is_center,
        file_index=chess.square_file(sq),
        rank_index=chess.square_rank(sq),
        bitboard_mask=f"0x{bb:016x}",
    )


@router.get("/coordinate-sprint", response_model=CoordinateSprintResponse)
def get_coordinate_sprint(
    count: int = Query(default=30, ge=5, le=80),
    seed: int | None = Query(default=None),
) -> CoordinateSprintResponse:
    """Return a sequence of coordinate targets enriched with python-chess bitboard metadata."""
    rng = random.Random(seed)
    all_squares = list(chess.SQUARES)
    targets: list[CoordinateTarget] = []
    prev_sq: chess.Square | None = None

    for _ in range(count):
        pool = [sq for sq in all_squares if sq != prev_sq] if prev_sq is not None else all_squares
        pick = rng.choice(pool)
        prev_sq = pick
        targets.append(_square_metadata(pick))

    return CoordinateSprintResponse(count=len(targets), seed=seed, targets=targets)


def _is_untouched_corner_rook(
    board: chess.Board,
    sq: chess.Square,
    piece: chess.Piece,
    atk_count: int,
) -> bool:
    if piece.piece_type != chess.ROOK or atk_count > 0:
        return False
    meta_map = {
        chess.A1: (chess.WHITE, chess.A2, board.has_queenside_castling_rights(chess.WHITE), chess.B1),
        chess.H1: (chess.WHITE, chess.H2, board.has_kingside_castling_rights(chess.WHITE), chess.G1),
        chess.A8: (chess.BLACK, chess.A7, board.has_queenside_castling_rights(chess.BLACK), chess.B8),
        chess.H8: (chess.BLACK, chess.H7, board.has_kingside_castling_rights(chess.BLACK), chess.G8),
    }
    meta = meta_map.get(sq)
    if not meta or meta[0] != piece.color:
        return False
    _, pawn_sq, has_castle, adj_sq = meta
    pawn = board.piece_at(pawn_sq)
    if not pawn or pawn.piece_type != chess.PAWN or pawn.color != piece.color:
        return False
    if has_castle:
        return True
    adj = board.piece_at(adj_sq)
    return bool(adj and adj.color == piece.color)


@router.post("/analyze", response_model=VisionAnalyzeResponse)
def analyze_vision(req: VisionAnalyzeRequest) -> VisionAnalyzeResponse:
    """Analyze loose pieces, battery rays, and opened lines using python-chess bitboards."""
    try:
        board = chess.Board(req.fen)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}") from exc

    loose_pieces: list[LoosePieceInfo] = []
    battery_rays: list[BatteryRayInfo] = []

    for sq in chess.SQUARES:
        piece = board.piece_at(sq)
        if not piece or piece.piece_type == chess.KING:
            continue

        enemy = not piece.color
        atk_count = len(board.attackers(enemy, sq))
        def_count = len(board.attackers(piece.color, sq))
        is_pinned = board.is_pinned(piece.color, sq)

        if (
            piece.piece_type != chess.PAWN
            and not _is_untouched_corner_rook(board, sq, piece, atk_count)
            and (def_count == 0 or atk_count > def_count)
        ):
            loose_pieces.append(
                LoosePieceInfo(
                    square=chess.square_name(sq),
                    piece=piece.symbol(),
                    color="white" if piece.color == chess.WHITE else "black",
                    attackers=atk_count,
                    defenders=def_count,
                    is_hanging=atk_count > 0 and (def_count == 0 or atk_count > def_count),
                    is_pinned=is_pinned,
                )
            )

        # Detect aligned friendly sliding-piece batteries (R+R, Q+R, Q+B, B+B)
        if piece.piece_type in (chess.QUEEN, chess.ROOK, chess.BISHOP):
            for other_sq in chess.SQUARES:
                if other_sq <= sq:
                    continue
                other = board.piece_at(other_sq)
                if not other or other.color != piece.color:
                    continue
                if other.piece_type not in (chess.QUEEN, chess.ROOK, chess.BISHOP):
                    continue
                ray_bb = chess.ray(sq, other_sq)
                if not ray_bb:
                    continue
                between_bb = chess.between(sq, other_sq)
                # Ensure no pieces obstruct between them
                if between_bb & board.occupied:
                    continue
                file_aligned = chess.square_file(sq) == chess.square_file(other_sq)
                rank_aligned = chess.square_rank(sq) == chess.square_rank(other_sq)
                orthogonal = file_aligned or rank_aligned
                compat = (
                    (orthogonal and piece.piece_type in (chess.ROOK, chess.QUEEN) and other.piece_type in (chess.ROOK, chess.QUEEN))
                    or (not orthogonal and piece.piece_type in (chess.BISHOP, chess.QUEEN) and other.piece_type in (chess.BISHOP, chess.QUEEN))
                )
                if not compat:
                    continue
                ray_squares = [chess.square_name(s) for s in chess.SquareSet(ray_bb)]
                battery_rays.append(
                    BatteryRayInfo(
                        from_square=chess.square_name(sq),
                        to_square=chess.square_name(other_sq),
                        piece=f"{piece.symbol()}+{other.symbol()}",
                        color="white" if piece.color == chess.WHITE else "black",
                        ray_squares=ray_squares,
                    )
                )

    opened_lines: list[str] = []
    if req.last_move_uci:
        try:
            mv = chess.Move.from_uci(req.last_move_uci.strip().lower())
            orig_file = chess.FILE_NAMES[chess.square_file(mv.from_square)]
            orig_rank = chess.RANK_NAMES[chess.square_rank(mv.from_square)]
            dest_name = chess.square_name(mv.to_square)
            opened_lines.append(f"Vacated {chess.square_name(mv.from_square)} (file {orig_file}, rank {orig_rank})")
            opened_lines.append(f"New piece presence on {dest_name}")
            if board.is_check():
                opened_lines.append("Move delivered check — inspect escape and blocking squares")
        except ValueError:
            opened_lines.append("Could not parse last move UCI for line analysis")

    return VisionAnalyzeResponse(
        fen=board.fen(),
        turn="white" if board.turn == chess.WHITE else "black",
        loose_pieces=loose_pieces,
        battery_rays=battery_rays,
        opened_lines=opened_lines,
    )
