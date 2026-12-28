from __future__ import annotations

from celery import Celery
from celery.schedules import crontab

from app.core.config import settings
from app.core.countries import get_country_registry

celery_app = Celery(
    "nvie",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.tasks.pipeline"],
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_track_started=True,
    task_routes={
        "nvie.collect_source": {"queue": "collect"},
        "nvie.collect_country": {"queue": "collect"},
        "nvie.expire_country_jobs": {"queue": "lifecycle"},
        "nvie.check_country_links": {"queue": "lifecycle"},
    },
)


def _parse_cron(expr: str) -> crontab:
    parts = (expr or "").split()
    if len(parts) != 5:
        raise ValueError(f"Expected 5-field cron expression, got: {expr!r}")
    minute, hour, day_of_month, month_of_year, day_of_week = parts
    return crontab(
        minute=minute,
        hour=hour,
        day_of_month=day_of_month,
        month_of_year=month_of_year,
        day_of_week=day_of_week,
    )


def build_beat_schedule() -> dict[str, dict]:
    """Build per-country Celery Beat schedules directly from country YAML configs."""
    schedule: dict[str, dict] = {}
    for cfg in get_country_registry().list_countries():
        schedule[f"collect-{cfg.code.lower()}"] = {
            "task": "nvie.collect_country",
            "schedule": _parse_cron(cfg.schedules.get("collect_rss_api_cron", "5 * * * *")),
            "args": (cfg.code,),
        }
        if cfg.schedules.get("collect_govt_cron"):
            schedule[f"collect-govt-{cfg.code.lower()}"] = {
                "task": "nvie.collect_country",
                "schedule": _parse_cron(cfg.schedules["collect_govt_cron"]),
                "args": (cfg.code, True),
            }
        schedule[f"expire-{cfg.code.lower()}"] = {
            "task": "nvie.expire_country_jobs",
            "schedule": _parse_cron(cfg.schedules.get("lifecycle_expire_cron", "5 0 * * *")),
            "args": (cfg.code,),
        }
        schedule[f"link-check-{cfg.code.lower()}"] = {
            "task": "nvie.check_country_links",
            "schedule": _parse_cron(cfg.schedules.get("link_check_cron", "30 2 * * *")),
            "args": (cfg.code,),
        }
    return schedule


celery_app.conf.beat_schedule = build_beat_schedule()
