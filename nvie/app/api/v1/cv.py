from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.schemas import CVExportPdfRequest, CVSessionOut
from app.core.countries import get_country_registry
from app.core.security import AuthContext, get_api_client, require_country_access
from app.cv.builder import CVDocument, CVProfileInput, CV_SESSION_TTL_SECONDS, build_tailored_cv, cv_session_store
from app.cv.pdf_export import render_ats_html, render_cv_pdf_bytes
from app.db.models import CvSession
from app.db.session import get_db

router = APIRouter(prefix="/api/v1/cv", tags=["cv"])


def _ip_hash(request: Request) -> str:
    raw = request.client.host if request.client else "unknown"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


@router.post("/generate", response_model=CVSessionOut)
async def generate_cv(
    body: CVProfileInput,
    request: Request,
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> CVSessionOut:
    cc = body.country_code.upper()
    if not get_country_registry().has(cc):
        raise HTTPException(status_code=404, detail=f"Unsupported country code: {body.country_code}")
    require_country_access(client, cc)
    if body.use_ai and not body.consent_given:
        raise HTTPException(status_code=400, detail="Explicit consent_given=true is required for AI processing.")

    # Deterministic, fact-preserving CV tailoring; zero PII or CV bodies stored in PostgreSQL.
    doc = build_tailored_cv(body)
    session_uuid = uuid.uuid4()
    sid = cv_session_store.save(doc, session_id=str(session_uuid))
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=CV_SESSION_TTL_SECONDS)

    db.add(
        CvSession(
            id=session_uuid,
            country_code=cc,
            client_id=client.client_name,
            ip_hash=_ip_hash(request),
            expires_at=expires_at,
        )
    )
    await db.commit()

    return CVSessionOut(
        session_id=sid,
        country_code=cc,
        expires_at=expires_at,
        document=doc,
        html_preview=render_ats_html(doc),
    )


@router.put("/sessions/{session_id}", response_model=CVSessionOut)
async def update_cv_session(
    session_id: uuid.UUID,
    doc: CVDocument,
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> CVSessionOut:
    meta = await db.get(CvSession, session_id)
    if meta is None or meta.deleted_at is not None or meta.client_id != client.client_name:
        raise HTTPException(status_code=404, detail="CV session not found or deleted")
    if meta.expires_at < datetime.now(timezone.utc):
        cv_session_store.delete(str(session_id))
        raise HTTPException(status_code=410, detail="CV session expired")
    require_country_access(client, meta.country_code)

    cv_session_store.save(doc, session_id=str(session_id))
    return CVSessionOut(
        session_id=str(session_id),
        country_code=meta.country_code,
        expires_at=meta.expires_at,
        document=doc,
        html_preview=render_ats_html(doc),
    )


@router.post("/sessions/{session_id}/export/pdf")
async def export_session_pdf(
    session_id: uuid.UUID,
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> Response:
    meta = await db.get(CvSession, session_id)
    if meta is None or meta.deleted_at is not None or meta.client_id != client.client_name:
        raise HTTPException(status_code=404, detail="CV session not found or deleted")
    doc = cv_session_store.get(str(session_id))
    if doc is None:
        raise HTTPException(status_code=410, detail="CV session expired or cleared")
    pdf_bytes = render_cv_pdf_bytes(doc)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="newvacancy-cv.pdf"'},
    )


@router.post("/export/pdf")
async def export_direct_pdf(
    body: CVExportPdfRequest,
    client: AuthContext = Depends(get_api_client),
) -> Response:
    require_country_access(client, body.document.country_code.upper())
    pdf_bytes = render_cv_pdf_bytes(body.document)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="newvacancy-cv.pdf"'},
    )


@router.delete("/sessions/{session_id}")
async def delete_cv_session(
    session_id: uuid.UUID,
    client: AuthContext = Depends(get_api_client),
    db: AsyncSession = Depends(get_db),
) -> dict:
    meta = await db.get(CvSession, session_id)
    if meta is None or meta.client_id != client.client_name:
        raise HTTPException(status_code=404, detail="CV session not found")
    purged = cv_session_store.delete(str(session_id))
    if meta.deleted_at is None:
        meta.deleted_at = datetime.now(timezone.utc)
        await db.commit()
    return {"deleted": True, "session_id": str(session_id), "ephemeral_purged": purged}
