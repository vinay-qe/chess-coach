"""Multi-profile game sync: Lichess NDJSON + serial Chess.com archives with canonical hashing."""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import re
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

import chess.pgn
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.v1.deps import current_user
from app.api.v1.repertoire import (
    EvaluateGameItem,
    OpeningDeviationRecord,
    evaluate_games_against_canonical_repertoire,
    fetch_user_canonical_nodes_supabase,
    persist_deviations_and_clean_counts_supabase,
)
from app.core.config import get_settings
from app.core.sanitization import validate_safe_chesscom_archive_url
from app.core.security import AuthUser

router = APIRouter(prefix="/sync", tags=["sync"])

VYUHAM_USER_AGENT = "VyuhamChess/1.0 (contact: support@vyuhamchess.com)"
LICHESS_API_BASE = "https://lichess.org"
CHESSCOM_API_BASE = "https://api.chess.com/pub"
HANDLE_RE = re.compile(r"^[A-Za-z0-9_-]{2,40}$")
ARCHIVE_DATE_RE = re.compile(r"/games/(\d{4})/(\d{2})$")

# In-memory ETag cache keyed by archive URL (also returned to callers).
_CHESSCOM_ETAG_CACHE: dict[str, str] = {}

SleepFn = Callable[[float], Awaitable[None]]


class SyncGamesRequest(BaseModel):
    lichess_handles: list[str] | None = None
    chesscom_handles: list[str] | None = None
    since: int | None = Field(default=None, description="Unix timestamp in milliseconds")
    max_games_per_handle: int = Field(default=50, ge=1, le=200)
    max_chesscom_archives: int = Field(default=3, ge=1, le=24)
    etags: dict[str, str] | None = None


class SyncedGameRecord(BaseModel):
    source: str
    external_id: str | None = None
    canonical_hash: str
    white_player: str
    black_player: str
    player_color: str | None = None
    result: str
    time_control: str | None = None
    eco_code: str | None = None
    opening_name: str | None = None
    pgn_text: str
    played_at: str | None = None


class SyncGamesResponse(BaseModel):
    fetched: int
    deduplicated: int
    inserted: int
    skipped_duplicates: int
    lichess_handles: list[str]
    chesscom_handles: list[str]
    etags: dict[str, str]
    games: list[SyncedGameRecord]
    errors: list[str]
    opening_deviations: list[OpeningDeviationRecord] = Field(default_factory=list)
    verified_clean_counts: dict[str, int] = Field(default_factory=dict)


def compute_canonical_hash(
    *,
    white: str,
    black: str,
    utc_date: str,
    result: str,
    uci_moves: str,
) -> str:
    payload = f"{white.strip().lower()}|{black.strip().lower()}|{utc_date.strip()}|{result.strip()}|{uci_moves.strip()}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _format_utc_date(played_at_ms: int | None) -> str:
    if played_at_ms is None:
        return "????.??.??"
    dt = datetime.fromtimestamp(played_at_ms / 1000.0, tz=UTC)
    return dt.strftime("%Y.%m.%d")


def _parse_played_at_iso(headers: chess.pgn.Headers, played_at_ms: int | None = None) -> str | None:
    if played_at_ms is not None:
        return datetime.fromtimestamp(played_at_ms / 1000.0, tz=UTC).isoformat()
    utc_date = (headers.get("UTCDate") or headers.get("Date") or "").strip()
    utc_time = (headers.get("UTCTime") or "00:00:00").strip()
    if utc_date and "?" not in utc_date:
        try:
            dt = datetime.strptime(f"{utc_date} {utc_time}", "%Y.%m.%d %H:%M:%S").replace(tzinfo=UTC)
            return dt.isoformat()
        except ValueError:
            try:
                dt = datetime.strptime(utc_date, "%Y.%m.%d").replace(tzinfo=UTC)
                return dt.isoformat()
            except ValueError:
                return None
    return None


