"""Unit tests for PKCE S256 generation, canonical hash deduplication, and serial Chess.com sync / 429 backoff."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
from urllib.parse import parse_qs, urlparse

import httpx

from app.api.v1.sync import (
    VYUHAM_USER_AGENT,
    compute_canonical_hash,
    deduplicate_games,
    parse_and_hash_pgn,
    sync_chesscom_handle,
    sync_lichess_handle,
)
from app.core.pkce import (
    LICHESS_CLIENT_ID,
    build_lichess_authorize_url,
    compute_code_challenge,
    generate_code_verifier,
    generate_oauth_state,
)

SAMPLE_PGN_1 = """[Event "Rated Rapid game"]
[Site "https://lichess.org/abc12345"]
[UTCDate "2026.12.01"]
[UTCTime "14:00:00"]
[White "NagunV"]
[Black "OpponentA"]
[Result "1-0"]
[ECO "C50"]
[Opening "Italian Game"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0
"""

SAMPLE_PGN_1_DIFFERENT_CASE_AND_COMMENTS = """[Event "Live Chess"]
[Date "2026.12.01"]
[White "nagunv"]
[Black "opponenta"]
[Result "1-0"]

1. e4 { [%clk 0:10:00] } e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0
"""

SAMPLE_PGN_2 = """[Event "Live Chess"]
[UTCDate "2026.12.02"]
[White "NagunV"]
[Black "OpponentB"]
[Result "0-1"]

1. d4 d5 2. c4 e6 0-1
"""


# ---------------------------------------------------------------------------
# 1. PKCE S256 generation
# ---------------------------------------------------------------------------
def test_pkce_s256_matches_rfc7636_and_url_params() -> None:
    # RFC 7636 Appendix B test vector
    rfc_verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
    rfc_expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    assert compute_code_challenge(rfc_verifier) == rfc_expected

    v1 = generate_code_verifier()
    v2 = generate_code_verifier()
    assert v1 != v2
    assert 43 <= len(v1) <= 128
    assert "=" not in v1 and "+" not in v1 and "/" not in v1

    expected_challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(v1.encode("ascii")).digest())
        .rstrip(b"=")
        .decode("ascii")
    )
    assert compute_code_challenge(v1) == expected_challenge

    state = generate_oauth_state()
    url = build_lichess_authorize_url(
        redirect_uri="https://vyuham.example/api/auth/lichess/callback",
        code_challenge=expected_challenge,
        state=state,
    )
    qs = parse_qs(urlparse(url).query)
    assert qs["client_id"] == [LICHESS_CLIENT_ID]
    assert qs["response_type"] == ["code"]
    assert qs["code_challenge_method"] == ["S256"]
    assert qs["code_challenge"] == [expected_challenge]
    assert qs["state"] == [state]


# ---------------------------------------------------------------------------
# 2. Canonical hash deduplication & PGN validation
# ---------------------------------------------------------------------------
def test_canonical_hash_formula_and_deduplication() -> None:
    rec1 = parse_and_hash_pgn(SAMPLE_PGN_1, source="lichess", handle="NagunV")
    rec1_dup = parse_and_hash_pgn(
        SAMPLE_PGN_1_DIFFERENT_CASE_AND_COMMENTS, source="chesscom", handle="NagunV"
    )
    rec2 = parse_and_hash_pgn(SAMPLE_PGN_2, source="chesscom", handle="NagunV")

    assert rec1 is not None and rec1_dup is not None and rec2 is not None

    expected_hash = compute_canonical_hash(
        white="nagunv",
        black="opponenta",
        utc_date="2026.12.01",
        result="1-0",
        uci_moves="e2e4 e7e5 g1f3 b8c6 f1c4 f8c5",
    )
    assert rec1.canonical_hash == expected_hash
    assert rec1_dup.canonical_hash == expected_hash
    assert rec2.canonical_hash != expected_hash
    assert rec1.player_color == "white"

    unique, dupes = deduplicate_games([rec1, rec1_dup, rec2])
    assert len(unique) == 2
    assert dupes == 1

    # Invalid or empty PGNs are rejected
    assert parse_and_hash_pgn("", source="pgn_import") is None
    assert parse_and_hash_pgn("1. e4 e5 2. Qh8#", source="pgn_import") is None


# ---------------------------------------------------------------------------
# 3. Serial Chess.com sync, User-Agent, ETag 304, and HTTP 429 backoff
# ---------------------------------------------------------------------------
def test_chesscom_serial_sync_etag_and_429_backoff() -> None:
    archive_oct = "https://api.chess.com/pub/player/nagunv/games/2026/10"
    archive_nov = "https://api.chess.com/pub/player/nagunv/games/2026/11"
    archive_dec = "https://api.chess.com/pub/player/nagunv/games/2026/12"

    in_flight = 0
    max_in_flight = 0
    seen_order: list[str] = []
    seen_user_agents: list[str] = []
    nov_attempts = 0
    sleep_delays: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleep_delays.append(delay)

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal in_flight, max_in_flight, nov_attempts
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        try:
            seen_user_agents.append(request.headers.get("User-Agent", ""))
            url = str(request.url)
            seen_order.append(url)
            await asyncio.sleep(0)

            if url.endswith("/games/archives"):
                return httpx.Response(
                    200,
                    json={"archives": [archive_oct, archive_nov, archive_dec]},
                )

            if url == archive_oct:
                assert request.headers.get("If-None-Match") == '"etag-oct"'
                return httpx.Response(304)

            if url == archive_nov:
                nov_attempts += 1
                if nov_attempts == 1:
                    return httpx.Response(429, headers={"Retry-After": "2"})
                if nov_attempts == 2:
                    return httpx.Response(429)  # falls back to exponential backoff
                return httpx.Response(
                    200,
                    headers={"ETag": '"etag-nov-v1"'},
                    json={
                        "games": [
                            {"uuid": "g1", "pgn": SAMPLE_PGN_1, "end_time": 1796133600},
                        ]
                    },
                )

            if url == archive_dec:
                return httpx.Response(
                    200,
                    headers={"ETag": '"etag-dec-v1"'},
                    json={
                        "games": [
                            {"uuid": "g2", "pgn": SAMPLE_PGN_2, "end_time": 1796220000},
                        ]
                    },
                )

            return httpx.Response(404)
        finally:
            in_flight -= 1

    async def run() -> None:
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            games, updated_etags = await sync_chesscom_handle(
                client,
                "NagunV",
                max_archives=3,
                etags={archive_oct: '"etag-oct"'},
                sleep_fn=fake_sleep,
                base_backoff=0.5,
            )

        assert max_in_flight == 1  # strictly serial
        assert all(ua == VYUHAM_USER_AGENT for ua in seen_user_agents)
        assert sleep_delays == [2.0, 1.0]  # Retry-After=2, then 0.5 * 2**1
        assert len(games) == 2
        assert updated_etags[archive_oct] == '"etag-oct"'
        assert updated_etags[archive_nov] == '"etag-nov-v1"'
        assert updated_etags[archive_dec] == '"etag-dec-v1"'
        # Archives requested in serial order: archives list -> oct -> nov (x3) -> dec
        assert seen_order == [
            "https://api.chess.com/pub/player/nagunv/games/archives",
            archive_oct,
            archive_nov,
            archive_nov,
            archive_nov,
            archive_dec,
        ]

    asyncio.run(run())


# ---------------------------------------------------------------------------
# 4. Lichess NDJSON sync with bearer token and query params
# ---------------------------------------------------------------------------
def test_lichess_ndjson_sync_params_and_bearer() -> None:
    captured: dict[str, object] = {}

    async def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("Authorization")
        captured["accept"] = request.headers.get("Accept")
        captured["ua"] = request.headers.get("User-Agent")
        line = json.dumps(
            {
                "id": "abc12345",
                "createdAt": 1796133600000,
                "speed": "rapid",
                "clock": {"initial": 600, "increment": 0},
                "opening": {"eco": "C50", "name": "Italian Game"},
                "pgn": SAMPLE_PGN_1,
            }
        )
        return httpx.Response(200, text=line + "\n")

    async def run() -> None:
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            games = await sync_lichess_handle(
                client,
                "NagunV",
                since=1796000000000,
                max_games=25,
                access_token="lip_test_token",
            )
        assert len(games) == 1
        assert games[0].source == "lichess"
        assert games[0].eco_code == "C50"
        assert captured["auth"] == "Bearer lip_test_token"
        assert captured["accept"] == "application/x-ndjson"
        assert captured["ua"] == VYUHAM_USER_AGENT
        qs = parse_qs(urlparse(str(captured["url"])).query)
        assert qs["evals"] == ["true"]
        assert qs["opening"] == ["true"]
        assert qs["clocks"] == ["true"]
        assert qs["since"] == ["1796000000000"]

    asyncio.run(run())
