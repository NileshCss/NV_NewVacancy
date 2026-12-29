from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from decimal import Decimal

from pydantic import BaseModel, Field

from app.collectors.compliance import is_safe_public_https_url
from app.core.config import settings
from app.core.countries import get_country_registry
from app.extraction.hiring_intel import ParsedHiringSignal
from app.extraction.news_parser import ParsedArticle
from app.extraction.offer_parser import ParsedOffer
from app.verification.verifier import canonicalize_url

VALID_OFFER_LABELS = {"free", "free_trial", "student_only", "paid_certificate", "limited_time"}
VALID_SIGNAL_TYPES = {"hiring_surge", "campus_drive", "freeze", "layoff", "trend_report"}
SENSITIVE_SIGNAL_TYPES = {"layoff", "freeze"}


def _norm(s: str | None) -> str:
    return re.sub(r"\s+", " ", (s or "").strip().lower())


def _hash_key(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()


class ContentVerificationResult(BaseModel):
    dedupe_hash: str
    confidence_score: Decimal
    flags: list[str] = Field(default_factory=list)
    recommended_status: str = "draft"


def verify_article(
    article: ParsedArticle,
    *,
    source_is_approved: bool = True,
    auto_approve_threshold: float | None = None,
) -> ContentVerificationResult:
    threshold = settings.nvie_auto_approve_threshold if auto_approve_threshold is None else auto_approve_threshold
    flags: list[str] = []
    score = 0.35

    if source_is_approved:
        score += 0.25
    else:
        flags.append("unverified_source")

    if is_safe_public_https_url(article.source_url):
        score += 0.15
    else:
        flags.append("unsafe_source_url")

    if article.original_summary and len(article.original_summary) >= 30:
        score += 0.15
    else:
        flags.append("thin_summary")

    if article.published_at is not None:
        score += 0.10
    else:
        flags.append("missing_published_at")

    if article.stripped_injection_lines > 0:
        flags.append("prompt_injection_lines_stripped")
        score -= 0.20

    clamped = Decimal(f"{max(0.0, min(1.0, score)):.2f}")
    blocking = {"unverified_source", "unsafe_source_url", "prompt_injection_lines_stripped"}
    can_activate = source_is_approved and float(clamped) >= threshold and not any(f in blocking for f in flags)

    return ContentVerificationResult(
        dedupe_hash=_hash_key("article", article.country_code.upper(), article.kind, _norm(article.title), canonicalize_url(article.source_url)),
        confidence_score=clamped,
        flags=flags,
        recommended_status="active" if can_activate else "draft",
    )


def verify_offer(
    offer: ParsedOffer,
    *,
    source_is_approved: bool = True,
    now: datetime | None = None,
    auto_approve_threshold: float | None = None,
) -> ContentVerificationResult:
    country_cfg = get_country_registry().get(offer.country_code)
    current = (now or datetime.now(timezone.utc)).astimezone(country_cfg.tz())
    threshold = settings.nvie_auto_approve_threshold if auto_approve_threshold is None else auto_approve_threshold
    flags: list[str] = []
    score = 0.35

    if source_is_approved:
        score += 0.25
    else:
        flags.append("unverified_source")

    if is_safe_public_https_url(offer.source_url):
        score += 0.15
    else:
        flags.append("unsafe_source_url")

    if offer.offer_label in VALID_OFFER_LABELS:
        score += 0.15
    else:
        flags.append("invalid_offer_label")

    if offer.description and len(offer.description) >= 20:
        score += 0.10
    else:
        flags.append("thin_description")

    if offer.stripped_injection_lines > 0:
        flags.append("prompt_injection_lines_stripped")
        score -= 0.20

    dedupe_hash = _hash_key("offer", offer.country_code.upper(), _norm(offer.provider_name), _norm(offer.title), canonicalize_url(offer.source_url))

    if offer.expires_at is not None and offer.expires_at.astimezone(country_cfg.tz()) < current:
        flags.append("already_expired")
        return ContentVerificationResult(
            dedupe_hash=dedupe_hash,
            confidence_score=Decimal(f"{max(0.0, min(1.0, score)):.2f}"),
            flags=flags,
            recommended_status="expired",
        )

    clamped = Decimal(f"{max(0.0, min(1.0, score)):.2f}")
    blocking = {"unverified_source", "unsafe_source_url", "invalid_offer_label", "prompt_injection_lines_stripped"}
    can_activate = source_is_approved and float(clamped) >= threshold and not any(f in blocking for f in flags)

    return ContentVerificationResult(
        dedupe_hash=dedupe_hash,
        confidence_score=clamped,
        flags=flags,
        recommended_status="active" if can_activate else "draft",
    )


def verify_hiring_signal(
    signal: ParsedHiringSignal,
    *,
    source_is_approved: bool = True,
    auto_approve_threshold: float | None = None,
) -> ContentVerificationResult:
    threshold = settings.nvie_auto_approve_threshold if auto_approve_threshold is None else auto_approve_threshold
    flags: list[str] = []
    score = 0.35

    if source_is_approved:
        score += 0.25
    else:
        flags.append("unverified_source")

    if is_safe_public_https_url(signal.evidence_url):
        score += 0.15
    else:
        flags.append("unsafe_evidence_url")

    if signal.evidence_excerpt and len(signal.evidence_excerpt) >= 20:
        score += 0.15
    else:
        flags.append("missing_evidence_excerpt")

    if signal.signal_type in VALID_SIGNAL_TYPES:
        score += 0.10
    else:
        flags.append("invalid_signal_type")

    if signal.missing_published_date:
        flags.append("missing_published_date")
        score -= 0.15

    if signal.stripped_injection_lines > 0:
        flags.append("prompt_injection_lines_stripped")
        score -= 0.20

    # Sensitive workforce signals ALWAYS require human review before becoming visible.
    if signal.signal_type in SENSITIVE_SIGNAL_TYPES:
        flags.append("sensitive_signal_requires_review")

    clamped = Decimal(f"{max(0.0, min(1.0, score)):.2f}")
    blocking = {
        "unverified_source",
        "unsafe_evidence_url",
        "missing_evidence_excerpt",
        "invalid_signal_type",
        "missing_published_date",
        "prompt_injection_lines_stripped",
        "sensitive_signal_requires_review",
    }
    can_activate = source_is_approved and float(clamped) >= threshold and not any(f in blocking for f in flags)

    return ContentVerificationResult(
        dedupe_hash=_hash_key(
            "signal",
            signal.country_code.upper(),
            _norm(signal.company_name),
            signal.signal_type,
            signal.evidence_date.isoformat(),
            canonicalize_url(signal.evidence_url),
        ),
        confidence_score=clamped,
        flags=flags,
        recommended_status="active" if can_activate else "draft",
    )
