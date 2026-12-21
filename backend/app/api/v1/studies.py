"""Lichess Study listing, fetching, and PGN variation/comment tree parsing."""

import io
import json
import re

import chess
import chess.pgn
import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.api.v1.deps import current_user
from app.core.sanitization import reject_unsafe_query_input, sanitize_pgn_text_field
from app.core.security import AuthUser

router = APIRouter(prefix="/studies", tags=["studies"])

LICHESS_BASE = "https://lichess.org"
USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{2,30}$")
STUDY_ID_BARE_RE = re.compile(r"^[A-Za-z0-9]{8}$")
STUDY_URL_RE = re.compile(
    r"^https://(?:www\.)?lichess\.org/(?:study|broadcast/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+)/([A-Za-z0-9]{8})(?:[/?#].*)?$"
)

EVAL_TAG_RE = re.compile(r"\[%eval\s+([^\]]+)\]")
CAL_TAG_RE = re.compile(r"\[%cal\s+([^\]]+)\]")
CSL_TAG_RE = re.compile(r"\[%csl\s+([^\]]+)\]")
ANY_CMD_TAG_RE = re.compile(r"\[%[a-zA-Z]+\s+[^\]]*\]")

BRUSH_MAP = {
    "G": "green",
    "R": "red",
    "B": "blue",
    "Y": "yellow",
}

NAG_MAP = {
    1: "!",
    2: "?",
    3: "!!",
    4: "??",
    5: "!?",
    6: "?!",
}

SUPPORTED_VARIANTS = {"", "?", "standard", "chess", "from position"}


class LichessStudySummary(BaseModel):
    id: str
    name: str
    created_at: int | None = None
    updated_at: int | None = None
    url: str


class LichessUserStudiesResponse(BaseModel):
    username: str
    studies: list[LichessStudySummary]


class BoardShape(BaseModel):
    orig: str
    dest: str | None = None
    brush: str = "green"


class StudyNode(BaseModel):
    id: str
    parent_id: str | None = None
    ply: int
    fen: str
    san: str | None = None
    uci: str | None = None
    nag: str | None = None
    eval_text: str | None = None
    comment: str | None = None
    shapes: list[BoardShape] = []
    children: list[str] = []


class StudyChapterData(BaseModel):
    index: int
    lichess_chapter_id: str | None = None
    name: str
    orientation: str  # "white" | "black"
    initial_fen: str
    eco: str | None = None
    opening: str | None = None
    pgn: str
    root_id: str = "root"
    nodes: dict[str, StudyNode]
    mainline_ply_count: int
    variation_count: int
    comment_count: int


class ImportedStudyData(BaseModel):
    source: str  # "lichess" | "pgn"
    lichess_study_id: str | None = None
    name: str
    author_username: str | None = None
    relation: str = "own"
    source_url: str | None = None
    chapters: list[StudyChapterData]
    warnings: list[str] = []


class FetchLichessStudyRequest(BaseModel):
    study_id_or_url: str = Field(..., min_length=4, max_length=300)
    relation: str = Field(default="own", pattern="^(own|coach|other)$")
    lichess_token: str | None = Field(default=None, max_length=300)


class ParseStudyPgnRequest(BaseModel):
    pgn: str = Field(..., min_length=1, max_length=500_000)
    name: str | None = Field(default=None, max_length=160)
    relation: str = Field(default="own", pattern="^(own|coach|other)$")
    author_username: str | None = Field(default=None, max_length=60)


def extract_study_id(raw: str) -> str:
    cleaned = raw.strip()
    if STUDY_ID_BARE_RE.match(cleaned):
        return cleaned
    match = STUDY_URL_RE.search(cleaned)
    if match:
        return match.group(1)
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail="Enter an 8-character Lichess Study ID or full Lichess Study URL.",
    )


def _format_eval(raw_eval: str) -> str:
    val = raw_eval.strip().split(",")[0]
    if val.startswith("#"):
        mate_num = val[1:]
        return f"-M{mate_num[1:]}" if mate_num.startswith("-") else f"+M{mate_num.lstrip('+')}"
    try:
        num = float(val)
        return f"{num:+.2f}"
    except ValueError:
        return val


