"""Pre-round Opponent Scout API: Lichess & serial Chess.com fetcher with 30-day recency weighting."""

from __future__ import annotations

import asyncio
import io
import json
import re
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import chess.pgn
import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.api.v1.deps import current_user
from app.api.v1.sync import (
    CHESSCOM_API_BASE,
    HANDLE_RE,
    LICHESS_API_BASE,
    VYUHAM_USER_AGENT,
    _get_with_backoff,
)
from app.core.sanitization import reject_unsafe_query_input
from app.core.security import AuthUser

router = APIRouter(prefix="/scout", tags=["scout"])

SleepFn = Callable[[float], Awaitable[None]]

RECENT_30D_WEIGHT = 3.0
RECENT_90D_WEIGHT = 1.5
OLDER_WEIGHT = 1.0


class ScoutRequest(BaseModel):
    platform: Literal["lichess", "chesscom"] = "lichess"
    username: str = Field(..., min_length=2, max_length=40)
    max_games: int = Field(default=60, ge=10, le=100)


class ScoutRatings(BaseModel):
    rapid: int | None = None
    classical: int | None = None
    blitz: int | None = None


class ScoutRecentForm(BaseModel):
    games: int = 0
    wins: int = 0
    draws: int = 0
    losses: int = 0
    win_rate: int = 0


class ScoutOpeningLine(BaseModel):
    eco: str
    name: str
    games: int
    recent_30d_games: int
    weighted_share_pct: int
    win_rate: int
    sample_moves_san: list[str]
    warmup_color_for_you: Literal["white", "black"]


class OpponentScoutResponse(BaseModel):
    platform: Literal["lichess", "chesscom", "otb"]
    username: str
    profile_url: str
    federation: str | None = None
    federation_id: str | None = None
    ratings: ScoutRatings
    total_games_sampled: int
    recent_30d_games: int
    recent_form: ScoutRecentForm
    blunder_rate_per_game: float | None = None
    avg_acpl: int | None = None
    analyzed_games: int = 0
    avg_game_moves: int | None = None
    style_notes: list[str]
    as_white: list[ScoutOpeningLine]
    as_black: list[ScoutOpeningLine]
    scouted_at: str


class _NormalizedGame(BaseModel):
    color: Literal["white", "black"]
    result_for_opp: Literal["win", "draw", "loss"]
    played_at: datetime | None = None
    eco: str | None = None
    opening_name: str | None = None
    san_moves: list[str] = []
    blunders: int | None = None
    acpl: int | None = None


def _recency_weight(played_at: datetime | None, now: datetime) -> tuple[float, bool]:
    """Return (weight, is_within_30_days). Last 30 days are weighted 3x."""
    if played_at is None:
        return OLDER_WEIGHT, False
    age = now - played_at
    if age <= timedelta(days=30):
        return RECENT_30D_WEIGHT, True
    if age <= timedelta(days=90):
        return RECENT_90D_WEIGHT, False
    return OLDER_WEIGHT, False


def _extract_san_moves_and_opening(pgn_text: str | None) -> tuple[list[str], str | None, str | None]:
    if not pgn_text or not pgn_text.strip():
        return [], None, None
    try:
        game = chess.pgn.read_game(io.StringIO(pgn_text))
    except (ValueError, RuntimeError):
        return [], None, None
    if game is None:
        return [], None, None

    eco = game.headers.get("ECO")
    opening = game.headers.get("Opening")
    if not opening:
        eco_url = game.headers.get("ECOUrl") or ""
        m = re.search(r"/openings/([^/?#]+)", eco_url)
        if m:
            raw_name = m.group(1).replace("-", " ")
            # Trim trailing move notation suffixes often present in Chess.com ECOUrl slugs
            opening = re.sub(r"\s+\d+\..*$", "", raw_name).strip()

    board = game.board()
    san_moves: list[str] = []
    for move in game.mainline_moves():
        if move not in board.legal_moves:
            break
        san_moves.append(board.san(move))
        board.push(move)
        if len(san_moves) >= 120:
            break

    return (
        san_moves,
        eco if eco and eco != "?" else None,
        opening if opening and opening != "?" else None,
    )


