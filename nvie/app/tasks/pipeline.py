from __future__ import annotations

import asyncio
import hashlib
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.groq_provider import GroqProvider
from app.ai.provider import AIGateway, AIGatewayError
from app.collectors.registry import get_collector
from app.core.countries import get_country_registry
from app.db.models import (
    AiSetting,
    Article,
    HiringSignal,
    IngestionError,
    IngestionRun,
    Job,
    Offer,
    RawDocument,
    Source,
)
from app.db.session import async_task_session
from app.extraction.code_parser import ParsedJob, parse_record_deterministic
from app.extraction.govt_parser import parse_flexible_date
from app.extraction.hiring_intel import parse_hiring_signal
from app.extraction.news_parser import parse_article_record
from app.extraction.offer_parser import parse_offer_record
from app.lifecycle.expiry import (
    check_dead_links_for_country,
    expire_jobs_by_deadline,
    expire_offers_by_deadline,
)
from app.search.meili import MeiliSearchAdapter, job_to_search_doc
from app.tasks.celery_app import celery_app
from app.verification.content_verifier import verify_article, verify_hiring_signal, verify_offer
from app.verification.verifier import VerificationResult, verify_parsed_job

ARTICLE_CATEGORIES = {"tech_news", "ai_launch"}
OFFER_CATEGORIES = {"free_offers"}
SIGNAL_CATEGORIES = {"hiring_trends"}


def _source_meta(source: Source) -> dict[str, Any]:
    return {
        "country_code": source.country_code,
        "category": source.category,
        "region_code": source.region_code,
        "name": source.name,
        "organization": source.organization,
        "url": source.url,
        "feed_url": source.feed_url,
        "allowed_hosts": source.allowed_hosts or [],
        "allow_playwright": bool(source.allow_playwright),
        "crawl_config": source.crawl_config or {},
        "rate_limit_rpm": source.rate_limit_rpm,
    }


def _clip(value: str | None, limit: int) -> str | None:
    if value is None:
        return None
    return value[:limit]


async def _ingest_articles(
    session: AsyncSession,
    source: Source,
    records: list[Any],
    *,
    gateway: AIGateway,
    run_id: uuid.UUID,
    source_is_approved: bool,
    threshold: float,
    stats: dict[str, int],
) -> None:
    candidates = []
    for rec in records:
        parsed = parse_article_record(rec)
        if parsed.needs_ai and not gateway.paused:
            try:
                ai_out = await gateway.summarize_article(
                    parsed.title, parsed.cleaned_text, country_code=parsed.country_code
                )
                stats["ai_calls"] += 1
                parsed.original_summary = ai_out.original_summary
                if ai_out.tags:
                    parsed.tags = list(dict.fromkeys([*parsed.tags, *ai_out.tags]))[:8]
            except AIGatewayError as err:
                session.add(
                    IngestionError(
                        id=uuid.uuid4(),
                        run_id=run_id,
                        source_id=source.id,
                        country_code=source.country_code,
                        error_code=err.code,
                        message=err.message[:1000],
                    )
                )
                stats["errors"] += 1
        ver = verify_article(parsed, source_is_approved=source_is_approved, auto_approve_threshold=threshold)
        candidates.append((parsed, ver))

    hashes = [ver.dedupe_hash for _, ver in candidates]
    existing = set((await session.execute(select(Article.dedupe_hash).where(Article.dedupe_hash.in_(hashes)))).scalars().all()) if hashes else set()
    seen: set[str] = set()
    for parsed, ver in candidates:
        if ver.dedupe_hash in existing or ver.dedupe_hash in seen:
            stats["duplicates"] += 1
            continue
        seen.add(ver.dedupe_hash)
        session.add(
            Article(
                id=uuid.uuid4(),
                country_code=parsed.country_code,
                source_id=source.id,
                kind=parsed.kind,
                title=parsed.title,
                original_summary=parsed.original_summary,
                tags=parsed.tags,
                source_name=parsed.source_name,
                source_url=parsed.source_url,
                dedupe_hash=ver.dedupe_hash,
                published_at=parsed.published_at,
                confidence_score=ver.confidence_score,
                verification_flags=ver.flags,
                status=ver.recommended_status,
            )
        )
        stats["inserted"] += 1


