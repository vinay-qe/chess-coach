from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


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
    mock_resp.text = """
    <html>
      <div class="profile-top-title">Carlsen, Magnus</div>
      <div class="profile-top-rating-data profile-top-rating-data_gray"><span>std</span><br/>2831</div>
      <div class="profile-top-rating-data profile-top-rating-data_red"><span>rapid</span><br/>2820</div>
      <div class="profile-top-rating-data profile-top-rating-data_blue"><span>blitz</span><br/>2888</div>
    </html>
    """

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
