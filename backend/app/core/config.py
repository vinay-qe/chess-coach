from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # e.g. https://<ref>.supabase.co
    supabase_url: str = ""
    # Legacy HS256 projects only. Leave empty to verify via the project's JWKS (asymmetric keys).
    supabase_jwt_secret: str = ""
    # Optional keys for PostgREST persistence (anon key forwards user JWT; service role reads linked_accounts.access_token).
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    # Comma-separated list of allowed browser origins.
    cors_origins: str = "http://localhost:3000"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
