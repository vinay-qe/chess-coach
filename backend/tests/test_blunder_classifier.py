"""Unit and API tests for Task 1.5 blunder classifier & Task 1.3 SQL migration."""

from pathlib import Path
from uuid import uuid4

import chess
import pytest
from fastapi.testclient import TestClient

from app.api.v1.deps import current_user
from app.core.blunder_classifier import (
    MICRO_FIX_PRESCRIPTIONS,
    BlunderClassificationInput,
    classify_decision_calibration,
    classify_mistake,
    classify_severity_tier,
    summarize_blunder_dna,
)
from app.core.security import AuthUser
from app.main import app

client = TestClient(app)


def _board_from_sans(*sans: str) -> chess.Board:
    board = chess.Board()
    for san in sans:
        board.push_san(san)
    return board


def _empty_endgame_board() -> chess.Board:
    board = chess.Board()
    board.clear()
    board.set_piece_at(chess.E1, chess.Piece(chess.KING, chess.WHITE))
    board.set_piece_at(chess.E8, chess.Piece(chess.KING, chess.BLACK))
    board.set_piece_at(chess.A1, chess.Piece(chess.ROOK, chess.WHITE))
    board.set_piece_at(chess.A8, chess.Piece(chess.ROOK, chess.BLACK))
    board.set_piece_at(chess.E4, chess.Piece(chess.PAWN, chess.WHITE))
    board.turn = chess.WHITE
    return board


@pytest.fixture()
def _override_auth() -> None:
    app.dependency_overrides[current_user] = lambda: AuthUser(
        id=str(uuid4()), email=None, token="synthetic-test-token"
    )
    try:
        yield
    finally:
        app.dependency_overrides.pop(current_user, None)


def test_micro_fix_prescriptions_cover_all_families_and_hope_subtypes() -> None:
    expected_keys = {
        "hanging_material",
        "one_move_tactical",
        "calculation_collapse",
        "missed_opponent_threat",
        "king_safety",
        "opening_time_loss",
        "endgame_technique",
        "time_trouble",
        "psychological",
        "hope_chess_trap_based",
        "hope_chess_overpressing",
    }
    assert expected_keys.issubset(set(MICRO_FIX_PRESCRIPTIONS.keys()))
    for key in expected_keys:
        assert MICRO_FIX_PRESCRIPTIONS[key].strip()


def test_severity_tier_ladder() -> None:
    assert classify_severity_tier(45) == "small_slip"
    assert classify_severity_tier(120) == "strategic_mistake"
    assert classify_severity_tier(250) == "clear_blunder"
    assert classify_severity_tier(360) == "decisive_collapse"
    assert classify_severity_tier(80, mate_swing=True) == "decisive_collapse"


def test_decision_calibration_outcomes() -> None:
    assert (
        classify_decision_calibration(
            volatility=65.0,
            top_line_spread_cp=150,
            clock_delta_sec=4,
            cp_loss=200,
        )
        == "over_trusted_intuition"
    )
    assert (
        classify_decision_calibration(
            volatility=20.0,
            top_line_spread_cp=10,
            clock_delta_sec=60,
            cp_loss=40,
        )
        == "over_calculating"
    )
    assert (
        classify_decision_calibration(
            volatility=40.0,
            top_line_spread_cp=50,
            clock_delta_sec=18,
            cp_loss=60,
        )
        == "calibrated"
    )


def test_all_nine_mistake_families() -> None:
    # 1. time_trouble
    start = _board_from_sans("e4", "e5")
    res_time = classify_mistake(
        BlunderClassificationInput(
            fen_before=start.fen(),
            played_move="Nf3",
            cp_loss=220,
            ply=3,
            clock_remaining_sec=18,
        )
    )
    assert res_time.mistake_family == "time_trouble"

    # 2. psychological
    res_psych = classify_mistake(
        BlunderClassificationInput(
            fen_before=start.fen(),
            played_move="Nf3",
            cp_loss=210,
            ply=3,
            prev_move_was_blunder=True,
        )
    )
    assert res_psych.mistake_family == "psychological"

    # 3. endgame_technique
    endgame = _empty_endgame_board()
    res_end = classify_mistake(
        BlunderClassificationInput(
            fen_before=endgame.fen(),
            played_move="Ra2",
            cp_loss=180,
            ply=60,
        )
    )
    assert res_end.mistake_family == "endgame_technique"

    # 4. king_safety (mate swing)
    res_king = classify_mistake(
        BlunderClassificationInput(
            fen_before=start.fen(),
            played_move="Qh5",
            cp_loss=400,
            mate_swing=True,
            ply=25,
        )
    )
    assert res_king.mistake_family == "king_safety"
    assert res_king.severity_tier == "decisive_collapse"

    # 5. missed_opponent_threat (black knight on e4 is attacked by Qe2 and undefended; black ignores it)
    threat_board = _board_from_sans("e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4", "Qe2")
    res_threat = classify_mistake(
        BlunderClassificationInput(
            fen_before=threat_board.fen(),
            played_move="a6",
            cp_loss=300,
            ply=22,
        )
    )
    assert res_threat.mistake_family == "missed_opponent_threat"

    # 6. hanging_material (white plays Nxe5 leaving knight attacked by Nc6 and undefended)
    hang_board = _board_from_sans("e4", "e5", "Nf3", "Nc6")
    res_hang = classify_mistake(
        BlunderClassificationInput(
            fen_before=hang_board.fen(),
            played_move="Nxe5",
            cp_loss=280,
            ply=22,
        )
    )
    assert res_hang.mistake_family == "hanging_material"

    # 7. one_move_tactical (via tactical_motif)
    res_tact = classify_mistake(
        BlunderClassificationInput(
            fen_before=start.fen(),
            played_move="Nf3",
            cp_loss=220,
            ply=24,
            tactical_motif="fork",
        )
    )
    assert res_tact.mistake_family == "one_move_tactical"

    # 8. opening_time_loss
    res_open = classify_mistake(
        BlunderClassificationInput(
            fen_before=start.fen(),
            played_move="Nf3",
            cp_loss=110,
            ply=8,
        )
    )
    assert res_open.mistake_family == "opening_time_loss"

    # 9. calculation_collapse (middlegame ply > 20, quiet/no hanging/no motif)
    res_calc = classify_mistake(
        BlunderClassificationInput(
            fen_before=start.fen(),
            played_move="a3",
            cp_loss=180,
            ply=30,
        )
    )
    assert res_calc.mistake_family == "calculation_collapse"