def parse_and_hash_pgn(
    pgn_text: str,
    *,
    source: str,
    handle: str | None = None,
    external_id: str | None = None,
    played_at_ms: int | None = None,
    eco_override: str | None = None,
    opening_override: str | None = None,
    time_control_override: str | None = None,
) -> SyncedGameRecord | None:
    """Validate a PGN with python-chess and compute its canonical deduplication hash."""
    cleaned = (pgn_text or "").strip()
    if not cleaned:
        return None

    try:
        game = chess.pgn.read_game(io.StringIO(cleaned))
    except (ValueError, RuntimeError):
        return None
    if game is None or game.errors:
        return None

    # Replay mainline moves to guarantee legality and extract canonical UCI sequence.
    board = game.board()
    uci_list: list[str] = []
    for move in game.mainline_moves():
        if move not in board.legal_moves:
            return None
        uci_list.append(move.uci())
        board.push(move)

    if not uci_list:
        return None

    headers = game.headers
    white = (headers.get("White") or "?").strip()
    black = (headers.get("Black") or "?").strip()
    result = (headers.get("Result") or "*").strip()
    if result not in ("1-0", "0-1", "1/2-1/2", "*"):
        result = "*"

    utc_date = (headers.get("UTCDate") or headers.get("Date") or "").strip()
    if not utc_date or utc_date == "????.??.??":
        utc_date = _format_utc_date(played_at_ms)

    canonical_hash = compute_canonical_hash(
        white=white,
        black=black,
        utc_date=utc_date,
        result=result,
        uci_moves=" ".join(uci_list),
    )

    player_color: str | None = None
    if handle:
        hl = handle.lower()
        if white.lower() == hl:
            player_color = "white"
        elif black.lower() == hl:
            player_color = "black"

    return SyncedGameRecord(
        source=source,
        external_id=external_id,
        canonical_hash=canonical_hash,
        white_player=white,
        black_player=black,
        player_color=player_color,
        result=result,
        time_control=time_control_override or headers.get("TimeControl") or None,
        eco_code=eco_override or headers.get("ECO") or None,
        opening_name=opening_override or headers.get("Opening") or None,
        pgn_text=cleaned,
        played_at=_parse_played_at_iso(headers, played_at_ms=played_at_ms),
    )


def deduplicate_games(games: list[SyncedGameRecord]) -> tuple[list[SyncedGameRecord], int]:
    """Deduplicate games in-order by canonical_hash. Returns (unique_games, duplicate_count)."""
    seen: set[str] = set()
    unique: list[SyncedGameRecord] = []
    dupes = 0
    for g in games:
        if g.canonical_hash in seen:
            dupes += 1
            continue
        seen.add(g.canonical_hash)
        unique.append(g)
    return unique, dupes


async def _get_with_backoff(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: dict[str, str],
    params: dict[str, Any] | None = None,
    max_retries: int = 4,
    base_backoff: float = 1.0,
    sleep_fn: SleepFn = asyncio.sleep,
) -> httpx.Response:
    """HTTP GET with exponential backoff (and Retry-After support) on HTTP 429."""
    last_response: httpx.Response | None = None
    for attempt in range(max_retries + 1):
        resp = await client.get(url, headers=headers, params=params)
        last_response = resp
        if resp.status_code != 429:
            return resp
        if attempt >= max_retries:
            break
        retry_after = resp.headers.get("Retry-After")
        delay = base_backoff * (2**attempt)
        if retry_after:
            try:
                delay = max(0.0, float(retry_after))
            except ValueError:
                pass
        await sleep_fn(delay)
    assert last_response is not None
    return last_response


