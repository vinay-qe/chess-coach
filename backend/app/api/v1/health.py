from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.api.v1.deps import current_user
from app.core.security import AuthUser

router = APIRouter(tags=["system"])


class Health(BaseModel):
    status: str = "ok"


class Me(BaseModel):
    id: str
    email: str | None


@router.get("/health", response_model=Health)
def health() -> Health:
    return Health()


@router.get("/me", response_model=Me)
def me(user: AuthUser = Depends(current_user)) -> Me:
    """Authenticated echo, used by the frontend to prove the auth chain works."""
    return Me(id=user.id, email=user.email)
