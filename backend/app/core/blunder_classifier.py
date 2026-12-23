"""Deterministic 9-family root-cause blunder classifier, Hope Chess sub-types,
4-tier severity ladder, and forcing vs. quiet decision calibration (Task 1.5).

Uses python-chess attack/defense bitboards, Stockfish evaluation deltas, ply/phase
signals, and clock timestamps. Zero hardcoded FEN strings or canned game lines.
"""

from __future__ import annotations

from collections import Counter
from typing import Literal

import chess
from pydantic import BaseModel, Field

MistakeFamily = Literal[
    "hanging_material",
    "one_move_tactical",
    "calculation_collapse",
    "missed_opponent_threat",
    "king_safety",
    "opening_time_loss",
    "endgame_technique",
    "time_trouble",
    "psychological",
]

HopeChessSubtype = Literal[
    "hope_chess_trap_based",
    "hope_chess_overpressing",
]

SeverityTier = Literal[
    "small_slip",
    "strategic_mistake",
    "clear_blunder",
    "decisive_collapse",
]

DecisionCalibration = Literal[
    "over_trusted_intuition",
    "over_calculating",
    "calibrated",
]

PIECE_VALUES: dict[chess.PieceType, int] = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
}

MISTAKE_FAMILY_LABELS: dict[MistakeFamily, str] = {
    "hanging_material": "Hanging Material",
    "one_move_tactical": "1-Move Tactical Blind Spot",
    "calculation_collapse": "Calculation Collapse",
    "missed_opponent_threat": "Missed Opponent Threat",
    "king_safety": "King Safety Breakdown",
    "opening_time_loss": "Opening Time Loss",
    "endgame_technique": "Endgame Technique",
    "time_trouble": "Time Trouble Error",
    "psychological": "Psychological / Tilt",
}

MICRO_FIX_PRESCRIPTIONS: dict[str, str] = {
    "hanging_material": "Run a 3-second loose-piece scan before moving: check every undefended piece and pawn after your candidate move.",
    "one_move_tactical": "Verify all opponent checks, captures, and direct forks on the next ply before releasing your piece.",
    "calculation_collapse": "Stop after 2 candidate moves and verify the opponent's strongest defensive reply rather than optimistic lines.",
    "missed_opponent_threat": "Ask 'What changed?' after your opponent's last move and address their sharpest threat before pushing your plan.",
    "king_safety": "Count attackers vs. defenders around your king before opening the center or advancing wing pawns.",
    "opening_time_loss": "Prioritize rapid development, center control, and castling over premature flank attacks or moving one piece twice.",
    "endgame_technique": "Activate your king immediately, secure passed pawns, and compare simplification trades carefully.",
    "time_trouble": "Use a faster candidate filter on quiet moves (under 15s) to preserve calculation budget for sharp moments.",
    "psychological": "Pause 10 seconds after a mistake to reset focus and play objective candidate moves instead of chasing compensation.",
    "hope_chess_trap_based": "Assume your opponent plays their calmest defensive reply — discard any trick that loses tempo when refuted.",
    "hope_chess_overpressing": "Respect simplification when equal or ahead; convert solid edges cleanly instead of forcing unsound complications.",
}


class BlunderClassificationInput(BaseModel):
    fen_before: str
    played_move: str  # SAN or UCI
    best_move: str | None = None
    eval_before_cp: int | None = None
    eval_after_cp: int | None = None
    cp_loss: int | None = None
    mate_swing: bool = False
    ply: int = Field(default=1, ge=1)
    top_line_spread_cp: int | None = None  # Top Line #1 minus Top Line #2 cp
    clock_remaining_sec: int | None = Field(default=None, ge=0)
    clock_delta_sec: int | None = Field(default=None, ge=0)
    prev_move_was_blunder: bool = False
    tactical_motif: str | None = None


class BlunderClassification(BaseModel):
    mistake_family: MistakeFamily
    family_label: str
    hope_chess_subtype: HopeChessSubtype | None = None
    severity_tier: SeverityTier
    decision_calibration: DecisionCalibration
    position_volatility: float = Field(ge=0.0, le=100.0)
    clock_delta_sec: int | None = None
    cp_loss: int
    micro_fix: str


