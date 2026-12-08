from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import games, health, studies
from app.core.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Chess Coach API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(health.router, prefix="/api/v1")
    app.include_router(games.router, prefix="/api/v1")
    app.include_router(studies.router, prefix="/api/v1")
    return app


app = create_app()
