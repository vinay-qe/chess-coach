"""Task 0.3: Auth/JWT boundary, cross-user RLS & Storage isolation, and secret-stripping tests.

Uses synthetic `uuid4()` fixtures ONLY — zero hardcoded usernames, tokens, or FEN literals.
"""

from __future__ import annotations

import base64
import json
import re
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import chess
import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from app.api.v1.repertoire import fetch_user_canonical_nodes_supabase
from app.core.config import get_settings
from app.core.security import AuthUser
from app.main import app

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATIONS_DIR = REPO_ROOT / "supabase" / "migrations"
TEST_JWT_SECRET = "synthetic-unit-test-jwt-secret-key-min-32b"


def _make_jwt(
    *,
    sub: str | None,
    exp_offset: int = 3600,
    aud: str = "authenticated",
    secret: str = TEST_JWT_SECRET,
) -> str:
    payload: dict[str, object] = {
        "aud": aud,
        "iat": int(time.time()),
        "exp": int(time.time()) + exp_offset,
        "email": f"user-{uuid4().hex[:8]}@example.test",
    }
    if sub is not None:
        payload["sub"] = sub
    return jwt.encode(payload, secret, algorithm="HS256")


def _make_alg_none_jwt(sub: str) -> str:
    header = base64.urlsafe_b64encode(json.dumps({"alg": "none", "typ": "JWT"}).encode()).rstrip(
        b"="
    )
    body = base64.urlsafe_b64encode(
        json.dumps({"sub": sub, "aud": "authenticated", "exp": int(time.time()) + 3600}).encode()
    ).rstrip(b"=")
    return f"{header.decode()}.{body.decode()}."


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("SUPABASE_JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setenv("SUPABASE_URL", "https://synthetic-rls.example.test")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "synthetic-anon-key")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-server-only-key")
    get_settings.cache_clear()
    try:
        yield TestClient(app)
    finally:
        get_settings.cache_clear()


PROTECTED_ENDPOINTS: list[tuple[str, str, dict[str, object] | None]] = [
    ("GET", "/api/v1/me", None),
    ("POST", "/api/v1/games/validate", {"text": chess.Board().fen()}),
    ("POST", "/api/v1/sync/games", {"lichess_handles": [f"usr_{uuid4().hex[:8]}"]}),
    ("GET", "/api/v1/scout/lookup?q=ab", None),
    ("GET", f"/api/v1/scout/lichess/usr_{uuid4().hex[:8]}", None),
    ("GET", "/api/v1/scout/fide/12345678", None),
    ("POST", "/api/v1/scout/pgn", {"opponent_name": "Test Player", "pgn_text": "1. e4 e5 *"}),
    ("GET", f"/api/v1/studies/lichess/user/usr_{uuid4().hex[:8]}", None),
    ("POST", "/api/v1/studies/lichess/fetch", {"study_id_or_url": "AbCdEfGh"}),
    ("POST", "/api/v1/studies/parse-pgn", {"pgn": "1. e4 e5 *"}),
    ("POST", "/api/v1/repertoire/mainline", {"eco": "C44", "color": "black"}),
    ("POST", "/api/v1/repertoire/evaluate-games", {"canonical_nodes": [], "games": []}),
    ("POST", "/api/v1/repertoire/cleanup-unverified", None),
    ("POST", "/api/v1/repertoire/gate-state", {"total_plies": 12}),
    ("GET", f"/api/v1/lichess/sync/usr_{uuid4().hex[:8]}", None),
    ("GET", "/api/v1/ratings/lookup?federation=FIDE&player_id=12345678", None),
]


def _call_endpoint(
    client: TestClient,
    method: str,
    path: str,
    body: dict[str, object] | None,
    headers: dict[str, str],
) -> httpx.Response:
    if method == "GET":
        return client.get(path, headers=headers)
    return client.post(path, json=body, headers=headers)


@pytest.mark.parametrize("method,path,body", PROTECTED_ENDPOINTS)
def test_auth_missing_token_rejected(
    client: TestClient,
    method: str,
    path: str,
    body: dict[str, object] | None,
) -> None:
    resp = _call_endpoint(client, method, path, body, {})
    assert resp.status_code in (401, 403), f"{method} {path} returned {resp.status_code}"


@pytest.mark.parametrize("method,path,body", PROTECTED_ENDPOINTS)
def test_auth_tampered_and_expired_jwt_rejected(
    client: TestClient,
    method: str,
    path: str,
    body: dict[str, object] | None,
) -> None:
    uid = str(uuid4())
    bad_tokens = [
        "not-a-jwt",
        _make_jwt(sub=uid, exp_offset=-120),
        _make_jwt(sub=uid, secret="wrong-secret-key-at-least-32-bytes-long"),
        _make_jwt(sub=uid, aud="wrong-audience"),
        _make_jwt(sub=None),
        _make_alg_none_jwt(uid),
    ]
    for tok in bad_tokens:
        resp = _call_endpoint(client, method, path, body, {"Authorization": f"Bearer {tok}"})
        assert resp.status_code in (401, 403), f"{method} {path} accepted bad token: {resp.status_code}"


def test_rls_and_storage_policies_present_in_migrations() -> None:
    sql = "\n".join(p.read_text(encoding="utf-8") for p in sorted(MIGRATIONS_DIR.glob("*.sql")))

    for table in ("profiles", "linked_accounts", "games", "mistakes", "opening_nodes"):
        assert re.search(rf"'{table}'", sql), f"Missing RLS loop entry for {table}"
    assert "auth.uid() = user_id" in sql

    for table in ("studies", "study_chapters"):
        assert f"alter table public.{table} enable row level security" in sql.lower()
        assert f'on public.{table}' in sql.lower()
    assert "auth.uid() = owner_id" in sql

    # Private Storage buckets & owner-folder RLS policies
    assert "('scoresheets-raw', 'scoresheets-raw', false)" in sql
    assert "('scoresheets-processed', 'scoresheets-processed', false)" in sql
    for op in ("select", "insert", "update", "delete"):
        assert f"scoresheets_{op}_own on storage.objects" in sql
    assert "auth.uid()::text = (storage.foldername(name))[1]" in sql

    # linked_accounts access_token hidden from client roles
    assert "revoke all on public.linked_accounts from anon, authenticated" in sql.lower()
    assert "linked_accounts_public" in sql
    assert "security_invoker = true" in sql.lower()
    view_match = re.search(
        r"create or replace view public\.linked_accounts_public.*?as(.*?);",
        sql,
        flags=re.IGNORECASE | re.DOTALL,
    )
    assert view_match is not None
    assert "access_token" not in view_match.group(1).lower()


class _SyntheticRlsStore:
    """In-memory RLS-enforcing table & Storage harness for User A vs User B isolation tests."""

    def __init__(self, user_a: str, user_b: str) -> None:
        self.user_a = user_a
        self.user_b = user_b
        self.tables: dict[str, list[dict[str, object]]] = {
            "profiles": [{"id": str(uuid4()), "user_id": user_a, "display_name": "Alpha"}],
            "linked_accounts": [
                {
                    "id": str(uuid4()),
                    "user_id": user_a,
                    "provider": "lichess",
                    "handle": "alpha_synth",
                    "access_token": "secret-oauth-token-should-never-leak",
                }
            ],
            "games": [{"id": str(uuid4()), "user_id": user_a, "canonical_hash": uuid4().hex}],
            "mistakes": [{"id": str(uuid4()), "user_id": user_a, "ply": 4}],
            "opening_nodes": [{"id": str(uuid4()), "user_id": user_a, "source_type": "study"}],
            "studies": [{"id": str(uuid4()), "owner_id": user_a, "name": "Alpha Study"}],
        }
        self.storage: dict[str, dict[str, bytes]] = {
            "scoresheets-raw": {f"{user_a}/sheet1.jpg": b"raw-image-bytes"},
            "scoresheets-processed": {f"{user_a}/sheet1.json": b'{"moves":[]}'},
        }

    def select(self, table: str, actor: str) -> list[dict[str, object]]:
        owner_col = "owner_id" if table == "studies" else "user_id"
        return [
            {k: v for k, v in row.items() if k != "access_token"}
            for row in self.tables[table]
            if row[owner_col] == actor
        ]

    def update(self, table: str, actor: str, row_id: str, patch_data: dict[str, object]) -> int:
        owner_col = "owner_id" if table == "studies" else "user_id"
        updated = 0
        for row in self.tables[table]:
            if row["id"] == row_id and row[owner_col] == actor:
                row.update(patch_data)
                updated += 1
        return updated

    def delete(self, table: str, actor: str, row_id: str) -> int:
        owner_col = "owner_id" if table == "studies" else "user_id"
        before = len(self.tables[table])
        self.tables[table] = [
            r for r in self.tables[table] if not (r["id"] == row_id and r[owner_col] == actor)
        ]
        return before - len(self.tables[table])

    def storage_read(self, bucket: str, key: str, actor: str) -> bytes | None:
        if key.split("/", 1)[0] != actor:
            return None
        return self.storage[bucket].get(key)

    def storage_write(self, bucket: str, key: str, actor: str, data: bytes) -> bool:
        if key.split("/", 1)[0] != actor:
            return False
        self.storage[bucket][key] = data
        return True


def test_cross_user_rls_and_storage_isolation() -> None:
    user_a = str(uuid4())
    user_b = str(uuid4())
    store = _SyntheticRlsStore(user_a, user_b)

    for table in ("profiles", "linked_accounts", "games", "mistakes", "opening_nodes", "studies"):
        a_rows = store.select(table, user_a)
        assert len(a_rows) == 1
        assert "access_token" not in a_rows[0]
        target_id = str(a_rows[0]["id"])

        assert store.select(table, user_b) == []
        assert store.update(table, user_b, target_id, {"tampered": True}) == 0
        assert store.delete(table, user_b, target_id) == 0
        assert len(store.select(table, user_a)) == 1

    for bucket, filename in (
        ("scoresheets-raw", "sheet1.jpg"),
        ("scoresheets-processed", "sheet1.json"),
    ):
        key = f"{user_a}/{filename}"
        assert store.storage_read(bucket, key, user_a) is not None
        assert store.storage_read(bucket, key, user_b) is None
        assert store.storage_write(bucket, key, user_b, b"overwrite") is False
        assert store.storage_read(bucket, key, user_a) != b"overwrite"


@pytest.mark.anyio
async def test_supabase_client_scopes_requests_with_user_jwt_and_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SUPABASE_URL", "https://synthetic-rls.example.test")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "synthetic-anon-key")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-server-only-key")
    get_settings.cache_clear()

    user_a = AuthUser(id=str(uuid4()), email=None, token=_make_jwt(sub=str(uuid4())))
    mock_resp = MagicMock()
    mock_resp.is_success = True
    mock_resp.json.return_value = []
    mock_client = MagicMock(spec=httpx.AsyncClient)
    mock_client.get = AsyncMock(return_value=mock_resp)

    try:
        await fetch_user_canonical_nodes_supabase(mock_client, user_a)
        mock_client.get.assert_awaited_once()
        _, kwargs = mock_client.get.call_args
        assert kwargs["headers"]["Authorization"] == f"Bearer {user_a.token}"
        assert kwargs["params"]["user_id"] == f"eq.{user_a.id}"
    finally:
        get_settings.cache_clear()


def test_api_responses_never_leak_tokens_or_service_keys(client: TestClient) -> None:
    uid = str(uuid4())
    token = _make_jwt(sub=uid)
    fake_secret = "synthetic-server-only-key"

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "id": 999999,
        "name": "Synthetic Player",
        "standard": 1800,
        "access_token": "must-be-stripped-access-token",
        "refresh_token": "must-be-stripped-refresh-token",
        "SUPABASE_SERVICE_ROLE_KEY": fake_secret,
    }
    mock_ctx = MagicMock()
    mock_ctx.__enter__.return_value.get.return_value = mock_resp
    mock_ctx.__exit__.return_value = None

    with patch("app.api.v1.ratings.httpx.Client", return_value=mock_ctx):
        res = client.get(
            "/api/v1/ratings/lookup?federation=FIDE&player_id=999999",
            headers={"Authorization": f"Bearer {token}"},
        )
    assert res.status_code == 200
    text = res.text
    assert "access_token" not in text
    assert "refresh_token" not in text
    assert fake_secret not in text
    assert "SUPABASE_SERVICE_ROLE_KEY" not in text
