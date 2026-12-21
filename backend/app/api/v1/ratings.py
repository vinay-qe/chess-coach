import re
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.api.v1.deps import current_user
from app.core.security import AuthUser

router = APIRouter(prefix="/ratings", tags=["ratings"])

USER_AGENT = "VyuhamChess/1.0 (+https://chess-coach-eight-jet.vercel.app)"
NUMERIC_ID_RE = re.compile(r"^[0-9]{1,12}$")


class RatingLookupResponse(BaseModel):
    federation: Literal["CFC", "FIDE"]
    player_id: str
    name: str
    standard_rating: int | None = None
    quick_rating: int | None = None
    blitz_rating: int | None = None
    fide_id: str | None = None
    updated: str | None = None


def _parse_int_or_none(val: object) -> int | None:
    if isinstance(val, int):
        return val if val > 0 else None
    if isinstance(val, str) and val.strip().isdigit():
        num = int(val.strip())
        return num if num > 0 else None
    return None


def _lookup_cfc(player_id: str) -> RatingLookupResponse:
    url = f"https://server.chess.ca/api/player/v1/{player_id}"
    try:
        with httpx.Client(timeout=10.0, headers={"User-Agent": USER_AGENT}) as client:
            res = client.get(url)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502, detail=f"Could not reach CFC rating server: {exc}"
        ) from exc

    if res.status_code == 404:
        raise HTTPException(status_code=404, detail=f"CFC ID {player_id} not found.")
    if res.status_code != 200:
        raise HTTPException(
            status_code=502, detail=f"CFC rating server returned {res.status_code}."
        )

    payload = res.json()
    player = payload.get("player")
    if not isinstance(player, dict) or not player.get("cfc_id"):
        raise HTTPException(status_code=404, detail=f"CFC ID {player_id} not found.")

    first = str(player.get("name_first") or "").strip()
    last = str(player.get("name_last") or "").strip()
    full_name = f"{first} {last}".strip() or f"CFC #{player_id}"
    fide_raw = _parse_int_or_none(player.get("fide_id"))

    return RatingLookupResponse(
        federation="CFC",
        player_id=str(player.get("cfc_id")),
        name=full_name,
        standard_rating=_parse_int_or_none(player.get("regular_rating")),
        quick_rating=_parse_int_or_none(player.get("quick_rating")),
        fide_id=str(fide_raw) if fide_raw else None,
        updated=str(payload.get("updated") or "") or None,
    )


def _lookup_fide(player_id: str) -> RatingLookupResponse:
    lichess_fide_url = f"https://lichess.org/api/fide/player/{player_id}"
    try:
        with httpx.Client(
            timeout=10.0,
            follow_redirects=True,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        ) as client:
            res = client.get(lichess_fide_url)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Could not reach FIDE rating lookup service (you can still enter your rating manually): {exc}",
        ) from exc

    if res.status_code == 404:
        raise HTTPException(status_code=404, detail=f"FIDE ID {player_id} not found.")
    if res.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"FIDE rating lookup returned {res.status_code}.",
        )

    data = res.json()
    if not isinstance(data, dict) or not data.get("id"):
        raise HTTPException(status_code=404, detail=f"FIDE ID {player_id} not found.")

    name = str(data.get("name") or "").strip() or f"FIDE #{player_id}"
    return RatingLookupResponse(
        federation="FIDE",
        player_id=str(data.get("id")),
        name=name,
        standard_rating=_parse_int_or_none(data.get("standard")),
        quick_rating=_parse_int_or_none(data.get("rapid")),
        blitz_rating=_parse_int_or_none(data.get("blitz")),
        fide_id=str(data.get("id")),
    )


@router.get("/lookup", response_model=RatingLookupResponse)
def lookup_otb_rating(
    federation: Literal["CFC", "FIDE"] = Query(...),
    player_id: str = Query(..., min_length=1, max_length=16),
    _user: AuthUser = Depends(current_user),
) -> RatingLookupResponse:
    clean_id = player_id.strip()
    if not NUMERIC_ID_RE.match(clean_id):
        raise HTTPException(
            status_code=400,
            detail=f"Enter a numeric {federation} ID (digits only).",
        )
    if federation == "CFC":
        return _lookup_cfc(clean_id)
    return _lookup_fide(clean_id)
