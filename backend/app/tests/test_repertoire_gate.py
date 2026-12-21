"""Unit tests for Task 0.2: Progressive Gate 1/2/3+ Repertoire & Impact-Gated Deviation Filter."""

from __future__ import annotations

import time
from uuid import uuid4

import chess
import jwt
import pytest
from fastapi.testclient import TestClient

from app.api.v1.repertoire import (
    CanonicalRepertoireNode,
    compute_progressive_gate_state,
    detect_opening_deviation,
    evaluate_deviation_impact,
    filter_configured_repertoire,
)
from app.core.config import get_settings
from app.main import app

TEST_JWT_SECRET = "synthetic-gate-test-jwt-secret-min-32bytes"


def _make_node(
    node_id: str,
    eco: str,
    color: str,
    moves_san: list[str],
    *,
    source_type: str = "study",
    clean_games: int = 0,
) -> CanonicalRepertoireNode:
    board = chess.Board()
    uci_list: list[str] = []
    for san in moves_san:
        mv = board.parse_san(san)
        uci_list.append(mv.uci())
        board.push(mv)
    return CanonicalRepertoireNode(
        id=node_id,
        eco=eco,
        name=f"Opening {eco}",
        color=color,  # type: ignore[arg-type]
        source_type=source_type,  # type: ignore[arg-type]
        pgn_line=" ".join(moves_san),
        moves_san=moves_san,
        moves_uci=uci_list,
        verified_clean_games=clean_games,
    )


def test_filter_configured_repertoire_caps_to_2_to_4_openings() -> None:
    nodes = [
        _make_node("n1", "C44", "white", ["e4", "e5", "Nf3", "Nc6"], clean_games=1),
        _make_node("n2", "B20", "black", ["e4", "c5", "Nf3", "d6"], clean_games=2),
        _make_node("n3", "D30", "white", ["d4", "d5", "c4", "e6"], clean_games=3),
        _make_node("n4", "C65", "black", ["e4", "e5", "Nf3", "Nc6"], clean_games=0),
        _make_node("n5", "A04", "white", ["Nf3", "d5", "g3", "Nf6"], clean_games=0),
        _make_node("n6", "E60", "black", ["d4", "Nf6", "c4", "g6"], clean_games=0),
    ]

    default_filtered = filter_configured_repertoire(nodes)
    assert len(default_filtered) == 4

    configured = filter_configured_repertoire(
        nodes, configured_keys=["C44::white", "B20::black", "E60::black"]
    )
    assert [n.eco for n in configured] == ["C44", "B20", "E60"]


def test_progressive_gate_state_transitions() -> None:
    # 18-ply line spans Gate 1 (1-10), Gate 2 (11-16), and Gate 3+ (17+)
    g1_only = compute_progressive_gate_state(total_plies=18, gate1_mastery_pct=84)
    assert g1_only.active_gate == 1
    assert g1_only.unlocked_gates == [1]
    assert g1_only.active_ply_cap == 10
    assert g1_only.next_unlock_requirement is not None

    g2_unlocked = compute_progressive_gate_state(total_plies=18, gate1_mastery_pct=85)
    assert g2_unlocked.active_gate == 2
    assert g2_unlocked.unlocked_gates == [1, 2]
    assert g2_unlocked.active_ply_cap == 16

    g3_unlocked = compute_progressive_gate_state(
        total_plies=18, gate1_mastery_pct=90, gate2_mastery_pct=88
    )
    assert g3_unlocked.active_gate == 3
    assert g3_unlocked.unlocked_gates == [1, 2, 3]
    assert g3_unlocked.active_ply_cap == 24
    assert g3_unlocked.next_unlock_requirement is None


