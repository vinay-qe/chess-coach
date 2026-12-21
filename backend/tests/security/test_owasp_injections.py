"""Task 0.3: OWASP Top 10 injection, XSS sanitization, SSRF, and path traversal regression tests.

Uses synthetic `uuid4()` fixtures ONLY and asserts zero HTTP 500s and zero outbound SSRF calls.
"""

from __future__ import annotations

import time
from unittest.mock import patch
from uuid import uuid4

import jwt
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app

TEST_JWT_SECRET = "synthetic-owasp-test-jwt-secret-min-32bytes"

SQL_POSTGREST_PAYLOADS = [
    "' OR 1=1 --",
    "*,user_id.neq.00000000-0000-0000-0000-000000000000",
]

XSS_PAYLOADS = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
]

SSRF_TRAVERSAL_PAYLOADS = [
    "http://169.254.169.254/",
    "http://127.0.0.1",
    "../../etc/passwd",
]


@pytest.fixture
def auth_client(monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, dict[str, str]]:
    monkeypatch.setenv("SUPABASE_JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setenv("SUPABASE_URL", "https://synthetic-owasp.example.test")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "synthetic-anon-key")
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
        yield TestClient(app), {"Authorization": f"Bearer {token}"}
    finally:
        get_settings.cache_clear()


def _forbid_outbound(*_args: object, **_kwargs: object) -> None:
    raise AssertionError("Outbound HTTP request must NOT be triggered by malicious input!")


@pytest.mark.parametrize("payload", SQL_POSTGREST_PAYLOADS + XSS_PAYLOADS + SSRF_TRAVERSAL_PAYLOADS)
def test_scout_lookup_blocks_injections_and_ssrf(
    auth_client: tuple[TestClient, dict[str, str]],
    payload: str,
) -> None:
    client, headers = auth_client
    with patch("app.api.v1.scout.httpx.AsyncClient.get", side_effect=_forbid_outbound):
        resp = client.get("/api/v1/scout/lookup", params={"q": payload}, headers=headers)
    assert resp.status_code in (400, 422), f"Unexpected {resp.status_code} for {payload!r}"


@pytest.mark.parametrize("payload", SQL_POSTGREST_PAYLOADS + XSS_PAYLOADS + SSRF_TRAVERSAL_PAYLOADS)
def test_scout_handle_and_fide_block_injections_and_ssrf(
    auth_client: tuple[TestClient, dict[str, str]],
    payload: str,
) -> None:
    client, headers = auth_client
    with patch("app.api.v1.scout.httpx.AsyncClient.get", side_effect=_forbid_outbound):
        res_handle = client.get(f"/api/v1/scout/lichess/{payload}", headers=headers)
        res_fide = client.get(f"/api/v1/scout/fide/{payload}", headers=headers)
        res_rating = client.get(
            "/api/v1/ratings/lookup",
            params={"federation": "FIDE", "player_id": payload},
            headers=headers,
        )
    # Path traversal may normalize to 404 before routing; all routed payloads must be 400/422.
    assert res_handle.status_code in (400, 404, 422)
    assert res_fide.status_code in (400, 404, 422)
    assert res_rating.status_code in (400, 422)


@pytest.mark.parametrize("payload", SQL_POSTGREST_PAYLOADS + XSS_PAYLOADS + SSRF_TRAVERSAL_PAYLOADS)
def test_scout_pgn_blocks_malicious_opponent_name(
    auth_client: tuple[TestClient, dict[str, str]],
    payload: str,
) -> None:
    client, headers = auth_client
    resp = client.post(
        "/api/v1/scout/pgn",
        json={"opponent_name": payload, "pgn_text": "1. e4 e5 *"},
        headers=headers,
    )
    assert resp.status_code in (400, 422)


@pytest.mark.parametrize("payload", SQL_POSTGREST_PAYLOADS + XSS_PAYLOADS + SSRF_TRAVERSAL_PAYLOADS)
def test_sync_games_blocks_malicious_handles_and_etags(
    auth_client: tuple[TestClient, dict[str, str]],
    payload: str,
) -> None:
    client, headers = auth_client
    with (
        patch("app.api.v1.sync._fetch_profile_handles_and_tokens", return_value=([], [], {})),
        patch("app.api.v1.sync.httpx.AsyncClient.get", side_effect=_forbid_outbound),
    ):
        res_handle = client.post(
            "/api/v1/sync/games",
            json={"lichess_handles": [payload]},
            headers=headers,
        )
        res_etag = client.post(
            "/api/v1/sync/games",
            json={
                "chesscom_handles": ["validuser"],
                "etags": {payload: "etag-1"},
            },
            headers=headers,
        )
    assert res_handle.status_code in (400, 422)
    assert res_etag.status_code in (400, 422)


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://169.254.169.254/",
        "http://127.0.0.1",
        "http://169.254.169.254/lichess.org/study/abcdefgh",
        "https://evil.example.test/lichess.org/study/abcdefgh",
        "../../etc/passwd",
        "<script>alert(1)</script>",
    ],
)
def test_studies_fetch_blocks_ssrf_and_traversal(
    auth_client: tuple[TestClient, dict[str, str]],
    bad_url: str,
) -> None:
    client, headers = auth_client
    with patch("app.api.v1.studies.httpx.Client.get", side_effect=_forbid_outbound):
        resp = client.post(
            "/api/v1/studies/lichess/fetch",
            json={"study_id_or_url": bad_url},
            headers=headers,
        )
    assert resp.status_code in (400, 422)


def test_games_and_studies_sanitize_xss_in_pgn_comments_and_headers(
    auth_client: tuple[TestClient, dict[str, str]],
) -> None:
    client, headers = auth_client
    xss_pgn = (
        '[Event "<script>alert(1)</script>Open"]\n'
        '[White "<img src=x onerror=alert(1)>Alpha"]\n'
        '[Black "Beta"]\n\n'
        "1. e4 {<script>alert(1)</script>Central space} e5 *\n"
    )
    res_game = client.post("/api/v1/games/validate", json={"text": xss_pgn}, headers=headers)
    assert res_game.status_code == 200
    assert "<script" not in res_game.text.lower()
    assert "onerror=" not in res_game.text.lower()
    assert "Central space" in res_game.text

    res_study = client.post("/api/v1/studies/parse-pgn", json={"pgn": xss_pgn}, headers=headers)
    assert res_study.status_code == 200
    assert "<script" not in res_study.text.lower()
    assert "onerror=" not in res_study.text.lower()
    assert "Central space" in res_study.text


@pytest.mark.parametrize("payload", SQL_POSTGREST_PAYLOADS + XSS_PAYLOADS + SSRF_TRAVERSAL_PAYLOADS)
def test_repertoire_mainline_blocks_invalid_eco_and_seed_moves(
    auth_client: tuple[TestClient, dict[str, str]],
    payload: str,
) -> None:
    client, headers = auth_client
    with patch("app.api.v1.repertoire.httpx.AsyncClient.get", side_effect=_forbid_outbound):
        res_eco = client.post(
            "/api/v1/repertoire/mainline",
            json={"eco": payload, "color": "white"},
            headers=headers,
        )
        res_seed = client.post(
            "/api/v1/repertoire/mainline",
            json={"eco": "C44", "color": "black", "seed_moves_uci": [payload]},
            headers=headers,
        )
    assert res_eco.status_code in (400, 422)
    assert res_seed.status_code in (400, 422)
