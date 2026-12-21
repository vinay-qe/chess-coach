"""Tests for Canonical Repertoire Separation & Opening Deviation Routing."""

from __future__ import annotations

import json
import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from app.api.v1.repertoire import (
    detect_opening_deviation,
    extract_study_repertoire_branches,
)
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
        {
            "sub": "user-1",
            "email": "player@vyuhamchess.com",
            "aud": "authenticated",
            "exp": time.time() + 60,
        },
        SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


SCOTCH_STUDY_PGN = """
[Event "Scotch Defense Repertoire"]
[ECO "C44"]
[Opening "Scotch Game"]
[Orientation "black"]

1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5!
  (4... d6? { Passive block: locks in your f8 bishop instead of active development. })
  (4... h6?! { Premature flank move loses a crucial opening tempo. })
  { Develop actively and immediately pressure the d4 knight. }
5. Be3 Qf6 6. c3 Nge7 *
"""


def test_scotch_c44_d6_and_h6_route_to_opening_deviation_not_opening_nodes():
    branches = extract_study_repertoire_branches(
        SCOTCH_STUDY_PGN, orientation="black", study_id="study-c44"
    )
    assert len(branches) == 1
    scotch = branches[0]
    assert scotch.source_type == "study"
    assert scotch.eco == "C44"
    assert scotch.moves_san[:8] == ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5"]
    # Study mainline preserves { ... } comment & NAG
    assert scotch.step_nags.get(8) == "!"
    assert "pressure the d4 knight" in scotch.step_comments.get(8, "")
    # Sideline anti-pattern warnings are preserved on ply 8
    assert "d7d6" in scotch.deviation_warnings.get(8, {})
    assert "h7h6" in scotch.deviation_warnings.get(8, {})

    # Game 1: Player deviates with 4...d6 in C44 Scotch
    game_d6 = """
[Event "Rated Rapid"]
[White "OpponentW"]
[Black "NagunV"]
[Result "1-0"]
[ECO "C44"]
[Opening "Scotch Game"]

1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 d6 5. Nc3 Nf6 1-0
"""
    dev_d6, clean_d6 = detect_opening_deviation(
        pgn_text=game_d6,
        player_color="black",
        canonical_nodes=branches,
        game_id="game-d6-uuid",
    )
    assert clean_d6 == []
    assert dev_d6 is not None
    assert dev_d6.tactical_motif == "opening_deviation"
    assert dev_d6.ply == 8
    assert dev_d6.played_san == "d6"
    assert dev_d6.played_uci == "d7d6"
    assert dev_d6.best_san == "Bc5"
    assert dev_d6.best_move_uci == "f8c5"
    assert dev_d6.cognitive_cause == "Hope Chess"
    assert "locks in your f8 bishop" in dev_d6.coach_explanation

    # Game 2: Player deviates with premature 4...h6 in C44 Scotch -> Passive Drift
    game_h6 = """
[Event "Rated Rapid"]
[White "OpponentW"]
[Black "NagunV"]
[Result "1-0"]
[ECO "C44"]
[Opening "Scotch Game"]

1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 h6 5. Nc3 Nf6 1-0
"""
    dev_h6, clean_h6 = detect_opening_deviation(
        pgn_text=game_h6,
        player_color="black",
        canonical_nodes=branches,
        game_id="game-h6-uuid",
    )
    assert clean_h6 == []
    assert dev_h6 is not None
    assert dev_h6.tactical_motif == "opening_deviation"
    assert dev_h6.cognitive_cause == "Passive Drift"
    assert dev_h6.played_uci == "h7h6"
    assert dev_h6.best_move_uci == "f8c5"
    assert "Premature flank move" in dev_h6.coach_explanation

    # Game 3: Player executes the full canonical C44 line cleanly -> verified_clean_games += 1
    game_clean = """
[Event "Rated Classical"]
[White "OpponentW"]
[Black "NagunV"]
[Result "0-1"]
[ECO "C44"]
[Opening "Scotch Game"]

1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 Qf6 6. c3 Nge7 7. Bc4 O-O 0-1
"""
    dev_clean, clean_ids = detect_opening_deviation(
        pgn_text=game_clean,
        player_color="black",
        canonical_nodes=branches,
        game_id="game-clean-uuid",
    )
    assert dev_clean is None
    assert clean_ids == [scotch.id]