async def sync_lichess_handle(
    client: httpx.AsyncClient,
    handle: str,
    *,
    since: int | None = None,
    max_games: int = 50,
    access_token: str | None = None,
    sleep_fn: SleepFn = asyncio.sleep,
) -> list[SyncedGameRecord]:
    """Fetch games from Lichess NDJSON API (evals=true, opening=true, clocks=true)."""
    if not HANDLE_RE.match(handle):
        raise ValueError(f"Invalid Lichess handle: {handle}")

    params: dict[str, Any] = {
        "max": max_games,
        "evals": "true",
        "opening": "true",
        "clocks": "true",
        "pgnInJson": "true",
    }
    if since is not None:
        params["since"] = since

    headers = {
        "Accept": "application/x-ndjson",
        "User-Agent": VYUHAM_USER_AGENT,
    }
    if access_token:
        headers["Authorization"] = f"Bearer {access_token}"

    resp = await _get_with_backoff(
        client,
        f"{LICHESS_API_BASE}/api/games/user/{handle}",
        headers=headers,
        params=params,
        sleep_fn=sleep_fn,
    )
    if resp.status_code == 404:
        return []
    resp.raise_for_status()

    records: list[SyncedGameRecord] = []
    for line in resp.text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        pgn_text = obj.get("pgn")
        if not pgn_text:
            continue
        opening = obj.get("opening") or {}
        clock = obj.get("clock") or {}
        tc = (
            f"{clock.get('initial')}+{clock.get('increment')}"
            if clock.get("initial") is not None and clock.get("increment") is not None
            else obj.get("speed")
        )
        rec = parse_and_hash_pgn(
            pgn_text,
            source="lichess",
            handle=handle,
            external_id=obj.get("id"),
            played_at_ms=obj.get("createdAt"),
            eco_override=opening.get("eco"),
            opening_override=opening.get("name"),
            time_control_override=tc,
        )
        if rec is not None:
            records.append(rec)
    return records


def _archive_in_since_window(archive_url: str, since_ms: int | None) -> bool:
    if since_ms is None:
        return True
    match = ARCHIVE_DATE_RE.search(archive_url)
    if not match:
        return True
    year, month = int(match.group(1)), int(match.group(2))
    since_dt = datetime.fromtimestamp(since_ms / 1000.0, tz=UTC)
    return (year, month) >= (since_dt.year, since_dt.month)


async def sync_chesscom_handle(
    client: httpx.AsyncClient,
    handle: str,
    *,
    since: int | None = None,
    max_archives: int = 3,
    etags: dict[str, str] | None = None,
    sleep_fn: SleepFn = asyncio.sleep,
    max_retries: int = 4,
    base_backoff: float = 1.0,
) -> tuple[list[SyncedGameRecord], dict[str, str]]:
    """Fetch Chess.com monthly archives SERIALLY (one request at a time) with ETag & 429 backoff."""
    if not HANDLE_RE.match(handle):
        raise ValueError(f"Invalid Chess.com handle: {handle}")

    etag_map = dict(etags or {})
    base_headers = {
        "User-Agent": VYUHAM_USER_AGENT,
        "Accept": "application/json",
    }

    archives_resp = await _get_with_backoff(
        client,
        f"{CHESSCOM_API_BASE}/player/{handle.lower()}/games/archives",
        headers=base_headers,
        max_retries=max_retries,
        base_backoff=base_backoff,
        sleep_fn=sleep_fn,
    )
    if archives_resp.status_code == 404:
        return [], etag_map
    archives_resp.raise_for_status()

    archive_urls: list[str] = archives_resp.json().get("archives", [])
    archive_urls = [u for u in archive_urls if _archive_in_since_window(u, since)]
    # Keep the most recent `max_archives` months in chronological order.
    archive_urls = archive_urls[-max_archives:]

    records: list[SyncedGameRecord] = []
    # Strictly serial loop — never use asyncio.gather against Chess.com archives.
    for archive_url in archive_urls:
        req_headers = dict(base_headers)
        if archive_url in etag_map:
            req_headers["If-None-Match"] = etag_map[archive_url]

        resp = await _get_with_backoff(
            client,
            archive_url,
            headers=req_headers,
            max_retries=max_retries,
            base_backoff=base_backoff,
            sleep_fn=sleep_fn,
        )
        if resp.status_code == 304:
            continue
        resp.raise_for_status()

        new_etag = resp.headers.get("ETag")
        if new_etag:
            etag_map[archive_url] = new_etag

        for game_obj in resp.json().get("games", []):
            end_time_sec = game_obj.get("end_time")
            played_ms = int(end_time_sec) * 1000 if isinstance(end_time_sec, (int, float)) else None
            if since is not None and played_ms is not None and played_ms < since:
                continue
            pgn_text = game_obj.get("pgn")
            if not pgn_text:
                continue
            rec = parse_and_hash_pgn(
                pgn_text,
                source="chesscom",
                handle=handle,
                external_id=game_obj.get("uuid") or game_obj.get("url"),
                played_at_ms=played_ms,
                time_control_override=game_obj.get("time_control"),
            )
            if rec is not None:
                records.append(rec)

    return records, etag_map