def test_hope_chess_subtypes() -> None:
    board = _board_from_sans("e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6")
    # Trap-based hope chess via motif
    trap_res = classify_mistake(
        BlunderClassificationInput(
            fen_before=board.fen(),
            played_move="Bxf7+",
            eval_before_cp=20,
            cp_loss=220,
            ply=22,
            tactical_motif="hope_chess_trap_based",
        )
    )
    assert trap_res.hope_chess_subtype == "hope_chess_trap_based"
    assert trap_res.micro_fix == MICRO_FIX_PRESCRIPTIONS["hope_chess_trap_based"]

    # Overpressing hope chess: winning/better position (+150) + forcing capture losing 200+ cp
    over_res = classify_mistake(
        BlunderClassificationInput(
            fen_before=board.fen(),
            played_move="Bxf7+",
            eval_before_cp=150,
            cp_loss=240,
            ply=22,
        )
    )
    assert over_res.hope_chess_subtype == "hope_chess_overpressing"
    assert over_res.micro_fix == MICRO_FIX_PRESCRIPTIONS["hope_chess_overpressing"]


def test_summarize_blunder_dna() -> None:
    board = _board_from_sans("e4", "e5", "Nf3", "Nc6")
    items = [
        classify_mistake(
            BlunderClassificationInput(
                fen_before=board.fen(),
                played_move="Nxe5",
                cp_loss=280,
                ply=22,
                top_line_spread_cp=160,
                clock_delta_sec=3,
            )
        ),
        classify_mistake(
            BlunderClassificationInput(
                fen_before=board.fen(),
                played_move="Nxe5",
                cp_loss=370,
                ply=24,
                eval_before_cp=120,
                top_line_spread_cp=180,
                clock_delta_sec=4,
            )
        ),
        classify_mistake(
            BlunderClassificationInput(
                fen_before=board.fen(),
                played_move="a3",
                cp_loss=90,
                ply=30,
            )
        ),
    ]
    summary = summarize_blunder_dna(items)
    assert summary.sample_size == 3
    assert summary.top_families[0].family == "hanging_material"
    assert summary.top_families[0].count == 2
    assert summary.severity_ladder["small_slip"] == 1
    assert summary.severity_ladder["clear_blunder"] == 1
    assert summary.severity_ladder["decisive_collapse"] == 1
    assert summary.hope_chess_counts["hope_chess_overpressing"] == 1
    assert summary.calibration_badge == "Forcing Discipline"
    assert summary.primary_micro_fix == MICRO_FIX_PRESCRIPTIONS["hanging_material"]


def test_classify_mistakes_endpoint_auth_required() -> None:
    board = _board_from_sans("e4", "e5")
    res = client.post(
        "/api/v1/games/classify-mistakes",
        json={
            "items": [
                {
                    "fen_before": board.fen(),
                    "played_move": "Nf3",
                    "cp_loss": 120,
                    "ply": 10,
                }
            ]
        },
    )
    assert res.status_code in (401, 403)


def test_classify_mistakes_endpoint_success_and_invalid_fen(_override_auth: None) -> None:
    board = _board_from_sans("e4", "e5", "Nf3", "Nc6")
    res = client.post(
        "/api/v1/games/classify-mistakes",
        json={
            "items": [
                {
                    "fen_before": board.fen(),
                    "played_move": "Nxe5",
                    "cp_loss": 260,
                    "ply": 22,
                    "clock_delta_sec": 4,
                    "top_line_spread_cp": 150,
                }
            ]
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert len(body["classifications"]) == 1
    assert body["classifications"][0]["mistake_family"] == "hanging_material"
    assert body["classifications"][0]["severity_tier"] == "clear_blunder"
    assert body["dna_summary"]["sample_size"] == 1
    assert body["dna_summary"]["top_families"][0]["family"] == "hanging_material"

    bad = client.post(
        "/api/v1/games/classify-mistakes",
        json={
            "items": [
                {
                    "fen_before": "not-a-valid-fen",
                    "played_move": "Nf3",
                    "cp_loss": 100,
                }
            ]
        },
    )
    assert bad.status_code == 422


def test_migration_sql_contains_taxonomy_federation_and_rls() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    sql_path = (
        repo_root
        / "supabase"
        / "migrations"
        / "20261223_blunder_taxonomy_and_country_fed.sql"
    )
    assert sql_path.exists()
    sql = sql_path.read_text(encoding="utf-8").lower()
    for col in (
        "mistake_family",
        "hope_chess_subtype",
        "severity_tier",
        "decision_calibration",
        "position_volatility",
        "clock_delta_sec",
        "country_code",
        "primary_federation",
        "uscf_id",
        "ecf_id",
        "federation_membership_active",
    ):
        assert col in sql, f"Missing column {col} in migration"

    assert "alter table public.mistakes enable row level security;" in sql
    assert "alter table public.profiles enable row level security;" in sql