def _aggregate_side(
    games: list[_NormalizedGame],
    side: Literal["white", "black"],
    now: datetime,
) -> list[ScoutOpeningLine]:
    side_games = [g for g in games if g.color == side and (g.opening_name or g.eco)]
    if not side_games:
        return []

    buckets: dict[tuple[str, str], dict[str, Any]] = {}
    total_weight = 0.0

    for g in side_games:
        weight, is_30d = _recency_weight(g.played_at, now)
        total_weight += weight
        eco = (g.eco or "STD").strip()
        name = (g.opening_name or f"Opening {eco}").strip()
        key = (eco, name)
        b = buckets.setdefault(
            key,
            {
                "games": 0,
                "recent_30d": 0,
                "weight": 0.0,
                "wins": 0,
                "draws": 0,
                "sample_moves": [],
            },
        )
        b["games"] += 1
        if is_30d:
            b["recent_30d"] += 1
        b["weight"] += weight
        if g.result_for_opp == "win":
            b["wins"] += 1
        elif g.result_for_opp == "draw":
            b["draws"] += 1
        if not b["sample_moves"] and len(g.san_moves) >= 4:
            b["sample_moves"] = g.san_moves[:12]

    ranked = sorted(
        buckets.items(),
        key=lambda kv: (kv[1]["weight"], kv[1]["recent_30d"], kv[1]["games"]),
        reverse=True,
    )[:5]

    warmup_color: Literal["white", "black"] = "black" if side == "white" else "white"
    out: list[ScoutOpeningLine] = []
    for (eco, name), b in ranked:
        share = round((b["weight"] / max(0.01, total_weight)) * 100)
        win_rate = round(((b["wins"] + 0.5 * b["draws"]) / max(1, b["games"])) * 100)
        out.append(
            ScoutOpeningLine(
                eco=eco,
                name=name,
                games=b["games"],
                recent_30d_games=b["recent_30d"],
                weighted_share_pct=share,
                win_rate=win_rate,
                sample_moves_san=b["sample_moves"],
                warmup_color_for_you=warmup_color,
            )
        )
    return out


def _build_style_notes(
    games: list[_NormalizedGame],
    as_white: list[ScoutOpeningLine],
    as_black: list[ScoutOpeningLine],
    blunder_rate: float | None,
    avg_moves: int | None,
) -> list[str]:
    notes: list[str] = []
    if as_white and as_white[0].weighted_share_pct >= 35:
        top_w = as_white[0]
        notes.append(
            f"Primary White weapon: {top_w.name} ({top_w.eco}, {top_w.weighted_share_pct}% recency-weighted)."
        )
    if as_black and as_black[0].weighted_share_pct >= 35:
        top_b = as_black[0]
        notes.append(
            f"Primary Black defense: {top_b.name} ({top_b.eco}, {top_b.weighted_share_pct}% recency-weighted)."
        )
    if blunder_rate is not None:
        if blunder_rate >= 1.5:
            notes.append(
                f"Tactically vulnerable ({blunder_rate:.1f} blunders/game) — keep tension and create concrete threats."
            )
        elif blunder_rate <= 0.6:
            notes.append(
                f"Low blunder rate ({blunder_rate:.1f}/game) — expect solid play; prepare a clean opening novelty."
            )
    if avg_moves is not None:
        if avg_moves <= 30:
            notes.append(
                f"Short, sharp games (avg {avg_moves} moves) — stay alert for early tactical skirmishes."
            )
        elif avg_moves >= 45:
            notes.append(
                f"Long, grinding games (avg {avg_moves} moves) — be ready to defend endgames patiently."
            )
    if not notes and games:
        notes.append(
            f"Balanced repertoire across {len(games)} sampled games — drill their top 2 lines before the round."
        )
    return notes[:4]


