import time

import jwt
import pytest
from fastapi.testclient import TestClient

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


def test_sync_rejects_invalid_username(client):
    r = client.get("/api/v1/lichess/sync/bad user!", headers=_auth_headers())
    assert r.status_code == 422


def test_live_sync_nagunv(client):
    r = client.get("/api/v1/lichess/sync/NagunV?max_games=5", headers=_auth_headers())
    assert r.status_code == 200
    body = r.json()
    assert body["username"] == "NagunV"
    assert body["total_games"] > 100
    assert body["rapid"]["rating"] is not None
    assert len(body["recent_games"]) >= 1
