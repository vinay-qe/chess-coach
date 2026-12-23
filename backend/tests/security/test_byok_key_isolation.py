"""Task AOW-5: BYOK key isolation security tests extending Task 0.3 suite.

Uses synthetic keys ONLY — asserts that visitor BYOK API keys are never accepted
by FastAPI, never appear in server logs, never appear in backend/Supabase client
code, and never leak in public Open Agentic Web artifacts.
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app

REPO_ROOT = Path(__file__).resolve().parents[3]
FRONTEND_PUBLIC = REPO_ROOT / "frontend" / "public"
FRONTEND_API_LIB = REPO_ROOT / "frontend" / "src" / "lib" / "api"
FRONTEND_SUPABASE_LIB = REPO_ROOT / "frontend" / "src" / "lib" / "supabase"
BACKEND_APP = REPO_ROOT / "backend" / "app"

TEST_JWT_SECRET = "synthetic-unit-test-jwt-secret-key-min-32b"
SYNTHETIC_OTARI_KEY = f"otk_synthetic_{uuid4().hex}"
SYNTHETIC_OPENROUTER_KEY = f"sk-or-synthetic-{uuid4().hex}"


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


@pytest.mark.parametrize(
    "header_name,header_value",
    [
        ("Authorization", f"Bearer {SYNTHETIC_OTARI_KEY}"),
        ("Authorization", f"Bearer {SYNTHETIC_OPENROUTER_KEY}"),
        ("X-BYOK-Key", SYNTHETIC_OTARI_KEY),
        ("X-Otari-Key", SYNTHETIC_OTARI_KEY),
    ],
)
def test_fastapi_rejects_byok_keys_as_auth(
    client: TestClient,
    header_name: str,
    header_value: str,
) -> None:
    for method, path in [("GET", "/api/v1/me"), ("POST", "/api/v1/repertoire/cleanup-unverified")]:
        resp = (
            client.get(path, headers={header_name: header_value})
            if method == "GET"
            else client.post(path, headers={header_name: header_value})
        )
        assert resp.status_code in (401, 403), (
            f"{method} {path} accepted BYOK header {header_name}: {resp.status_code}"
        )


def test_byok_keys_never_appear_in_fastapi_logs(
    client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.DEBUG):
        client.get(
            "/api/v1/me",
            headers={
                "Authorization": f"Bearer {SYNTHETIC_OTARI_KEY}",
                "X-BYOK-Key": SYNTHETIC_OPENROUTER_KEY,
                "X-Otari-Key": SYNTHETIC_OTARI_KEY,
            },
        )
        client.get(
            "/health",
            headers={
                "X-BYOK-Key": SYNTHETIC_OTARI_KEY,
                "X-Otari-Key": SYNTHETIC_OPENROUTER_KEY,
            },
        )

    combined = "\n".join(rec.getMessage() for rec in caplog.records)
    assert SYNTHETIC_OTARI_KEY not in combined
    assert SYNTHETIC_OPENROUTER_KEY not in combined


def test_byok_storage_and_providers_isolated_from_backend_and_supabase_clients() -> None:
    forbidden_tokens = [
        "vyuham.aow.byok.v1",
        "api.otari.ai",
        "eu.api.otari.ai",
        "openrouter.ai",
        "api.openai.com",
        "api.anthropic.com",
    ]
    scanned_roots = [FRONTEND_API_LIB, FRONTEND_SUPABASE_LIB, BACKEND_APP]
    for root in scanned_roots:
        for path in sorted(root.rglob("*")):
            if not path.is_file() or path.suffix not in {".ts", ".tsx", ".js", ".py"}:
                continue
            text = path.read_text(encoding="utf-8")
            rel = path.relative_to(REPO_ROOT)
            for token in forbidden_tokens:
                assert token not in text, f"BYOK token '{token}' leaked into {rel}"


def test_public_aow_artifacts_contain_no_secrets_and_declare_direct_byok() -> None:
    public_files = [
        "agent-manifest.json",
        "vyuham_coach.network.json",
        "links.json",
        ".well-known/nsdeploy.json",
        "runtime/runtime.js",
        "site-actions.js",
    ]
    secret_re = re.compile(
        r"(SUPABASE_SERVICE_ROLE_KEY|SUPABASE_JWT_SECRET|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\blip_[A-Za-z0-9_-]{12,}|\b(?:otk|sk-or)-[A-Za-z0-9_-]{12,})"
    )

    for rel in public_files:
        fpath = FRONTEND_PUBLIC / rel
        assert fpath.exists(), f"Missing public AOW artifact: {rel}"
        text = fpath.read_text(encoding="utf-8")
        assert secret_re.search(text) is None, f"Secret pattern found in public/{rel}"

    manifest = json.loads((FRONTEND_PUBLIC / "agent-manifest.json").read_text(encoding="utf-8"))
    assert manifest["deployment"]["direct_byok"] is True
    assert manifest["deployment"]["mode"] == "static"
