"""Canonical Repertoire Engine: strict separation between drillable theory and raw player games.

Core invariant:
  - Raw Lichess, Chess.com, and OTB player games NEVER create drillable `opening_nodes`.
  - `opening_nodes` are seeded strictly from:
      1) Imported Lichess Studies & Coach-Pinned PGN chapters (preserving `{ ... }` comments & NAGs), or
      2) Verified mainlines from `explorer.lichess.org/masters` (or rating-filtered
         `explorer.lichess.org/lichess` with `cp_loss < 35`) for ECO codes where the player
         has >= 2 games and no imported Study yet.
  - Raw player games are evaluated against the active canonical `opening_nodes` DAG:
      * First deviation from canonical theory -> `opening_deviation` mistake record.
      * Zero opening deviations through the full canonical branch -> increments
        `verified_clean_games` on the leaf node toward Tournament Gold certification.
"""

from __future__ import annotations

import io
import re
from collections import Counter
from typing import Literal

import chess
import chess.pgn
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.v1.deps import current_user
from app.core.config import get_settings
from app.core.security import AuthUser

router = APIRouter(prefix="/repertoire", tags=["repertoire"])

VYUHAM_USER_AGENT = "VyuhamChess/1.0 (contact: support@vyuhamchess.com)"
LICHESS_EXPLORER_BASE = "https://explorer.lichess.org"

NAG_TO_GLYPH: dict[int, str] = {
    1: "!",
    2: "?",
    3: "!!",
    4: "??",
    5: "!?",
    6: "?!",
}

MISTAKE_NAGS = {2, 4, 6}  # ?, ??, ?!

# Passive flank / prophylactic pawn pushes that signal Passive Drift in opening deviations
PASSIVE_FLANK_PAWN_MOVES = {
    "h6",
    "h3",
    "a6",
    "a3",
    "h5",
    "a5",
    "g6",
    "g3",
    "b6",
    "b3",
    "f6",
    "f3",
}


# Progressive mastery gate ply ceilings (Gate 1 Mainline -> Gate 2 Variations -> Gate 3+ Deep)
GATE_PLY_CAPS: dict[int, int] = {1: 10, 2: 16, 3: 24}
GOLD_MASTERY_THRESHOLD = 85
IMPACT_GATE_CP_LOSS_THRESHOLD = 100
SOUND_CREATIVE_CP_LOSS_MAX = 50
MAX_CONFIGURED_OPENINGS = 4
UCI_MOVE_RE = re.compile(r"^[a-h][1-8][a-h][1-8][qrbn]?$")
EVAL_COMMENT_RE = re.compile(r"\[%eval\s+(#?[+-]?\d+(?:\.\d+)?)\]")


class CanonicalRepertoireNode(BaseModel):
    """A verified, drillable opening branch backed strictly by a Study or Explorer Mainline."""

    id: str
    eco: str
    name: str
    color: Literal["white", "black"]
    source_type: Literal["study", "master_mainline"]
    pgn_line: str
    moves_san: list[str]
    moves_uci: list[str]
    study_id: str | None = None
    verified_clean_games: int = 0
    # 1-indexed ply -> { ... } comment on the canonical move
    step_comments: dict[int, str] = Field(default_factory=dict)
    # 1-indexed ply -> NAG glyph (!, !!, !?, etc.) on the canonical move
    step_nags: dict[int, str] = Field(default_factory=dict)
    # 1-indexed ply -> { bad_move_uci: warning_comment } extracted from Study sidelines
    deviation_warnings: dict[int, dict[str, str]] = Field(default_factory=dict)


class ProgressiveGateState(BaseModel):
    """Progressive mastery gate state for a canonical opening line."""

    active_gate: Literal[1, 2, 3]
    unlocked_gates: list[int]
    active_ply_cap: int
    gate1_mastery_pct: int
    gate2_mastery_pct: int
    gate3_mastery_pct: int
    has_gate2_theory: bool
    has_gate3_theory: bool
    next_unlock_requirement: str | None = None


class DeviationImpactDecision(BaseModel):
    """Result of the Impact-Gated Deviation Filter."""

    flagged: bool
    reason: Literal[
        "cosmetic_transposition",
        "sound_creative_plan",
        "minor_inaccuracy",
        "cp_loss_threshold",
        "tactical_refutation",
        "unverified_deviation",
    ]
    cp_loss: int | None = None
    tactical_refutation: bool = False
    severity: Literal["inaccuracy", "mistake", "blunder"] = "mistake"


class GateStateRequest(BaseModel):
    total_plies: int = Field(..., ge=0, le=120)
    gate1_mastery_pct: int = Field(default=0, ge=0, le=100)
    gate2_mastery_pct: int = Field(default=0, ge=0, le=100)
    gate3_mastery_pct: int = Field(default=0, ge=0, le=100)


class OpeningDeviationRecord(BaseModel):
    """A player opening deviation routed to `public.mistakes` instead of `opening_nodes`."""

    game_id: str | None = None
    external_id: str | None = None
    canonical_hash: str | None = None
    ply: int
    fen_before: str
    played_san: str
    played_uci: str
    best_san: str
    best_move_uci: str
    eco_code: str
    opening_name: str
    color: Literal["white", "black"]
    severity: Literal["inaccuracy", "mistake", "blunder"] = "mistake"
    phase: Literal["opening"] = "opening"
    tactical_motif: Literal["opening_deviation"] = "opening_deviation"
    cognitive_cause: Literal["Hope Chess", "Passive Drift"]
    coach_explanation: str
    repertoire_node_id: str
    cp_loss: int | None = None
    tactical_refutation: bool = False
    engine_verified: bool = False


