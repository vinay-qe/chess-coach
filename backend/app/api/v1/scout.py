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
    platform: Literal["lichess", "chesscom"]
    username: str
    profile_url: str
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
    platform: Literal["lichess", "chesscom"],
    username: str,
    profile_url: str,
    ratings: ScoutRatings,
    games: list[_NormalizedGame],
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


@router.get("/{platform}/{username}", response_model=OpponentScoutResponse)
async def scout_opponent(
    platform: Literal["lichess", "chesscom"],
    username: str,
    max_games: int = Query(default=60, ge=10, le=100),
    _user: AuthUser = Depends(current_user),
) -> OpponentScoutResponse:
    clean = username.strip()
    if not HANDLE_RE.match(clean):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter a valid Lichess or Chess.com username.",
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
