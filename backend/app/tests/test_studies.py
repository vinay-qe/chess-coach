import json
import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from app.api.v1.studies import extract_study_id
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


def test_extract_study_id_variants():
    assert extract_study_id("AbCd1234") == "AbCd1234"
    assert extract_study_id("https://lichess.org/study/AbCd1234") == "AbCd1234"
    assert extract_study_id("https://lichess.org/study/AbCd1234/ChAp5678") == "AbCd1234"
    assert (
        extract_study_id("https://lichess.org/broadcast/chess-super-team/round-1/jCw5Uvk8/abaoVnch")
        == "jCw5Uvk8"
    )


def test_parse_study_pgn_with_comments_evals_shapes_and_variations(client):
    sample_pgn = """[Event "Repertoire Lab: Chapter 1"]
[StudyName "Repertoire Lab"]
[ChapterName "Italian Canal"]
[ChapterURL "https://lichess.org/study/AbCd1234/TFLvcmm4"]
[Annotator "https://lichess.org/@/CoachSample"]
[Orientation "white"]

1. e4 { [%eval 0.18] [%cal Ge2e4,Rg8f6] [%csl Gd4] Solid center! } 1... e5
2. Nf3?? { [%eval -1.61] } { Blunder test. } (2. Bc4 Nf6) 2... Nc6 *
"""
    r = client.post(
        "/api/v1/studies/parse-pgn",
        json={"pgn": sample_pgn, "relation": "own"},
        headers=_auth_headers(),
    )
    assert r.status_code == 200
    data = r.json()
    assert data["name"] == "Repertoire Lab"
    assert data["author_username"] == "CoachSample"
    assert len(data["chapters"]) == 1
    ch = data["chapters"][0]
    assert ch["name"] == "Italian Canal"
    assert ch["lichess_chapter_id"] == "TFLvcmm4"
    assert ch["mainline_ply_count"] == 4
    assert ch["variation_count"] == 1

    root = ch["nodes"]["root"]
    first_node = ch["nodes"][root["children"][0]]
    assert first_node["san"] == "e4"
    assert first_node["eval_text"] == "+0.18"
    assert first_node["comment"] == "Solid center!"
    assert len(first_node["shapes"]) == 3

    # After 1... e5, child[0] is 2. Nf3?? and child[1] is variation 2. Bc4
    e5_node = ch["nodes"][first_node["children"][0]]
    assert len(e5_node["children"]) == 2
    nf3_node = ch["nodes"][e5_node["children"][0]]
    bc4_node = ch["nodes"][e5_node["children"][1]]
    assert nf3_node["san"] == "Nf3"
    assert nf3_node["nag"] == "??"
    assert bc4_node["san"] == "Bc4"


def test_parse_empty_broadcast_chapter_succeeds(client):
    empty_pgn = """[Event "Round 1: Chapter 1"]
[Site "https://lichess.org/broadcast/team/round-1/jCw5Uvk8/abaoVnch"]
[Variant "Standard"]
[Orientation "white"]

 *
"""
    r = client.post(
        "/api/v1/studies/parse-pgn",
        json={"pgn": empty_pgn},
        headers=_auth_headers(),
    )
    assert r.status_code == 200
    ch = r.json()["chapters"][0]
    assert ch["name"] == "Chapter 1"
    assert ch["mainline_ply_count"] == 0


def test_list_and_fetch_studies_endpoints(client, monkeypatch):
    """End-to-end check of user study listing and PGN fetch parsing with mocked Lichess HTTP."""
    ndjson_line = json.dumps(
        {
            "id": "AbCd1234",
            "name": "Club Endgame Study",
            "createdAt": 1720000000000,
            "updatedAt": 1730000000000,
        }
    )
    study_pgn = """[Event "Club Endgame Study: Opposition"]
[StudyName "Club Endgame Study"]
[ChapterName "Opposition"]
[Orientation "white"]

1. e4 e5 2. Nf3 Nc6 *

[Event "Club Endgame Study: Lucena"]
[StudyName "Club Endgame Study"]
[ChapterName "Lucena"]
[Orientation "white"]

1. d4 d5 2. c4 e6 *
"""

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, **kwargs):
            req = httpx.Request("GET", url)
            if "/api/study/by/" in url:
                return httpx.Response(200, text=ndjson_line + "\n", request=req)
            return httpx.Response(200, text=study_pgn, request=req)

    monkeypatch.setattr("app.api.v1.studies.httpx.Client", FakeClient)

    list_res = client.get("/api/v1/studies/lichess/user/ClubPlayer", headers=_auth_headers())
    assert list_res.status_code == 200
    studies = list_res.json()["studies"]
    assert any(s["id"] == "AbCd1234" for s in studies)

    fetch_res = client.post(
        "/api/v1/studies/lichess/fetch",
        json={"study_id_or_url": "AbCd1234", "relation": "own"},
        headers=_auth_headers(),
    )
    assert fetch_res.status_code == 200
    imported = fetch_res.json()
    assert imported["name"] == "Club Endgame Study"
    assert len(imported["chapters"]) == 2