def test_sync_games_never_inserts_raw_opening_nodes_and_persists_deviations(client, monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key")
    config.get_settings.cache_clear()

    recorded_posts: list[tuple[str, object]] = []
    recorded_patches: list[tuple[str, object]] = []

    lichess_ndjson = "\n".join(
        [
            json.dumps(
                {
                    "id": "g_bad_h6",
                    "createdAt": 1765300000000,
                    "speed": "rapid",
                    "opening": {"eco": "C44", "name": "Scotch Game"},
                    "pgn": (
                        '[Event "Rated Rapid"]\n'
                        '[UTCDate "2026.12.10"]\n'
                        '[White "RivalA"]\n'
                        '[Black "NagunV"]\n'
                        '[Result "1-0"]\n\n'
                        "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 h6 5. Nxc6 bxc6 1-0"
                    ),
                }
            ),
            json.dumps(
                {
                    "id": "g_clean_bc5",
                    "createdAt": 1765310000000,
                    "speed": "rapid",
                    "opening": {"eco": "C44", "name": "Scotch Game"},
                    "pgn": (
                        '[Event "Rated Rapid"]\n'
                        '[UTCDate "2026.12.10"]\n'
                        '[White "RivalB"]\n'
                        '[Black "NagunV"]\n'
                        '[Result "0-1"]\n\n'
                        "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 Qf6 6. c3 Nge7 0-1"
                    ),
                }
            ),
        ]
    )

    async def fake_get(self, url: str, **kwargs):
        req = httpx.Request("GET", url)
        if "lichess.org/api/games/user/" in url:
            return httpx.Response(200, text=lichess_ndjson + "\n", request=req)
        if "/rest/v1/profiles" in url:
            return httpx.Response(200, json=[], request=req)
        if "/rest/v1/opening_nodes" in url:
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "row-uuid-c44",
                        "color": "black",
                        "move_san": "study-c44-black",
                        "eco_code": "C44",
                        "opening_name": "Scotch Game",
                        "pgn_line": SCOTCH_STUDY_PGN,
                        "source_type": "study",
                        "study_id": "study-c44",
                        "verified_clean_games": 1,
                    }
                ],
                request=req,
            )
        return httpx.Response(200, json=[], request=req)

    async def fake_post(self, url: str, **kwargs):
        req = httpx.Request("POST", url)
        payload = kwargs.get("json")
        recorded_posts.append((url, payload))
        if "/rest/v1/games" in url:
            rows = payload if isinstance(payload, list) else []
            return httpx.Response(
                201,
                json=[
                    {"id": f"db-game-{idx}", "canonical_hash": r["canonical_hash"]}
                    for idx, r in enumerate(rows)
                ],
                request=req,
            )
        return httpx.Response(201, json=[], request=req)

    async def fake_patch(self, url: str, **kwargs):
        req = httpx.Request("PATCH", url)
        recorded_patches.append((url, kwargs.get("json")))
        return httpx.Response(200, json=[], request=req)

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    monkeypatch.setattr(httpx.AsyncClient, "patch", fake_patch)

    res = client.post(
        "/api/v1/sync/games",
        json={"lichess_handles": ["NagunV"]},
        headers=_auth_headers(),
    )
    assert res.status_code == 200
    body = res.json()

    # 1. Raw game sync NEVER POSTs new rows into public.opening_nodes
    assert not any("/rest/v1/opening_nodes" in u for u, _ in recorded_posts)

    # 2. The 4...h6 Scotch game produced an opening_deviation mistake in public.mistakes
    assert len(body["opening_deviations"]) == 1
    dev = body["opening_deviations"][0]
    assert dev["tactical_motif"] == "opening_deviation"
    assert dev["cognitive_cause"] == "Passive Drift"
    assert dev["played_uci"] == "h7h6"
    assert dev["best_move_uci"] == "f8c5"

    mistake_posts = [p for u, p in recorded_posts if "/rest/v1/mistakes" in u]
    assert len(mistake_posts) == 1
    inserted_mistake = mistake_posts[0][0]
    assert inserted_mistake["tactical_motif"] == "opening_deviation"
    assert inserted_mistake["best_uci"] == "f8c5"
    assert inserted_mistake["cognitive_cause"] == "Passive Drift"
    assert "Premature flank move" in inserted_mistake["coach_explanation"]

    # 3. Clean canonical Scotch game incremented verified_clean_games (1 -> 2)
    assert body["verified_clean_counts"] == {"study-c44-black": 1}
    assert any(
        "/rest/v1/opening_nodes" in u and p == {"verified_clean_games": 2}
        for u, p in recorded_patches
    )


