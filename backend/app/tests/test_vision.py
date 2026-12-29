"""Tests for Board-Vision bitboard endpoints (Task 3.10).

Constructs all boards via python-chess move replay (zero hardcoded FEN literals).
"""

from __future__ import annotations

import chess
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_coordinate_sprint_deterministic_and_bitboard_parity():
    r1 = client.get("/api/v1/vision/coordinate-sprint?count=20&seed=42")
    assert r1.status_code == 200
    data1 = r1.json()
    assert data1["count"] == 20
    assert len(data1["targets"]) == 20

    r2 = client.get("/api/v1/vision/coordinate-sprint?count=20&seed=42")
    assert r2.status_code == 200
    assert r1.json()["targets"] == r2.json()["targets"]

    for t in data1["targets"]:
        sq = chess.parse_square(t["square"])
        expected_light = bool(chess.BB_SQUARES[sq] & chess.BB_LIGHT_SQUARES)
        assert t["color"] == ("light" if expected_light else "dark")
        assert t["bitboard_mask"].startswith("0x")
        assert t["is_center"] == bool(chess.BB_SQUARES[sq] & chess.BB_CENTER)


def test_vision_analyze_detects_loose_pieces_and_opened_lines():
    board = chess.Board()
    for san in ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "O-O"]:
        board.push_san(san)

    resp = client.post(
        "/api/v1/vision/analyze",
        json={"fen": board.fen(), "last_move_uci": "e8g8"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["turn"] == "white"
    assert isinstance(data["loose_pieces"], list)
    assert isinstance(data["battery_rays"], list)
    assert any("Vacated e8" in line for line in data["opened_lines"])


def test_vision_analyze_detects_rook_battery_ray():
    board = chess.Board()
    board.clear_board()
    board.set_piece_at(chess.E1, chess.Piece(chess.KING, chess.WHITE))
    board.set_piece_at(chess.E8, chess.Piece(chess.KING, chess.BLACK))
    board.set_piece_at(chess.D1, chess.Piece(chess.ROOK, chess.WHITE))
    board.set_piece_at(chess.D4, chess.Piece(chess.ROOK, chess.WHITE))
    board.turn = chess.WHITE

    resp = client.post("/api/v1/vision/analyze", json={"fen": board.fen()})
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["battery_rays"]) >= 1
    assert any(
        b["from_square"] == "d1" and b["to_square"] == "d4"
        for b in data["battery_rays"]
    )


def test_vision_analyze_excludes_untouched_corner_rooks():
    start = chess.Board()
    r_start = client.post("/api/v1/vision/analyze", json={"fen": start.fen()})
    assert r_start.status_code == 200
    assert r_start.json()["loose_pieces"] == []

    after_e4 = chess.Board()
    after_e4.push_san("e4")
    r_e4 = client.post("/api/v1/vision/analyze", json={"fen": after_e4.fen()})
    assert r_e4.status_code == 200
    assert r_e4.json()["loose_pieces"] == []