class BlunderFamilyCount(BaseModel):
    family: MistakeFamily
    label: str
    count: int
    share_pct: int
    micro_fix: str


class BlunderDnaSummary(BaseModel):
    sample_size: int
    top_families: list[BlunderFamilyCount]
    severity_ladder: dict[SeverityTier, int]
    hope_chess_counts: dict[HopeChessSubtype, int]
    calibration_counts: dict[DecisionCalibration, int]
    calibration_badge: str
    calibration_note: str
    primary_micro_fix: str


def classify_severity_tier(cp_loss: int, mate_swing: bool = False) -> SeverityTier:
    if mate_swing or cp_loss >= 350:
        return "decisive_collapse"
    if cp_loss >= 200:
        return "clear_blunder"
    if cp_loss >= 100:
        return "strategic_mistake"
    return "small_slip"


def _non_king_material(board: chess.Board) -> int:
    total = 0
    for sq in chess.SQUARES:
        piece = board.piece_at(sq)
        if piece is not None:
            total += PIECE_VALUES[piece.piece_type]
    return total


def _parse_move(board: chess.Board, raw: str | None) -> chess.Move | None:
    if not raw:
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        mv = chess.Move.from_uci(text)
        if mv in board.legal_moves:
            return mv
    except ValueError:
        pass
    try:
        return board.parse_san(text)
    except ValueError:
        return None


def _king_ring_attackers(board: chess.Board, color: chess.Color) -> int:
    king_sq = board.king(color)
    if king_sq is None:
        return 0
    opponent = not color
    ring = board.attacks(king_sq) | chess.SquareSet([king_sq])
    attackers: set[chess.Square] = set()
    for sq in ring:
        for att_sq in board.attackers(opponent, sq):
            attackers.add(att_sq)
    return len(attackers)


def _has_hanging_piece_after(board_after: chess.Board, moved_color: chess.Color) -> bool:
    opponent = not moved_color
    for sq in chess.SQUARES:
        piece = board_after.piece_at(sq)
        if piece is None or piece.color != moved_color or piece.piece_type == chess.KING:
            continue
        opp_attackers = board_after.attackers(opponent, sq)
        if not opp_attackers:
            continue
        own_defenders = board_after.attackers(moved_color, sq)
        if not own_defenders and PIECE_VALUES[piece.piece_type] >= 1:
            return True
        if own_defenders:
            min_attacker = min(
                PIECE_VALUES[board_after.piece_at(a).piece_type]
                for a in opp_attackers
                if board_after.piece_at(a) is not None
            )
            if min_attacker < PIECE_VALUES[piece.piece_type]:
                return True
    return False


def _has_unaddressed_opponent_threat(
    board_before: chess.Board,
    board_after: chess.Board,
    moved_color: chess.Color,
) -> bool:
    opponent = not moved_color
    # Did opponent already attack an undefended valuable piece that remains hanging?
    for sq in chess.SQUARES:
        before_piece = board_before.piece_at(sq)
        after_piece = board_after.piece_at(sq)
        if (
            before_piece is None
            or after_piece is None
            or before_piece.color != moved_color
            or after_piece.color != moved_color
            or before_piece.piece_type != after_piece.piece_type
            or before_piece.piece_type == chess.KING
            or PIECE_VALUES[before_piece.piece_type] < 3
        ):
            continue
        before_attacked = bool(board_before.attackers(opponent, sq))
        after_attacked = bool(board_after.attackers(opponent, sq))
        after_defended = bool(board_after.attackers(moved_color, sq))
        if before_attacked and after_attacked and not after_defended:
            return True
    return False


