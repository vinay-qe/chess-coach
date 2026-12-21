from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.api.v1.deps import current_user
from app.core.security import AuthUser
from app.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def _override_auth() -> None:
    app.dependency_overrides[current_user] = lambda: AuthUser(
        id=str(uuid4()), email=None, token="synthetic-test-token"
    )
    try:
        yield
    finally:
        app.dependency_overrides.pop(current_user, None)


def test_cfc_lookup_success() -> None:
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "updated": "2026-12-03",
        "player": {
            "cfc_id": 154321,
            "fide_id": 2609999,
            "name_first": "Alex",
            "name_last": "Player",
            "regular_rating": 1725,
            "quick_rating": 1680,
        },
    }

    with patch("app.api.v1.ratings.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.get.return_value = mock_resp
        res = client.get("/api/v1/ratings/lookup?federation=CFC&player_id=154321")

    assert res.status_code == 200
    body = res.json()
    assert body["federation"] == "CFC"
    assert body["player_id"] == "154321"
    assert body["name"] == "Alex Player"
    assert body["standard_rating"] == 1725
    assert body["quick_rating"] == 1680
    assert body["fide_id"] == "2609999"


def test_fide_lookup_success() -> None:
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "id": 1503014,
        "name": "Carlsen, Magnus",
        "federation": "NOR",
        "standard": 2831,
        "rapid": 2820,
        "blitz": 2888,
    }

    with patch("app.api.v1.ratings.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.get.return_value = mock_resp
        res = client.get("/api/v1/ratings/lookup?federation=FIDE&player_id=1503014")

    assert res.status_code == 200
    body = res.json()
    assert body["federation"] == "FIDE"
    assert body["name"] == "Carlsen, Magnus"
    assert body["standard_rating"] == 2831
    assert body["quick_rating"] == 2820
    assert body["blitz_rating"] == 2888


def test_lookup_rejects_non_numeric_id() -> None:
    res = client.get("/api/v1/ratings/lookup?federation=CFC&player_id=abc123")
    assert res.status_code == 400
