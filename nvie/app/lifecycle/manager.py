from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.collectors.compliance import is_safe_public_https_url
from app.core.countries import get_country_registry
from app.db.models import AdminAuditLog, Job
from app.search.meili import MeiliSearchAdapter, job_to_search_doc

VALID_TRANSITIONS: dict[str, set[str]] = {
    "draft": {"active", "rejected", "expired"},
    "active": {"expired", "rejected"},
    "expired": {"active"},
    "rejected": set(),
}


def can_transition(current_status: str, target_status: str) -> bool:
    return target_status in VALID_TRANSITIONS.get(current_status, set())


async def transition_job_status(
    session: AsyncSession,
    job: Job,
    target_status: str,
    *,
    actor: str,
    reason: str | None = None,
    details: dict[str, Any] | None = None,
    sync_search: bool = True,
) -> Job:
    """Lifecycle manager: draft -> active -> expired / rejected. NEVER deletes records."""
    if not can_transition(job.status, target_status):
        raise ValueError(f"Invalid job status transition: {job.status} -> {target_status}")

    registry = get_country_registry()
    govt_categories = registry.all_govt_categories()
    if target_status == "active" and job.category in govt_categories:
        if not job.notification_url or not is_safe_public_https_url(job.notification_url):
            raise ValueError(
                "Government jobs cannot be activated without a valid public HTTPS official notification_url."
            )

    prev = job.status
    job.status = target_status
    job.status_reason = reason
    job.updated_at = datetime.now(timezone.utc)
    if target_status == "active":
        job.last_verified_at = job.updated_at

    session.add(
        AdminAuditLog(
            id=uuid.uuid4(),
            actor=actor,
            action=f"job_{target_status}",
            entity="job",
            entity_id=str(job.id),
            details={"from": prev, "to": target_status, "reason": reason, **(details or {})},
        )
    )
    await session.commit()
    await session.refresh(job)

    if sync_search:
        meili = MeiliSearchAdapter()
        if target_status == "active":
            await asyncio.to_thread(meili.index_job, job_to_search_doc(job))
        elif target_status in {"expired", "rejected"}:
            await asyncio.to_thread(meili.delete_job, str(job.id))

    return job


async def transition_content_status(
    session: AsyncSession,
    record: Any,
    entity_name: str,
    target_status: str,
    *,
    actor: str,
    reason: str | None = None,
    details: dict[str, Any] | None = None,
) -> Any:
    """Generic never-delete lifecycle transition for Articles, Offers, and HiringSignals."""
    if not can_transition(record.status, target_status):
        raise ValueError(f"Invalid {entity_name} status transition: {record.status} -> {target_status}")

    prev = record.status
    record.status = target_status
    if hasattr(record, "status_reason"):
        record.status_reason = reason
    if target_status == "active" and hasattr(record, "last_verified_at"):
        record.last_verified_at = datetime.now(timezone.utc)

    session.add(
        AdminAuditLog(
            id=uuid.uuid4(),
            actor=actor,
            action=f"{entity_name}_{target_status}",
            entity=entity_name,
            entity_id=str(record.id),
            details={"from": prev, "to": target_status, "reason": reason, **(details or {})},
        )
    )
    await session.commit()
    await session.refresh(record)
    return record