def test_repertoire_mainline_fetches_verified_explorer_masters(client, monkeypatch):
    async def fake_get(self, url: str, **kwargs):
        req = httpx.Request("GET", url)
        play = (kwargs.get("params") or {}).get("play", "")
        if "explorer.lichess.org/masters" in url:
            replies = {
                "": [
                    {"uci": "e2e4", "white": 50000, "draws": 40000, "black": 35000},
                    {"uci": "d2d4", "white": 45000, "draws": 38000, "black": 30000},
                ],
                "e2e4": [
                    {"uci": "e7e5", "white": 20000, "draws": 18000, "black": 15000},
                    {"uci": "c7c5", "white": 25000, "draws": 22000, "black": 19000},
                ],
                "e2e4,e7e5": [
                    {"uci": "g1f3", "white": 18000, "draws": 15000, "black": 12000},
                ],
                "e2e4,e7e5,g1f3": [
                    {"uci": "b8c6", "white": 16000, "draws": 14000, "black": 11000},
                ],
                "e2e4,e7e5,g1f3,b8c6": [
                    {"uci": "f1b5", "white": 10000, "draws": 9000, "black": 7000},
                    {"uci": "d2d4", "white": 3000, "draws": 2500, "black": 2000},
                ],
                "e2e4,e7e5,g1f3,b8c6,d2d4": [
                    {"uci": "e5d4", "white": 2900, "draws": 2400, "black": 1900},
                ],
                "e2e4,e7e5,g1f3,b8c6,d2d4,e5d4": [
                    {"uci": "f3d4", "white": 2800, "draws": 2300, "black": 1800},
                ],
                "e2e4,e7e5,g1f3,b8c6,d2d4,e5d4,f3d4": [
                    # Player seed tries 4...d6 (tiny share/unverified) -> must be rejected in favor of #1 4...Bc5!
                    {"uci": "f8c5", "white": 1500, "draws": 1200, "black": 1000},
                    {"uci": "d7d6", "white": 10, "draws": 5, "black": 5},
                ],
                "e2e4,e7e5,g1f3,b8c6,d2d4,e5d4,f3d4,f8c5": [
                    {"uci": "c1e3", "white": 1200, "draws": 900, "black": 800},
                ],
                "e2e4,e7e5,g1f3,b8c6,d2d4,e5d4,f3d4,f8c5,c1e3": [
                    {"uci": "d8f6", "white": 1100, "draws": 850, "black": 700},
                ],
            }
            cands = replies.get(play)
            if cands:
                return httpx.Response(
                    200,
                    json={
                        "opening": {"eco": "C44", "name": "Scotch Game: Classical Variation"},
                        "moves": cands,
                    },
                    request=req,
                )
        return httpx.Response(200, json={"moves": []}, request=req)

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)

    res = client.post(
        "/api/v1/repertoire/mainline",
        json={
            "eco": "C44",
            "color": "black",
            "max_plies": 10,
            "seed_moves_uci": ["e2e4", "e7e5", "g1f3", "b8c6", "d2d4", "e5d4", "f3d4", "d7d6"],
        },
        headers=_auth_headers(),
    )
    assert res.status_code == 200
    body = res.json()
    assert body["explorer_source"] == "masters"
    assert body["node"]["source_type"] == "master_mainline"
    assert body["node"]["moves_san"][:8] == ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5"]
    assert "d6" not in body["node"]["moves_san"]
    assert "h6" not in body["node"]["moves_san"]


def test_played_game_study_chapter_is_excluded_unless_forced():
    otb_game_study = """
[Event "Club Open"]
[White "OpponentW"]
[Black "PlayerB"]
[Result "1-0"]
[ECO "C44"]
[Opening "Scotch Game"]

1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 d6 5. Nc3 Nf6 1-0
"""
    assert (
        extract_study_repertoire_branches(
            otb_game_study, orientation="black", study_id="otb-log", force_repertoire=False
        )
        == []
    )
    forced = extract_study_repertoire_branches(
        otb_game_study, orientation="black", study_id="otb-log", force_repertoire=True
    )
    assert len(forced) == 1
    assert forced[0].source_type == "study"

