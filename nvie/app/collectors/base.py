from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field


def parse_iso_datetime(val: str | None, default_tz: timezone | ZoneInfo = timezone.utc) -> datetime | None:
    """Parse ISO-8601 date or datetime strings into timezone-aware UTC datetimes."""
    if not val:
        return None
    cleaned = str(val).strip()
    if not cleaned:
        return None
    try:
        dt = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=default_tz)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


class CollectedRecord(BaseModel):
    country_code: str
    category: str
    title: str
    organization: str | None = None
    department: str | None = None
    advertisement_no: str | None = None
    location_text: str | None = None
    work_mode: str | None = None
    employment_type: str | None = None
    vacancies_count: int | None = None
    salary_text: str | None = None
    eligibility_text: str | None = None
    raw_description: str = ""
    apply_url: str
    notification_url: str | None = None
    source_url: str
    published_at: datetime | None = None
    deadline_at: datetime | None = None
    extra: dict[str, Any] = Field(default_factory=dict)


class BaseCollector(ABC):
    adapter_type: str

    @abstractmethod
    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        """Parse already-fetched payload deterministically into CollectedRecord items."""

    @abstractmethod
    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        """Fetch from approved source using compliance rules and return (raw_payload, records)."""
