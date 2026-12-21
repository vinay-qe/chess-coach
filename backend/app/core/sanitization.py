"""Shared input sanitization & OWASP injection/SSRF/XSS validation helpers."""

from __future__ import annotations

import re

from fastapi import HTTPException, status

_SQL_POSTGREST_INJECTION_RE = re.compile(
    r"('|\";|--|/\*|\*/|\*,|\.(?:neq|eq|gt|gte|lt|lte|like|ilike|or|and)\b|\.(?:or|and)\(|"
    r"\b(?:union|select|drop|insert|update|delete|exec)\b)",
    re.IGNORECASE,
)

_XSS_INPUT_RE = re.compile(
    r"(<|>|javascript:|data\s*:\s*text/html|on(?:error|load|click|mouseover)\s*=)",
    re.IGNORECASE,
)

_SSRF_OR_TRAVERSAL_RE = re.compile(
    r"(https?://|file://|gopher://|ftp://|169\.254\.169\.254|127\.0\.0\.1|localhost|"
    r"0\.0\.0\.0|\[::1\]|\.\.|\\|%2e%2e|/etc/passwd|\x00)",
    re.IGNORECASE,
)

_SCRIPT_OR_IFRAME_BLOCK_RE = re.compile(
    r"<(?:script|iframe|style)[^>]*>.*?</(?:script|iframe|style)>",
    re.IGNORECASE | re.DOTALL,
)

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_JS_URI_RE = re.compile(r"javascript\s*:", re.IGNORECASE)
_INLINE_EVENT_RE = re.compile(r"\bon\w+\s*=\s*['\"]?[^'\"\s>]*['\"]?", re.IGNORECASE)


def reject_unsafe_query_input(value: str, field_name: str = "input") -> str:
    """Reject SQL/PostgREST filter-breakout, XSS, SSRF, or path-traversal payloads with HTTP 422."""
    cleaned = (value or "").strip()
    if (
        _SQL_POSTGREST_INJECTION_RE.search(cleaned)
        or _XSS_INPUT_RE.search(cleaned)
        or _SSRF_OR_TRAVERSAL_RE.search(cleaned)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid or unsafe characters in '{field_name}'.",
        )
    return cleaned


def sanitize_pgn_text_field(text: str | None) -> str | None:
    """Strip active script/iframe blocks, HTML tags, javascript: URIs, and event handlers."""
    if text is None:
        return None
    cleaned = _SCRIPT_OR_IFRAME_BLOCK_RE.sub("", text)
    cleaned = _HTML_TAG_RE.sub("", cleaned)
    cleaned = _JS_URI_RE.sub("", cleaned)
    cleaned = _INLINE_EVENT_RE.sub("", cleaned)
    cleaned = cleaned.replace("\x00", "").strip()
    return cleaned or None


def validate_safe_chesscom_archive_url(url: str) -> bool:
    """Allow only canonical Chess.com Public API archive URLs (prevents SSRF via ETag keys)."""
    clean = (url or "").strip()
    if not clean.startswith("https://api.chess.com/pub/player/"):
        return False
    return not (".." in clean or "@" in clean or any(ch.isspace() for ch in clean))