class MainlineRequest(BaseModel):
    eco: str = Field(..., min_length=2, max_length=6, pattern=r"^[A-Za-z0-9]{2,6}$")
    color: Literal["white", "black"]
    opening_name: str | None = Field(default=None, max_length=120)
    seed_moves_uci: list[str] | None = None
    max_plies: int = Field(default=10, ge=6, le=16)


class MainlineResponse(BaseModel):
    node: CanonicalRepertoireNode
    explorer_source: Literal["masters", "lichess_filtered"]


class EvaluateGameItem(BaseModel):
    game_id: str | None = None
    external_id: str | None = None
    canonical_hash: str | None = None
    pgn_text: str
    player_color: Literal["white", "black"]
    eco_code: str | None = None
    opening_name: str | None = None


class EvaluateGamesRequest(BaseModel):
    canonical_nodes: list[CanonicalRepertoireNode]
    games: list[EvaluateGameItem]
    persist: bool = False
    require_engine_confirmation: bool = False


class EvaluateGamesResponse(BaseModel):
    deviations: list[OpeningDeviationRecord]
    verified_clean_counts: dict[str, int]


class CleanupResponse(BaseModel):
    purged_count: int
    status: str


def _clean_pgn_comment(raw: str | None) -> str:
    if not raw:
        return ""
    cleaned = re.sub(r"\[%(?:eval|clk|cal|csl|emt)[^\]]*\]", "", raw)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _fen_position_key(fen: str) -> str:
    """Position key ignoring halfmove/fullmove counters so transpositions match cleanly."""
    parts = fen.split(" ")
    return " ".join(parts[:4])


def _pgn_from_san_list(moves_san: list[str]) -> str:
    game = chess.pgn.Game()
    node: chess.pgn.GameNode = game
    board = chess.Board()
    for san in moves_san:
        mv = board.parse_san(san)
        board.push(mv)
        node = node.add_variation(mv)
    exporter = chess.pgn.StringExporter(headers=False, variations=False, comments=False)
    pgn = game.accept(exporter).strip()
    return re.sub(r"\s+\*$", "", pgn).strip()


def _is_real_player_header(value: str | None) -> bool:
    clean = (value or "").strip().lower()
    return bool(clean) and clean not in ("?", "white", "black", "anonymous", "unknown")


def is_played_game_study_chapter(game: chess.pgn.Game) -> bool:
    """Return True when a Study chapter is a recorded actual game rather than an opening theory guide.

    Examples: OTB tournament logs like `[White "PlayerA"] [Black "PlayerB"] [Result "0-1"]` or
    chapters titled `PlayerA vs PlayerB`. Those represent played games (evaluated for deviations),
    NOT canonical repertoire theory to memorize.
    """
    result = (game.headers.get("Result") or "*").strip()
    has_finished_result = result in ("1-0", "0-1", "1/2-1/2")
    has_real_players = _is_real_player_header(game.headers.get("White")) and _is_real_player_header(
        game.headers.get("Black")
    )
    event_name = (game.headers.get("Event") or "").strip()
    has_vs_title = bool(re.search(r"\bvs\.?\b", event_name, flags=re.IGNORECASE))
    return has_finished_result or has_real_players or has_vs_title


