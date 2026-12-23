"""Live Lichess profile, ratings, and recent games sync endpoint."""

import json
import math
import re
import time

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel

from app.api.v1.deps import current_user
from app.core.security import AuthUser

router = APIRouter(prefix="/lichess", tags=["lichess"])

LICHESS_BASE = "https://lichess.org"
LICHESS_UA = "VyuhamChess/1.0 (+https://chess-coach-eight-jet.vercel.app)"
USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{2,30}$")

_FRESH_TTL_SEC = 300.0
_STALE_TTL_SEC = 86_400.0
_MAX_CACHE_ENTRIES = 256
_SYNC_CACHE: dict[tuple[str, int], tuple[float, "LichessSyncResponse"]] = {}
_LICHESS_COOLDOWN_UNTIL = 0.0


def clear_lichess_sync_cache() -> None:
    """Clear in-memory sync cache and cooldown (used by automated tests)."""
    global _LICHESS_COOLDOWN_UNTIL
    _SYNC_CACHE.clear()
    _LICHESS_COOLDOWN_UNTIL = 0.0


def _parse_retry_after(raw: str | None, default: int = 60) -> int:
    if not raw:
        return default
    try:
        parsed = int(float(raw.strip()))
        return max(30, min(180, parsed))
    except ValueError:
        return default


def _store_sync_cache(key: tuple[str, int], payload: "LichessSyncResponse", now: float) -> None:
    if len(_SYNC_CACHE) >= _MAX_CACHE_ENTRIES:
        oldest_key = min(_SYNC_CACHE.items(), key=lambda kv: kv[1][0])[0]
        _SYNC_CACHE.pop(oldest_key, None)
    _SYNC_CACHE[key] = (now, payload)


class PerfStat(BaseModel):
    games: int = 0
    rating: int | None = None
    prog: int = 0
    prov: bool = False


class SyncedLichessGame(BaseModel):
    id: str
    url: str
    speed: str
    rated: bool
    status: str
    user_color: str  # "white" | "black"
    result_for_user: str  # "win" | "loss" | "draw"
    user_rating: int | None = None
    opponent_name: str
    opponent_rating: int | None = None
    eco: str | None = None
    opening_name: str | None = None
    created_at: int
    pgn: str | None = None
    inaccuracies: int | None = None
    mistakes: int | None = None
    blunders: int | None = None
    acpl: int | None = None


class OpeningAggregate(BaseModel):
    eco: str
    name: str
    color: str  # "white" | "black"
    games: int
    wins: int
    draws: int
    losses: int
    win_rate: int


class LichessSyncResponse(BaseModel):
    username: str
    profile_url: str
    total_games: int
    wins: int
    losses: int
    draws: int
    rapid: PerfStat
    classical: PerfStat
    blitz: PerfStat
    puzzle: PerfStat
    internal_tpr: int | None = None
    blunder_rate_per_game: float | None = None
    recent_games: list[SyncedLichessGame]
    top_openings: list[OpeningAggregate]


def _extract_perf(perfs: dict, key: str) -> PerfStat:
    raw = perfs.get(key) or {}
    return PerfStat(
        games=int(raw.get("games") or 0),
        rating=raw.get("rating"),
        prog=int(raw.get("prog") or 0),
        prov=bool(raw.get("prov", False)),
    )


def _compute_tpr(games: list[SyncedLichessGame], fallback_rating: int | None) -> int | None:
    """Compute FIDE/CFC-style Tournament Performance Rating from recent games with rated opponents."""
    opp_ratings: list[int] = []
    score = 0.0
    for g in games:
        if g.opponent_rating and g.opponent_rating >= 800:
            opp_ratings.append(g.opponent_rating)
            if g.result_for_user == "win":
                score += 1.0
            elif g.result_for_user == "draw":
                score += 0.5

    if not opp_ratings:
        return fallback_rating

    n = len(opp_ratings)
    avg_opp = sum(opp_ratings) / n
    pct = max(0.08, min(0.92, score / n))
    dp = -400.0 * math.log10(1.0 / pct - 1.0)
    return round(avg_opp + dp)