def _parse_comment_and_shapes(raw_comment: str) -> tuple[str | None, str | None, list[BoardShape]]:
    if not raw_comment:
        return None, None, []

    eval_text: str | None = None
    eval_match = EVAL_TAG_RE.search(raw_comment)
    if eval_match:
        eval_text = _format_eval(eval_match.group(1))

    shapes: list[BoardShape] = []
    for cal_match in CAL_TAG_RE.finditer(raw_comment):
        for token in cal_match.group(1).split(","):
            tok = token.strip()
            if len(tok) == 5 and tok[0] in BRUSH_MAP:
                shapes.append(BoardShape(orig=tok[1:3], dest=tok[3:5], brush=BRUSH_MAP[tok[0]]))

    for csl_match in CSL_TAG_RE.finditer(raw_comment):
        for token in csl_match.group(1).split(","):
            tok = token.strip()
            if len(tok) == 3 and tok[0] in BRUSH_MAP:
                shapes.append(BoardShape(orig=tok[1:3], dest=None, brush=BRUSH_MAP[tok[0]]))

    cleaned = ANY_CMD_TAG_RE.sub("", raw_comment)
    # Clean literal LaTeX-style square markers like $e4$ used in some coaching notes
    cleaned = re.sub(r"\$([a-h][1-8]|[NBRQK]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)\$", r"\1", cleaned)
    lines = [ln.strip() for ln in cleaned.splitlines()]
    text = "\n".join(ln for ln in lines if ln).strip()
    return (sanitize_pgn_text_field(text) if text else None), eval_text, shapes


def _extract_chapter_id(headers: chess.pgn.Headers) -> str | None:
    for key in ("ChapterURL", "GameURL", "Site"):
        val = headers.get(key, "")
        m = re.search(r"/([A-Za-z0-9]{8})(?:\?.*)?$", val)
        if m:
            return m.group(1)
    return None


def _build_chapter_tree(
    game: chess.pgn.Game,
    board: chess.Board,
    chapter_name: str,
    warnings: list[str],
) -> tuple[dict[str, StudyNode], int, int]:
    root_comment, root_eval, root_shapes = _parse_comment_and_shapes(game.comment)
    nodes: dict[str, StudyNode] = {
        "root": StudyNode(
            id="root",
            parent_id=None,
            ply=0,
            fen=board.fen(),
            eval_text=root_eval,
            comment=root_comment,
            shapes=root_shapes,
            children=[],
        )
    }

    counter = 0
    variation_count = 0
    comment_count = 1 if root_comment else 0

    def walk(pgn_node: chess.pgn.GameNode, parent_id: str, cur_board: chess.Board, ply: int) -> None:
        nonlocal counter, variation_count, comment_count
        if len(pgn_node.variations) > 1:
            variation_count += len(pgn_node.variations) - 1

        for child_pgn in pgn_node.variations:
            move = child_pgn.move
            if move not in cur_board.legal_moves:
                warnings.append(
                    f"Stopped branch at illegal move {move.uci()} in '{chapter_name}'."
                )
                continue

            counter += 1
            node_id = f"n{counter}"
            san = cur_board.san(move)
            uci = move.uci()
            next_board = cur_board.copy(stack=False)
            next_board.push(move)

            nag_str: str | None = None
            for nag_code in child_pgn.nags:
                if nag_code in NAG_MAP:
                    nag_str = NAG_MAP[nag_code]
                    break

            comment_text, eval_text, shapes = _parse_comment_and_shapes(child_pgn.comment)
            if comment_text:
                comment_count += 1

            nodes[node_id] = StudyNode(
                id=node_id,
                parent_id=parent_id,
                ply=ply + 1,
                fen=next_board.fen(),
                san=san,
                uci=uci,
                nag=nag_str,
                eval_text=eval_text,
                comment=comment_text,
                shapes=shapes,
                children=[],
            )
            nodes[parent_id].children.append(node_id)
            walk(child_pgn, node_id, next_board, ply + 1)

    walk(game, "root", board, 0)
    return nodes, variation_count, comment_count