def extract_study_repertoire_branches(
    pgn_text: str,
    *,
    orientation: Literal["white", "black"] | None = None,
    study_id: str | None = None,
    max_plies: int = 24,
    force_repertoire: bool = False,
) -> list[CanonicalRepertoireNode]:
    """Parse imported Lichess Study / Coach PGN chapters into canonical repertoire nodes.

    Strictly skips played-game study chapters (OTB/online game logs with real player headers or
    finished game results) unless `force_repertoire=True`. Preserves `{ ... }` comments, NAGs,
    and annotated anti-pattern sideline warnings (`deviation_warnings`).
    """
    branches: list[CanonicalRepertoireNode] = []
    stream = io.StringIO(pgn_text or "")
    chapter_idx = 0

    while chapter_idx < 64:
        game = chess.pgn.read_game(stream)
        if game is None:
            break
        chapter_idx += 1

        if not force_repertoire and is_played_game_study_chapter(game):
            continue

        # Skip custom non-standard starting positions (tactics puzzles, endgame studies)
        fen_hdr = game.headers.get("FEN")
        if fen_hdr and _fen_position_key(fen_hdr) != _fen_position_key(chess.STARTING_FEN):
            continue

        eco = (game.headers.get("ECO") or "REP").strip().upper()
        chapter_name = (
            game.headers.get("Opening")
            or game.headers.get("Event")
            or f"Study Chapter {chapter_idx}"
        ).strip()
        orient_hdr = (game.headers.get("Orientation") or "").strip().lower()
        color: Literal["white", "black"] = (
            orientation
            if orientation in ("white", "black")
            else ("black" if orient_hdr == "black" else "white")
        )

        board = game.board()
        cur: chess.pgn.GameNode = game
        moves_san: list[str] = []
        moves_uci: list[str] = []
        step_comments: dict[int, str] = {}
        step_nags: dict[int, str] = {}
        deviation_warnings: dict[int, dict[str, str]] = {}

        ply = 0
        while cur.variations and ply < max_plies:
            # Capture warning comments attached to mistake/sideline variations at this ply
            next_ply = ply + 1
            for var_idx, var_node in enumerate(cur.variations):
                if var_idx == 0:
                    continue
                var_comment = _clean_pgn_comment(var_node.comment)
                has_bad_nag = bool(var_node.nags.intersection(MISTAKE_NAGS))
                if var_comment or has_bad_nag:
                    var_uci = var_node.move.uci()
                    var_san = board.san(var_node.move)
                    note = var_comment or f"Avoid {var_san} — stick to your Study mainline."
                    deviation_warnings.setdefault(next_ply, {})[var_uci] = note

            main_child = cur.variations[0]
            mv = main_child.move
            if mv not in board.legal_moves:
                break
            san = board.san(mv)
            uci = mv.uci()
            board.push(mv)
            ply = next_ply
            moves_san.append(san)
            moves_uci.append(uci)

            comment = _clean_pgn_comment(main_child.comment)
            if comment:
                step_comments[ply] = comment
            for nag_id in sorted(main_child.nags):
                if nag_id in NAG_TO_GLYPH:
                    step_nags[ply] = NAG_TO_GLYPH[nag_id]
                    break

            cur = main_child

        if len(moves_san) < 4:
            continue

        slug = re.sub(r"[^a-zA-Z0-9]+", "-", f"{eco}-{chapter_name}-{color}").strip("-").lower()
        node_id = f"study-{study_id or 'local'}-{chapter_idx}-{slug[:48]}"

        branches.append(
            CanonicalRepertoireNode(
                id=node_id,
                eco=eco,
                name=chapter_name,
                color=color,
                source_type="study",
                pgn_line=_pgn_from_san_list(moves_san),
                moves_san=moves_san,
                moves_uci=moves_uci,
                study_id=study_id,
                verified_clean_games=0,
                step_comments=step_comments,
                step_nags=step_nags,
                deviation_warnings=deviation_warnings,
            )
        )

    return branches


