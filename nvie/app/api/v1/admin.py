from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.schemas import (
    AiSettingsPatch,
    ArticleOut,
    CsvImportRequest,
    DecisionRequest,
    HiringSignalOut,
    JobOut,
    JobReviewPatch,
    LifecycleActionRequest,
    OfferOut,
    SourceOut,
    SourcePatch,
)
from app.collectors.compliance import ComplianceError, is_safe_public_https_url
from app.collectors.registry import get_collector
from app.core.config import settings
from app.core.countries import get_country_registry
from app.core.security import AuthContext, require_admin
from app.db.models import AdminAuditLog, AiSetting, Article, HiringSignal, IngestionError, IngestionRun, Job, Offer, Source
from app.db.session import get_db
from app.lifecycle.expiry import check_dead_links_for_country, expire_jobs_by_deadline, expire_offers_by_deadline
from app.lifecycle.manager import transition_content_status, transition_job_status
from app.registry.csv_importer import import_sources_from_csv, validate_source_activation
from app.search.meili import MeiliSearchAdapter, job_to_search_doc
from app.tasks.pipeline import _source_meta, run_source_collection

router = APIRouter(prefix="/api/v1/admin", tags=["admin"], dependencies=[Depends(require_admin)])

_NVIE_ROOT = Path(__file__).resolve().parents[3]
_DATA_ROOT = (_NVIE_ROOT / "data").resolve()


def _resolve_safe_csv_path(raw_path: str | None) -> Path:
    requested = Path(raw_path or settings.nvie_default_sources_csv)
    resolved = (requested if requested.is_absolute() else (_NVIE_ROOT / requested)).resolve()
    try:
        resolved.relative_to(_DATA_ROOT)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="csv_path must reside inside nvie/data/") from exc
    if not resolved.is_file():
        raise HTTPException(status_code=404, detail="CSV file not found")
    return resolved