@router.get("/sync/{username}", response_model=LichessSyncResponse)
def sync_lichess_user(
    username: str,
    max_games: int = 15,
    x_lichess_token: str | None = Header(default=None),
    _user: AuthUser = Depends(current_user),
) -> LichessSyncResponse:
    global _LICHESS_COOLDOWN_UNTIL
    clean = username.strip()
    if not USERNAME_RE.match(clean):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid Lichess username.",
        )

    capped_max = max(1, min(30, max_games))
    cache_key = (clean.lower(), capped_max)
    now = time.monotonic()
    cached = _SYNC_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _FRESH_TTL_SEC:
        return cached[1]

    if now < _LICHESS_COOLDOWN_UNTIL:
        if cached and (now - cached[0]) < _STALE_TTL_SEC:
            return cached[1]
        wait_sec = max(1, math.ceil(_LICHESS_COOLDOWN_UNTIL - now))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Lichess is temporarily rate-limiting requests. Retry in {wait_sec}s.",
            headers={"Retry-After": str(wait_sec)},
        )

    base_headers = {"User-Agent": LICHESS_UA}
    if x_lichess_token and x_lichess_token.strip():
        base_headers["Authorization"] = f"Bearer {x_lichess_token.strip()}"

    try:
        with httpx.Client(timeout=18.0, follow_redirects=True) as client:
            user_resp = client.get(
                f"{LICHESS_BASE}/api/user/{clean}",
                headers={**base_headers, "Accept": "application/json"},
            )
            if user_resp.status_code == 404:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Lichess user '{clean}' not found.",
                )
            if user_resp.status_code == 429:
                wait_sec = _parse_retry_after(user_resp.headers.get("Retry-After"))
                _LICHESS_COOLDOWN_UNTIL = time.monotonic() + wait_sec
                if cached and (time.monotonic() - cached[0]) < _STALE_TTL_SEC:
                    return cached[1]
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Lichess rate limit reached (HTTP 429). Retry in {wait_sec}s.",
                    headers={"Retry-After": str(wait_sec)},
                )
            if user_resp.status_code >= 400:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"Lichess profile API returned HTTP {user_resp.status_code}.",
                )

            games_resp = client.get(
                f"{LICHESS_BASE}/api/games/user/{clean}",
                params={
                    "max": str(capped_max),
                    "pgnInJson": "true",
                    "opening": "true",
                    "evals": "true",
                    "literate": "true",
                },
                headers={**base_headers, "Accept": "application/x-ndjson"},
            )
            if games_resp.status_code == 429:
                wait_sec = _parse_retry_after(games_resp.headers.get("Retry-After"))
                _LICHESS_COOLDOWN_UNTIL = time.monotonic() + wait_sec
                if cached and (time.monotonic() - cached[0]) < _STALE_TTL_SEC:
                    return cached[1]
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Lichess games rate limit reached (HTTP 429). Retry in {wait_sec}s.",
                    headers={"Retry-After": str(wait_sec)},
                )
    except httpx.RequestError as exc:
        if cached and (time.monotonic() - cached[0]) < _STALE_TTL_SEC:
            return cached[1]
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach Lichess: {exc}",
        ) from exc

    profile = user_resp.json()
    canonical_name = profile.get("username") or clean
    perfs = profile.get("perfs") or {}
    counts = profile.get("count") or {}

    rapid = _extract_perf(perfs, "rapid")
    classical = _extract_perf(perfs, "classical")
    blitz = _extract_perf(perfs, "blitz")
    puzzle = _extract_perf(perfs, "puzzle")

    recent_games: list[SyncedLichessGame] = []
    opening_buckets: dict[tuple[str, str, str], dict[str, int]] = {}
    analyzed_count = 0
    total_blunders = 0

    if games_resp.status_code == 200:
        lower_target = canonical_name.lower()
        for line in games_resp.text.splitlines():
            raw_line = line.strip()
            if not raw_line:
                continue
            try:
                g = json.loads(raw_line)
            except json.JSONDecodeError:
                continue

            gid = g.get("id")
            if not gid:
                continue

            players = g.get("players") or {}
            w_info = players.get("white") or {}
            b_info = players.get("black") or {}
            w_name = (w_info.get("user") or {}).get("name") or (
                f"Stockfish Lv.{w_info.get('aiLevel')}" if w_info.get("aiLevel") else "Anonymous"
            )
            b_name = (b_info.get("user") or {}).get("name") or (
                f"Stockfish Lv.{b_info.get('aiLevel')}" if b_info.get("aiLevel") else "Anonymous"
            )

            is_white = w_name.lower() == lower_target
            user_color = "white" if is_white else "black"
            mine = w_info if is_white else b_info
            opp = b_info if is_white else w_info
            opp_name = b_name if is_white else w_name

            winner = g.get("winner")
            if winner is None:
                res_for_user = "draw"
            elif winner == user_color:
                res_for_user = "win"
            else:
                res_for_user = "loss"

            analysis = mine.get("analysis") or {}
            blunders = analysis.get("blunder")
            mistakes = analysis.get("mistake")
            inaccuracies = analysis.get("inaccuracy")
            acpl = analysis.get("acpl")
            if blunders is not None:
                analyzed_count += 1
                total_blunders += int(blunders)

            opening = g.get("opening") or {}
            eco = opening.get("eco")
            op_name = opening.get("name")
            if eco and op_name:
                bkey = (eco, op_name, user_color)
                bucket = opening_buckets.setdefault(
                    bkey, {"games": 0, "wins": 0, "draws": 0, "losses": 0}
                )
                bucket["games"] += 1
                if res_for_user == "win":
                    bucket["wins"] += 1
                elif res_for_user == "draw":
                    bucket["draws"] += 1
                else:
                    bucket["losses"] += 1

            recent_games.append(
                SyncedLichessGame(
                    id=gid,
                    url=f"{LICHESS_BASE}/{gid}",
                    speed=str(g.get("speed") or "rapid"),
                    rated=bool(g.get("rated", False)),
                    status=str(g.get("status") or "finished"),
                    user_color=user_color,
                    result_for_user=res_for_user,
                    user_rating=mine.get("rating"),
                    opponent_name=opp_name,
                    opponent_rating=opp.get("rating"),
                    eco=eco,
                    opening_name=op_name,
                    created_at=int(g.get("createdAt") or 0),
                    pgn=g.get("pgn"),
                    inaccuracies=inaccuracies,
                    mistakes=mistakes,
                    blunders=blunders,
                    acpl=acpl,
                )
            )

    top_openings: list[OpeningAggregate] = []
    for (eco, op_name, color), stats in sorted(
        opening_buckets.items(), key=lambda kv: kv[1]["games"], reverse=True
    )[:6]:
        gms = stats["games"]
        win_rate = round(((stats["wins"] + 0.5 * stats["draws"]) / max(1, gms)) * 100)
        top_openings.append(
            OpeningAggregate(
                eco=eco,
                name=op_name,
                color=color,
                games=gms,
                wins=stats["wins"],
                draws=stats["draws"],
                losses=stats["losses"],
                win_rate=win_rate,
            )
        )

    primary_rating = rapid.rating or classical.rating or blitz.rating
    internal_tpr = _compute_tpr(recent_games, primary_rating)
    blunder_rate = (
        round(total_blunders / analyzed_count, 2) if analyzed_count > 0 else None
    )

    result = LichessSyncResponse(
        username=canonical_name,
        profile_url=profile.get("url") or f"{LICHESS_BASE}/@/{canonical_name}",
        total_games=int(counts.get("all") or 0),
        wins=int(counts.get("win") or 0),
        losses=int(counts.get("loss") or 0),
        draws=int(counts.get("draw") or 0),
        rapid=rapid,
        classical=classical,
        blitz=blitz,
        puzzle=puzzle,
        internal_tpr=internal_tpr,
        blunder_rate_per_game=blunder_rate,
        recent_games=recent_games,
        top_openings=top_openings,
    )
    _store_sync_cache(cache_key, result, time.monotonic())
    return result