async def fetch_verified_master_mainline(
    client: httpx.AsyncClient,
    *,
    eco: str,
    color: Literal["white", "black"],
    opening_name: str | None = None,
    seed_moves_uci: list[str] | None = None,
    max_plies: int = 10,
) -> tuple[CanonicalRepertoireNode, Literal["masters", "lichess_filtered", "unavailable"]]:
    """Build a canonical Master Mainline dynamically via explorer.lichess.org/masters.

    Walks from the starting position using `seed_moves_uci` ONLY while each move is verified
    in the Masters database (>= 5 games and >= 5% share) or >=2000-rated Lichess Explorer
    (`cp_loss < 35`). The moment the player's seed deviates (e.g., 4...d6 or 4...h6), switches
    to the #1 verified Explorer continuation. Zero hardcoded opening move tables.
    """
    eco_upper = eco.strip().upper()
    resolved_name = (opening_name or f"ECO {eco_upper}").strip()
    seed_list = [u.strip().lower() for u in (seed_moves_uci or []) if u and u.strip()]
    following_seed = len(seed_list) > 0

    board = chess.Board()
    moves_san: list[str] = []
    moves_uci: list[str] = []

    headers = {"User-Agent": VYUHAM_USER_AGENT, "Accept": "application/json"}
    explorer_source: Literal["masters", "lichess_filtered", "unavailable"] = "unavailable"
    target_plies = max(8, min(14, max_plies))

    while len(moves_uci) < target_plies:
        play_param = ",".join(moves_uci)
        picked_move: str | None = None
        step_idx = len(moves_uci)

        # 1) Try Lichess Masters Explorer first
        try:
            resp = await client.get(
                f"{LICHESS_EXPLORER_BASE}/masters",
                params={"play": play_param, "moves": 8},
                headers=headers,
            )
            if resp.status_code == 200:
                data = resp.json()
                opening_info = data.get("opening") or {}
                if opening_info.get("name") and not opening_name:
                    resolved_name = str(opening_info["name"])
                candidate_moves = data.get("moves") or []
                valid_candidates: list[tuple[str, int]] = []
                total_pos_games = 0
                for cm in candidate_moves:
                    total = int(cm.get("white", 0)) + int(cm.get("draws", 0)) + int(cm.get("black", 0))
                    total_pos_games += total
                    uci_cand = str(cm.get("uci") or "").lower()
                    if uci_cand:
                        valid_candidates.append((uci_cand, total))

                if valid_candidates:
                    if following_seed and step_idx < min(len(seed_list), 7):
                        seed_uci = seed_list[step_idx]
                        matched_seed = next(
                            (
                                (u, cnt)
                                for u, cnt in valid_candidates
                                if u == seed_uci
                                and cnt >= 5
                                and (total_pos_games == 0 or cnt / total_pos_games >= 0.05)
                            ),
                            None,
                        )
                        if matched_seed is not None:
                            picked_move = matched_seed[0]
                            explorer_source = "masters"
                        else:
                            # Player's seed left canonical master theory -> follow #1 Master move
                            following_seed = False

                    if not picked_move:
                        for u, cnt in valid_candidates:
                            if cnt >= 5:
                                picked_move = u
                                explorer_source = "masters"
                                break
        except (httpx.HTTPError, ValueError):
            pass

        # 2) Fallback: Rating-filtered Lichess Explorer (2000+ Elo, cp_loss < 35)
        if not picked_move:
            try:
                resp = await client.get(
                    f"{LICHESS_EXPLORER_BASE}/lichess",
                    params={
                        "play": play_param,
                        "ratings": "2000,2200,2500",
                        "speeds": "rapid,classical",
                        "moves": 8,
                    },
                    headers=headers,
                )
                if resp.status_code == 200:
                    data = resp.json()
                    top_eval = data.get("eval")
                    filtered_moves: list[tuple[str, int]] = []
                    total_filtered_games = 0
                    for cm in data.get("moves") or []:
                        uci_cand = str(cm.get("uci") or "").lower()
                        cp_loss = cm.get("cp_loss")
                        if cp_loss is not None and float(cp_loss) >= 35:
                            continue
                        if top_eval is not None and cm.get("eval") is not None:
                            diff = abs(float(top_eval) - float(cm["eval"]))
                            if diff >= 35:
                                continue
                        if uci_cand:
                            cnt = int(cm.get("white", 0)) + int(cm.get("draws", 0)) + int(cm.get("black", 0))
                            total_filtered_games += cnt
                            filtered_moves.append((uci_cand, cnt))

                    if filtered_moves:
                        if following_seed and step_idx < min(len(seed_list), 7):
                            seed_uci = seed_list[step_idx]
                            matched_seed = next(
                                (
                                    (u, cnt)
                                    for u, cnt in filtered_moves
                                    if u == seed_uci
                                    and (total_filtered_games == 0 or cnt / total_filtered_games >= 0.05)
                                ),
                                None,
                            )
                            if matched_seed is not None:
                                picked_move = matched_seed[0]
                                if explorer_source == "unavailable":
                                    explorer_source = "lichess_filtered"
                            else:
                                following_seed = False

                        if not picked_move:
                            picked_move = filtered_moves[0][0]
                            if explorer_source == "unavailable":
                                explorer_source = "lichess_filtered"
            except (httpx.HTTPError, ValueError):
                pass

        if not picked_move:
            break

        try:
            mv = chess.Move.from_uci(picked_move)
            if mv not in board.legal_moves:
                break
            moves_san.append(board.san(mv))
            moves_uci.append(mv.uci())
            board.push(mv)
        except ValueError:
            break

    slug = re.sub(r"[^a-zA-Z0-9]+", "-", f"{eco_upper}-{resolved_name}-{color}").strip("-").lower()
    node = CanonicalRepertoireNode(
        id=f"master-{slug[:54]}",
        eco=eco_upper,
        name=resolved_name,
        color=color,
        source_type="master_mainline",
        pgn_line=_pgn_from_san_list(moves_san) if moves_san else "",
        moves_san=moves_san,
        moves_uci=moves_uci,
        study_id=None,
        verified_clean_games=0,
    )
    return node, explorer_source


def classify_deviation_cause(played_san: str, played_uci: str) -> Literal["Hope Chess", "Passive Drift"]:
    """Classify an opening deviation as Passive Drift (e.g. ...h6, ...a6, ...d6 blocking) or Hope Chess."""
    clean_san = re.sub(r"[+#?!]+$", "", played_san or "").strip()
    if clean_san in PASSIVE_FLANK_PAWN_MOVES:
        return "Passive Drift"
    # Flank pawn pushes by UCI (a/h/g/b file 1-square pawn advance like h7h6, a7a6, h2h3)
    if len(played_uci) >= 4 and clean_san and clean_san[0].islower() and "x" not in clean_san:
        src_file, dst_file = played_uci[0], played_uci[2]
        if src_file == dst_file and src_file in ("a", "h"):
            return "Passive Drift"
    return "Hope Chess"


def compute_progressive_gate_state(
    total_plies: int,
    gate1_mastery_pct: int = 0,
    gate2_mastery_pct: int = 0,
    gate3_mastery_pct: int = 0,
) -> ProgressiveGateState:
    """Compute progressive mastery gate unlocks: Gate 1 (1–10) -> Gate 2 (11–16) -> Gate 3+ (17+)."""
    g1 = max(0, min(100, int(gate1_mastery_pct)))
    g2 = max(0, min(100, int(gate2_mastery_pct)))
    g3 = max(0, min(100, int(gate3_mastery_pct)))

    has_gate2 = total_plies > GATE_PLY_CAPS[1]
    has_gate3 = total_plies > GATE_PLY_CAPS[2]

    unlocked: list[int] = [1]
    if g1 >= GOLD_MASTERY_THRESHOLD:
        unlocked.append(2)
        if g2 >= GOLD_MASTERY_THRESHOLD:
            unlocked.append(3)

    if 3 in unlocked and has_gate3:
        active_gate: Literal[1, 2, 3] = 3
    elif 2 in unlocked and has_gate2:
        active_gate = 2
    else:
        active_gate = 1

    if active_gate == 1 and has_gate2 and 2 not in unlocked:
        next_req: str | None = (
            f"Reach ≥{GOLD_MASTERY_THRESHOLD}% Tournament Gold on Gate 1 "
            "to unlock Gate 2 (Variations)."
        )
    elif active_gate == 2 and has_gate3 and 3 not in unlocked:
        next_req = (
            f"Reach ≥{GOLD_MASTERY_THRESHOLD}% Tournament Gold on Gate 2 "
            "to unlock Gate 3+ (Deep Theory)."
        )
    else:
        next_req = None

    return ProgressiveGateState(
        active_gate=active_gate,
        unlocked_gates=unlocked,
        active_ply_cap=GATE_PLY_CAPS[active_gate],
        gate1_mastery_pct=g1,
        gate2_mastery_pct=g2,
        gate3_mastery_pct=g3,
        has_gate2_theory=has_gate2,
        has_gate3_theory=has_gate3,
        next_unlock_requirement=next_req,
    )