def parse_pgn_into_study(
    pgn_text: str,
    *,
    source: str,
    lichess_study_id: str | None = None,
    fallback_name: str = "Imported Study",
    relation: str = "own",
    fallback_author: str | None = None,
    source_url: str | None = None,
) -> ImportedStudyData:
    stream = io.StringIO(pgn_text)
    chapters: list[StudyChapterData] = []
    warnings: list[str] = []
    detected_study_name: str | None = None
    detected_author: str | None = fallback_author

    idx = 0
    while True:
        game = chess.pgn.read_game(stream)
        if game is None:
            break

        h = game.headers
        variant = (h.get("Variant") or "Standard").strip()
        if variant.lower() not in SUPPORTED_VARIANTS:
            warnings.append(
                f"Skipped chapter '{h.get('ChapterName') or h.get('Event') or idx + 1}' (unsupported variant: {variant})."
            )
            continue

        board = game.board()
        if not board.is_valid():
            warnings.append(
                f"Skipped chapter '{h.get('ChapterName') or idx + 1}' (invalid starting FEN)."
            )
            continue

        study_name_hdr = h.get("StudyName") or h.get("BroadcastName")
        event_hdr = h.get("Event") or ""
        if not detected_study_name:
            if study_name_hdr and study_name_hdr != "?":
                detected_study_name = study_name_hdr
            elif ": " in event_hdr:
                detected_study_name = event_hdr.split(": ", 1)[0]

        annotator = h.get("Annotator") or ""
        if not detected_author and "lichess.org/@/" in annotator:
            detected_author = annotator.rsplit("/@/", 1)[-1].strip()

        chapter_name = h.get("ChapterName")
        if not chapter_name or chapter_name == "?":
            if ": " in event_hdr:
                chapter_name = event_hdr.split(": ", 1)[1]
            elif event_hdr and event_hdr != "?":
                chapter_name = event_hdr
            else:
                chapter_name = f"Chapter {idx + 1}"

        chapter_name = sanitize_pgn_text_field(chapter_name) or f"Chapter {idx + 1}"
        orient_hdr = (h.get("Orientation") or "white").strip().lower()
        orientation = "black" if orient_hdr == "black" else "white"

        nodes, variation_count, comment_count = _build_chapter_tree(
            game, board, chapter_name, warnings
        )

        mainline_plies = 0
        cur_id = "root"
        while nodes[cur_id].children:
            cur_id = nodes[cur_id].children[0]
            mainline_plies += 1

        exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
        eco_hdr = h.get("ECO")
        opening_hdr = h.get("Opening")

        chapters.append(
            StudyChapterData(
                index=idx,
                lichess_chapter_id=_extract_chapter_id(h),
                name=chapter_name,
                orientation=orientation,
                initial_fen=board.fen(),
                eco=sanitize_pgn_text_field(eco_hdr) if eco_hdr and eco_hdr != "?" else None,
                opening=(
                    sanitize_pgn_text_field(opening_hdr)
                    if opening_hdr and opening_hdr != "?"
                    else None
                ),
                pgn=sanitize_pgn_text_field(game.accept(exporter).strip()) or "",
                root_id="root",
                nodes=nodes,
                mainline_ply_count=mainline_plies,
                variation_count=variation_count,
                comment_count=comment_count,
            )
        )
        idx += 1

    if not chapters:
        detail = warnings[0] if warnings else "No valid Standard chess chapters found in study."
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)

    return ImportedStudyData(
        source=source,
        lichess_study_id=lichess_study_id,
        name=sanitize_pgn_text_field(detected_study_name or fallback_name) or "Study",
        author_username=sanitize_pgn_text_field(detected_author),
        relation=relation,
        source_url=source_url,
        chapters=chapters,
        warnings=warnings,
    )


def _lichess_headers(token: str | None, accept: str) -> dict[str, str]:
    headers = {
        "Accept": accept,
        "User-Agent": "VyuhamChess/1.0 (+https://chess-coach-eight-jet.vercel.app)",
    }
    if token and token.strip():
        headers["Authorization"] = f"Bearer {token.strip()}"
    return headers


