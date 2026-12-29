from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    nvie_env: str = "development"
    nvie_log_level: str = "INFO"

    database_url: str = "postgresql+asyncpg://nvie:nvie_change_me@localhost:5432/nvie"
    database_url_sync: str = "postgresql+psycopg://nvie:nvie_change_me@localhost:5432/nvie"
    redis_url: str = "redis://localhost:6379/0"
    meilisearch_url: str = "http://localhost:7700"
    meilisearch_api_key: str = ""

    ai_provider: str = "groq"
    ai_model: str = "openai/gpt-oss-120b"
    ai_daily_call_cap: int = 500
    ai_daily_token_cap: int = 250000
    ai_cache_ttl_seconds: int = 86400
    groq_api_key: str = ""

    usajobs_api_key: str = ""
    usajobs_user_agent: str = "newvacancy-nvie@example.org"
    adzuna_app_id: str = ""
    adzuna_app_key: str = ""
    jooble_api_key: str = ""

    nvie_admin_api_key: str = ""
    nvie_india_api_key: str = ""
    nvie_usa_api_key: str = ""

    nvie_user_agent: str = "NVIEBot/1.0 (+https://newvacancy.live/bot)"
    nvie_default_host_rpm: int = 10
    nvie_auto_approve_threshold: float = 0.85
    nvie_default_paused: bool = True
    nvie_integration_enabled: bool = False
    nvie_default_sources_csv: str = "data/newvacancy-sources.csv"

    config_dir: Path = Path(__file__).resolve().parents[2] / "config" / "countries"


settings = Settings()