def filter_configured_repertoire(
    nodes: list[CanonicalRepertoireNode],
    configured_keys: list[str] | None = None,
    max_openings: int = MAX_CONFIGURED_OPENINGS,
) -> list[CanonicalRepertoireNode]:
    """Filter canonical repertoire nodes to the logged-in user's 2–4 configured focus openings."""
    cap = max(1, min(MAX_CONFIGURED_OPENINGS, max_openings))
    if configured_keys:
        wanted = {k.strip().upper() for k in configured_keys if k and k.strip()}
        wanted_raw = {k.strip() for k in configured_keys if k and k.strip()}
        matched = [
            n
            for n in nodes
            if f"{n.eco.upper()}::{n.color.upper()}" in wanted or n.id in wanted_raw
        ]
        if matched:
            return matched[:cap]

    ranked = sorted(
        nodes,
        key=lambda n: (
            0 if n.source_type == "study" else 1,
            -n.verified_clean_games,
            n.eco,
        ),
    )
    return ranked[:cap]


def _parse_pgn_eval_cp(comment: str | None) -> tuple[int | None, int | None]:
    """Parse `[%eval ...]` from a PGN comment as (cp_white_pov, mate_white_pov)."""
    if not comment:
        return None, None
    match = EVAL_COMMENT_RE.search(comment)
    if not match:
        return None, None
    raw = match.group(1).strip()
    if raw.startswith("#"):
        try:
            return None, int(raw[1:])
        except ValueError:
            return None, None
    try:
        return round(float(raw) * 100), None
    except ValueError:
        return None, None


def _compute_player_cp_loss(
    before: tuple[int | None, int | None],
    after: tuple[int | None, int | None],
    player_color: Literal["white", "black"],
) -> tuple[int | None, int | None]:
    """Return (cp_loss, mate_for_opponent) from `player_color`'s perspective."""
    b_cp, b_mate = before
    a_cp, a_mate = after
    sign = 1 if player_color == "white" else -1

    # Forced mate against the player introduced on this move
    if a_mate is not None:
        player_mate_after = a_mate * sign
        if player_mate_after < 0:
            if b_mate is None or (b_mate * sign) >= 0:
                return 900, abs(player_mate_after)
            return None, abs(player_mate_after)

    if b_cp is not None and a_cp is not None:
        drop = (b_cp * sign) - (a_cp * sign)
        return max(0, drop), None

    return None, None


def evaluate_deviation_impact(
    *,
    cp_loss: int | None = None,
    mate_for_opponent: int | None = None,
    is_transposition: bool = False,
    has_tactical_refutation: bool = False,
    require_engine_confirmation: bool = False,
) -> DeviationImpactDecision:
    """Impact-Gated Deviation Filter: flag only >=100 cp loss or tactical refutations."""
    if is_transposition:
        return DeviationImpactDecision(
            flagged=False,
            reason="cosmetic_transposition",
            cp_loss=cp_loss,
        )
    if has_tactical_refutation or mate_for_opponent is not None:
        return DeviationImpactDecision(
            flagged=True,
            reason="tactical_refutation",
            cp_loss=cp_loss,
            tactical_refutation=True,
            severity="blunder",
        )
    if cp_loss is not None:
        if cp_loss >= IMPACT_GATE_CP_LOSS_THRESHOLD:
            return DeviationImpactDecision(
                flagged=True,
                reason="cp_loss_threshold",
                cp_loss=cp_loss,
                severity="blunder" if cp_loss >= 200 else "mistake",
            )
        reason: Literal["sound_creative_plan", "minor_inaccuracy"] = (
            "sound_creative_plan" if cp_loss < SOUND_CREATIVE_CP_LOSS_MAX else "minor_inaccuracy"
        )
        return DeviationImpactDecision(
            flagged=False,
            reason=reason,
            cp_loss=cp_loss,
            severity="inaccuracy",
        )
    if require_engine_confirmation:
        return DeviationImpactDecision(
            flagged=False,
            reason="unverified_deviation",
        )
    return DeviationImpactDecision(
        flagged=True,
        reason="unverified_deviation",
    )