@router.get("/lichess/user/{username}", response_model=LichessUserStudiesResponse)
def list_user_studies(
    username: str,
    x_lichess_token: str | None = Header(default=None),
    _user: AuthUser = Depends(current_user),
) -> LichessUserStudiesResponse:
    clean_user = username.strip()
    if not USERNAME_RE.match(clean_user):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid Lichess username format.",
        )

    url = f"{LICHESS_BASE}/api/study/by/{clean_user}"
    try:
        with httpx.Client(timeout=15.0, follow_redirects=True) as client:
            resp = client.get(url, headers=_lichess_headers(x_lichess_token, "application/x-ndjson"))
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach Lichess: {exc}",
        ) from exc

    if resp.status_code == 404:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Lichess user '{clean_user}' was not found.",
        )
    if resp.status_code in (401, 403):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Lichess token was rejected (ensure it has the study:read scope).",
        )
    if resp.status_code == 429:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Lichess rate limit hit — please wait 60 seconds and try again.",
        )
    if resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Lichess returned HTTP {resp.status_code}.",
        )

    studies: list[LichessStudySummary] = []
    for line in resp.text.splitlines():
        raw_line = line.strip()
        if not raw_line:
            continue
        try:
            item = json.loads(raw_line)
        except json.JSONDecodeError:
            continue
        sid = item.get("id")
        name = item.get("name")
        if sid and name:
            studies.append(
                LichessStudySummary(
                    id=sid,
                    name=name,
                    created_at=item.get("createdAt"),
                    updated_at=item.get("updatedAt"),
                    url=f"{LICHESS_BASE}/study/{sid}",
                )
            )

    studies.sort(key=lambda s: s.updated_at or 0, reverse=True)
    return LichessUserStudiesResponse(username=clean_user, studies=studies)


@router.post("/lichess/fetch", response_model=ImportedStudyData)
def fetch_lichess_study(
    payload: FetchLichessStudyRequest,
    _user: AuthUser = Depends(current_user),
) -> ImportedStudyData:
    study_id = extract_study_id(payload.study_id_or_url)
    url = (
        f"{LICHESS_BASE}/api/study/{study_id}.pgn"
        "?comments=true&variations=true&clocks=false&orientation=true"
    )
    try:
        with httpx.Client(timeout=20.0, follow_redirects=True) as client:
            resp = client.get(
                url,
                headers=_lichess_headers(payload.lichess_token, "application/x-chess-pgn"),
            )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach Lichess: {exc}",
        ) from exc

    if resp.status_code in (401, 403):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This study is private — provide a Lichess token with study:read access or export its PGN.",
        )
    if resp.status_code == 404:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Study '{study_id}' not found (if it is private, provide a Lichess study:read token).",
        )
    if resp.status_code == 429:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Lichess rate limit hit — please wait 60 seconds and retry.",
        )
    if resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Lichess returned HTTP {resp.status_code}.",
        )

    return parse_pgn_into_study(
        resp.text,
        source="lichess",
        lichess_study_id=study_id,
        fallback_name=f"Lichess Study {study_id}",
        relation=payload.relation,
        source_url=f"{LICHESS_BASE}/study/{study_id}",
    )


@router.post("/parse-pgn", response_model=ImportedStudyData)
def parse_manual_study_pgn(
    payload: ParseStudyPgnRequest,
    _user: AuthUser = Depends(current_user),
) -> ImportedStudyData:
    safe_name = (
        sanitize_pgn_text_field(reject_unsafe_query_input(payload.name, "name"))
        if payload.name and payload.name.strip()
        else None
    )
    safe_author = (
        sanitize_pgn_text_field(
            reject_unsafe_query_input(payload.author_username, "author_username")
        )
        if payload.author_username and payload.author_username.strip()
        else None
    )
    return parse_pgn_into_study(
        payload.pgn,
        source="pgn",
        fallback_name=safe_name or "Custom PGN Study",
        relation=payload.relation,
        fallback_author=safe_author,
    )