def aggregate_scout_report(
    *,
    platform: Literal["lichess", "chesscom", "otb"],
    username: str,
    profile_url: str,
    ratings: ScoutRatings,
    games: list[_NormalizedGame],
    federation: str | None = None,
    federation_id: str | None = None,
    now: datetime | None = None,
) -> OpponentScoutResponse:
    now_dt = now or datetime.now(tz=UTC)
    recent_30d = [g for g in games if _recency_weight(g.played_at, now_dt)[1]]
    form_pool = recent_30d if recent_30d else games[:20]

    wins = sum(1 for g in form_pool if g.result_for_opp == "win")
    draws = sum(1 for g in form_pool if g.result_for_opp == "draw")
    losses = sum(1 for g in form_pool if g.result_for_opp == "loss")
    form_games = len(form_pool)
    form_win_rate = round(((wins + 0.5 * draws) / max(1, form_games)) * 100) if form_games else 0

    analyzed = [g for g in games if g.blunders is not None]
    blunder_rate = (
        round(sum(int(g.blunders or 0) for g in analyzed) / len(analyzed), 2)
        if analyzed
        else None
    )
    acpl_games = [g.acpl for g in games if g.acpl is not None]
    avg_acpl = round(sum(acpl_games) / len(acpl_games)) if acpl_games else None

    move_counts = [len(g.san_moves) // 2 for g in games if len(g.san_moves) >= 4]
    avg_moves = round(sum(move_counts) / len(move_counts)) if move_counts else None

    as_white = _aggregate_side(games, "white", now_dt)
    as_black = _aggregate_side(games, "black", now_dt)
    style_notes = _build_style_notes(games, as_white, as_black, blunder_rate, avg_moves)

    return OpponentScoutResponse(
        platform=platform,
        username=username,
        profile_url=profile_url,
        federation=federation,
        federation_id=federation_id,
        ratings=ratings,
        total_games_sampled=len(games),
        recent_30d_games=len(recent_30d),
        recent_form=ScoutRecentForm(
            games=form_games,
            wins=wins,
            draws=draws,
            losses=losses,
            win_rate=form_win_rate,
        ),
        blunder_rate_per_game=blunder_rate,
        avg_acpl=avg_acpl,
        analyzed_games=len(analyzed),
        avg_game_moves=avg_moves,
        style_notes=style_notes,
        as_white=as_white,
        as_black=as_black,
        scouted_at=now_dt.isoformat(),
    )


async def _scout_lichess(
    client: httpx.AsyncClient,
    username: str,
    max_games: int,
    sleep_fn: SleepFn = asyncio.sleep,
) -> OpponentScoutResponse:
    headers_json = {"User-Agent": VYUHAM_USER_AGENT, "Accept": "application/json"}
    profile_resp = await _get_with_backoff(
        client,
        f"{LICHESS_API_BASE}/api/user/{username}",
        headers=headers_json,
        sleep_fn=sleep_fn,
    )
    if profile_resp.status_code == 404:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Lichess player '{username}' not found.",
        )
    if profile_resp.status_code == 429:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Lichess rate limit reached (HTTP 429). Wait 60 seconds and retry.",
            headers={"Retry-After": "60"},
        )
    if profile_resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Lichess profile API returned HTTP {profile_resp.status_code}.",
        )

    profile = profile_resp.json()
    canonical = str(profile.get("username") or username)
    perfs = profile.get("perfs") or {}
    ratings = ScoutRatings(
        rapid=(perfs.get("rapid") or {}).get("rating"),
        classical=(perfs.get("classical") or {}).get("rating"),
        blitz=(perfs.get("blitz") or {}).get("rating"),
    )

    games_resp = await _get_with_backoff(
        client,
        f"{LICHESS_API_BASE}/api/games/user/{canonical}",
        headers={"User-Agent": VYUHAM_USER_AGENT, "Accept": "application/x-ndjson"},
        params={
            "max": str(max_games),
            "pgnInJson": "true",
            "opening": "true",
            "evals": "true",
            "clocks": "false",
        },
        sleep_fn=sleep_fn,
    )

    games: list[_NormalizedGame] = []
    if games_resp.status_code == 200:
        target_lower = canonical.lower()
        for line in games_resp.text.splitlines():
            raw = line.strip()
            if not raw:
                continue
            try:
                g = json.loads(raw)
            except json.JSONDecodeError:
                continue

            players = g.get("players") or {}
            w_info = players.get("white") or {}
            b_info = players.get("black") or {}
            w_name = ((w_info.get("user") or {}).get("name") or "").lower()
            color: Literal["white", "black"] = "white" if w_name == target_lower else "black"
            mine = w_info if color == "white" else b_info

            winner = g.get("winner")
            if winner is None:
                res: Literal["win", "draw", "loss"] = "draw"
            elif winner == color:
                res = "win"
            else:
                res = "loss"

            created_ms = g.get("createdAt")
            played_at = (
                datetime.fromtimestamp(created_ms / 1000.0, tz=UTC)
                if isinstance(created_ms, (int, float)) and created_ms > 0
                else None
            )

            analysis = mine.get("analysis") or {}
            opening = g.get("opening") or {}
            san_moves, pgn_eco, pgn_op = _extract_san_moves_and_opening(g.get("pgn"))

            games.append(
                _NormalizedGame(
                    color=color,
                    result_for_opp=res,
                    played_at=played_at,
                    eco=opening.get("eco") or pgn_eco,
                    opening_name=opening.get("name") or pgn_op,
                    san_moves=san_moves,
                    blunders=analysis.get("blunder"),
                    acpl=analysis.get("acpl"),
                )
            )

    return aggregate_scout_report(
        platform="lichess",
        username=canonical,
        profile_url=profile.get("url") or f"{LICHESS_API_BASE}/@/{canonical}",
        ratings=ratings,
        games=games,
    )


