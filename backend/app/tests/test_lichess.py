import json
import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from app.api.v1 import lichess
from app.core import config
from app.main import create_app

SECRET = "test-secret-test-secret-test-secret-1234"


@pytest.fixture
def client(monkeypatch):
    lichess.clear_lichess_sync_cache()
    monkeypatch.setenv("SUPABASE_JWT_SECRET", SECRET)
    config.get_settings.cache_clear()
    yield TestClient(create_app())
    lichess.clear_lichess_sync_cache()
    config.get_settings.cache_clear()


def _auth_headers() -> dict[str, str]:
    token = jwt.encode(
        {"sub": "user-1", "email": "a@b.c", "aud": "authenticated", "exp": time.time() + 60},
        SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


def test_sync_rejects_invalid_username(client):
    r = client.get("/api/v1/lichess/sync/bad user!", headers=_auth_headers())
    assert r.status_code == 422


def test_sync_aggregates_ratings_tpr_and_openings(client, monkeypatch):
    profile_payload = {
        "username": "ClubPlayer",
        "url": "https://lichess.org/@/ClubPlayer",
        "count": {"all": 42, "win": 22, "loss": 16, "draw": 4},
        "perfs": {
            "rapid": {"games": 30, "rating": 1600, "prog": 12, "prov": False},
            "classical": {"games": 8, "rating": 1640, "prog": 5, "prov": False},
            "blitz": {"games": 4, "rating": 1520, "prog": -3, "prov": True},
            "puzzle": {"games": 50, "rating": 1750, "prog": 18, "prov": False},
        },
    }
    ndjson_game = json.dumps(
        {
            "id": "g1234567",
            "speed": "rapid",
            "rated": True,
            "status": "mate",
            "createdAt": 1730000000000,
            "winner": "white",
            "players": {
                "white": {
                    "user": {"name": "ClubPlayer"},
                    "rating": 1600,
                    "analysis": {"inaccuracy": 2, "mistake": 1, "blunder": 1, "acpl": 28},
                },
                "black": {"user": {"name": "RivalOne"}, "rating": 1620},
            },
            "opening": {"eco": "C50", "name": "Italian Game"},
            "pgn": '[Event "Rated Rapid game"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0',
        }
    )

    calls = {"count": 0}

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, **kwargs):
            calls["count"] += 1
            req = httpx.Request("GET", url)
            if "/api/user/" in url:
                return httpx.Response(200, json=profile_payload, request=req)
            return httpx.Response(200, text=ndjson_game + "\n", request=req)

    monkeypatch.setattr("app.api.v1.lichess.httpx.Client", FakeClient)

    r = client.get("/api/v1/lichess/sync/ClubPlayer?max_games=5", headers=_auth_headers())
    assert r.status_code == 200
    body = r.json()
    assert body["username"] == "ClubPlayer"
    assert body["total_games"] == 42
    assert body["rapid"]["rating"] == 1600
    assert body["blunder_rate_per_game"] == 1.0
    assert len(body["recent_games"]) == 1
    assert body["top_openings"][0]["eco"] == "C50"
    assert calls["count"] == 2

    # Second call within TTL hits cache without upstream calls
    r2 = client.get("/api/v1/lichess/sync/ClubPlayer?max_games=5", headers=_auth_headers())
    assert r2.status_code == 200
    assert calls["count"] == 2


def test_sync_429_returns_retry_after_and_respects_cooldown(client, monkeypatch):
    calls = {"count": 0}

    class RateLimitClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, **kwargs):
            calls["count"] += 1
            req = httpx.Request("GET", url)
            return httpx.Response(429, headers={"Retry-After": "45"}, request=req)

    monkeypatch.setattr("app.api.v1.lichess.httpx.Client", RateLimitClient)

    r1 = client.get("/api/v1/lichess/sync/RateTestUser?max_games=5", headers=_auth_headers())
    assert r1.status_code == 429
    assert int(r1.headers["Retry-After"]) == 45
    assert calls["count"] == 1

    # Immediate retry during cooldown short-circuits without hitting Lichess
    r2 = client.get("/api/v1/lichess/sync/RateTestUser?max_games=5", headers=_auth_headers())
    assert r2.status_code == 429
    assert calls["count"] == 1


def test_sync_stale_fallback_on_429(client, monkeypatch):
    cached_resp = lichess.LichessSyncResponse(
        username="StalePlayer",
        profile_url="https://lichess.org/@/StalePlayer",
        total_games=10,
        wins=5,
        losses=4,
        draws=1,
        rapid=lichess.PerfStat(games=10, rating=1550, prog=0, prov=False),
        classical=lichess.PerfStat(),
        blitz=lichess.PerfStat(),
        puzzle=lichess.PerfStat(),
        recent_games=[],
        top_openings=[],
    )
    # Insert stale cache entry (> _FRESH_TTL_SEC old)
    lichess._SYNC_CACHE[("staleplayer", 5)] = (time.monotonic() - 600.0, cached_resp)

    class RateLimitClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, **kwargs):
            return httpx.Response(429, request=httpx.Request("GET", url))

    monkeypatch.setattr("app.api.v1.lichess.httpx.Client", RateLimitClient)

    r = client.get("/api/v1/lichess/sync/StalePlayer?max_games=5", headers=_auth_headers())
    assert r.status_code == 200
    assert r.json()["username"] == "StalePlayer"
