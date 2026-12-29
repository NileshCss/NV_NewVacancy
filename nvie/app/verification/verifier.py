from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from decimal import Decimal
from difflib import SequenceMatcher
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from pydantic import BaseModel, Field

from app.collectors.compliance import is_safe_public_https_url
from app.core.config import settings
from app.core.countries import get_country_registry
from app.extraction.code_parser import ParsedJob
from app.verification.scam_screener import screen_job_for_scams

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
    source_reliability_score: Decimal = Decimal("0.00")
    record_completeness_score: Decimal = Decimal("0.00")
    flags: list[str] = Field(default_factory=list)
    scam_reasons: list[str] = Field(default_factory=list)
    evidence_map: dict[str, str] = Field(default_factory=dict)
    recommended_status: str = "draft"
    is_official: bool = False


class DuplicateCheckResult(BaseModel):
    relation: str  # exact_duplicate | corrigendum_or_extension | fuzzy_review_candidate | distinct_role
    matched_id: str | None = None
    similarity: float = 0.0
    reason: str = ""


def detect_duplicate_relation(
    candidate: ParsedJob,
    existing: list[dict[str, str | None]],
) -> DuplicateCheckResult:
    """Distinguish exact duplicates, corrigenda/extensions, fuzzy candidates, and distinct roles."""
    c_url = canonicalize_url(candidate.source_url)
    c_title = _norm(candidate.title)
    c_org = _norm(candidate.organization)
    c_advt = _norm(candidate.advertisement_no)
    c_deadline = candidate.deadline_at.isoformat() if candidate.deadline_at else None

    for item in existing:
        e_id = str(item.get("id") or "")
        e_url = canonicalize_url(str(item.get("source_url") or "")) if item.get("source_url") else ""
        e_title = _norm(item.get("title"))
        e_org = _norm(item.get("organization"))
        e_advt = _norm(item.get("advertisement_no"))
        e_deadline = item.get("deadline_at")
        e_region = _norm(item.get("region_code"))
        c_region = _norm(candidate.region_code)

        if c_advt and e_advt and c_advt != e_advt:
            continue
        if c_url and e_url and c_url == e_url and c_title == e_title and c_org == e_org:
            if c_deadline and e_deadline and c_deadline != e_deadline:
                return DuplicateCheckResult(
                    relation="corrigendum_or_extension", matched_id=e_id, similarity=1.0,
                    reason="Same official posting URL with updated deadline",
                )
            return DuplicateCheckResult(
                relation="exact_duplicate", matched_id=e_id, similarity=1.0,
                reason="Canonical URL, organization, and title match",
            )
        if c_advt and e_advt and c_advt == e_advt and c_org == e_org:
            if c_title == e_title:
                if (c_deadline and e_deadline and c_deadline != e_deadline) or ("corrigendum" in c_title or "extension" in (candidate.cleaned_description or "").lower()):
                    return DuplicateCheckResult(
                        relation="corrigendum_or_extension", matched_id=e_id, similarity=0.98,
                        reason="Same Advt. No. and organization with revised deadline/corrigendum",
                    )
                return DuplicateCheckResult(
                    relation="exact_duplicate", matched_id=e_id, similarity=0.98,
                    reason="Same Advt. No., organization, and title",
                )
            continue
        if c_org and e_org and c_org == e_org and c_region == e_region:
            sim = SequenceMatcher(None, c_title, e_title).ratio()
            if sim >= 0.84:
                return DuplicateCheckResult(
                    relation="fuzzy_review_candidate", matched_id=e_id, similarity=round(sim, 3),
                    reason=f"High title similarity ({sim:.2f}) at same organization/region with distinct URL",
                )
    return DuplicateCheckResult(relation="distinct_role", reason="No duplicate or corrigendum match")


def _build_evidence_map(job: ParsedJob) -> dict[str, str]:
    ev: dict[str, str] = {}
    if job.source_url:
        ev["source_url"] = job.source_url
    if job.notification_url:
        ev["notification_url"] = job.notification_url
    if job.advertisement_no:
        ev["advertisement_no"] = job.advertisement_no
    if job.deadline_at:
        ev["deadline_at"] = job.deadline_at.isoformat()
    if job.vacancies_count is not None:
        ev["vacancies_count"] = str(job.vacancies_count)
    if job.salary_text:
        ev["salary_text"] = job.salary_text
    if job.eligibility_text:
        ev["eligibility_text"] = job.eligibility_text[:240]
    return ev


def verify_parsed_job(
    job: ParsedJob,
    *,
    source_is_approved: bool = True,
    now: datetime | None = None,
    auto_approve_threshold: float | None = None,
    conflicting_deadlines: bool = False,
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
    reliability = 0.95 if is_official else (0.75 if source_is_approved else 0.20)
    if is_official:
        score += 0.25
    elif source_is_approved:
        score += 0.15
    else:
        flags.append("unverified_source")

    completeness_pts = 0
    completeness_total = 6
    if job.organization:
        score += 0.15
        completeness_pts += 1
    else:
        flags.append("missing_organization")

    if job.published_at is not None:
        score += 0.10
        completeness_pts += 1
    else:
        flags.append("missing_published_at")

    if job.cleaned_description:
        score += 0.10
        completeness_pts += 1
    else:
        flags.append("thin_description")

    if job.region_code:
        score += 0.05
        completeness_pts += 1
    if job.deadline_at is not None:
        completeness_pts += 1
    if job.eligibility_text or job.skills:
        completeness_pts += 1

    if job.advertisement_no and is_official:
        score += 0.05

    if conflicting_deadlines:
        flags.append("conflicting_deadlines")

    if job.stripped_injection_lines > 0:
        flags.append("prompt_injection_lines_stripped")
        score -= 0.15

    if job.scanned_pdf_manual_review:
        flags.append("scanned_pdf_manual_review")
        score = min(score, 0.45)

    scam = screen_job_for_scams(
        title=job.title,
        text=job.cleaned_description or "",
        apply_url=job.apply_url,
        notification_url=job.notification_url,
        is_official=is_official,
    )
    if scam.flags:
        flags.extend(scam.flags)
        if scam.risk_level == "high":
            score = min(score, 0.30)
            reliability = min(reliability, 0.20)
        else:
            score = min(score, 0.65)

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
    evidence_map = _build_evidence_map(job)
    completeness = Decimal(f"{completeness_pts / completeness_total:.2f}")
    reliability_dec = Decimal(f"{reliability:.2f}")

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
                source_reliability_score=reliability_dec,
                record_completeness_score=completeness,
                flags=list(dict.fromkeys(flags)),
                scam_reasons=scam.reasons,
                evidence_map=evidence_map,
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
        "conflicting_deadlines",
        "scam_url_shortener",
        "scam_suspicious_tld",
        "scam_lookalike_govt_domain",
        "scam_payment_request",
        "scam_personal_contact",
        "scam_unrealistic_claim",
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
        source_reliability_score=reliability_dec,
        record_completeness_score=completeness,
        flags=list(dict.fromkeys(flags)),
        scam_reasons=scam.reasons,
        evidence_map=evidence_map,
        recommended_status="active" if can_activate else "draft",
        is_official=is_official,
    )
