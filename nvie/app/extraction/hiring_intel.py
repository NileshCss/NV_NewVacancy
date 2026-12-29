from __future__ import annotations

import re
from datetime import date, datetime, timezone

from pydantic import BaseModel

from app.collectors.base import CollectedRecord
from app.core.countries import get_country_registry
from app.extraction.code_parser import _truncate_summary, sanitize_untrusted_text
from app.extraction.govt_parser import extract_all_calendar_dates
from app.extraction.private_parser import KNOWN_EMPLOYERS, normalize_employer_name

LAYOFF_RE = re.compile(r"\b(?:layoffs?|laid\s+off|job\s+cuts?|workforce\s+reduction|redundanc(?:y|ies)|downsizing|retrenchment)\b", re.IGNORECASE)
FREEZE_RE = re.compile(r"\b(?:hiring\s+freeze|paused?\s+hiring|halts?\s+(?:new\s+)?hiring|slows?\s+hiring|no\s+new\s+hires)\b", re.IGNORECASE)
CAMPUS_RE = re.compile(r"\b(?:campus\s+(?:drive|hiring|recruitment)|off[\s\-]?campus\s+drive|fresher\s+(?:hiring|drive)|university\s+recruiting|graduate\s+hiring)\b", re.IGNORECASE)
SURGE_RE = re.compile(r"\b(?:hiring\s+surge|plans?\s+to\s+hire|to\s+hire\s+[\d,]+|expanding\s+headcount|mass\s+hiring|recruiting\s+[\d,]+|adds?\s+[\d,]+\s+jobs|scaling\s+engineering)\b", re.IGNORECASE)

_COMPANY_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (display, re.compile(rf"(?<!\w){re.escape(alias)}(?!\w)", re.IGNORECASE))
    for alias, display in sorted(KNOWN_EMPLOYERS.items(), key=lambda item: len(item[0]), reverse=True)
]


class ParsedHiringSignal(BaseModel):
    country_code: str
    company_name: str
    signal_type: str  # hiring_surge | campus_drive | freeze | layoff | trend_report
    summary: str
    evidence_url: str
    evidence_excerpt: str
    evidence_date: date
    missing_published_date: bool = False
    stripped_injection_lines: int = 0


def detect_signal_type(text: str) -> tuple[str, re.Pattern[str] | None]:
    if LAYOFF_RE.search(text):
        return "layoff", LAYOFF_RE
    if FREEZE_RE.search(text):
        return "freeze", FREEZE_RE
    if CAMPUS_RE.search(text):
        return "campus_drive", CAMPUS_RE
    if SURGE_RE.search(text):
        return "hiring_surge", SURGE_RE
    return "trend_report", None


def _detect_company(title: str, clean_text: str, default_org: str | None) -> str:
    combined = f"{title}\n{clean_text[:500]}"
    for display, pat in _COMPANY_PATTERNS:
        if pat.search(combined):
            return display
    if default_org:
        return normalize_employer_name(default_org) or default_org.strip()
    return "Market Report"


def _extract_evidence_excerpt(title: str, clean_text: str, pattern: re.Pattern[str] | None) -> str:
    """Pick the verbatim source sentence containing the signal cue. Never invents text."""
    candidates = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", f"{title}. {clean_text}") if s.strip()]
    if pattern is not None:
        for sentence in candidates:
            if pattern.search(sentence):
                return sentence[:400]
    return (clean_text or title).strip()[:400]


def parse_hiring_signal(record: CollectedRecord) -> ParsedHiringSignal:
    country_cfg = get_country_registry().get(record.country_code)
    clean_text, dropped = sanitize_untrusted_text(record.raw_description)
    dropped += int(record.extra.get("stripped_injection_lines") or 0)
    combined = f"{record.title}\n{clean_text}"

    signal_type, cue_pattern = detect_signal_type(combined)
    company_name = _detect_company(record.title, clean_text, record.organization)[:200]
    excerpt = _extract_evidence_excerpt(record.title, clean_text, cue_pattern)
    summary = _truncate_summary(excerpt, 280) or record.title.strip()[:280]

    missing_pub = False
    if record.published_at is not None:
        ev_date = record.published_at.astimezone(country_cfg.tz()).date()
    else:
        dates = sorted(extract_all_calendar_dates(clean_text, prefer_mdy=(country_cfg.code == "US")))
        if dates:
            ev_date = dates[-1]
        else:
            ev_date = datetime.now(timezone.utc).date()
            missing_pub = True

    return ParsedHiringSignal(
        country_code=country_cfg.code,
        company_name=company_name,
        signal_type=signal_type,
        summary=summary,
        evidence_url=record.source_url.strip(),
        evidence_excerpt=excerpt,
        evidence_date=ev_date,
        missing_published_date=missing_pub,
        stripped_injection_lines=dropped,
    )
