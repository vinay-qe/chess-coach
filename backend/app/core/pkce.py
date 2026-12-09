"""RFC 7636 PKCE (S256) helpers for Lichess OAuth 2.0."""

from __future__ import annotations

import base64
import hashlib
import secrets
from urllib.parse import urlencode

LICHESS_CLIENT_ID = "vyuham-chess-web"
LICHESS_AUTHORIZE_URL = "https://lichess.org/oauth"


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def generate_code_verifier(byte_length: int = 48) -> str:
    """Return an RFC 7636 URL-safe code verifier (43..128 chars)."""
    if byte_length < 32 or byte_length > 96:
        raise ValueError("byte_length must produce a 43..128 character verifier")
    return _b64url(secrets.token_bytes(byte_length))


def compute_code_challenge(verifier: str) -> str:
    """Compute S256 code_challenge = BASE64URL(SHA256(ASCII(verifier)))."""
    if not (43 <= len(verifier) <= 128):
        raise ValueError("PKCE code_verifier length must be between 43 and 128 characters")
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return _b64url(digest)


def generate_oauth_state(byte_length: int = 24) -> str:
    return _b64url(secrets.token_bytes(byte_length))


def build_lichess_authorize_url(
    *,
    redirect_uri: str,
    code_challenge: str,
    state: str,
    scope: str = "preference:read",
    client_id: str = LICHESS_CLIENT_ID,
) -> str:
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "code_challenge_method": "S256",
        "code_challenge": code_challenge,
        "state": state,
    }
    if scope:
        params["scope"] = scope
    return f"{LICHESS_AUTHORIZE_URL}?{urlencode(params)}"