def detect_opening_deviation(
    *,
    pgn_text: str,
    player_color: Literal["white", "black"],
    canonical_nodes: list[CanonicalRepertoireNode],
    game_id: str | None = None,
    external_id: str | None = None,
    canonical_hash: str | None = None,
    require_engine_confirmation: bool = False,
) -> tuple[OpeningDeviationRecord | None, list[str]]:
    """Walk a raw player game against the active canonical `opening_nodes` DAG for `player_color`.

    Features:
      - Cosmetic move-order transposition lookahead (up to 4 plies): re-anchors without flagging.
      - Impact-Gated Deviation Filter: when `[%eval ...]` comments are present (or
        `require_engine_confirmation=True`), flags ONLY `cp_loss >= 100` or tactical refutations.
      - Clean execution tracking: returns `clean_branch_ids` toward Tournament Gold certification.
    """
    color_nodes = [n for n in canonical_nodes if n.color == player_color and len(n.moves_uci) >= 4]
    if not color_nodes:
        return None, []

    try:
        parsed_game = chess.pgn.read_game(io.StringIO(pgn_text or ""))
    except (ValueError, RuntimeError):
        return None, []
    if parsed_game is None:
        return None, []

    # Build a position-keyed DAG from all canonical branches for this color.
    dag: dict[str, list[tuple[str, str, CanonicalRepertoireNode, int]]] = {}
    branch_lengths: dict[str, int] = {}
    terminal_fens: dict[str, list[str]] = {}

    for cnode in color_nodes:
        b = chess.Board()
        valid_len = 0
        for idx, uci_str in enumerate(cnode.moves_uci):
            try:
                mv = chess.Move.from_uci(uci_str)
            except ValueError:
                break
            if mv not in b.legal_moves:
                break
            fkey = _fen_position_key(b.fen())
            san_str = b.san(mv)
            ply_num = idx + 1
            dag.setdefault(fkey, []).append((mv.uci(), san_str, cnode, ply_num))
            b.push(mv)
            valid_len = ply_num
        if valid_len >= 4:
            branch_lengths[cnode.id] = valid_len
            terminal_fens.setdefault(_fen_position_key(b.fen()), []).append(cnode.id)

    mainline_nodes = list(parsed_game.mainline())
    board = parsed_game.board()
    active_branch_ids: set[str] = set(branch_lengths.keys())
    clean_completed: list[str] = []
    prev_eval = _parse_pgn_eval_cp(parsed_game.comment)
    skip_until_ply = 0

    for idx, gnode in enumerate(mainline_nodes):
        move = gnode.move
        if move not in board.legal_moves:
            break
        ply = idx + 1
        turn_color: Literal["white", "black"] = "white" if board.turn == chess.WHITE else "black"
        fen_before = board.fen()
        fkey = _fen_position_key(fen_before)
        played_uci = move.uci()
        played_san = board.san(move)
        cur_eval = _parse_pgn_eval_cp(gnode.comment)

        if ply <= skip_until_ply:
            board.push(move)
            after_key = _fen_position_key(board.fen())
            if cur_eval != (None, None):
                prev_eval = cur_eval
            if ply >= skip_until_ply:
                for bid in terminal_fens.get(after_key, []):
                    if bid not in clean_completed:
                        clean_completed.append(bid)
                if after_key in dag:
                    active_branch_ids = {e[2].id for e in dag[after_key]}
            continue

        entries_here = [e for e in dag.get(fkey, []) if e[2].id in active_branch_ids]
        if not entries_here:
            # Opponent or earlier move already left every canonical branch we track
            break

        matching = [e for e in entries_here if e[0] == played_uci]

        if turn_color == player_color:
            if not matching:
                # 1) Cosmetic move-order transposition lookahead (up to 4 plies)
                transposed_to_ply: int | None = None
                probe = board.copy(stack=False)
                probe.push(move)
                max_look = min(len(mainline_nodes), idx + 4)
                for j in range(idx + 1, max_look):
                    next_mv = mainline_nodes[j].move
                    if next_mv not in probe.legal_moves:
                        break
                    probe.push(next_mv)
                    future_key = _fen_position_key(probe.fen())
                    if future_key in dag or future_key in terminal_fens:
                        transposed_to_ply = j + 1
                        if future_key in dag:
                            active_branch_ids = {e[2].id for e in dag[future_key]}
                        break

                if transposed_to_ply is not None:
                    skip_until_ply = transposed_to_ply
                    board.push(move)
                    if cur_eval != (None, None):
                        prev_eval = cur_eval
                    continue

                # 2) Impact-Gated Deviation Filter using embedded [%eval ...] when present
                cp_loss, mate_for_opp = _compute_player_cp_loss(prev_eval, cur_eval, player_color)
                decision = evaluate_deviation_impact(
                    cp_loss=cp_loss,
                    mate_for_opponent=mate_for_opp,
                    require_engine_confirmation=require_engine_confirmation,
                )
                if not decision.flagged:
                    # Respect sound creative plans (< 50 cp) and minor inaccuracies (< 100 cp)
                    board.push(move)
                    if cur_eval != (None, None):
                        prev_eval = cur_eval
                    return None, []

                # Prioritize Study branch over Master Mainline when multiple branches share this FEN.
                entries_here.sort(key=lambda e: 0 if e[2].source_type == "study" else 1)
                best_uci, best_san, best_node, node_ply = entries_here[0]

                warning_note: str | None = None
                for _, _, cand_node, cand_ply in entries_here:
                    specific = cand_node.deviation_warnings.get(cand_ply, {}).get(played_uci)
                    if specific:
                        warning_note = specific
                        break
                if not warning_note:
                    warning_note = best_node.step_comments.get(node_ply)

                move_num = (ply + 1) // 2
                prefix = f"{move_num}." if ply % 2 == 1 else f"{move_num}..."
                if warning_note:
                    explanation = (
                        f"Deviated from your {best_node.eco} {best_node.name} repertoire with "
                        f"{prefix}{played_san} (canonical: {prefix}{best_san}). {warning_note}"
                    )
                else:
                    explanation = (
                        f"Deviated from your {best_node.eco} {best_node.name} repertoire with "
                        f"{prefix}{played_san}. Play {prefix}{best_san} to follow your canonical "
                        f"repertoire instead of weakening your position or losing a tempo."
                    )

                deviation = OpeningDeviationRecord(
                    game_id=game_id,
                    external_id=external_id,
                    canonical_hash=canonical_hash,
                    ply=ply,
                    fen_before=fen_before,
                    played_san=played_san,
                    played_uci=played_uci,
                    best_san=best_san,
                    best_move_uci=best_uci,
                    eco_code=best_node.eco,
                    opening_name=best_node.name,
                    color=player_color,
                    severity=decision.severity,
                    phase="opening",
                    tactical_motif="opening_deviation",
                    cognitive_cause=classify_deviation_cause(played_san, played_uci),
                    coach_explanation=explanation,
                    repertoire_node_id=best_node.id,
                    cp_loss=decision.cp_loss,
                    tactical_refutation=decision.tactical_refutation,
                    engine_verified=cp_loss is not None or mate_for_opp is not None,
                )
                return deviation, []

            active_branch_ids = {e[2].id for e in matching}
        else:
            if not matching:
                break
            active_branch_ids = {e[2].id for e in matching}

        board.push(move)
        if cur_eval != (None, None):
            prev_eval = cur_eval

        for bid in list(active_branch_ids):
            if ply >= branch_lengths.get(bid, 999) and bid not in clean_completed:
                clean_completed.append(bid)

    return None, clean_completed


