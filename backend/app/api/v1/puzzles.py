"""Lichess puzzle ingestion & motif-matched puzzle endpoint (Task 3.1).

Zero hardcoded puzzle FEN literals: puzzles are parsed dynamically from
Lichess CSV input or fetched best-effort from the Lichess public daily API.
"""

from __future__ import annotations

import csv
import io
import os
from pathlib import Path
import time
from typing import Any

import chess
import httpx
from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

router = APIRouter(prefix="/puzzles", tags=["puzzles"])

DEFAULT_CSV_PATH: Path | None = (
    Path(__file__).resolve().parents[2] / "data" / "lichess_cc0_puzzles.csv"
)

LICHESS_THEME_TO_MOTIF: dict[str, str] = {
    "hangingpiece": "hanging_material",
    "trappedpiece": "hanging_material",
    "fork": "fork",
    "doublecheck": "fork",
    "pin": "pin",
    "skewer": "skewer",
    "backrankmate": "back_rank_weakness",
    "discoveredattack": "discovered_attack",
    "deflection": "missed_opponent_threat",
    "overloading": "missed_opponent_threat",
    "attraction": "one_move_tactical",
    "clearance": "one_move_tactical",
    "interference": "one_move_tactical",
    "kingsideattack": "king_safety",
    "exposedking": "king_safety",
    "matein1": "king_safety",
    "matein2": "calculation_collapse",
    "matein3": "calculation_collapse",
    "opening": "opening_time_loss",
    "endgame": "endgame_technique",
    "pawnendgame": "endgame_technique",
    "rookendgame": "endgame_technique",
}

MOTIF_RELATED_KEYS: dict[str, set[str]] = {
    "hanging_material": {"hanging_material", "loose_piece", "undefended_piece"},
    "one_move_tactical": {"one_move_tactical", "fork", "pin", "skewer", "discovered_attack"},
    "fork": {"fork", "one_move_tactical"},
    "pin": {"pin", "one_move_tactical"},
    "skewer": {"skewer", "one_move_tactical"},
    "discovered_attack": {"discovered_attack", "one_move_tactical"},
    "back_rank_weakness": {"back_rank_weakness", "king_safety"},
    "missed_opponent_threat": {"missed_opponent_threat", "hanging_material", "one_move_tactical"},
    "king_safety": {"king_safety", "back_rank_weakness"},
    "calculation_collapse": {"calculation_collapse", "one_move_tactical"},
    "opening_time_loss": {"opening_time_loss", "opening_deviation"},
    "endgame_technique": {"endgame_technique"},
}

_DAILY_CACHE: dict[str, Any] = {"fetched_at": 0.0, "puzzles": []}
_DAILY_TTL_SEC = 300.0


def _normalize_motif(raw: str | None) -> str | None:
    if not raw:
        return None
    token = raw.strip().lower().replace("-", "_").replace(" ", "_")
    return token or None