@router.post("/sources/import-csv")
async def import_csv_endpoint(
    body: CsvImportRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> dict:
    path = _resolve_safe_csv_path(body.csv_path)
    if not get_country_registry().has(body.country_code):
        raise HTTPException(status_code=400, detail=f"Unsupported country code: {body.country_code}")
    result = await import_sources_from_csv(db, path, country_code=body.country_code)
    db.add(
        AdminAuditLog(
            id=uuid.uuid4(),
            actor=admin.client_name,
            action="sources_import_csv",
            entity="source",
            entity_id=body.country_code.upper(),
            details=result,
        )
    )
    await db.commit()
    return result


@router.get("/sources", response_model=list[SourceOut])
async def list_sources(
    country: str | None = None,
    category: str | None = None,
    enabled: bool | None = None,
    db: AsyncSession = Depends(get_db),
) -> list[SourceOut]:
    stmt = select(Source).order_by(Source.source_code)
    if country:
        stmt = stmt.where(Source.country_code == country.upper())
    if category:
        stmt = stmt.where(Source.category == category)
    if enabled is not None:
        stmt = stmt.where(Source.enabled.is_(enabled))
    rows = (await db.execute(stmt)).scalars().all()
    return [SourceOut.model_validate(r) for r in rows]


@router.patch("/sources/{source_id}", response_model=SourceOut)
async def update_source(
    source_id: uuid.UUID,
    patch: SourcePatch,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> SourceOut:
    source = await db.get(Source, source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found")
    data = patch.model_dump(exclude_unset=True)
    # Validate activation against merged state BEFORE mutating SQLAlchemy model.
    if data.get("enabled") is True:
        candidate = {
            "url": source.url,
            "feed_url": source.feed_url,
            "url_checked": source.url_checked,
            "terms_review": source.terms_review,
            **data,
        }
        ok, reasons = validate_source_activation(candidate)
        if not ok:
            raise HTTPException(status_code=409, detail={"code": "SOURCE_NOT_APPROVED", "reasons": reasons})

    for k, v in data.items():
        setattr(source, k, v)
    source.updated_at = datetime.now(timezone.utc)
    db.add(
        AdminAuditLog(
            id=uuid.uuid4(),
            actor=admin.client_name,
            action="source_updated",
            entity="source",
            entity_id=str(source.id),
            details=data,
        )
    )
    await db.commit()
    await db.refresh(source)
    return SourceOut.model_validate(source)


@router.post("/sources/{source_id}/test")
async def test_source(source_id: uuid.UUID, db: AsyncSession = Depends(get_db)) -> dict:
    source = await db.get(Source, source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found")
    try:
        collector = get_collector(source.adapter_type)
        async with httpx.AsyncClient() as client:
            _, records = await collector.fetch_and_parse(_source_meta(source), client)
    except ComplianceError as exc:
        source.url_checked = "failed"
        source.updated_at = datetime.now(timezone.utc)
        await db.commit()
        raise HTTPException(status_code=422, detail={"code": exc.code, "message": exc.message}) from exc
    except ValueError as exc:
        source.url_checked = "failed"
        source.updated_at = datetime.now(timezone.utc)
        await db.commit()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        source.url_checked = "failed"
        source.updated_at = datetime.now(timezone.utc)
        await db.commit()
        raise HTTPException(status_code=502, detail={"code": type(exc).__name__, "message": str(exc)[:300]}) from exc

    source.url_checked = "yes"
    source.last_verified_at = datetime.now(timezone.utc)
    await db.commit()
    return {"ok": True, "parsed_count": len(records), "sample": [r.title for r in records[:5]]}


@router.post("/sources/{source_id}/collect")
async def trigger_source_collect(source_id: uuid.UUID, db: AsyncSession = Depends(get_db)) -> dict:
    source = await db.get(Source, source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found")
    return await run_source_collection(db, source)


@router.post("/lifecycle/expire")
async def trigger_lifecycle_expire(
    body: LifecycleActionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> dict:
    if not get_country_registry().has(body.country_code):
        raise HTTPException(status_code=400, detail=f"Unsupported country code: {body.country_code}")
    jobs_res = await expire_jobs_by_deadline(db, body.country_code, actor=admin.client_name)
    offers_res = await expire_offers_by_deadline(db, body.country_code, actor=admin.client_name)
    return {**jobs_res, **offers_res}


@router.post("/lifecycle/check-links")
async def trigger_dead_link_check(
    body: LifecycleActionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> dict:
    if not get_country_registry().has(body.country_code):
        raise HTTPException(status_code=400, detail=f"Unsupported country code: {body.country_code}")
    return await check_dead_links_for_country(db, body.country_code, limit=body.limit, actor=admin.client_name)


@router.get("/review", response_model=list[JobOut])
async def list_review_queue(
    country: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
) -> list[JobOut]:
    stmt = select(Job).where(Job.status == "draft").order_by(Job.created_at.asc())
    if country:
        stmt = stmt.where(Job.country_code == country.upper())
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    return [JobOut.model_validate(r) for r in rows]


@router.patch("/review/jobs/{job_id}", response_model=JobOut)
async def edit_draft_job(
    job_id: uuid.UUID,
    patch: JobReviewPatch,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> JobOut:
    job = await db.get(Job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    data = patch.model_dump(exclude_unset=True)
    if "notification_url" in data and data["notification_url"] is not None:
        if not is_safe_public_https_url(data["notification_url"]):
            raise HTTPException(status_code=400, detail="notification_url must be a valid public HTTPS URL")
    for k, v in data.items():
        setattr(job, k, v)
    job.updated_at = datetime.now(timezone.utc)
    db.add(
        AdminAuditLog(
            id=uuid.uuid4(),
            actor=admin.client_name,
            action="job_edited",
            entity="job",
            entity_id=str(job.id),
            details=data,
        )
    )
    await db.commit()
    await db.refresh(job)
    if job.status == "active":
        await asyncio.to_thread(MeiliSearchAdapter().index_job, job_to_search_doc(job))
    return JobOut.model_validate(job)


@router.post("/review/jobs/{job_id}/approve", response_model=JobOut)
async def approve_job(
    job_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> JobOut:
    job = await db.get(Job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    try:
        updated = await transition_job_status(db, job, "active", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return JobOut.model_validate(updated)


@router.post("/review/jobs/{job_id}/reject", response_model=JobOut)
async def reject_job(
    job_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> JobOut:
    job = await db.get(Job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    try:
        updated = await transition_job_status(db, job, "rejected", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return JobOut.model_validate(updated)


@router.get("/review/articles", response_model=list[ArticleOut])
async def list_article_review_queue(
    country: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
) -> list[ArticleOut]:
    stmt = select(Article).where(Article.status == "draft").order_by(Article.created_at.asc())
    if country:
        stmt = stmt.where(Article.country_code == country.upper())
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    return [ArticleOut.model_validate(r) for r in rows]


@router.post("/review/articles/{article_id}/approve", response_model=ArticleOut)
async def approve_article(
    article_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> ArticleOut:
    row = await db.get(Article, article_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Article not found")
    try:
        updated = await transition_content_status(db, row, "article", "active", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return ArticleOut.model_validate(updated)


@router.post("/review/articles/{article_id}/reject", response_model=ArticleOut)
async def reject_article(
    article_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> ArticleOut:
    row = await db.get(Article, article_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Article not found")
    try:
        updated = await transition_content_status(db, row, "article", "rejected", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return ArticleOut.model_validate(updated)


@router.get("/review/offers", response_model=list[OfferOut])
async def list_offer_review_queue(
    country: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
) -> list[OfferOut]:
    stmt = select(Offer).where(Offer.status == "draft").order_by(Offer.created_at.asc())
    if country:
        stmt = stmt.where(Offer.country_code == country.upper())
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    return [OfferOut.model_validate(r) for r in rows]


@router.post("/review/offers/{offer_id}/approve", response_model=OfferOut)
async def approve_offer(
    offer_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> OfferOut:
    row = await db.get(Offer, offer_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Offer not found")
    try:
        updated = await transition_content_status(db, row, "offer", "active", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return OfferOut.model_validate(updated)


@router.post("/review/offers/{offer_id}/reject", response_model=OfferOut)
async def reject_offer(
    offer_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> OfferOut:
    row = await db.get(Offer, offer_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Offer not found")
    try:
        updated = await transition_content_status(db, row, "offer", "rejected", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return OfferOut.model_validate(updated)


@router.get("/review/signals", response_model=list[HiringSignalOut])
async def list_signal_review_queue(
    country: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
) -> list[HiringSignalOut]:
    stmt = select(HiringSignal).where(HiringSignal.status == "draft").order_by(HiringSignal.created_at.asc())
    if country:
        stmt = stmt.where(HiringSignal.country_code == country.upper())
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    return [HiringSignalOut.model_validate(r) for r in rows]


@router.post("/review/signals/{signal_id}/approve", response_model=HiringSignalOut)
async def approve_signal(
    signal_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> HiringSignalOut:
    row = await db.get(HiringSignal, signal_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Hiring signal not found")
    try:
        updated = await transition_content_status(db, row, "hiring_signal", "active", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return HiringSignalOut.model_validate(updated)


@router.post("/review/signals/{signal_id}/reject", response_model=HiringSignalOut)
async def reject_signal(
    signal_id: uuid.UUID,
    body: DecisionRequest,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> HiringSignalOut:
    row = await db.get(HiringSignal, signal_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Hiring signal not found")
    try:
        updated = await transition_content_status(db, row, "hiring_signal", "rejected", actor=admin.client_name, reason=body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return HiringSignalOut.model_validate(updated)


@router.get("/health/sources")
async def source_health(db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(Source).order_by(Source.consecutive_failures.desc(), Source.source_code))).scalars().all()
    return [
        {
            "source_code": r.source_code,
            "country_code": r.country_code,
            "enabled": r.enabled,
            "health_status": r.health_status,
            "consecutive_failures": r.consecutive_failures,
            "last_success_at": r.last_success_at,
        }
        for r in rows
    ]


@router.get("/runs")
async def list_runs(limit: int = Query(default=25, ge=1, le=200), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(IngestionRun).order_by(IngestionRun.started_at.desc()).limit(limit))).scalars().all()
    return [
        {
            "id": str(r.id),
            "source_id": str(r.source_id) if r.source_id else None,
            "country_code": r.country_code,
            "task": r.task,
            "state": r.state,
            "stats": r.stats,
            "started_at": r.started_at,
            "finished_at": r.finished_at,
        }
        for r in rows
    ]


@router.get("/errors")
async def list_errors(limit: int = Query(default=50, ge=1, le=200), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(IngestionError).order_by(IngestionError.created_at.desc()).limit(limit))).scalars().all()
    return [
        {
            "id": str(r.id),
            "source_id": str(r.source_id) if r.source_id else None,
            "country_code": r.country_code,
            "error_code": r.error_code,
            "message": r.message,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.get("/ai/settings")
async def get_ai_settings(db: AsyncSession = Depends(get_db)) -> dict:
    row = await db.get(AiSetting, 1)
    if row is None:
        return {
            "provider": settings.ai_provider,
            "model": settings.ai_model,
            "daily_call_cap": settings.ai_daily_call_cap,
            "daily_token_cap": settings.ai_daily_token_cap,
            "paused": settings.nvie_default_paused,
            "auto_approve_threshold": settings.nvie_auto_approve_threshold,
        }
    return {
        "provider": row.provider,
        "model": row.model,
        "daily_call_cap": row.daily_call_cap,
        "daily_token_cap": row.daily_token_cap,
        "paused": row.paused,
        "auto_approve_threshold": float(row.auto_approve_threshold),
    }


@router.patch("/ai/settings")
async def update_ai_settings(
    patch: AiSettingsPatch,
    db: AsyncSession = Depends(get_db),
    admin: AuthContext = Depends(require_admin),
) -> dict:
    row = await db.get(AiSetting, 1)
    if row is None:
        row = AiSetting(id=1)
        db.add(row)
    data = patch.model_dump(exclude_unset=True)
    for k, v in data.items():
        if k == "auto_approve_threshold":
            v = Decimal(f"{v:.2f}")
        setattr(row, k, v)
    row.updated_at = datetime.now(timezone.utc)
    db.add(
        AdminAuditLog(
            id=uuid.uuid4(),
            actor=admin.client_name,
            action="ai_settings_updated",
            entity="ai_settings",
            entity_id="1",
            details=patch.model_dump(exclude_unset=True),
        )
    )
    await db.commit()
    return await get_ai_settings(db)


@router.post("/pause")
async def pause_automation(db: AsyncSession = Depends(get_db), admin: AuthContext = Depends(require_admin)) -> dict:
    return await update_ai_settings(AiSettingsPatch(paused=True), db=db, admin=admin)


@router.post("/resume")
async def resume_automation(db: AsyncSession = Depends(get_db), admin: AuthContext = Depends(require_admin)) -> dict:
    return await update_ai_settings(AiSettingsPatch(paused=False), db=db, admin=admin)