def evaluate_games_against_canonical_repertoire(
    *,
    games: list[EvaluateGameItem],
    canonical_nodes: list[CanonicalRepertoireNode],
    require_engine_confirmation: bool = False,
) -> tuple[list[OpeningDeviationRecord], dict[str, int]]:
    """Batch-evaluate games against canonical `opening_nodes` (deviations + clean execution counts)."""
    deviations: list[OpeningDeviationRecord] = []
    clean_counts: Counter[str] = Counter()

    for g in games:
        dev, clean_ids = detect_opening_deviation(
            pgn_text=g.pgn_text,
            player_color=g.player_color,
            canonical_nodes=canonical_nodes,
            game_id=g.game_id,
            external_id=g.external_id,
            canonical_hash=g.canonical_hash,
            require_engine_confirmation=require_engine_confirmation,
        )
        if dev is not None:
            deviations.append(dev)
        for bid in clean_ids:
            clean_counts[bid] += 1

    return deviations, dict(clean_counts)


async def fetch_user_canonical_nodes_supabase(
    client: httpx.AsyncClient,
    user: AuthUser,
) -> list[CanonicalRepertoireNode]:
    """Load only verified canonical (`study` / `master_mainline`) opening_nodes for the user."""
    settings = get_settings()
    api_key = settings.supabase_service_role_key or settings.supabase_anon_key
    if not settings.supabase_url or not api_key:
        return []

    resp = await client.get(
        f"{settings.supabase_url.rstrip('/')}/rest/v1/opening_nodes",
        headers={
            "apikey": api_key,
            "Authorization": f"Bearer {user.token}",
            "Accept": "application/json",
        },
        params={
            "user_id": f"eq.{user.id}",
            "source_type": "in.(study,master_mainline)",
            "select": "id,color,move_san,eco_code,opening_name,pgn_line,source_type,study_id,coach_comment,nag,verified_clean_games",
        },
    )
    if not resp.is_success:
        return []

    out: list[CanonicalRepertoireNode] = []
    for row in resp.json() or []:
        pgn_line = row.get("pgn_line")
        if not pgn_line:
            continue
        parsed = extract_study_repertoire_branches(
            pgn_line,
            orientation=row.get("color"),
            study_id=row.get("study_id"),
        )
        if not parsed:
            continue
        node = parsed[0]
        node.id = str(row.get("move_san") or row.get("id") or node.id)
        node.eco = str(row.get("eco_code") or node.eco)
        node.name = str(row.get("opening_name") or node.name)
        node.source_type = (
            "master_mainline" if row.get("source_type") == "master_mainline" else "study"
        )
        node.verified_clean_games = int(row.get("verified_clean_games") or 0)
        out.append(node)
    return out


