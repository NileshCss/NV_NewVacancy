from __future__ import annotations

import csv
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.collectors.compliance import is_safe_public_https_url
from app.core.countries import get_country_registry
from app.db.models import Country, Source


class SourceCsvRow(BaseModel):
    source_code: str
    name: str
    category: str
    country_code: str = "IN"
    region_code: str | None = None
    url: str | None = None
    feed_url: str | None = None
    url_checked: str = "no"
    terms_review: str = "pending"
    enabled: bool = False
    adapter_type: str = "html"
    allowed_hosts: list[str] = Field(default_factory=list)


def _infer_adapter_type(category: str, url: str | None, feed_url: str | None) -> str:
    if feed_url:
        lower = feed_url.lower()
        if "boards-api.greenhouse.io" in lower:
            return "greenhouse"
        if "api.lever.co" in lower:
            return "lever"
        if "api.ashbyhq.com" in lower:
            return "ashby"
        if "api.smartrecruiters.com" in lower:
            return "smartrecruiters"
        if "api.adzuna.com" in lower:
            return "adzuna"
        if "jooble.org/api" in lower:
            return "jooble"
        if "data.usajobs.gov" in lower:
            return "usajobs"
        return "rss"
    if category in {"tech_news", "ai_launch"}:
        return "rss"
    return "html"


def _extract_host(url: str | None) -> list[str]:
    if not url:
        return []
    host = (urlparse(url).hostname or "").lower()
    return [host] if host else []


def parse_sources_csv(csv_path: str | Path, default_country: str = "IN") -> list[SourceCsvRow]:
    path = Path(csv_path)
    if not path.exists():
        raise FileNotFoundError(f"Sources CSV not found: {path}")

    registry = get_country_registry()
    country_cfg = registry.get(default_country)
    rows: list[SourceCsvRow] = []

    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        required_cols = {"source_id", "name", "category", "url", "url_checked", "terms_review", "feed_url", "enabled"}
        if not reader.fieldnames or not required_cols.issubset(set(reader.fieldnames)):
            missing = required_cols - set(reader.fieldnames or [])
            raise ValueError(f"CSV missing required columns: {sorted(missing)}")

        for raw in reader:
            source_code = (raw.get("source_id") or "").strip()
            name = (raw.get("name") or "").strip()
            category = (raw.get("category") or "").strip()
            if not source_code or not name or not category:
                continue
            if not country_cfg.is_valid_category(category):
                raise ValueError(f"Unsupported category '{category}' for country {country_cfg.code} (source {source_code})")

            url = (raw.get("url") or "").strip() or None
            feed_url = (raw.get("feed_url") or "").strip() or None
            url_checked = (raw.get("url_checked") or "no").strip().lower()
            if url_checked not in {"no", "yes", "failed"}:
                url_checked = "no"
            terms_review = (raw.get("terms_review") or "pending").strip().lower()
            if terms_review not in {"pending", "approved", "rejected"}:
                terms_review = "pending"

            hosts = sorted(set(_extract_host(url) + _extract_host(feed_url)))
            region_code = country_cfg.match_region(name)
            if not region_code and category in {"central_govt", "psu", "us_federal"}:
                region_code = country_cfg.default_national_region()
            rows.append(
                SourceCsvRow(
                    source_code=source_code,
                    name=name,
                    category=category,
                    country_code=country_cfg.code,
                    region_code=region_code,
                    url=url,
                    feed_url=feed_url,
                    url_checked=url_checked,
                    terms_review=terms_review,
                    # New sources ALWAYS remain disabled until explicitly approved by admin
                    enabled=False,
                    adapter_type=_infer_adapter_type(category, url, feed_url),
                    allowed_hosts=hosts,
                )
            )
    return rows


def validate_source_activation(source: Source | dict[str, Any]) -> tuple[bool, list[str]]:
    """Gate that prevents enabling any source lacking URL, URL check, or terms approval."""
    get = (lambda k: source.get(k)) if isinstance(source, dict) else (lambda k: getattr(source, k))
    reasons: list[str] = []
    target_url = get("feed_url") or get("url")
    if not target_url:
        reasons.append("Missing source url or feed_url")
    elif not is_safe_public_https_url(target_url):
        reasons.append("Source URL must be a valid public HTTPS URL without credentials or custom ports")
    if get("url_checked") != "yes":
        reasons.append("url_checked must be 'yes' before enabling")
    if get("terms_review") != "approved":
        reasons.append("terms_review must be 'approved' before enabling")
    return (len(reasons) == 0, reasons)


async def ensure_countries_seeded(session: AsyncSession) -> None:
    registry = get_country_registry()
    for cfg in registry.list_countries():
        existing = await session.get(Country, cfg.code)
        if existing is None:
            session.add(
                Country(
                    code=cfg.code,
                    name=cfg.name,
                    currency=cfg.currency,
                    timezone=cfg.timezone,
                    languages=cfg.languages,
                    config=cfg.model_dump(),
                    active=True,
                )
            )
    await session.flush()


async def import_sources_from_csv(
    session: AsyncSession,
    csv_path: str | Path,
    country_code: str = "IN",
) -> dict[str, int]:
    """Idempotently import sources CSV into PostgreSQL with country=IN and enabled=False."""
    await ensure_countries_seeded(session)
    parsed = parse_sources_csv(csv_path, default_country=country_code)

    inserted = 0
    skipped = 0
    blank_urls = 0

    existing_codes = set(
        (await session.execute(select(Source.source_code))).scalars().all()
    )

    for row in parsed:
        if row.url is None and row.feed_url is None:
            blank_urls += 1
        if row.source_code in existing_codes:
            skipped += 1
            continue
        session.add(
            Source(
                id=uuid.uuid4(),
                source_code=row.source_code,
                country_code=row.country_code,
                name=row.name,
                category=row.category,
                region_code=row.region_code,
                adapter_type=row.adapter_type,
                url=row.url,
                feed_url=row.feed_url,
                allowed_hosts=row.allowed_hosts,
                url_checked=row.url_checked,
                terms_review=row.terms_review,
                enabled=False,
            )
        )
        inserted += 1

    await session.commit()
    return {
        "total_csv_rows": len(parsed),
        "inserted": inserted,
        "skipped_existing": skipped,
        "blank_urls": blank_urls,
    }