async def _ingest_offers(
    session: AsyncSession,
    source: Source,
    records: list[Any],
    *,
    source_is_approved: bool,
    threshold: float,
    stats: dict[str, int],
) -> None:
    candidates = []
    for rec in records:
        parsed = parse_offer_record(rec)
        ver = verify_offer(parsed, source_is_approved=source_is_approved, auto_approve_threshold=threshold)
        candidates.append((parsed, ver))

    hashes = [ver.dedupe_hash for _, ver in candidates]
    existing = set((await session.execute(select(Offer.dedupe_hash).where(Offer.dedupe_hash.in_(hashes)))).scalars().all()) if hashes else set()
    seen: set[str] = set()
    for parsed, ver in candidates:
        if ver.dedupe_hash in existing or ver.dedupe_hash in seen:
            stats["duplicates"] += 1
            continue
        seen.add(ver.dedupe_hash)
        session.add(
            Offer(
                id=uuid.uuid4(),
                country_code=parsed.country_code,
                source_id=source.id,
                title=parsed.title,
                provider_name=parsed.provider_name,
                description=parsed.description,
                offer_label=parsed.offer_label,
                source_url=parsed.source_url,
                dedupe_hash=ver.dedupe_hash,
                published_at=parsed.published_at,
                expires_at=parsed.expires_at,
                confidence_score=ver.confidence_score,
                verification_flags=ver.flags,
                status=ver.recommended_status,
            )
        )
        stats["inserted"] += 1


async def _ingest_signals(
    session: AsyncSession,
    source: Source,
    records: list[Any],
    *,
    source_is_approved: bool,
    threshold: float,
    stats: dict[str, int],
) -> None:
    candidates = []
    for rec in records:
        parsed = parse_hiring_signal(rec)
        ver = verify_hiring_signal(parsed, source_is_approved=source_is_approved, auto_approve_threshold=threshold)
        candidates.append((parsed, ver))

    hashes = [ver.dedupe_hash for _, ver in candidates]
    existing = set((await session.execute(select(HiringSignal.dedupe_hash).where(HiringSignal.dedupe_hash.in_(hashes)))).scalars().all()) if hashes else set()
    seen: set[str] = set()
    for parsed, ver in candidates:
        if ver.dedupe_hash in existing or ver.dedupe_hash in seen:
            stats["duplicates"] += 1
            continue
        seen.add(ver.dedupe_hash)
        session.add(
            HiringSignal(
                id=uuid.uuid4(),
                country_code=parsed.country_code,
                source_id=source.id,
                company_name=parsed.company_name,
                signal_type=parsed.signal_type,
                summary=parsed.summary,
                evidence_url=parsed.evidence_url,
                evidence_excerpt=parsed.evidence_excerpt,
                evidence_date=parsed.evidence_date,
                dedupe_hash=ver.dedupe_hash,
                confidence_score=ver.confidence_score,
                verification_flags=ver.flags,
                status=ver.recommended_status,
            )
        )
        stats["inserted"] += 1


