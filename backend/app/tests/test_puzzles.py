"""Tests for Lichess puzzle CSV ingestion & motif query API (Task 3.1)."""

from __future__ import annotations

import chess
from fastapi.testclient import TestClient

from app.api.v1 import puzzles as puzzles_mod
from app.main import app


def _make_csv_row(
    puzzle_id: str,
    setup_moves: list[str],
    line_moves: list[str],
    rating: int,
    themes: str,
    opening: str = "Italian_Game",
) -> str:
    board = chess.Board()
    for san in setup_moves:
        board.push_san(san)
    fen = board.fen()
    uci_moves: list[str] = []
    for san in line_moves:
        mv = board.parse_san(san)
        uci_moves.append(mv.uci())
        board.push(mv)
    return (
        f"{puzzle_id},{fen},{' '.join(uci_moves)},{rating},75,92,1200,"
        f"{themes},https://lichess.org/{puzzle_id},{opening}"
    )


def _sample_csv() -> str:
    header = "PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags"
    rows = [
        _make_csv_row(
            "p_fork_close",
            ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5"],
            ["Nxd5", "Nxf7", "Kxf7"],
            1520,
            "fork short",
        ),
        _make_csv_row(
            "p_fork_deep",
            ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5"],
            ["Nxd5", "Nxf7", "Kxf7", "Qf3+", "Ke6"],
            1540,
            "fork long",
        ),
        _make_csv_row(
            "p_fork_low",
            ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5"],
            ["Nxd5", "Nxf7", "Kxf7"],
            1300,
            "fork short",
        ),
        _make_csv_row(
            "p_pin_1",
            ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"],
            ["Ba4", "Nf6", "O-O"],
            1500,
            "pin short",
            "Ruy_Lopez",
        ),
        _make_csv_row(
            "p_skewer_far",
            ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"],
            ["d3", "Nf6", "O-O"],
            1880,
            "skewer short",
        ),
        _make_csv_row(
            "p_overload",
            ["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nxe4"],
            ["Qe2", "Qe7", "Qxe4"],
            1510,
            "overloading hangingPiece short",
            "Petrov_Defense",
        ),
        # Illegal move row — must be silently skipped
        f"p_illegal,{chess.STARTING_FEN},e2e5 e7e5,1500,75,90,100,fork short,https://lichess.org/bad,Bad",
    ]
    return "\n".join([header, *rows])


def test_ingest_csv_filters_motif_rating_proximity_and_min_plies() -> None:
    client = TestClient(app)
    resp = client.post(
        "/api/v1/puzzles/ingest-csv",
        json={
            "csv_text": _sample_csv(),
            "motif": "fork",
            "target_rating": 1500,
            "rating_window": 250,
            "min_plies": 1,
            "limit": 10,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["source"] == "lichess_csv"
    ids = [p["puzzle_id"] for p in data["puzzles"]]
    assert ids == ["p_fork_close", "p_fork_deep", "p_fork_low"]
    assert all(p["best_san"] == "Nxf7" for p in data["puzzles"])
    assert "p_illegal" not in ids

    # +2 plies filter keeps only 4-ply deep fork puzzle
    deep = client.post(
        "/api/v1/puzzles/ingest-csv",
        json={
            "csv_text": _sample_csv(),
            "motif": "fork",
            "target_rating": 1500,
            "rating_window": 300,
            "min_plies": 3,
            "limit": 10,
        },
    )
    assert deep.status_code == 200
    deep_ids = [p["puzzle_id"] for p in deep.json()["puzzles"]]
    assert deep_ids == ["p_fork_deep"]


def test_ingest_csv_maps_overloading_and_pin_themes() -> None:
    client = TestClient(app)
    overload = client.post(
        "/api/v1/puzzles/ingest-csv",
        json={
            "csv_text": _sample_csv(),
            "motif": "hanging_material",
            "target_rating": 1500,
            "rating_window": 200,
        },
    )
    assert overload.status_code == 200
    assert [p["puzzle_id"] for p in overload.json()["puzzles"]] == ["p_overload"]

    pin = client.post(
        "/api/v1/puzzles/ingest-csv",
        json={
            "csv_text": _sample_csv(),
            "motif": "pin",
            "target_rating": 1500,
            "rating_window": 200,
        },
    )
    assert pin.status_code == 200
    assert [p["puzzle_id"] for p in pin.json()["puzzles"]] == ["p_pin_1"]


def test_get_motif_puzzles_reads_env_csv_and_handles_offline_gracefully(
    tmp_path, monkeypatch
) -> None:
    csv_file = tmp_path / "lichess_puzzles.csv"
    csv_file.write_text(_sample_csv(), encoding="utf-8")
    monkeypatch.setenv("LICHESS_PUZZLE_CSV_PATH", str(csv_file))

    client = TestClient(app)
    resp = client.get("/api/v1/puzzles/motif?motif=fork&rating=1500&limit=2")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source"] == "lichess_csv"
    assert body["count"] == 2
    assert [p["puzzle_id"] for p in body["puzzles"]] == ["p_fork_close", "p_fork_deep"]

    # Offline fallback returns HTTP 200 with unavailable status — never 500
    monkeypatch.delenv("LICHESS_PUZZLE_CSV_PATH", raising=False)
    monkeypatch.setattr(puzzles_mod, "DEFAULT_CSV_PATH", None)
    monkeypatch.setattr(puzzles_mod, "_fetch_lichess_daily_puzzle", lambda: [])
    offline = client.get("/api/v1/puzzles/motif?motif=fork&rating=1500")
    assert offline.status_code == 200
    assert offline.json() == {"count": 0, "source": "unavailable", "puzzles": []}


def test_builtin_cc0_csv_serves_motif_and_endurance_queries(monkeypatch) -> None:
    monkeypatch.delenv("LICHESS_PUZZLE_CSV_PATH", raising=False)
    client = TestClient(app)

    fork_resp = client.get("/api/v1/puzzles/motif?motif=fork&rating=1550&limit=3")
    assert fork_resp.status_code == 200
    fork_body = fork_resp.json()
    assert fork_body["source"] == "lichess_csv"
    assert fork_body["count"] >= 2

    endurance_resp = client.get("/api/v1/puzzles/motif?motif=any&rating=1600&min_plies=4&limit=5")
    assert endurance_resp.status_code == 200
    end_body = endurance_resp.json()
    assert end_body["source"] == "lichess_csv"
    assert end_body["count"] == 5
    assert all(p["ply_count"] >= 4 for p in end_body["puzzles"])
