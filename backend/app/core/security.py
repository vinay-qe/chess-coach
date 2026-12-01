"""Supabase JWT verification (HS256 legacy secret or asymmetric JWKS)."""

from dataclasses import dataclass
from functools import lru_cache

import jwt
from fastapi import HTTPException, status
from jwt import PyJWKClient

from app.core.config import get_settings


@dataclass
class AuthUser:
    id: str
    email: str | None
    token: str  # raw JWT, for forwarding to Supabase so RLS stays enforced


@lru_cache
def _jwks_client(url: str) -> PyJWKClient:
    return PyJWKClient(f"{url.rstrip('/')}/auth/v1/.well-known/jwks.json", cache_keys=True)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, detail, headers={"WWW-Authenticate": "Bearer"})


def verify_token(token: str) -> AuthUser:
    settings = get_settings()
    try:
        if settings.supabase_jwt_secret:
            claims = jwt.decode(
                token,
                settings.supabase_jwt_secret,
                algorithms=["HS256"],
                audience="authenticated",
            )
        elif settings.supabase_url:
            key = _jwks_client(settings.supabase_url).get_signing_key_from_jwt(token).key
            claims = jwt.decode(
                token, key, algorithms=["RS256", "ES256"], audience="authenticated"
            )
        else:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE, "Auth is not configured on the server"
            )
    except HTTPException:
        raise
    except jwt.PyJWTError as exc:
        raise _unauthorized("Invalid or expired token") from exc

    sub = claims.get("sub")
    if not sub:
        raise _unauthorized("Token has no subject")
    return AuthUser(id=sub, email=claims.get("email"), token=token)
