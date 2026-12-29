from __future__ import annotations

import re
from datetime import datetime

from pydantic import BaseModel

from app.collectors.base import CollectedRecord
from app.core.countries import get_country_registry
from app.extraction.code_parser import _truncate_summary, sanitize_untrusted_text
from app.extraction.govt_parser import extract_dates_from_text, parse_flexible_date

STUDENT_ONLY_RE = re.compile(
    r"\b(?:students?\s+only|for\s+(?:university|college)\s+students?|github\s+(?:student|education)|"
    r"\.edu\s+email|valid\s+student\s+id|academic\s+email|campus\s+pack)\b",
    re.IGNORECASE,
)
PAID_CERT_RE = re.compile(
    r"\b(?:paid\s+certificate|audit\s+(?:for\s+)?free|certificate\s+(?:costs?|fee|requires?\s+payment)|"
    r"upgrade\s+(?:for|to)\s+(?:a\s+)?(?:verified\s+)?certificate|free\s+to\s+audit)\b",
    re.IGNORECASE,
)
FREE_TRIAL_RE = re.compile(
    r"\b(?:free\s+trial|\d{1,3}[\s\-]?day\s+trial|trial\s+period|credit\s+card\s+required|"
    r"free\s+credits?\s+for\s+\d+|try\s+free\s+for)\b",
    re.IGNORECASE,
)
LIMITED_TIME_RE = re.compile(
    r"\b(?:limited[\s\-]?time|valid\s+(?:till|until|through)|offer\s+ends|expires?\s+on|"
    r"100%\s+off\s+(?:until|today|this\s+week)|flash\s+sale|early[\s\-]?bird)\b",
    re.IGNORECASE,
)
EXPLICIT_FREE_RE = re.compile(
    r"\b(?:free\s+forever|completely\s+free|100%\s+free|open[\s\-]?source|at\s+no\s+cost|zero\s+cost|free\s+course|free\s+tool|free\s+plan|free\s+tier)\b",
    re.IGNORECASE,
)
EXPIRES_EXPLICIT_RE = re.compile(
    r"\b(?:expires?|valid\s+(?:till|until|through)|offer\s+ends|ends\s+on)[:\s\-]+([^\n|;,.]{6,32})",
    re.IGNORECASE,
)


class ParsedOffer(BaseModel):
    country_code: str
    title: str
    provider_name: str
    description: str
    offer_label: str  # free | free_trial | student_only | paid_certificate | limited_time
    source_url: str
    published_at: datetime | None = None
    expires_at: datetime | None = None
    stripped_injection_lines: int = 0


def classify_offer_label(title: str, description: str) -> str:
    """Conservative offer labeler: NEVER mislabels a trial, student pack, or paid cert as unconditionally free."""
    hay = f"{title}\n{description}"
    if STUDENT_ONLY_RE.search(hay):
        return "student_only"
    if PAID_CERT_RE.search(hay):
        return "paid_certificate"
    if FREE_TRIAL_RE.search(hay):
        return "free_trial"
    if LIMITED_TIME_RE.search(hay):
        return "limited_time"
    if EXPLICIT_FREE_RE.search(hay):
        return "free"
    return "limited_time"


def parse_offer_record(record: CollectedRecord) -> ParsedOffer:
    country_cfg = get_country_registry().get(record.country_code)
    clean_text, dropped = sanitize_untrusted_text(record.raw_description)
    dropped += int(record.extra.get("stripped_injection_lines") or 0)

    label = classify_offer_label(record.title, clean_text)

    expires_at = record.deadline_at
    if expires_at is None:
        m = EXPIRES_EXPLICIT_RE.search(f"{record.title}\n{clean_text}")
        if m:
            expires_at = parse_flexible_date(m.group(1), country_cfg, end_of_day=True)
    if expires_at is None:
        _, dl_parsed = extract_dates_from_text(clean_text, country_cfg)
        expires_at = dl_parsed

    provider = (record.organization or "External Provider").strip()[:160]
    desc = _truncate_summary(clean_text, 400) or record.title.strip()[:400]

    return ParsedOffer(
        country_code=country_cfg.code,
        title=record.title.strip()[:300],
        provider_name=provider,
        description=desc,
        offer_label=label,
        source_url=record.source_url.strip(),
        published_at=record.published_at,
        expires_at=expires_at,
        stripped_injection_lines=dropped,
    )