def test_evaluate_deviation_impact_thresholds() -> None:
    assert evaluate_deviation_impact(is_transposition=True).flagged is False
    assert (
        evaluate_deviation_impact(is_transposition=True).reason == "cosmetic_transposition"
    )

    sound = evaluate_deviation_impact(cp_loss=30)
    assert sound.flagged is False
    assert sound.reason == "sound_creative_plan"

    minor = evaluate_deviation_impact(cp_loss=75)
    assert minor.flagged is False
    assert minor.reason == "minor_inaccuracy"

    mistake = evaluate_deviation_impact(cp_loss=120)
    assert mistake.flagged is True
    assert mistake.severity == "mistake"

    blunder = evaluate_deviation_impact(cp_loss=260)
    assert blunder.flagged is True
    assert blunder.severity == "blunder"

    mate = evaluate_deviation_impact(mate_for_opponent=3)
    assert mate.flagged is True
    assert mate.tactical_refutation is True
    assert mate.severity == "blunder"


def test_cosmetic_transposition_ignored_without_flagging_deviation() -> None:
    # Canonical line: 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5
    node = _make_node("ital", "C50", "white", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"])
    # Played move order transposes cleanly to same position after 3...Nc6 (1. e4 e5 2. Bc4 Bc5 3. Nf3 Nc6)
    pgn = "1. e4 e5 2. Bc4 Bc5 3. Nf3 Nc6 *"
    dev, clean = detect_opening_deviation(
        pgn_text=pgn,
        player_color="white",
        canonical_nodes=[node],
    )
    assert dev is None
    assert "ital" in clean


def test_embedded_eval_respects_sound_creative_plan_and_flags_large_drop() -> None:
    node = _make_node("sc", "C44", "black", ["e4", "e5", "Nf3", "Nc6", "d4", "exd4"])

    # Sound creative sideline with only 25 cp loss -> MUST be ignored
    sound_pgn = (
        "1. e4 {[%eval +0.20]} e5 {[%eval +0.25]} "
        "2. Nf3 {[%eval +0.30]} Nc6 {[%eval +0.35]} "
        "3. d4 {[%eval +0.40]} d6 {[%eval +0.65]} *"
    )
    dev_sound, _ = detect_opening_deviation(
        pgn_text=sound_pgn,
        player_color="black",
        canonical_nodes=[node],
    )
    assert dev_sound is None

    # Blunderous sideline dropping 160 cp -> MUST be flagged with engine_verified=True
    blunder_pgn = (
        "1. e4 {[%eval +0.20]} e5 {[%eval +0.25]} "
        "2. Nf3 {[%eval +0.30]} Nc6 {[%eval +0.35]} "
        "3. d4 {[%eval +0.40]} h6 {[%eval +2.00]} *"
    )
    dev_blunder, _ = detect_opening_deviation(
        pgn_text=blunder_pgn,
        player_color="black",
        canonical_nodes=[node],
    )
    assert dev_blunder is not None
    assert dev_blunder.engine_verified is True
    assert dev_blunder.cp_loss == 160
    assert dev_blunder.severity == "mistake"

    # Forced mate against player -> MUST be flagged as tactical refutation blunder
    mate_pgn = (
        "1. e4 {[%eval +0.20]} e5 {[%eval +0.25]} "
        "2. Nf3 {[%eval +0.30]} Nc6 {[%eval +0.35]} "
        "3. d4 {[%eval +0.40]} f6 {[%eval #3]} *"
    )
    dev_mate, _ = detect_opening_deviation(
        pgn_text=mate_pgn,
        player_color="black",
        canonical_nodes=[node],
    )
    assert dev_mate is not None
    assert dev_mate.tactical_refutation is True
    assert dev_mate.severity == "blunder"


def test_gate_state_endpoint_authenticated(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SUPABASE_JWT_SECRET", TEST_JWT_SECRET)
    get_settings.cache_clear()
    token = jwt.encode(
        {
            "sub": str(uuid4()),
            "aud": "authenticated",
            "iat": int(time.time()),
            "exp": int(time.time()) + 3600,
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )
    try:
        client = TestClient(app)
        res = client.post(
            "/api/v1/repertoire/gate-state",
            json={"total_plies": 20, "gate1_mastery_pct": 90, "gate2_mastery_pct": 40},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["active_gate"] == 2
        assert data["unlocked_gates"] == [1, 2]
        assert data["active_ply_cap"] == 16
    finally:
        get_settings.cache_clear()