async def _scout_chesscom(
    client: httpx.AsyncClient,
    username: str,
    max_games: int,
    sleep_fn: SleepFn = asyncio.sleep,
) -> OpponentScoutResponse:
    lower = username.lower()
    headers = {"User-Agent": VYUHAM_USER_AGENT, "Accept": "application/json"}

    # Strictly serial requests against Chess.com public API.
    prof_resp = await _get_with_backoff(
        client, f"{CHESSCOM_API_BASE}/player/{lower}", headers=headers, sleep_fn=sleep_fn
    )
    if prof_resp.status_code == 404:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Chess.com player '{username}' not found.",
        )
    if prof_resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Chess.com profile API returned HTTP {prof_resp.status_code}.",
        )
    profile = prof_resp.json()
    canonical = str(profile.get("username") or username)

    ratings = ScoutRatings()
    stats_resp = await _get_with_backoff(
        client, f"{CHESSCOM_API_BASE}/player/{lower}/stats", headers=headers, sleep_fn=sleep_fn
    )
    if stats_resp.status_code == 200:
        st = stats_resp.json()
        ratings = ScoutRatings(
            rapid=((st.get("chess_rapid") or {}).get("last") or {}).get("rating"),
            classical=((st.get("chess_daily") or {}).get("last") or {}).get("rating"),
            blitz=((st.get("chess_blitz") or {}).get("last") or {}).get("rating"),
        )

    archives_resp = await _get_with_backoff(
        client,
        f"{CHESSCOM_API_BASE}/player/{lower}/games/archives",
        headers=headers,
        sleep_fn=sleep_fn,
    )
    games: list[_NormalizedGame] = []
    if archives_resp.status_code == 200:
        archive_urls: list[str] = archives_resp.json().get("archives", [])[-3:]
        # Strictly serial loop (newest archive first so we cap cleanly at max_games).
        for archive_url in reversed(archive_urls):
            if len(games) >= max_games:
                break
            arch_resp = await _get_with_backoff(
                client, archive_url, headers=headers, sleep_fn=sleep_fn
            )
            if arch_resp.status_code != 200:
                continue
            raw_games = arch_resp.json().get("games", [])
            for g in reversed(raw_games):
                if len(games) >= max_games:
                    break
                if g.get("rules") and g.get("rules") != "chess":
                    continue
                white_obj = g.get("white") or {}
                black_obj = g.get("black") or {}
                w_user = str(white_obj.get("username") or "").lower()
                color: Literal["white", "black"] = "white" if w_user == lower else "black"
                mine = white_obj if color == "white" else black_obj
                raw_res = str(mine.get("result") or "").lower()
                if raw_res == "win":
                    res: Literal["win", "draw", "loss"] = "win"
                elif raw_res in (
                    "agreed",
                    "repetition",
                    "stalemate",
                    "insufficient",
                    "50move",
                    "timevsinsufficient",
                ):
                    res = "draw"
                else:
                    res = "loss"

                end_time = g.get("end_time")
                played_at = (
                    datetime.fromtimestamp(int(end_time), tz=UTC)
                    if isinstance(end_time, (int, float)) and end_time > 0
                    else None
                )
                san_moves, pgn_eco, pgn_op = _extract_san_moves_and_opening(g.get("pgn"))
                games.append(
                    _NormalizedGame(
                        color=color,
                        result_for_opp=res,
                        played_at=played_at,
                        eco=pgn_eco,
                        opening_name=pgn_op,
                        san_moves=san_moves,
                    )
                )

    return aggregate_scout_report(
        platform="chesscom",
        username=canonical,
        profile_url=profile.get("url") or f"https://www.chess.com/member/{lower}",
        ratings=ratings,
        games=games,
    )


NUMERIC_ID_RE = re.compile(r"^[0-9]{1,12}$")


class FederationPlayerMatch(BaseModel):
    source: Literal["FIDE", "CFC"]
    player_id: str
    name: str
    title: str | None = None
    federation: str | None = None
    year: int | None = None
    standard_rating: int | None = None
    rapid_rating: int | None = None
    blitz_rating: int | None = None
    fide_id: str | None = None
    profile_url: str


class OnlineHandleCandidate(BaseModel):
    platform: Literal["lichess", "chesscom"]
    username: str
    title: str | None = None
    rating: int | None = None


class OpponentLookupResponse(BaseModel):
    query: str
    players: list[FederationPlayerMatch]
    handle_candidates: list[OnlineHandleCandidate]