async def persist_deviations_and_clean_counts_supabase(
    client: httpx.AsyncClient,
    user: AuthUser,
    *,
    deviations: list[OpeningDeviationRecord],
    clean_counts: dict[str, int],
) -> None:
    """Persist opening deviations to `public.mistakes` and increment `verified_clean_games`."""
    settings = get_settings()
    api_key = settings.supabase_service_role_key or settings.supabase_anon_key
    if not settings.supabase_url or not api_key:
        return

    base = settings.supabase_url.rstrip("/")
    headers = {
        "apikey": api_key,
        "Authorization": f"Bearer {user.token}",
        "Content-Type": "application/json",
        "Prefer": "resolution=ignore-duplicates",
    }

    mistake_rows = [
        {
            "user_id": user.id,
            "game_id": d.game_id,
            "ply": d.ply,
            "fen_before": d.fen_before,
            "played_san": d.played_san,
            "played_uci": d.played_uci,
            "best_san": d.best_san,
            "best_uci": d.best_move_uci,
            "severity": d.severity,
            "phase": "opening",
            "tactical_motif": "opening_deviation",
            "cognitive_mode": d.cognitive_cause,
            "cognitive_cause": d.cognitive_cause,
            "coach_explanation": d.coach_explanation,
        }
        for d in deviations
        if d.game_id
    ]
    if mistake_rows:
        await client.post(
            f"{base}/rest/v1/mistakes",
            params={"on_conflict": "game_id,ply"},
            headers=headers,
            json=mistake_rows,
        )

    for node_key, delta in clean_counts.items():
        if delta <= 0:
            continue
        get_resp = await client.get(
            f"{base}/rest/v1/opening_nodes",
            headers={"apikey": api_key, "Authorization": f"Bearer {user.token}"},
            params={
                "user_id": f"eq.{user.id}",
                "move_san": f"eq.{node_key}",
                "select": "id,verified_clean_games",
            },
        )
        if not get_resp.is_success:
            continue
        rows = get_resp.json() or []
        if not rows:
            continue
        row_id = rows[0]["id"]
        next_val = int(rows[0].get("verified_clean_games") or 0) + delta
        await client.patch(
            f"{base}/rest/v1/opening_nodes",
            params={"id": f"eq.{row_id}", "user_id": f"eq.{user.id}"},
            headers=headers,
            json={"verified_clean_games": next_val},
        )


@router.post("/mainline", response_model=MainlineResponse)
async def get_verified_master_mainline(
    body: MainlineRequest,
    _user: AuthUser = Depends(current_user),
) -> MainlineResponse:
    """Return a verified Master Mainline from explorer.lichess.org/masters (never raw user moves)."""
    if body.seed_moves_uci:
        for mv in body.seed_moves_uci:
            if not UCI_MOVE_RE.match(mv.strip().lower()):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Invalid UCI seed move format.",
                )
    async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
        node, src = await fetch_verified_master_mainline(
            client,
            eco=body.eco,
            color=body.color,
            opening_name=body.opening_name,
            seed_moves_uci=body.seed_moves_uci,
            max_plies=body.max_plies,
        )
    if src == "unavailable" or len(node.moves_san) < 4:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No verified master mainline found for ECO {body.eco}.",
        )
    return MainlineResponse(node=node, explorer_source=src)


@router.post("/gate-state", response_model=ProgressiveGateState)
def get_progressive_gate_state(
    body: GateStateRequest,
    _user: AuthUser = Depends(current_user),
) -> ProgressiveGateState:
    """Return the unlocked progressive mastery gate state for a canonical opening."""
    return compute_progressive_gate_state(
        total_plies=body.total_plies,
        gate1_mastery_pct=body.gate1_mastery_pct,
        gate2_mastery_pct=body.gate2_mastery_pct,
        gate3_mastery_pct=body.gate3_mastery_pct,
    )


@router.post("/evaluate-games", response_model=EvaluateGamesResponse)
async def evaluate_games_endpoint(
    body: EvaluateGamesRequest,
    user: AuthUser = Depends(current_user),
) -> EvaluateGamesResponse:
    """Evaluate synced/OTB games against canonical opening_nodes, returning deviations & clean counts."""
    deviations, clean_counts = evaluate_games_against_canonical_repertoire(
        games=body.games,
        canonical_nodes=body.canonical_nodes,
        require_engine_confirmation=body.require_engine_confirmation,
    )
    if body.persist:
        async with httpx.AsyncClient(timeout=15.0) as client:
            await persist_deviations_and_clean_counts_supabase(
                client,
                user,
                deviations=deviations,
                clean_counts=clean_counts,
            )
    return EvaluateGamesResponse(
        deviations=deviations,
        verified_clean_counts=clean_counts,
    )


@router.post("/cleanup-unverified", response_model=CleanupResponse)
async def cleanup_unverified_opening_nodes(
    user: AuthUser = Depends(current_user),
) -> CleanupResponse:
    """Purge legacy unverified raw-game-only rows in `public.opening_nodes` for the current user."""
    settings = get_settings()
    api_key = settings.supabase_service_role_key or settings.supabase_anon_key
    if not settings.supabase_url or not api_key:
        return CleanupResponse(purged_count=0, status="local_only")

    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.delete(
            f"{settings.supabase_url.rstrip('/')}/rest/v1/opening_nodes",
            params={
                "user_id": f"eq.{user.id}",
                "source_type": "eq.legacy_game",
            },
            headers={
                "apikey": api_key,
                "Authorization": f"Bearer {user.token}",
                "Prefer": "return=representation",
            },
        )
        purged = len(resp.json()) if resp.is_success and isinstance(resp.json(), list) else 0

    return CleanupResponse(purged_count=purged, status="cleaned")