async def run_source_collection(
    session: AsyncSession,
    source: Source,
    *,
    ai_gateway: AIGateway | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Execute unified Phase 1-5 pipeline dispatching jobs, news/AI launches, offers, and hiring signals."""
    ai_cfg = await session.get(AiSetting, 1)
    if ai_cfg and ai_cfg.paused:
        return {"skipped": True, "reason": "automation_paused"}
    if not source.enabled:
        return {"skipped": True, "reason": "source_disabled"}

    run = IngestionRun(
        id=uuid.uuid4(),
        source_id=source.id,
        country_code=source.country_code,
        task="collect_source",
        state="running",
        stats={},
    )
    session.add(run)
    source.last_run_at = datetime.now(timezone.utc)
    await session.flush()

    stats = {"collected": 0, "inserted": 0, "duplicates": 0, "errors": 0, "ai_calls": 0}
    meta = _source_meta(source)
    country_cfg = get_country_registry().get(source.country_code)
    gateway = ai_gateway or AIGateway(
        GroqProvider(),
        model=ai_cfg.model if ai_cfg else None,
        daily_call_cap=ai_cfg.daily_call_cap if ai_cfg else None,
        daily_token_cap=ai_cfg.daily_token_cap if ai_cfg else None,
        paused=bool(ai_cfg.paused) if ai_cfg else True,
    )
    threshold = float(ai_cfg.auto_approve_threshold) if ai_cfg else 0.85
    source_is_approved = source.terms_review == "approved" and source.url_checked == "yes"
    active_docs: list[dict[str, Any]] = []

    try:
        collector = get_collector(source.adapter_type)
        if http_client is None:
            async with httpx.AsyncClient() as client:
                raw_text, records = await collector.fetch_and_parse(meta, client)
        else:
            raw_text, records = await collector.fetch_and_parse(meta, http_client)

        stats["collected"] = len(records)
        doc_hash = hashlib.sha256(raw_text.encode("utf-8")).hexdigest()
        existing_doc = (
            await session.execute(select(RawDocument.id).where(RawDocument.content_hash == doc_hash))
        ).scalar_one_or_none()
        if existing_doc is None:
            session.add(
                RawDocument(
                    id=uuid.uuid4(),
                    source_id=source.id,
                    country_code=source.country_code,
                    source_url=source.feed_url or source.url or "",
                    content_hash=doc_hash,
                    content_type="text/html" if source.adapter_type == "html" else "text/plain",
                    raw_text=raw_text[:200_000],
                )
            )

        if source.category in ARTICLE_CATEGORIES:
            await _ingest_articles(
                session,
                source,
                records,
                gateway=gateway,
                run_id=run.id,
                source_is_approved=source_is_approved,
                threshold=threshold,
                stats=stats,
            )
        elif source.category in OFFER_CATEGORIES:
            await _ingest_offers(
                session, source, records, source_is_approved=source_is_approved, threshold=threshold, stats=stats
            )
        elif source.category in SIGNAL_CATEGORIES:
            await _ingest_signals(
                session, source, records, source_is_approved=source_is_approved, threshold=threshold, stats=stats
            )
        else:
            candidates: list[tuple[ParsedJob, VerificationResult, bool]] = []
            for rec in records:
                parsed = parse_record_deterministic(rec)
                ai_used = False
                if parsed.needs_ai and not gateway.paused:
                    try:
                        ai_out = await gateway.extract_job_fields(
                            parsed.title,
                            parsed.cleaned_description,
                            country_code=parsed.country_code,
                        )
                        stats["ai_calls"] += 1
                        ai_used = True
                        if ai_out.summary:
                            parsed.summary = ai_out.summary
                        if not parsed.eligibility_text and ai_out.eligibility_text:
                            parsed.eligibility_text = ai_out.eligibility_text
                        if not parsed.salary_text and ai_out.salary_text:
                            parsed.salary_text = ai_out.salary_text
                        if parsed.vacancies_count is None and ai_out.vacancies_count is not None:
                            parsed.vacancies_count = ai_out.vacancies_count
                        if parsed.deadline_at is None and ai_out.deadline_iso:
                            dl_parsed = parse_flexible_date(ai_out.deadline_iso, country_cfg, end_of_day=True)
                            if dl_parsed is not None:
                                parsed.deadline_at = dl_parsed
                    except AIGatewayError as err:
                        session.add(
                            IngestionError(
                                id=uuid.uuid4(),
                                run_id=run.id,
                                source_id=source.id,
                                country_code=source.country_code,
                                error_code=err.code,
                                message=err.message[:1000],
                            )
                        )
                        stats["errors"] += 1

                ver = verify_parsed_job(
                    parsed,
                    source_is_approved=source_is_approved,
                    auto_approve_threshold=threshold,
                )
                candidates.append((parsed, ver, ai_used))

            all_hashes = [ver.dedupe_hash for _, ver, _ in candidates]
            existing_hashes: set[str] = set()
            if all_hashes:
                rows = (
                    await session.execute(select(Job.dedupe_hash).where(Job.dedupe_hash.in_(all_hashes)))
                ).scalars().all()
                existing_hashes = set(rows)

            seen_in_batch: set[str] = set()
            for parsed, ver, ai_used in candidates:
                if ver.dedupe_hash in existing_hashes or ver.dedupe_hash in seen_in_batch:
                    stats["duplicates"] += 1
                    continue
                seen_in_batch.add(ver.dedupe_hash)

                job = Job(
                    id=uuid.uuid4(),
                    country_code=parsed.country_code,
                    source_id=source.id,
                    region_code=parsed.region_code,
                    category=parsed.category,
                    title=_clip(parsed.title, 300) or "",
                    organization=_clip(parsed.organization or source.name, 200) or source.name[:200],
                    department=_clip(parsed.department, 200),
                    advertisement_no=_clip(parsed.advertisement_no, 120),
                    locations=parsed.locations,
                    work_mode=parsed.work_mode,
                    employment_type=parsed.employment_type,
                    experience_text=_clip(parsed.experience_text, 120),
                    skills=parsed.skills,
                    vacancies_count=parsed.vacancies_count,
                    salary_text=_clip(parsed.salary_text, 200),
                    eligibility_text=parsed.eligibility_text,
                    summary=parsed.summary,
                    apply_url=parsed.apply_url,
                    notification_url=parsed.notification_url,
                    source_url=parsed.source_url,
                    published_at=parsed.published_at,
                    deadline_at=parsed.deadline_at,
                    dedupe_hash=ver.dedupe_hash,
                    confidence_score=ver.confidence_score,
                    verification_flags=ver.flags,
                    status=ver.recommended_status,
                    ai_used=ai_used,
                )
                session.add(job)
                stats["inserted"] += 1
                if job.status == "active":
                    active_docs.append(job_to_search_doc(job))

        source.consecutive_failures = 0
        source.health_status = "healthy"
        source.last_success_at = datetime.now(timezone.utc)
        source.last_verified_at = source.last_success_at
        run.state = "done"
    except Exception as exc:
        stats["errors"] += 1
        source.consecutive_failures += 1
        source.health_status = "degraded" if source.consecutive_failures < 3 else "failing"
        run.state = "failed"
        session.add(
            IngestionError(
                id=uuid.uuid4(),
                run_id=run.id,
                source_id=source.id,
                country_code=source.country_code,
                error_code=getattr(exc, "code", type(exc).__name__),
                message=str(exc)[:1000],
            )
        )

    run.stats = stats
    run.finished_at = datetime.now(timezone.utc)
    await session.commit()

    if active_docs:
        search = MeiliSearchAdapter()
        await asyncio.to_thread(search.index_jobs_batch, active_docs)

    return stats


async def expire_jobs_for_country(session: AsyncSession, country_code: str) -> dict[str, int]:
    jobs_res = await expire_jobs_by_deadline(session, country_code)
    offers_res = await expire_offers_by_deadline(session, country_code)
    return {**jobs_res, **offers_res}


async def check_links_for_country(session: AsyncSession, country_code: str, limit: int = 100) -> dict[str, int]:
    return await check_dead_links_for_country(session, country_code, limit=limit)


@celery_app.task(name="nvie.collect_source")
def collect_source_task(source_id: str) -> dict[str, Any]:
    async def _run() -> dict[str, Any]:
        async with async_task_session() as session:
            source = await session.get(Source, uuid.UUID(source_id))
            if source is None:
                return {"skipped": True, "reason": "source_not_found"}
            return await run_source_collection(session, source)

    return asyncio.run(_run())


@celery_app.task(name="nvie.collect_country")
def collect_country_task(country_code: str, govt_only: bool = False) -> dict[str, Any]:
    async def _run() -> dict[str, Any]:
        async with async_task_session() as session:
            stmt = select(Source).where(Source.country_code == country_code.upper(), Source.enabled.is_(True))
            if govt_only:
                stmt = stmt.where(Source.adapter_type.in_(["html", "pdf"]))
            else:
                stmt = stmt.where(Source.adapter_type.notin_(["html", "pdf"]))
            sources = (await session.execute(stmt)).scalars().all()
            results = []
            async with httpx.AsyncClient() as client:
                for src in sources:
                    results.append(await run_source_collection(session, src, http_client=client))
            return {"country_code": country_code.upper(), "govt_only": govt_only, "sources": len(sources), "results": results}

    return asyncio.run(_run())


@celery_app.task(name="nvie.expire_country_jobs")
def expire_country_jobs_task(country_code: str) -> dict[str, Any]:
    async def _run() -> dict[str, Any]:
        async with async_task_session() as session:
            return await expire_jobs_for_country(session, country_code)

    return asyncio.run(_run())


@celery_app.task(name="nvie.check_country_links")
def check_country_links_task(country_code: str, limit: int = 100) -> dict[str, Any]:
    async def _run() -> dict[str, Any]:
        async with async_task_session() as session:
            return await check_links_for_country(session, country_code, limit=limit)

    return asyncio.run(_run())