class ScoutPgnRequest(BaseModel):
    opponent_name: str = Field(..., min_length=1, max_length=80)
    pgn_text: str = Field(..., min_length=8, max_length=500_000)
    rating: int | None = Field(default=None, ge=100, le=3500)
    federation: str | None = Field(default=None, max_length=24)
    federation_id: str | None = Field(default=None, max_length=24)


def _int_or_none(val: Any) -> int | None:
    if isinstance(val, int):
        return val if val > 0 else None
    if isinstance(val, str) and val.strip().isdigit():
        num = int(val.strip())
        return num if num > 0 else None
    return None


def _name_tokens(raw: str) -> list[str]:
    return [tok for tok in re.split(r"[^a-z0-9]+", raw.lower()) if len(tok) >= 2]


def _header_matches_opponent(header_name: str, opp_tokens: list[str], opp_lower: str) -> bool:
    clean_hdr = header_name.strip().lower()
    if not clean_hdr or clean_hdr == "?":
        return False
    if opp_lower in clean_hdr:
        return True
    if not opp_tokens:
        return False
    hdr_tokens = set(_name_tokens(clean_hdr))
    if all(t in hdr_tokens for t in opp_tokens):
        return True
    # Match surname when user supplies "First Last" and PGN has "Last, F."
    if len(opp_tokens) >= 2 and opp_tokens[-1] in hdr_tokens:
        first_initial = opp_tokens[0][0]
        if any(t.startswith(first_initial) for t in hdr_tokens if t != opp_tokens[-1]):
            return True
    return False


def _parse_pgn_date(raw_date: str | None) -> datetime | None:
    if not raw_date:
        return None
    m = re.match(r"^(\d{4})\.(\d{2}|\?\?)\.(\d{2}|\?\?)$", raw_date.strip())
    if not m:
        return None
    year = int(m.group(1))
    month = int(m.group(2)) if m.group(2).isdigit() else 1
    day = int(m.group(3)) if m.group(3).isdigit() else 1
    try:
        return datetime(year, max(1, min(12, month)), max(1, min(28, day)), tzinfo=UTC)
    except ValueError:
        return None


