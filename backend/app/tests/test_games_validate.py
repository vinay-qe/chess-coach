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


def test_validate_pgn_ok(client):
    pgn = '[White "Morphy"]\n[Black "Duke Karl"]\n\n1. e4 e5 2. Nf3 d6 3. d4 Bg4 1-0'
    r = client.post("/api/v1/games/validate", json={"text": pgn}, headers=_auth_headers())
    assert r.status_code == 200
    body = r.json()
    assert body["kind"] == "pgn"
    assert body["ply_count"] == 6
    assert body["headers"]["white"] == "Morphy"
    assert body["san_moves"] == ["e4", "e5", "Nf3", "d6", "d4", "Bg4"]


def test_validate_fen_ok(client):
    fen = "r3k3/p4ppp/8/1N6/2P5/8/5PPP/6K1 w - - 0 1"
    r = client.post("/api/v1/games/validate", json={"text": fen}, headers=_auth_headers())
    assert r.status_code == 200
    body = r.json()
    assert body["kind"] == "fen"
    assert body["ply_count"] == 0
    assert body["initial_fen"] == fen


def test_validate_rejects_garbage(client):
    r = client.post(
        "/api/v1/games/validate",
        json={"text": "definitely not chess moves"},
        headers=_auth_headers(),
    )
    assert r.status_code == 422


def test_validate_rejects_illegal_fen(client):
    # Missing white king
    bad_fen = "r3k3/p4ppp/8/8/8/8/5PPP/8 w - - 0 1"
    r = client.post("/api/v1/games/validate", json={"text": bad_fen}, headers=_auth_headers())
    assert r.status_code == 422