def compute_position_volatility(
    board: chess.Board,
    top_line_spread_cp: int | None = None,
) -> float:
    legal = list(board.legal_moves)
    if not legal:
        return 0.0
    forcing = sum(1 for mv in legal if board.is_capture(mv) or board.gives_check(mv))
    forcing_ratio = forcing / len(legal)
    forcing_score = min(65.0, forcing_ratio * 180.0)
    if board.is_check():
        forcing_score = min(70.0, forcing_score + 20.0)
    spread_score = 0.0
    if top_line_spread_cp is not None:
        spread_score = min(35.0, max(0.0, float(top_line_spread_cp)) / 6.0)
    return round(min(100.0, forcing_score + spread_score), 2)


def classify_decision_calibration(
    volatility: float,
    top_line_spread_cp: int | None,
    clock_delta_sec: int | None,
    cp_loss: int,
) -> DecisionCalibration:
    if clock_delta_sec is not None:
        sharp = volatility >= 55.0 or (
            top_line_spread_cp is not None and top_line_spread_cp >= 120
        )
        if clock_delta_sec <= 6 and sharp and cp_loss >= 150:
            return "over_trusted_intuition"
        quiet = volatility <= 35.0 and (
            top_line_spread_cp is not None and top_line_spread_cp <= 25
        )
        if clock_delta_sec >= 45 and quiet:
            return "over_calculating"
    return "calibrated"


def _detect_hope_chess_subtype(
    board_before: chess.Board,
    played_move: chess.Move,
    eval_before_cp: int | None,
    cp_loss: int,
    volatility: float,
    motif: str,
) -> HopeChessSubtype | None:
    is_forcing_played = board_before.is_capture(played_move) or board_before.gives_check(
        played_move
    )
    if motif in ("hope_chess", "hope_chess_trap_based", "trapped_piece"):
        return "hope_chess_trap_based"
    if motif == "hope_chess_overpressing":
        return "hope_chess_overpressing"
    if eval_before_cp is not None and eval_before_cp >= 100 and cp_loss >= 150 and is_forcing_played:
        return "hope_chess_overpressing"
    if (
        cp_loss >= 160
        and is_forcing_played
        and volatility >= 45.0
        and eval_before_cp is not None
        and eval_before_cp < 100
    ):
        return "hope_chess_trap_based"
    return None


def classify_mistake(inp: BlunderClassificationInput) -> BlunderClassification:
    board = chess.Board(inp.fen_before)
    moved_color = board.turn
    played_move = _parse_move(board, inp.played_move)

    cp_loss = inp.cp_loss
    if cp_loss is None:
        if inp.eval_before_cp is not None and inp.eval_after_cp is not None:
            cp_loss = max(0, inp.eval_before_cp - inp.eval_after_cp)
        else:
            cp_loss = 0
    cp_loss = max(0, cp_loss)

    severity_tier = classify_severity_tier(cp_loss, mate_swing=inp.mate_swing)
    volatility = compute_position_volatility(board, inp.top_line_spread_cp)
    calibration = classify_decision_calibration(
        volatility=volatility,
        top_line_spread_cp=inp.top_line_spread_cp,
        clock_delta_sec=inp.clock_delta_sec,
        cp_loss=cp_loss,
    )

    board_after = board.copy()
    if played_move is not None:
        board_after.push(played_move)

    motif = (inp.tactical_motif or "").strip().lower()
    hope_subtype = (
        _detect_hope_chess_subtype(
            board_before=board,
            played_move=played_move,
            eval_before_cp=inp.eval_before_cp,
            cp_loss=cp_loss,
            volatility=volatility,
            motif=motif,
        )
        if played_move is not None
        else None
    )

    king_attackers_before = _king_ring_attackers(board, moved_color)
    king_attackers_after = _king_ring_attackers(board_after, moved_color)
    non_king_mat = _non_king_material(board)
    moved_piece = (
        board.piece_at(played_move.from_square) if played_move is not None else None
    )

    # Deterministic priority waterfall across the 9 Mistake Families.
    if inp.clock_remaining_sec is not None and inp.clock_remaining_sec <= 30:
        family: MistakeFamily = "time_trouble"
    elif inp.prev_move_was_blunder and cp_loss >= 150:
        family = "psychological"
    elif non_king_mat <= 14:
        family = "endgame_technique"
    elif (
        inp.mate_swing
        or king_attackers_after >= max(2, king_attackers_before + 1)
        or (
            moved_piece is not None
            and moved_piece.piece_type == chess.PAWN
            and chess.square_file(played_move.from_square) in (5, 6, 7)
            and board.king(moved_color) is not None
            and chess.square_file(board.king(moved_color)) >= 5
            and cp_loss >= 120
        )
    ):
        family = "king_safety"
    elif played_move is not None and _has_unaddressed_opponent_threat(
        board, board_after, moved_color
    ):
        family = "missed_opponent_threat"
    elif played_move is not None and _has_hanging_piece_after(board_after, moved_color):
        family = "hanging_material"
    elif motif in ("fork", "pin", "skewer", "discovered_attack", "back_rank", "one_move_tactical") or (
        played_move is not None and board.is_pinned(moved_color, played_move.from_square)
    ):
        family = "one_move_tactical"
    elif inp.ply <= 20 and cp_loss >= 80:
        family = "opening_time_loss"
    else:
        family = "calculation_collapse"

    micro_fix = MICRO_FIX_PRESCRIPTIONS.get(
        hope_subtype or family, MICRO_FIX_PRESCRIPTIONS[family]
    )

    return BlunderClassification(
        mistake_family=family,
        family_label=MISTAKE_FAMILY_LABELS[family],
        hope_chess_subtype=hope_subtype,
        severity_tier=severity_tier,
        decision_calibration=calibration,
        position_volatility=volatility,
        clock_delta_sec=inp.clock_delta_sec,
        cp_loss=cp_loss,
        micro_fix=micro_fix,
    )


