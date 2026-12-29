from __future__ import annotations

import asyncio
import uuid
from collections import Counter
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.schemas import (
    ArticleOut,
    CompanyHiringSummaryOut,
    HiringSignalOut,
    JobOut,
    OfferOut,
    PaginatedArticles,
    PaginatedHiringSignals,
    PaginatedJobs,
    PaginatedOffers,
)
from app.core.countries import get_country_registry
from app.core.security import AuthContext, get_api_client, require_country_access
from app.db.models import Article, HiringSignal, Job, Offer
from app.db.session import get_db
from app.search.meili import MeiliSearchAdapter

router = APIRouter(prefix="/api/v1", tags=["public"])


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _validated_country(country: str) -> str:
    cc = country.upper()
    if not get_country_registry().has(cc):
        raise HTTPException(status_code=404, detail=f"Unsupported country code: {country}")
    return cc


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "nvie", "version": "1.0.0"}


@router.get("/countries")
async def list_countries() -> list[dict]:
    return [
        {
            "code": cfg.code,
            "name": cfg.name,
            "currency": cfg.currency,
            "timezone": cfg.timezone,
            "languages": cfg.languages,
            "categories": cfg.categories,
            "region_count": len(cfg.regions),
        }
        for cfg in get_country_registry().list_countries()
    ]


