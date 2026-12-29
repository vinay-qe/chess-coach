from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import (
    coach,
    games,
    health,
    lichess,
    puzzles,
    ratings,
    repertoire,
    scout,
    studies,
    sync,
    vision,
)
from app.core.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Vyuham Chess API", version="0.2.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(health.router, prefix="/api/v1")
    app.include_router(games.router, prefix="/api/v1")
    app.include_router(studies.router, prefix="/api/v1")
    app.include_router(lichess.router, prefix="/api/v1")
    app.include_router(puzzles.router, prefix="/api/v1")
    app.include_router(ratings.router, prefix="/api/v1")
    app.include_router(repertoire.router, prefix="/api/v1")
    app.include_router(sync.router, prefix="/api/v1")
    app.include_router(scout.router, prefix="/api/v1")
    app.include_router(vision.router, prefix="/api/v1")
    app.include_router(coach.router, prefix="/api/v1")
    return app


app = create_app()