async def _lookup_players_and_handles(
    client: httpx.AsyncClient,
    query: str,
    federation: Literal["auto", "CFC", "FIDE"] = "auto",
) -> OpponentLookupResponse:
    players: list[FederationPlayerMatch] = []
    candidates: list[OnlineHandleCandidate] = []
    headers = {"User-Agent": VYUHAM_USER_AGENT, "Accept": "application/json"}

    if NUMERIC_ID_RE.match(query):
        if federation in ("auto", "CFC"):
            try:
                cfc_res = await client.get(
                    f"https://server.chess.ca/api/player/v1/{query}",
                    headers=headers,
                )
                if cfc_res.status_code == 200:
                    data = cfc_res.json()
                    pl = data.get("player")
                    if isinstance(pl, dict) and pl.get("cfc_id"):
                        first = str(pl.get("name_first") or "").strip()
                        last = str(pl.get("name_last") or "").strip()
                        full_name = f"{first} {last}".strip() or f"CFC #{query}"
                        fide_num = _int_or_none(pl.get("fide_id"))
                        players.append(
                            FederationPlayerMatch(
                                source="CFC",
                                player_id=str(pl.get("cfc_id")),
                                name=full_name,
                                federation="CAN",
                                standard_rating=_int_or_none(pl.get("regular_rating")),
                                rapid_rating=_int_or_none(pl.get("quick_rating")),
                                fide_id=str(fide_num) if fide_num else None,
                                profile_url=f"https://www.chess.ca/en/ratings/p/?id={pl.get('cfc_id')}",
                            )
                        )
            except (httpx.HTTPError, ValueError):
                pass

        if federation in ("auto", "FIDE"):
            try:
                fide_res = await client.get(
                    f"{LICHESS_API_BASE}/api/fide/player/{query}",
                    headers=headers,
                )
                if fide_res.status_code == 200:
                    item = fide_res.json()
                    if isinstance(item, dict) and item.get("id"):
                        fid = str(item["id"])
                        players.append(
                            FederationPlayerMatch(
                                source="FIDE",
                                player_id=fid,
                                name=str(item.get("name") or f"FIDE #{fid}"),
                                title=item.get("title") or None,
                                federation=item.get("federation") or None,
                                year=_int_or_none(item.get("year")),
                                standard_rating=_int_or_none(item.get("standard")),
                                rapid_rating=_int_or_none(item.get("rapid")),
                                blitz_rating=_int_or_none(item.get("blitz")),
                                fide_id=fid,
                                profile_url=f"https://ratings.fide.com/profile/{fid}",
                            )
                        )
            except (httpx.HTTPError, ValueError):
                pass
    else:
        # Player name search via Lichess FIDE index (global + Canadian FIDE players)
        try:
            fide_search = await client.get(
                f"{LICHESS_API_BASE}/api/fide/player",
                params={"q": query},
                headers=headers,
            )
            if fide_search.status_code == 200:
                raw_list = fide_search.json()
                if isinstance(raw_list, list):
                    for item in raw_list[:10]:
                        if not isinstance(item, dict) or not item.get("id"):
                            continue
                        fid = str(item["id"])
                        players.append(
                            FederationPlayerMatch(
                                source="FIDE",
                                player_id=fid,
                                name=str(item.get("name") or f"FIDE #{fid}"),
                                title=item.get("title") or None,
                                federation=item.get("federation") or None,
                                year=_int_or_none(item.get("year")),
                                standard_rating=_int_or_none(item.get("standard")),
                                rapid_rating=_int_or_none(item.get("rapid")),
                                blitz_rating=_int_or_none(item.get("blitz")),
                                fide_id=fid,
                                profile_url=f"https://ratings.fide.com/profile/{fid}",
                            )
                        )
        except (httpx.HTTPError, ValueError):
            pass

        # Resolve verified Chess.com handles for matched FIDE players (prioritized first)
        seen_handles: set[str] = set()
        for pl in players[:3]:
            resolved = await _resolve_online_handle_for_fide(
                client, pl.name, pl.fide_id or pl.player_id
            )
            if resolved:
                plat, uname = resolved
                key = f"{plat}:{uname.lower()}"
                if key not in seen_handles:
                    seen_handles.add(key)
                    candidates.append(
                        OnlineHandleCandidate(
                            platform=plat,
                            username=uname,
                            title=pl.title,
                            rating=pl.standard_rating,
                        )
                    )

        # Suggest possible Lichess accounts matching the compact name (never auto-assumed)
        compact = re.sub(r"[^a-zA-Z0-9_-]", "", query)
        if len(compact) >= 3:
            try:
                auto_res = await client.get(
                    f"{LICHESS_API_BASE}/api/player/autocomplete",
                    params={"term": compact[:20], "object": "true"},
                    headers=headers,
                )
                if auto_res.status_code == 200:
                    payload = auto_res.json()
                    entries = (
                        payload.get("result", [])
                        if isinstance(payload, dict)
                        else payload
                        if isinstance(payload, list)
                        else []
                    )
                    for entry in entries[:5]:
                        uname = (
                            str(entry["name"])
                            if isinstance(entry, dict) and entry.get("name")
                            else entry
                            if isinstance(entry, str) and HANDLE_RE.match(entry)
                            else None
                        )
                        if not uname:
                            continue
                        key = f"lichess:{uname.lower()}"
                        if key in seen_handles:
                            continue
                        seen_handles.add(key)
                        candidates.append(
                            OnlineHandleCandidate(
                                platform="lichess",
                                username=uname,
                                title=entry.get("title") if isinstance(entry, dict) else None,
                            )
                        )
            except (httpx.HTTPError, ValueError):
                pass

    return OpponentLookupResponse(
        query=query,
        players=players,
        handle_candidates=candidates,
    )


# Publicly documented verified online handles for prominent FIDE players so searching by FIDE name/ID loads real games immediately.
VERIFIED_FIDE_HANDLES: dict[str, tuple[Literal["chesscom", "lichess"], str]] = {
    "1503014": ("chesscom", "MagnusCarlsen"),
    "2016192": ("chesscom", "Hikaru"),
    "2020009": ("chesscom", "FabianoCaruana"),
    "12573981": ("chesscom", "Firouzja2003"),
    "35009192": ("chesscom", "GHANDEEVAM2003"),
    "46616543": ("chesscom", "GukeshDommaraju"),
    "25059530": ("chesscom", "rpragchess"),
    "24116068": ("chesscom", "AnishGiri"),
    "14204118": ("chesscom", "ChessWarrior7197"),
    "5202213": ("chesscom", "GMWSO"),
    "4168119": ("chesscom", "lachesisQ"),
    "8603677": ("chesscom", "Chefshouse"),
    "5000017": ("chesscom", "TheVish"),
    "2039877": ("chesscom", "GothamChess"),
    "2026961": ("chesscom", "DanielNaroditsky"),
    "2093596": ("chesscom", "HansOnTwitch"),
    "623539": ("chesscom", "LyonBeast"),
    "13300474": ("chesscom", "LevonAronian"),
    "5029465": ("chesscom", "viditchess"),
    "25092340": ("chesscom", "NihalSarin"),
    "12940690": ("chesscom", "VincentKeymer"),
}


