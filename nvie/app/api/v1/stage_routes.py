from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings
from app.core.security import require_admin
from app.db.stage_models import DiscoveredDomain, FailureQueueItem, RunCheckpoint, StageBase
from app.extraction.categories import CATEGORY_CATALOG, aggregate_f17_skills_demand
from app.registry.coverage import build_jurisdiction_coverage
from app.registry.discovery import review_discovered_domain
from app.registry.excel_registry import import_sources_xlsx

router = APIRouter(prefix="/api/v1/admin/ops", tags=["admin-ops"], dependencies=[Depends(require_admin)])
public_stage_router = APIRouter(prefix="/api/v1", tags=["categories-coverage"])

_ops_session_factory: sessionmaker | None = None


def get_ops_session() -> Session:
    global _ops_session_factory
    if _ops_session_factory is None:
        url = settings.database_url_sync
        if url.startswith("postgresql+psycopg://"):
            # Lazy connect only when endpoint is invoked
            eng = create_engine(url, pool_pre_ping=True, future=True)
        else:
            eng = create_engine(url, future=True)
            StageBase.metadata.create_all(eng)
        _ops_session_factory = sessionmaker(bind=eng, expire_on_commit=False)
    return _ops_session_factory()


class DomainDecisionBody(BaseModel):
    decision: str
    note: str | None = None


@router.get("/failures")
def list_failures(status: str | None = None, country: str | None = None) -> list[dict[str, Any]]:
    with get_ops_session() as s:
        stmt = select(FailureQueueItem).order_by(FailureQueueItem.created_at.desc()).limit(200)
        if status:
            stmt = stmt.where(FailureQueueItem.status == status)
        if country:
            stmt = stmt.where(FailureQueueItem.country_code == country.upper())
        rows = s.execute(stmt).scalars().all()
        return [
            {
                "id": r.id,
                "source_code": r.source_code,
                "country_code": r.country_code,
                "stage": r.stage,
                "error_code": r.error_code,
                "error_message": r.error_message,
                "attempts": r.attempts,
                "status": r.status,
                "created_at": r.created_at.isoformat(),
                "replayed_at": r.replayed_at.isoformat() if r.replayed_at else None,
            }
            for r in rows
        ]


@router.get("/checkpoints")
def list_checkpoints(country: str | None = None) -> list[dict[str, Any]]:
    with get_ops_session() as s:
        stmt = select(RunCheckpoint).order_by(RunCheckpoint.source_code)
        if country:
            stmt = stmt.where(RunCheckpoint.country_code == country.upper())
        rows = s.execute(stmt).scalars().all()
        return [
            {
                "source_code": r.source_code,
                "country_code": r.country_code,
                "last_outcome": r.last_outcome,
                "last_good_at": r.last_good_at.isoformat() if r.last_good_at else None,
                "etag": r.etag,
            }
            for r in rows
        ]


@router.get("/discovered-domains")
def list_discovered_domains(status: str | None = None, country: str | None = None) -> list[dict[str, Any]]:
    with get_ops_session() as s:
        stmt = select(DiscoveredDomain).order_by(DiscoveredDomain.discovered_at.desc()).limit(200)
        if status:
            stmt = stmt.where(DiscoveredDomain.status == status)
        if country:
            stmt = stmt.where(DiscoveredDomain.country_code == country.upper())
        rows = s.execute(stmt).scalars().all()
        return [
            {
                "id": r.id,
                "country_code": r.country_code,
                "domain": r.domain,
                "sample_url": r.sample_url,
                "discovered_from_source": r.discovered_from_source,
                "status": r.status,
                "review_note": r.review_note,
            }
            for r in rows
        ]


@router.post("/discovered-domains/{domain_id}/review")
def decide_discovered_domain(domain_id: str, body: DomainDecisionBody) -> dict[str, Any]:
    with get_ops_session() as s:
        try:
            row = review_discovered_domain(s, domain_id, decision=body.decision, note=body.note)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"id": row.id, "domain": row.domain, "status": row.status}


@public_stage_router.get("/categories/catalog")
def get_categories_catalog() -> dict[str, Any]:
    return {"total": len(CATEGORY_CATALOG), "categories": CATEGORY_CATALOG}


@public_stage_router.get("/coverage/jurisdictions")
def get_jurisdiction_coverage(country: str = "IN") -> dict[str, Any]:
    from pathlib import Path

    xlsx = Path(__file__).resolve().parents[3] / "data" / "NVIE_Sources.xlsx"
    if not xlsx.exists():
        return build_jurisdiction_coverage([], country_code=country)
    res = import_sources_xlsx(xlsx, dry_run=True)
    return build_jurisdiction_coverage([r.model_dump() for r in res["records"]], country_code=country)


@public_stage_router.post("/demand/skills")
def compute_skills_demand(jobs: list[dict[str, Any]], window_days: int = 30) -> dict[str, Any]:
    return aggregate_f17_skills_demand(jobs, window_days=window_days)
