import re
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

router = APIRouter(prefix="/ratings", tags=["ratings"])

USER_AGENT = "AIChessCoach/1.0 (+https://chess-coach-eight-jet.vercel.app)"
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
    url = f"https://ratings.fide.com/profile/{player_id}"
    try:
        with httpx.Client(
            timeout=10.0,
            follow_redirects=True,
            headers={"User-Agent": USER_AGENT},
        ) as client:
            res = client.get(url)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Could not reach FIDE ratings site (you can still enter your rating manually): {exc}",
        ) from exc

    if res.status_code == 404:
        raise HTTPException(status_code=404, detail=f"FIDE ID {player_id} not found.")
    if res.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"FIDE ratings site returned {res.status_code}.",
        )

    html = res.text
    title_match = re.search(
        r'class="profile-top-title"[^>]*>\s*([^<]+?)\s*<', html, re.IGNORECASE
    )
    if not title_match:
        title_match = re.search(r"<title>\s*([^<]+?)\s*</title>", html, re.IGNORECASE)
    raw_name = title_match.group(1).strip() if title_match else f"FIDE #{player_id}"
    name = re.sub(r"\s*[-|]\s*FIDE.*$", "", raw_name, flags=re.IGNORECASE).strip()

    def _extract_fide_block(kind: str) -> int | None:
        m = re.search(
            rf"profile-top-rating-data_{kind}[^>]*>.*?<br\s*/?>\s*(\d{{3,4}})",
            html,
            re.IGNORECASE | re.DOTALL,
        )
        if m:
            return _parse_int_or_none(m.group(1))
        m2 = re.search(
            rf"{kind}\s*</[^>]+>\s*<[^>]+>\s*(\d{{3,4}})",
            html,
            re.IGNORECASE | re.DOTALL,
        )
        return _parse_int_or_none(m2.group(1)) if m2 else None

    std = _extract_fide_block("gray") or _extract_fide_block("std")
    rapid = _extract_fide_block("red") or _extract_fide_block("rapid")
    blitz = _extract_fide_block("blue") or _extract_fide_block("blitz")

    if not name or ("not found" in name.lower() and std is None and rapid is None):
        raise HTTPException(status_code=404, detail=f"FIDE ID {player_id} not found.")

    return RatingLookupResponse(
        federation="FIDE",
        player_id=player_id,
        name=name,
        standard_rating=std,
        quick_rating=rapid,
        blitz_rating=blitz,
        fide_id=player_id,
    )


@router.get("/lookup", response_model=RatingLookupResponse)
def lookup_otb_rating(
    federation: Literal["CFC", "FIDE"] = Query(...),
    player_id: str = Query(..., min_length=1, max_length=16),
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
