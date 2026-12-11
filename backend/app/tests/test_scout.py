"""Tests for Task 6.1A: Pre-Round Opponent Scout API & 30-day recency weighting."""

from __future__ import annotations

import json
import time
from datetime import UTC, datetime, timedelta

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from app.api.v1.scout import ScoutRatings, _NormalizedGame, aggregate_scout_report
from app.core import config
from app.main import create_app

SECRET = "test-secret-test-secret-test-secret-1234"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", SECRET)
    config.get_settings.cache_clear()
    yield TestClient(create_app())
    config.get_settings.cache_clear()


def _auth_headers() -> dict[str, str]:
    token = jwt.encode(
        {"sub": "user-1", "email": "a@b.c", "aud": "authenticated", "exp": time.time() + 60},
        SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


def test_30_day_recency_weighting_prioritizes_recent_openings():
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    old_date = now - timedelta(days=150)  # weight 1.0 each (4 games = 4.0)
    recent_date = now - timedelta(days=5)  # weight 3.0 each (2 games = 6.0)

    games = [
        *[
            _NormalizedGame(
                color="black",
                result_for_opp="win",
                played_at=old_date,
                eco="C50",
                opening_name="Italian Game",
                san_moves=["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"],
                blunders=1,
                acpl=40,
            )
            for _ in range(4)
        ],
        *[
            _NormalizedGame(
                color="black",
                result_for_opp="loss",
                played_at=recent_date,
                eco="B12",
                opening_name="Caro-Kann Defense",
                san_moves=["e4", "c6", "d4", "d5", "e5", "Bf5"],
                blunders=2,
                acpl=65,
            )
            for _ in range(2)
        ],
    ]

    report = aggregate_scout_report(
        platform="lichess",
        username="RivalPlayer",
        profile_url="https://lichess.org/@/RivalPlayer",
        ratings=ScoutRatings(rapid=1950, classical=1900, blitz=1880),
        games=games,
        now=now,
    )

    assert report.recent_30d_games == 2
    assert report.as_black[0].eco == "B12"
    assert report.as_black[0].name == "Caro-Kann Defense"
    assert report.as_black[0].weighted_share_pct == 60
    assert report.as_black[0].warmup_color_for_you == "white"
    assert report.blunder_rate_per_game == 1.33
    assert report.avg_acpl == 48


def test_scout_lichess_endpoint(client, monkeypatch):
    now_ms = int(datetime.now(tz=UTC).timestamp() * 1000)
    profile_payload = {
        "username": "ClubRival",
        "url": "https://lichess.org/@/ClubRival",
        "perfs": {
            "rapid": {"rating": 1920},
            "classical": {"rating": 1875},
            "blitz": {"rating": 1810},
        },
    }
    game_ndjson = json.dumps(
        {
            "id": "abcd1234",
            "createdAt": now_ms,
            "winner": "white",
            "players": {
                "white": {
                    "user": {"name": "ClubRival"},
                    "analysis": {"blunder": 2, "mistake": 1, "inaccuracy": 3, "acpl": 58},
                },
                "black": {"user": {"name": "OpponentB"}},
            },
            "opening": {"eco": "D02", "name": "Queen's Pawn Game: London System"},
            "pgn": '[Event "Rated Rapid"]\n\n1. d4 d5 2. Bf4 Nf6 3. e3 e6 4. Nf3 c5 1-0',
        }
    )

    async def fake_get(self, url: str, **kwargs):
        req = httpx.Request("GET", url)
        if "/api/user/" in url:
            return httpx.Response(200, json=profile_payload, request=req)
        return httpx.Response(200, text=game_ndjson + "\n", request=req)

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)

    res = client.get("/api/v1/scout/lichess/ClubRival", headers=_auth_headers())
    assert res.status_code == 200
    body = res.json()
    assert body["username"] == "ClubRival"
    assert body["ratings"]["rapid"] == 1920
    assert body["blunder_rate_per_game"] == 2.0
    assert body["as_white"][0]["eco"] == "D02"
    assert body["as_white"][0]["warmup_color_for_you"] == "black"
    assert body["as_white"][0]["sample_moves_san"][:4] == ["d4", "d5", "Bf4", "Nf6"]


def test_scout_invalid_username_returns_422(client):
    res = client.get("/api/v1/scout/lichess/bad user!", headers=_auth_headers())
    assert res.status_code == 422
    assert "Name / CFC / FIDE" in res.json()["detail"]