async def _resolve_online_handle_for_fide(
    client: httpx.AsyncClient,
    full_name: str,
    fide_id: str | None = None,
) -> tuple[Literal["chesscom", "lichess"], str] | None:
    if fide_id and fide_id in VERIFIED_FIDE_HANDLES:
        return VERIFIED_FIDE_HANDLES[fide_id]

    # Normalize "Last, First" -> ["first", "last"]
    if "," in full_name:
        parts = [p.strip() for p in full_name.split(",", 1)]
        ordered_name = f"{parts[1]} {parts[0]}".strip()
    else:
        ordered_name = full_name.strip()

    tokens = _name_tokens(ordered_name)
    if len(tokens) < 2:
        return None

    slugs = [
        f"{tokens[0]}{tokens[-1]}",
        f"{tokens[0]}_{tokens[-1]}",
    ]
    headers = {"User-Agent": VYUHAM_USER_AGENT, "Accept": "application/json"}
    for slug in slugs:
        if not HANDLE_RE.match(slug):
            continue
        try:
            res = await client.get(f"{CHESSCOM_API_BASE}/player/{slug}", headers=headers)
            if res.status_code != 200:
                continue
            prof = res.json()
            prof_name = str(prof.get("name") or "")
            if prof_name and _header_matches_opponent(prof_name, tokens, ordered_name.lower()):
                canonical = str(prof.get("username") or slug)
                return ("chesscom", canonical)
        except (httpx.HTTPError, ValueError):
            continue
    return None


@router.get("/lookup", response_model=OpponentLookupResponse)
async def lookup_opponent_by_name_or_id(
    q: str = Query(..., min_length=2, max_length=80),
    federation: Literal["auto", "CFC", "FIDE"] = Query(default="auto"),
    _user: AuthUser = Depends(current_user),
) -> OpponentLookupResponse:
    """Search for an OTB opponent by full name, CFC ID, or FIDE ID, plus verified handle suggestions."""
    clean = reject_unsafe_query_input(q, "q")
    if len(clean) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter at least 2 characters (a player name, CFC ID, or FIDE ID).",
        )
    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
            return await _lookup_players_and_handles(client, clean, federation=federation)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach player directory: {exc}",
        ) from exc


@router.get("/fide/{fide_id}", response_model=OpponentScoutResponse)
async def scout_opponent_by_fide_id(
    fide_id: str,
    name: str | None = Query(default=None, max_length=80),
    max_games: int = Query(default=40, ge=10, le=80),
    _user: AuthUser = Depends(current_user),
) -> OpponentScoutResponse:
    """Build a dossier for a FIDE player, automatically pulling games from a verified linked account when available."""
    clean_id = fide_id.strip()
    if not NUMERIC_ID_RE.match(clean_id):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter a numeric FIDE ID.",
        )

    headers = {"User-Agent": VYUHAM_USER_AGENT, "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=25.0, follow_redirects=True) as client:
            fide_name = (name or "").strip() or f"FIDE #{clean_id}"
            std_rating: int | None = None
            rapid_rating: int | None = None
            blitz_rating: int | None = None
            fed_code: str | None = None

            try:
                fide_res = await client.get(
                    f"{LICHESS_API_BASE}/api/fide/player/{clean_id}",
                    headers=headers,
                )
                if fide_res.status_code == 200:
                    item = fide_res.json()
                    if isinstance(item, dict) and item.get("id"):
                        fide_name = str(item.get("name") or fide_name)
                        std_rating = _int_or_none(item.get("standard"))
                        rapid_rating = _int_or_none(item.get("rapid"))
                        blitz_rating = _int_or_none(item.get("blitz"))
                        fed_code = item.get("federation") or None
            except (httpx.HTTPError, ValueError):
                pass

            resolved = await _resolve_online_handle_for_fide(client, fide_name, clean_id)
            if resolved:
                plat, uname = resolved
                try:
                    online_report = (
                        await _scout_chesscom(client, uname, max_games=max_games)
                        if plat == "chesscom"
                        else await _scout_lichess(client, uname, max_games=max_games)
                    )
                    online_report.username = f"{fide_name} (@{uname})"
                    online_report.federation = "FIDE"
                    online_report.federation_id = clean_id
                    if std_rating is not None:
                        online_report.ratings.classical = std_rating
                    return online_report
                except HTTPException:
                    pass

            return aggregate_scout_report(
                platform="otb",
                username=fide_name,
                profile_url=f"https://ratings.fide.com/profile/{clean_id}",
                federation="FIDE",
                federation_id=clean_id,
                ratings=ScoutRatings(
                    classical=std_rating,
                    rapid=rapid_rating,
                    blitz=blitz_rating,
                ),
                games=[],
            ).model_copy(
                update={
                    "style_notes": [
                        (
                            f"Official FIDE #{clean_id}{f' ({fed_code})' if fed_code else ''} profile loaded. "
                            "No public Lichess/Chess.com handle auto-linked (common for youth & OTB-only profiles). Link a known handle below, attach OTB PGNs, or use Rating-Band Fallback prep."
                        )
                    ]
                }
            )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach FIDE / game archive: {exc}",
        ) from exc


