from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from decimal import Decimal
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from pydantic import BaseModel, Field

from app.collectors.compliance import is_safe_public_https_url
from app.core.config import settings
from app.core.countries import get_country_registry
from app.extraction.code_parser import ParsedJob

TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"}


def _norm(s: str | None) -> str:
    return re.sub(r"\s+", " ", (s or "").strip().lower())


def canonicalize_url(raw_url: str) -> str:
    parsed = urlparse(raw_url.strip())
    clean_q = sorted((k, v) for k, v in parse_qsl(parsed.query) if k.lower() not in TRACKING_PARAMS)
    return urlunparse((parsed.scheme.lower(), parsed.netloc.lower(), parsed.path.rstrip("/"), "", urlencode(clean_q), ""))


def compute_dedupe_hash(country_code: str, organization: str | None, title: str, source_url: str) -> str:
    canon = canonicalize_url(source_url)
    key = f"{country_code.upper()}|{_norm(organization)}|{_norm(title)}|{canon}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def compute_content_fingerprint(
    country_code: str,
    organization: str | None,
    title: str,
    advertisement_no: str | None = None,
) -> str:
    """Secondary URL-independent fingerprint for catching cross-posted identical notices."""
    key = f"{country_code.upper()}|{_norm(organization)}|{_norm(title)}|{_norm(advertisement_no)}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


class VerificationResult(BaseModel):
    dedupe_hash: str
    content_fingerprint: str
    confidence_score: Decimal
    flags: list[str] = Field(default_factory=list)
    recommended_status: str = "draft"
    is_official: bool = False


def verify_parsed_job(
    job: ParsedJob,
    *,
    source_is_approved: bool = True,
    now: datetime | None = None,
    auto_approve_threshold: float | None = None,
) -> VerificationResult:
    registry = get_country_registry()
    country_cfg = registry.get(job.country_code)
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    threshold = settings.nvie_auto_approve_threshold if auto_approve_threshold is None else auto_approve_threshold

    flags: list[str] = []
    score = 0.35

    is_official = country_cfg.is_official_url(job.source_url) or country_cfg.is_official_url(job.notification_url)
    if is_official:
        score += 0.25
    elif source_is_approved:
        score += 0.15
    else:
        flags.append("unverified_source")

    if job.organization:
        score += 0.15
    else:
        flags.append("missing_organization")

    if job.published_at is not None:
        score += 0.10
    else:
        flags.append("missing_published_at")

    if job.cleaned_description:
        score += 0.10
    else:
        flags.append("thin_description")

    if job.region_code:
        score += 0.05

    if job.advertisement_no and is_official:
        score += 0.05

    if job.stripped_injection_lines > 0:
        flags.append("prompt_injection_lines_stripped")
        score -= 0.15

    if job.scanned_pdf_manual_review:
        flags.append("scanned_pdf_manual_review")
        score = min(score, 0.45)

    # Mandatory rule: government jobs MUST have a safe, official notification link before activation.
    is_govt = country_cfg.is_govt_category(job.category)
    if is_govt:
        if not job.notification_url:
            flags.append("missing_govt_notification_url")
            score = min(score, 0.45)
        elif not is_safe_public_https_url(job.notification_url):
            flags.append("unsafe_govt_notification_url")
            score = min(score, 0.35)
        elif not country_cfg.is_official_url(job.notification_url):
            flags.append("non_official_govt_notification_url")
            score = min(score, 0.65)

    dedupe_hash = compute_dedupe_hash(job.country_code, job.organization, job.title, job.source_url)
    fingerprint = compute_content_fingerprint(job.country_code, job.organization, job.title, job.advertisement_no)

    # Check expiry in country's local timezone (safe against naive deadline_at)
    if job.deadline_at is not None:
        dl = job.deadline_at if job.deadline_at.tzinfo is not None else job.deadline_at.replace(tzinfo=country_cfg.tz())
        dl_local = dl.astimezone(country_cfg.tz())
        now_local = current.astimezone(country_cfg.tz())
        if dl_local < now_local:
            flags.append("already_expired")
            return VerificationResult(
                dedupe_hash=dedupe_hash,
                content_fingerprint=fingerprint,
                confidence_score=Decimal(f"{max(0.0, min(1.0, score)):.2f}"),
                flags=flags,
                recommended_status="expired",
                is_official=is_official,
            )

    clamped = Decimal(f"{max(0.0, min(1.0, score)):.2f}")
    blocking_flags = {
        "missing_govt_notification_url",
        "unsafe_govt_notification_url",
        "non_official_govt_notification_url",
        "unverified_source",
        "missing_organization",
        "prompt_injection_lines_stripped",
        "scanned_pdf_manual_review",
    }
    can_activate = (
        source_is_approved
        and float(clamped) >= threshold
        and not any(f in blocking_flags for f in flags)
    )

    return VerificationResult(
        dedupe_hash=dedupe_hash,
        content_fingerprint=fingerprint,
        confidence_score=clamped,
        flags=flags,
        recommended_status="active" if can_activate else "draft",
        is_official=is_official,
    )