async def _fetch_profile_handles_and_tokens(
    client: httpx.AsyncClient,
    user: AuthUser,
) -> tuple[list[str], list[str], dict[str, str]]:
    """Read profiles.{lichess_handles,chesscom_handles} and linked Lichess tokens from Supabase."""
    settings = get_settings()
    if not settings.supabase_url:
        return [], [], {}

    base = settings.supabase_url.rstrip("/")
    lichess_handles: list[str] = []
    chesscom_handles: list[str] = []
    lichess_tokens: dict[str, str] = {}

    api_key = settings.supabase_service_role_key or settings.supabase_anon_key
    if api_key:
        headers = {
            "apikey": api_key,
            "Authorization": f"Bearer {user.token}",
            "Accept": "application/json",
        }
        prof_resp = await client.get(
            f"{base}/rest/v1/profiles",
            headers=headers,
            params={"user_id": f"eq.{user.id}", "select": "lichess_handles,chesscom_handles"},
        )
        if prof_resp.is_success:
            rows = prof_resp.json()
            if isinstance(rows, list) and rows:
                lichess_handles = [h for h in (rows[0].get("lichess_handles") or []) if h]
                chesscom_handles = [h for h in (rows[0].get("chesscom_handles") or []) if h]

    if settings.supabase_service_role_key:
        svc_headers = {
            "apikey": settings.supabase_service_role_key,
            "Authorization": f"Bearer {settings.supabase_service_role_key}",
            "Accept": "application/json",
        }
        tok_resp = await client.get(
            f"{base}/rest/v1/linked_accounts",
            headers=svc_headers,
            params={
                "user_id": f"eq.{user.id}",
                "provider": "eq.lichess",
                "select": "handle,access_token",
            },
        )
        if tok_resp.is_success:
            for row in tok_resp.json():
                if row.get("handle") and row.get("access_token"):
                    lichess_tokens[row["handle"].lower()] = row["access_token"]

    return lichess_handles, chesscom_handles, lichess_tokens


async def _upsert_games_supabase(
    client: httpx.AsyncClient,
    user: AuthUser,
    games: list[SyncedGameRecord],
) -> tuple[int, dict[str, str]]:
    """Upsert games with ON CONFLICT (user_id, canonical_hash) DO NOTHING via PostgREST.

    Returns (inserted_count, canonical_hash_to_game_id). Raw synced games are NEVER inserted
    into `opening_nodes`.
    """
    settings = get_settings()
    api_key = settings.supabase_service_role_key or settings.supabase_anon_key
    if not settings.supabase_url or not api_key or not games:
        return 0, {}

    rows = [
        {
            "user_id": user.id,
            "source": g.source,
            "external_id": g.external_id,
            "canonical_hash": g.canonical_hash,
            "white_player": g.white_player,
            "black_player": g.black_player,
            "player_color": g.player_color,
            "result": g.result,
            "time_control": g.time_control,
            "eco_code": g.eco_code,
            "opening_name": g.opening_name,
            "pgn_text": g.pgn_text,
            "played_at": g.played_at,
        }
        for g in games
    ]
    resp = await client.post(
        f"{settings.supabase_url.rstrip('/')}/rest/v1/games",
        params={"on_conflict": "user_id,canonical_hash"},
        headers={
            "apikey": api_key,
            "Authorization": f"Bearer {user.token}",
            "Content-Type": "application/json",
            "Prefer": "resolution=ignore-duplicates,return=representation",
        },
        json=rows,
    )
    if resp.is_success:
        data = resp.json()
        if isinstance(data, list):
            id_map = {
                str(r["canonical_hash"]): str(r["id"])
                for r in data
                if isinstance(r, dict) and r.get("canonical_hash") and r.get("id")
            }
            return len(data), id_map
        return len(rows), {}
    return 0, {}