@router.post("/pgn", response_model=OpponentScoutResponse)
async def scout_opponent_from_pgn(
    body: ScoutPgnRequest,
    _user: AuthUser = Depends(current_user),
) -> OpponentScoutResponse:
    """Build a recency-weighted opponent repertoire dossier from uploaded/pasted OTB PGN games."""
    opp_name = reject_unsafe_query_input(body.opponent_name, "opponent_name")
    if body.federation_id and not NUMERIC_ID_RE.match(body.federation_id.strip()):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid numeric federation ID.",
        )
    opp_lower = opp_name.lower()
    opp_tokens = _name_tokens(opp_name)

    stream = io.StringIO(body.pgn_text)
    games: list[_NormalizedGame] = []
    parsed_total = 0

    while parsed_total < 100:
        game = chess.pgn.read_game(stream)
        if game is None:
            break
        parsed_total += 1
        white_hdr = str(game.headers.get("White") or "")
        black_hdr = str(game.headers.get("Black") or "")
        w_match = _header_matches_opponent(white_hdr, opp_tokens, opp_lower)
        b_match = _header_matches_opponent(black_hdr, opp_tokens, opp_lower)
        if not w_match and not b_match:
            continue

        color: Literal["white", "black"] = "white" if w_match else "black"
        raw_res = str(game.headers.get("Result") or "*").strip()
        if raw_res == "1/2-1/2":
            res: Literal["win", "draw", "loss"] = "draw"
        elif (raw_res == "1-0" and color == "white") or (raw_res == "0-1" and color == "black"):
            res = "win"
        elif raw_res in ("1-0", "0-1"):
            res = "loss"
        else:
            res = "draw"

        board = game.board()
        san_moves: list[str] = []
        for node in game.mainline():
            if len(san_moves) >= 16:
                break
            san_moves.append(board.san(node.move))
            board.push(node.move)

        games.append(
            _NormalizedGame(
                color=color,
                result_for_opp=res,
                played_at=_parse_pgn_date(game.headers.get("Date")),
                eco=game.headers.get("ECO"),
                opening_name=game.headers.get("Opening"),
                san_moves=san_moves,
            )
        )

    if parsed_total == 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="No valid PGN games found. Paste or upload standard PGN text.",
        )
    if not games:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Parsed {parsed_total} game(s), but none matched '{opp_name}' in White/Black headers. "
                "Check the spelling or use the player's last name."
            ),
        )

    profile_url = (
        f"https://www.chess.ca/en/ratings/p/?id={body.federation_id}"
        if body.federation == "CFC" and body.federation_id
        else f"https://ratings.fide.com/profile/{body.federation_id}"
        if body.federation == "FIDE" and body.federation_id
        else ""
    )
    return aggregate_scout_report(
        platform="otb",
        username=opp_name,
        profile_url=profile_url,
        federation=body.federation,
        federation_id=body.federation_id,
        ratings=ScoutRatings(classical=body.rating),
        games=games,
    )


@router.get("/{platform}/{username}", response_model=OpponentScoutResponse)
async def scout_opponent(
    platform: Literal["lichess", "chesscom"],
    username: str,
    max_games: int = Query(default=60, ge=10, le=100),
    _user: AuthUser = Depends(current_user),
) -> OpponentScoutResponse:
    clean = username.strip()
    if not HANDLE_RE.match(clean):
        if " " in clean:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"'{clean}' looks like a player name rather than a {platform} handle. "
                    "Switch to 'Name / CFC / FIDE' search to look up OTB players."
                ),
            )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter a valid Lichess or Chess.com username (letters, numbers, _ or -).",
        )

    try:
        async with httpx.AsyncClient(timeout=25.0, follow_redirects=True) as client:
            if platform == "lichess":
                return await _scout_lichess(client, clean, max_games=max_games)
            return await _scout_chesscom(client, clean, max_games=max_games)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach {platform}: {exc}",
        ) from exc