def _map_themes_to_motifs(themes: list[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for theme in themes:
        norm = theme.strip().lower()
        mapped = LICHESS_THEME_TO_MOTIF.get(norm)
        if mapped and mapped not in seen:
            seen.add(mapped)
            out.append(mapped)
    return out


def _matches_motif(mapped_motifs: list[str], raw_themes: list[str], target: str | None) -> bool:
    if not target:
        return True
    accepted = MOTIF_RELATED_KEYS.get(target, {target})
    if any(m in accepted for m in mapped_motifs):
        return True
    raw_lower = {t.strip().lower() for t in raw_themes}
    return target.replace("_", "") in raw_lower


def _build_puzzle_dict(
    puzzle_id: str,
    fen_before_setup: str,
    moves_uci: list[str],
    rating: int,
    themes: list[str],
    opening_tags: str = "",
    game_url: str = "",
    source: str = "lichess_csv",
) -> dict[str, Any] | None:
    if len(moves_uci) < 2:
        return None
    try:
        board = chess.Board(fen_before_setup)
        setup_move = chess.Move.from_uci(moves_uci[0])
        if setup_move not in board.legal_moves:
            return None
        setup_san = board.san(setup_move)
        board.push(setup_move)
        solver_fen = board.fen()
        side_to_move = "white" if board.turn == chess.WHITE else "black"

        solution_uci: list[str] = []
        solution_san: list[str] = []
        for uci in moves_uci[1:]:
            mv = chess.Move.from_uci(uci)
            if mv not in board.legal_moves:
                return None
            solution_san.append(board.san(mv))
            solution_uci.append(mv.uci())
            board.push(mv)
    except Exception:
        return None

    mapped_motifs = _map_themes_to_motifs(themes)
    primary_motif = mapped_motifs[0] if mapped_motifs else "one_move_tactical"
    return {
        "id": f"lichess-{puzzle_id}",
        "puzzle_id": puzzle_id,
        "fen": solver_fen,
        "side_to_move": side_to_move,
        "setup_uci": moves_uci[0],
        "setup_san": setup_san,
        "best_san": solution_san[0],
        "accepted_uci": [solution_uci[0]],
        "solution_uci": solution_uci,
        "solution_san": solution_san,
        "ply_count": len(solution_uci),
        "rating": rating,
        "themes": themes,
        "motifs": mapped_motifs,
        "primary_motif": primary_motif,
        "opening": opening_tags.replace("_", " ").strip() or "Lichess Puzzle",
        "game_url": game_url,
        "source": source,
    }


def parse_lichess_puzzle_csv(
    csv_text: str,
    motif: str | None = None,
    target_rating: int = 1500,
    rating_window: int = 300,
    min_plies: int = 1,
    limit: int = 10,
) -> list[dict[str, Any]]:
    """Parse Lichess puzzle CSV rows, validate move legality, and sort by Elo proximity."""
    norm_motif = _normalize_motif(motif)
    reader = csv.reader(io.StringIO(csv_text.strip()))
    results: list[dict[str, Any]] = []

    for row in reader:
        if not row or len(row) < 4:
            continue
        if row[0].strip().lower() == "puzzleid":
            continue

        puzzle_id = row[0].strip()
        fen = row[1].strip()
        moves = [m.strip() for m in row[2].strip().split() if m.strip()]
        try:
            rating = int(float(row[3].strip()))
        except ValueError:
            continue

        themes_raw = row[7].strip() if len(row) > 7 else ""
        themes = [t.strip() for t in themes_raw.split() if t.strip()]
        game_url = row[8].strip() if len(row) > 8 else ""
        opening_tags = row[9].strip() if len(row) > 9 else ""

        if len(moves) - 1 < max(1, min_plies):
            continue
        if abs(rating - target_rating) > max(0, rating_window):
            continue

        mapped = _map_themes_to_motifs(themes)
        if not _matches_motif(mapped, themes, norm_motif):
            continue

        parsed = _build_puzzle_dict(
            puzzle_id=puzzle_id,
            fen_before_setup=fen,
            moves_uci=moves,
            rating=rating,
            themes=themes,
            opening_tags=opening_tags,
            game_url=game_url,
            source="lichess_csv",
        )
        if parsed is not None:
            results.append(parsed)

    results.sort(key=lambda p: (abs(p["rating"] - target_rating), p["puzzle_id"]))
    return results[: max(1, min(limit, 50))]


class PuzzleCsvIngestRequest(BaseModel):
    csv_text: str = Field(..., min_length=1, max_length=2_000_000)
    motif: str | None = None
    target_rating: int = Field(default=1500, ge=600, le=3000)
    rating_window: int = Field(default=300, ge=50, le=1500)
    min_plies: int = Field(default=1, ge=1, le=12)
    limit: int = Field(default=10, ge=1, le=50)


@router.post("/ingest-csv")
def ingest_lichess_puzzle_csv(req: PuzzleCsvIngestRequest) -> dict[str, Any]:
    """Ingest Lichess puzzle CSV rows filtered by motif, rating window, and minimum ply depth."""
    puzzles = parse_lichess_puzzle_csv(
        csv_text=req.csv_text,
        motif=req.motif,
        target_rating=req.target_rating,
        rating_window=req.rating_window,
        min_plies=req.min_plies,
        limit=req.limit,
    )
    return {
        "count": len(puzzles),
        "source": "lichess_csv",
        "puzzles": puzzles,
    }


def _fetch_lichess_daily_puzzle() -> list[dict[str, Any]]:
    now = time.monotonic()
    if now - _DAILY_CACHE["fetched_at"] < _DAILY_TTL_SEC and _DAILY_CACHE["puzzles"]:
        return _DAILY_CACHE["puzzles"]

    try:
        with httpx.Client(timeout=4.0) as client:
            resp = client.get(
                "https://lichess.org/api/puzzle/daily",
                headers={"Accept": "application/json"},
            )
            if resp.status_code != 200:
                return []
            payload = resp.json()
    except Exception:
        return []

    puzzle = payload.get("puzzle") or {}
    game = payload.get("game") or {}
    pgn = game.get("pgn") or ""
    solution = puzzle.get("solution") or []
    initial_ply = puzzle.get("initialPly")
    if not pgn or not solution:
        return []

    # Replay the game PGN to reconstruct the setup position for the daily puzzle
    try:
        import chess.pgn

        parsed_game = chess.pgn.read_game(io.StringIO(pgn))
        if parsed_game is None:
            return []
        board = parsed_game.board()
        moves = list(parsed_game.mainline_moves())
        stop = int(initial_ply) if isinstance(initial_ply, int) else max(0, len(moves) - 1)
        for mv in moves[:stop]:
            board.push(mv)
        setup_uci = moves[stop].uci() if stop < len(moves) else None
        if not setup_uci:
            return []
        built = _build_puzzle_dict(
            puzzle_id=str(puzzle.get("id", "daily")),
            fen_before_setup=board.fen(),
            moves_uci=[setup_uci, *solution],
            rating=int(puzzle.get("rating", 1500)),
            themes=list(puzzle.get("themes") or []),
            opening_tags=str(game.get("clock") or "Lichess Daily"),
            game_url=f"https://lichess.org/training/{puzzle.get('id', 'daily')}",
            source="lichess_api",
        )
        if built is None:
            return []
        _DAILY_CACHE["fetched_at"] = now
        _DAILY_CACHE["puzzles"] = [built]
        return [built]
    except Exception:
        return []


def _normalize_wildcard_motif(raw: str | None) -> str | None:
    norm = _normalize_motif(raw)
    if norm in (None, "any", "*"):
        return None
    return norm


@router.get("/motif")
def get_motif_puzzles(
    motif: str | None = Query(default=None),
    rating: int = Query(default=1500, ge=600, le=3000),
    min_plies: int = Query(default=1, ge=1, le=12),
    limit: int = Query(default=6, ge=1, le=20),
) -> dict[str, Any]:
    """Fetch motif-matched Lichess puzzles from env CSV, built-in CC0 CSV, or daily API."""
    norm_motif = _normalize_wildcard_motif(motif)
    csv_candidates: list[Path] = []
    env_csv = os.environ.get("LICHESS_PUZZLE_CSV_PATH", "").strip()
    if env_csv:
        csv_candidates.append(Path(env_csv))
    if DEFAULT_CSV_PATH is not None:
        csv_candidates.append(DEFAULT_CSV_PATH)

    for candidate in csv_candidates:
        if candidate.is_file():
            try:
                puzzles = parse_lichess_puzzle_csv(
                    csv_text=candidate.read_text(encoding="utf-8"),
                    motif=norm_motif,
                    target_rating=rating,
                    rating_window=600,
                    min_plies=min_plies,
                    limit=limit,
                )
                if puzzles:
                    return {
                        "count": len(puzzles),
                        "source": "lichess_csv",
                        "puzzles": puzzles,
                    }
            except Exception:
                continue

    daily = _fetch_lichess_daily_puzzle()
    if not daily:
        return {"count": 0, "source": "unavailable", "puzzles": []}

    matched = [
        p
        for p in daily
        if p["ply_count"] >= min_plies
        and _matches_motif(p["motifs"], p["themes"], norm_motif)
    ]
    return {
        "count": len(matched[:limit]),
        "source": "lichess_api",
        "puzzles": matched[:limit],
    }
