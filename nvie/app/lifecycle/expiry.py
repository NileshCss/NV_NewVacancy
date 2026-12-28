from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.collectors.compliance import ComplianceError, compliant_head_check, is_safe_public_https_url
from app.core.countries import get_country_registry
from app.db.models import AdminAuditLog, Job, Offer, Source
from app.search.meili import MeiliSearchAdapter

DEAD_LINK_STATUSES = {404, 410}
LINK_RECHECK_COOLDOWN = timedelta(hours=24)


async def expire_jobs_by_deadline(
    session: AsyncSession,
    country_code: str,
    *,
    now: datetime | None = None,
    actor: str = "system:lifecycle",
) -> dict[str, int]:
    """Soft-expire draft/active jobs whose local-timezone deadline has passed. NEVER deletes rows."""
    cfg = get_country_registry().get(country_code)
    current = (now or datetime.now(cfg.tz())).astimezone(timezone.utc)
    rows = (
        await session.execute(
            select(Job).where(
                Job.country_code == cfg.code,
                Job.status.in_(["draft", "active"]),
                Job.deadline_at.is_not(None),
                Job.deadline_at < current,
            )
        )
    ).scalars().all()

    expired_ids: list[str] = []
    for job in rows:
        prev = job.status
        job.status = "expired"
        job.status_reason = "deadline_passed"
        job.updated_at = current
        expired_ids.append(str(job.id))
        session.add(
            AdminAuditLog(
                id=uuid.uuid4(),
                actor=actor,
                action="job_expired",
                entity="job",
                entity_id=str(job.id),
                details={"from": prev, "to": "expired", "reason": "deadline_passed"},
            )
        )

    if rows:
        await session.commit()
        meili = MeiliSearchAdapter()
        await asyncio.to_thread(meili.delete_jobs, expired_ids)

    return {"expired": len(rows)}


async def expire_offers_by_deadline(
    session: AsyncSession,
    country_code: str,
    *,
    now: datetime | None = None,
    actor: str = "system:lifecycle",
) -> dict[str, int]:
    """Soft-expire draft/active offers whose local-timezone expires_at has passed. NEVER deletes rows."""
    cfg = get_country_registry().get(country_code)
    current = (now or datetime.now(cfg.tz())).astimezone(timezone.utc)
    rows = (
        await session.execute(
            select(Offer).where(
                Offer.country_code == cfg.code,
                Offer.status.in_(["draft", "active"]),
                Offer.expires_at.is_not(None),
                Offer.expires_at < current,
            )
        )
    ).scalars().all()

    for offer in rows:
        prev = offer.status
        offer.status = "expired"
        offer.status_reason = "offer_expired"
        session.add(
            AdminAuditLog(
                id=uuid.uuid4(),
                actor=actor,
                action="offer_expired",
                entity="offer",
                entity_id=str(offer.id),
                details={"from": prev, "to": "expired", "reason": "offer_expired"},
            )
        )

    if rows:
        await session.commit()
    return {"offers_expired": len(rows)}


def _is_approved_link_target(url: str | None, source: Source, official_check: Any) -> bool:
    if not url or not is_safe_public_https_url(url):
        return False
    if official_check(url):
        return True
    from urllib.parse import urlparse

    host = (urlparse(url).hostname or "").lower()
    allowed = [h.strip().lower().lstrip(".") for h in (source.allowed_hosts or []) if h and h.strip()]
    return any(host == entry or host.endswith(f".{entry}") for entry in allowed)


async def check_dead_links_for_country(
    session: AsyncSession,
    country_code: str,
    *,
    client: httpx.AsyncClient | None = None,
    limit: int = 100,
    now: datetime | None = None,
    actor: str = "system:link_checker",
    verify_dns: bool = True,
) -> dict[str, int]:
    """Check active job links on approved/official hosts; expire ONLY on HTTP 404/410. Never deletes records."""
    cfg = get_country_registry().get(country_code)
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    cutoff = current - LINK_RECHECK_COOLDOWN

    pairs = (
        await session.execute(
            select(Job, Source)
            .join(Source, Job.source_id == Source.id)
            .where(
                Job.country_code == cfg.code,
                Job.status == "active",
                or_(Job.last_link_checked_at.is_(None), Job.last_link_checked_at < cutoff),
            )
            .order_by(Job.last_link_checked_at.asc().nullsfirst())
            .limit(max(1, min(limit, 500)))
        )
    ).all()

    stats = {"checked": 0, "alive": 0, "expired": 0, "deferred": 0, "skipped_unapproved": 0}
    expired_ids: list[str] = []

    async def _run_checks(http_client: httpx.AsyncClient) -> None:
        for job, source in pairs:
            target = job.notification_url or job.apply_url
            if not _is_approved_link_target(target, source, cfg.is_official_url):
                job.last_link_checked_at = current
                stats["skipped_unapproved"] += 1
                continue

            stats["checked"] += 1
            try:
                status_code, _ = await compliant_head_check(
                    target,
                    client=http_client,
                    rate_limit_rpm=source.rate_limit_rpm,
                    allowed_hosts=source.allowed_hosts if not cfg.is_official_url(target) else None,
                    verify_dns=verify_dns,
                )
            except (ComplianceError, httpx.HTTPError, OSError):
                # Never deactivate on transient errors, timeouts, or anti-bot gates.
                job.last_link_checked_at = current
                stats["deferred"] += 1
                continue

            job.last_link_checked_at = current
            if status_code in DEAD_LINK_STATUSES:
                job.dead_link_failures = (job.dead_link_failures or 0) + 1
                job.status = "expired"
                job.status_reason = f"dead_link_{status_code}"
                job.updated_at = current
                expired_ids.append(str(job.id))
                stats["expired"] += 1
                session.add(
                    AdminAuditLog(
                        id=uuid.uuid4(),
                        actor=actor,
                        action="job_expired",
                        entity="job",
                        entity_id=str(job.id),
                        details={
                            "from": "active",
                            "to": "expired",
                            "reason": job.status_reason,
                            "url": target,
                            "status_code": status_code,
                        },
                    )
                )
            elif 200 <= status_code < 400:
                job.dead_link_failures = 0
                job.last_verified_at = current
                stats["alive"] += 1
            else:
                # 403, 429, 5xx, etc. -> keep active and recheck later.
                stats["deferred"] += 1

    if pairs:
        if client is None:
            async with httpx.AsyncClient() as owned_client:
                await _run_checks(owned_client)
        else:
            await _run_checks(client)
        await session.commit()
        if expired_ids:
            meili = MeiliSearchAdapter()
            await asyncio.to_thread(meili.delete_jobs, expired_ids)

    return stats