def test_scout_lookup_by_name_and_cfc_id(client, monkeypatch):
    async def fake_get(self, url: str, **kwargs):
        req = httpx.Request("GET", url)
        if "server.chess.ca/api/player/v1/176542" in url:
            return httpx.Response(
                200,
                json={
                    "player": {
                        "cfc_id": 176542,
                        "name_first": "Anish",
                        "name_last": "Diganth",
                        "regular_rating": 1865,
                        "quick_rating": 1790,
                        "fide_id": 2640123,
                    }
                },
                request=req,
            )
        if "/api/fide/player" in url and kwargs.get("params", {}).get("q"):
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 2640123,
                        "name": "Diganth, Anish",
                        "federation": "CAN",
                        "standard": 1820,
                        "rapid": 1780,
                    }
                ],
                request=req,
            )
        if "/api/player/autocomplete" in url:
            return httpx.Response(
                200,
                json={"result": [{"name": "AnishDiganth"}]},
                request=req,
            )
        return httpx.Response(404, request=req)

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)

    res_name = client.get(
        "/api/v1/scout/lookup",
        params={"q": "Anish Diganth"},
        headers=_auth_headers(),
    )
    assert res_name.status_code == 200
    body_name = res_name.json()
    assert body_name["players"][0]["source"] == "FIDE"
    assert body_name["players"][0]["name"] == "Diganth, Anish"
    assert body_name["handle_candidates"][0]["username"] == "AnishDiganth"

    res_cfc = client.get(
        "/api/v1/scout/lookup",
        params={"q": "176542", "federation": "CFC"},
        headers=_auth_headers(),
    )
    assert res_cfc.status_code == 200
    body_cfc = res_cfc.json()
    assert body_cfc["players"][0]["source"] == "CFC"
    assert body_cfc["players"][0]["standard_rating"] == 1865


def test_scout_pgn_builds_otb_repertoire(client):
    sample_pgn = """
[Event "Hart House Open"]
[Date "2026.12.01"]
[White "Diganth, Anish"]
[Black "Rival One"]
[Result "1-0"]
[ECO "C50"]
[Opening "Italian Game"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 1-0

[Event "Hart House Open"]
[Date "2026.12.02"]
[White "Rival Two"]
[Black "Anish Diganth"]
[Result "0-1"]
[ECO "B90"]
[Opening "Sicilian Defense: Najdorf"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 0-1
"""
    res = client.post(
        "/api/v1/scout/pgn",
        json={
            "opponent_name": "Anish Diganth",
            "pgn_text": sample_pgn,
            "rating": 1865,
            "federation": "CFC",
            "federation_id": "176542",
        },
        headers=_auth_headers(),
    )
    assert res.status_code == 200
    body = res.json()
    assert body["platform"] == "otb"
    assert body["total_games_sampled"] == 2
    assert body["as_white"][0]["eco"] == "C50"
    assert body["as_black"][0]["eco"] == "B90"
    assert body["ratings"]["classical"] == 1865


def test_scout_fide_auto_fetches_verified_games(client, monkeypatch):
    sample_pgn = (
        '[Event "Live Chess"]\n'
        '[White "MagnusCarlsen"]\n'
        '[Black "TopRival"]\n'
        '[Result "1-0"]\n'
        '[ECO "C50"]\n'
        '[ECOUrl "https://www.chess.com/openings/Italian-Game"]\n\n'
        "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0"
    )
    now_ts = int(datetime.now(tz=UTC).timestamp())

    async def fake_get(self, url: str, **kwargs):
        req = httpx.Request("GET", url)
        if "/api/fide/player/1503014" in url:
            return httpx.Response(
                200,
                json={
                    "id": 1503014,
                    "name": "Carlsen, Magnus",
                    "title": "GM",
                    "federation": "NOR",
                    "standard": 2831,
                    "rapid": 2819,
                    "blitz": 2888,
                },
                request=req,
            )
        if url.endswith("/player/magnuscarlsen"):
            return httpx.Response(
                200,
                json={
                    "username": "MagnusCarlsen",
                    "url": "https://www.chess.com/member/MagnusCarlsen",
                    "name": "Magnus Carlsen",
                },
                request=req,
            )
        if url.endswith("/player/magnuscarlsen/stats"):
            return httpx.Response(
                200,
                json={
                    "chess_rapid": {"last": {"rating": 2920}},
                    "chess_blitz": {"last": {"rating": 3290}},
                },
                request=req,
            )
        if url.endswith("/player/magnuscarlsen/games/archives"):
            return httpx.Response(
                200,
                json={
                    "archives": [
                        "https://api.chess.com/pub/player/magnuscarlsen/games/2026/12"
                    ]
                },
                request=req,
            )
        if url.endswith("/games/2026/12"):
            return httpx.Response(
                200,
                json={
                    "games": [
                        {
                            "end_time": now_ts,
                            "white": {"username": "MagnusCarlsen", "result": "win"},
                            "black": {"username": "TopRival", "result": "resigned"},
                            "pgn": sample_pgn,
                        }
                    ]
                },
                request=req,
            )
        return httpx.Response(404, request=req)

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)

    res = client.get("/api/v1/scout/fide/1503014", headers=_auth_headers())
    assert res.status_code == 200
    body = res.json()
    assert body["platform"] == "chesscom"
    assert body["federation"] == "FIDE"
    assert body["federation_id"] == "1503014"
    assert body["ratings"]["classical"] == 2831
    assert body["total_games_sampled"] == 1
    assert body["as_white"][0]["eco"] == "C50"