@router.get("/jobs", response_model=PaginatedJobs)
async def list_jobs(
    country: str = Query(..., min_length=2, max_length=8),
    category: str | None = None,
    region: str | None = None,
    work_mode: str | None = None,
    skill: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> PaginatedJobs:
    cc = _validated_country(country)
    require_country_access(client, cc)
    now = datetime.now(timezone.utc)
    filters = [
        Job.country_code == cc,
        Job.status == "active",
        or_(Job.deadline_at.is_(None), Job.deadline_at >= now),
    ]
    if category:
        filters.append(Job.category == category)
    if region:
        filters.append(Job.region_code == region.upper())
    if work_mode:
        filters.append(Job.work_mode == work_mode.lower())
    if skill:
        filters.append(Job.skills.contains([skill.strip()]))

    total = (await db.execute(select(func.count(Job.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(Job)
            .where(*filters)
            .order_by(Job.published_at.desc().nullslast(), Job.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()
    return PaginatedJobs(items=[JobOut.model_validate(r) for r in rows], total=total, page=page, page_size=page_size)


@router.get("/jobs/search")
async def search_jobs(
    q: str = Query(..., min_length=1, max_length=120),
    country: str = Query(..., min_length=2, max_length=8),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> dict:
    cc = _validated_country(country)
    require_country_access(client, cc)
    meili = MeiliSearchAdapter()
    hit_bundle = await asyncio.to_thread(meili.search_jobs, q, cc, page_size, (page - 1) * page_size)
    if hit_bundle is not None:
        return {
            "engine": "meilisearch",
            "country_code": cc,
            "hits": hit_bundle.get("hits", []),
            "total": hit_bundle.get("estimatedTotalHits", 0),
        }

    pattern = f"%{_escape_like(q)}%"
    now = datetime.now(timezone.utc)
    filters = [
        Job.country_code == cc,
        Job.status == "active",
        or_(Job.deadline_at.is_(None), Job.deadline_at >= now),
        (
            Job.title.ilike(pattern, escape="\\")
            | Job.organization.ilike(pattern, escape="\\")
            | Job.summary.ilike(pattern, escape="\\")
        ),
    ]
    total = (await db.execute(select(func.count(Job.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(Job)
            .where(*filters)
            .order_by(Job.published_at.desc().nullslast(), Job.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()
    return {
        "engine": "postgres_fallback",
        "country_code": cc,
        "hits": [JobOut.model_validate(r).model_dump() for r in rows],
        "total": total,
    }


@router.get("/jobs/{job_id}", response_model=JobOut)
async def get_job(
    job_id: uuid.UUID,
    country: str = Query(..., min_length=2, max_length=8),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> JobOut:
    cc = _validated_country(country)
    require_country_access(client, cc)
    job = await db.get(Job, job_id)
    if job is None or job.country_code != cc or job.status != "active":
        raise HTTPException(status_code=404, detail="Job not found")
    return JobOut.model_validate(job)


@router.get("/news", response_model=PaginatedArticles)
async def list_news(
    country: str = Query(..., min_length=2, max_length=8),
    kind: str | None = None,
    tag: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> PaginatedArticles:
    cc = _validated_country(country)
    require_country_access(client, cc)
    filters = [Article.country_code == cc, Article.status == "active"]
    if kind:
        filters.append(Article.kind == kind)
    if tag:
        filters.append(Article.tags.any(tag.strip()))

    total = (await db.execute(select(func.count(Article.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(Article)
            .where(*filters)
            .order_by(Article.published_at.desc().nullslast(), Article.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()
    return PaginatedArticles(items=[ArticleOut.model_validate(r) for r in rows], total=total, page=page, page_size=page_size)


@router.get("/news/{article_id}", response_model=ArticleOut)
async def get_news_article(
    article_id: uuid.UUID,
    country: str = Query(..., min_length=2, max_length=8),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> ArticleOut:
    cc = _validated_country(country)
    require_country_access(client, cc)
    row = await db.get(Article, article_id)
    if row is None or row.country_code != cc or row.status != "active":
        raise HTTPException(status_code=404, detail="Article not found")
    return ArticleOut.model_validate(row)


@router.get("/offers", response_model=PaginatedOffers)
async def list_offers(
    country: str = Query(..., min_length=2, max_length=8),
    offer_label: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> PaginatedOffers:
    cc = _validated_country(country)
    require_country_access(client, cc)
    now = datetime.now(timezone.utc)
    filters = [
        Offer.country_code == cc,
        Offer.status == "active",
        or_(Offer.expires_at.is_(None), Offer.expires_at >= now),
    ]
    if offer_label:
        filters.append(Offer.offer_label == offer_label)

    total = (await db.execute(select(func.count(Offer.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(Offer)
            .where(*filters)
            .order_by(Offer.published_at.desc().nullslast(), Offer.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()
    return PaginatedOffers(items=[OfferOut.model_validate(r) for r in rows], total=total, page=page, page_size=page_size)


@router.get("/offers/{offer_id}", response_model=OfferOut)
async def get_offer(
    offer_id: uuid.UUID,
    country: str = Query(..., min_length=2, max_length=8),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> OfferOut:
    cc = _validated_country(country)
    require_country_access(client, cc)
    row = await db.get(Offer, offer_id)
    if row is None or row.country_code != cc or row.status != "active":
        raise HTTPException(status_code=404, detail="Offer not found")
    return OfferOut.model_validate(row)


@router.get("/hiring-intelligence", response_model=PaginatedHiringSignals)
async def list_hiring_signals(
    country: str = Query(..., min_length=2, max_length=8),
    company: str | None = None,
    signal_type: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> PaginatedHiringSignals:
    cc = _validated_country(country)
    require_country_access(client, cc)
    filters = [HiringSignal.country_code == cc, HiringSignal.status == "active"]
    if company:
        pattern = f"%{_escape_like(company.strip())}%"
        filters.append(HiringSignal.company_name.ilike(pattern, escape="\\"))
    if signal_type:
        filters.append(HiringSignal.signal_type == signal_type)

    total = (await db.execute(select(func.count(HiringSignal.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(HiringSignal)
            .where(*filters)
            .order_by(HiringSignal.evidence_date.desc(), HiringSignal.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()
    return PaginatedHiringSignals(
        items=[HiringSignalOut.model_validate(r) for r in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/hiring-intelligence/companies/{company_name}", response_model=CompanyHiringSummaryOut)
async def get_company_hiring_summary(
    company_name: str,
    country: str = Query(..., min_length=2, max_length=8),
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> CompanyHiringSummaryOut:
    cc = _validated_country(country)
    require_country_access(client, cc)
    pattern = f"%{_escape_like(company_name.strip())}%"
    rows = (
        await db.execute(
            select(HiringSignal)
            .where(
                HiringSignal.country_code == cc,
                HiringSignal.status == "active",
                HiringSignal.company_name.ilike(pattern, escape="\\"),
            )
            .order_by(HiringSignal.evidence_date.desc(), HiringSignal.created_at.desc())
            .limit(50)
        )
    ).scalars().all()
    if not rows:
        raise HTTPException(status_code=404, detail="No active hiring intelligence found for company")
    counts = dict(Counter(r.signal_type for r in rows))
    return CompanyHiringSummaryOut(
        country_code=cc,
        company_name=rows[0].company_name,
        latest_signal_type=rows[0].signal_type,
        signal_counts=counts,
        signals=[HiringSignalOut.model_validate(r) for r in rows],
    )