def summarize_blunder_dna(items: list[BlunderClassification]) -> BlunderDnaSummary:
    sample_size = len(items)
    family_counts = Counter(item.mistake_family for item in items)
    severity_ladder: dict[SeverityTier, int] = {
        "small_slip": 0,
        "strategic_mistake": 0,
        "clear_blunder": 0,
        "decisive_collapse": 0,
    }
    hope_counts: dict[HopeChessSubtype, int] = {
        "hope_chess_trap_based": 0,
        "hope_chess_overpressing": 0,
    }
    cal_counts: dict[DecisionCalibration, int] = {
        "over_trusted_intuition": 0,
        "over_calculating": 0,
        "calibrated": 0,
    }

    for item in items:
        severity_ladder[item.severity_tier] += 1
        if item.hope_chess_subtype is not None:
            hope_counts[item.hope_chess_subtype] += 1
        cal_counts[item.decision_calibration] += 1

    top_families = [
        BlunderFamilyCount(
            family=fam,
            label=MISTAKE_FAMILY_LABELS[fam],
            count=cnt,
            share_pct=round((cnt / sample_size) * 100) if sample_size else 0,
            micro_fix=MICRO_FIX_PRESCRIPTIONS[fam],
        )
        for fam, cnt in family_counts.most_common(3)
    ]

    if cal_counts["over_trusted_intuition"] > cal_counts["over_calculating"] and cal_counts["over_trusted_intuition"] > 0:
        cal_badge = "Forcing Discipline"
        cal_note = "Sharp positions were played too quickly — slow down when checks, captures, or Top Line spreads spike."
    elif cal_counts["over_calculating"] > 0:
        cal_badge = "Quiet Pace"
        cal_note = "Long thinks occurred in quiet positions (Top Lines within 25 cp) — save time for forcing moments."
    else:
        cal_badge = "Calibrated"
        cal_note = "Move pace aligns well with position volatility across your recent serious mistakes."

    primary_micro_fix = (
        top_families[0].micro_fix
        if top_families
        else "Import or sync recent games to build your personalized Blunder DNA prescription."
    )

    return BlunderDnaSummary(
        sample_size=sample_size,
        top_families=top_families,
        severity_ladder=severity_ladder,
        hope_chess_counts=hope_counts,
        calibration_counts=cal_counts,
        calibration_badge=cal_badge,
        calibration_note=cal_note,
        primary_micro_fix=primary_micro_fix,
    )