@router.post("/games", response_model=SyncGamesResponse)
async def sync_games(
    body: SyncGamesRequest | None = None,
    user: AuthUser = Depends(current_user),
) -> SyncGamesResponse:
    req = body or SyncGamesRequest()

    async with httpx.AsyncClient(timeout=30.0) as client:
        prof_lichess, prof_chesscom, lichess_tokens = await _fetch_profile_handles_and_tokens(
            client, user
        )
        lichess_handles = req.lichess_handles if req.lichess_handles is not None else prof_lichess
        chesscom_handles = (
            req.chesscom_handles if req.chesscom_handles is not None else prof_chesscom
        )

        if not lichess_handles and not chesscom_handles:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No Lichess or Chess.com handles linked to profile or provided in request.",
            )

        for handle in lichess_handles:
            if not HANDLE_RE.match(handle.strip()):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Invalid Lichess handle format.",
                )
        for handle in chesscom_handles:
            if not HANDLE_RE.match(handle.strip()):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Invalid Chess.com handle format.",
                )
        if req.etags:
            for archive_url in req.etags:
                if not validate_safe_chesscom_archive_url(archive_url):
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail="Invalid archive URL in etags.",
                    )

        all_games: list[SyncedGameRecord] = []
        errors: list[str] = []
        etags = dict(_CHESSCOM_ETAG_CACHE)
        if req.etags:
            etags.update(req.etags)

        for handle in lichess_handles:
            try:
                token = lichess_tokens.get(handle.lower())
                fetched = await sync_lichess_handle(
                    client,
                    handle,
                    since=req.since,
                    max_games=req.max_games_per_handle,
                    access_token=token,
                )
                all_games.extend(fetched)
            except (httpx.HTTPError, ValueError) as exc:
                errors.append(f"lichess:{handle}: {exc}")

        for handle in chesscom_handles:
            try:
                fetched, etags = await sync_chesscom_handle(
                    client,
                    handle,
                    since=req.since,
                    max_archives=req.max_chesscom_archives,
                    etags=etags,
                )
                all_games.extend(fetched)
            except (httpx.HTTPError, ValueError) as exc:
                errors.append(f"chesscom:{handle}: {exc}")

        _CHESSCOM_ETAG_CACHE.update(etags)

        unique_games, batch_dupes = deduplicate_games(all_games)
        inserted, hash_to_game_id = await _upsert_games_supabase(client, user, unique_games)
        db_dupes = max(0, len(unique_games) - inserted) if inserted > 0 else 0

        # Canonical Repertoire Separation: evaluate synced games against active canonical
        # opening_nodes (Study / Master Mainline) ONLY — route deviations to public.mistakes
        # and increment verified_clean_games on cleanly executed branches.
        opening_deviations: list[OpeningDeviationRecord] = []
        verified_clean_counts: dict[str, int] = {}
        try:
            canonical_nodes = await fetch_user_canonical_nodes_supabase(client, user)
            if canonical_nodes:
                eval_items = [
                    EvaluateGameItem(
                        game_id=hash_to_game_id.get(g.canonical_hash),
                        external_id=g.external_id,
                        canonical_hash=g.canonical_hash,
                        pgn_text=g.pgn_text,
                        player_color=g.player_color,
                        eco_code=g.eco_code,
                        opening_name=g.opening_name,
                    )
                    for g in unique_games
                    if g.player_color in ("white", "black")
                ]
                opening_deviations, verified_clean_counts = evaluate_games_against_canonical_repertoire(
                    games=eval_items,
                    canonical_nodes=canonical_nodes,
                )
                if opening_deviations or verified_clean_counts:
                    await persist_deviations_and_clean_counts_supabase(
                        client,
                        user,
                        deviations=opening_deviations,
                        clean_counts=verified_clean_counts,
                    )
        except httpx.HTTPError:
            pass

    return SyncGamesResponse(
        fetched=len(all_games),
        deduplicated=len(unique_games),
        inserted=inserted,
        skipped_duplicates=batch_dupes + db_dupes,
        lichess_handles=lichess_handles,
        chesscom_handles=chesscom_handles,
        etags=etags,
        games=unique_games,
        errors=errors,
        opening_deviations=opening_deviations,
        verified_clean_counts=verified_clean_counts,
    )
