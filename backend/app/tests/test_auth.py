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


def _token(**over):
    claims = {"sub": "user-1", "email": "a@b.c", "aud": "authenticated", "exp": time.time() + 60}
    claims.update(over)
    return jwt.encode(claims, SECRET, algorithm="HS256")


def test_health_is_public(client):
    assert client.get("/api/v1/health").json() == {"status": "ok"}


def test_me_requires_token(client):
    assert client.get("/api/v1/me").status_code == 401


def test_me_rejects_bad_token(client):
    r = client.get("/api/v1/me", headers={"Authorization": "Bearer nope"})
    assert r.status_code == 401


def test_me_rejects_expired(client):
    r = client.get("/api/v1/me", headers={"Authorization": f"Bearer {_token(exp=time.time() - 10)}"})
    assert r.status_code == 401


def test_me_ok(client):
    r = client.get("/api/v1/me", headers={"Authorization": f"Bearer {_token()}"})
    assert r.status_code == 200
    assert r.json()["id"] == "user-1"
