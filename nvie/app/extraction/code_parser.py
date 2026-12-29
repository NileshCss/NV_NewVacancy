from __future__ import annotations

import html
import re
from datetime import datetime

from pydantic import BaseModel, Field

from app.collectors.base import CollectedRecord
from app.core.countries import get_country_registry
from app.extraction.govt_parser import (
    extract_advertisement_no,
    extract_dates_from_text,
    extract_eligibility_and_age,
    extract_govt_fields,
    extract_pay_scale,
    extract_vacancies,
)
from app.extraction.private_parser import extract_private_fields

SCRIPT_STYLE_RE = re.compile(
    r"<(?:script|style|iframe|noscript)[^>]*>.*?</(?:script|style|iframe|noscript)>",
    re.IGNORECASE | re.DOTALL,
)
BLOCK_TAG_RE = re.compile(
    r"(?:<br\s*/?>|</(?:p|div|li|tr|td|th|h[1-6]|section|article|blockquote)>)",
    re.IGNORECASE,
)
TAG_RE = re.compile(r"<[^>]+>")
INJECTION_LINE_RE = re.compile(
    r"\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|system\s+prompt|you\s+are\s+now|"
    r"disregard\s+(?:all\s+)?rules|act\s+as\s+a|forget\s+everything|jailbreak|reveal\s+prompt)\b",
    re.IGNORECASE,
)
PDF_LINK_RE = re.compile(r"https://[^\s\"'<>]+\.pdf(?:\?[^\s\"'<>]*)?", re.IGNORECASE)

ELIGIBILITY_CUE_RE = re.compile(r"\b(?:eligib(?:le|ility)|qualification|degree|b\.?tech|bachelor|master|graduate|age limit|experience)\b", re.IGNORECASE)
SALARY_CUE_RE = re.compile(r"\b(?:salary|pay scale|pay level|ctc|lpa|stipend|remuneration|compensation|₹|rs\.?|usd)\b", re.IGNORECASE)
VACANCY_CUE_RE = re.compile(r"\b(?:vacanc(?:y|ies)|posts?|openings?)\b", re.IGNORECASE)
DEADLINE_CUE_RE = re.compile(r"\b(?:last date|apply by|apply before|closing date|deadline|closes)\b", re.IGNORECASE)

NATIONAL_GOVT_CATEGORIES = {"central_govt", "psu", "us_federal"}


class ParsedJob(BaseModel):
    country_code: str
    category: str
    region_code: str | None = None
    title: str
    organization: str | None = None
    department: str | None = None
    advertisement_no: str | None = None
    locations: list[str] = Field(default_factory=list)
    work_mode: str | None = None
    employment_type: str | None = None
    experience_text: str | None = None
    skills: list[str] = Field(default_factory=list)
    vacancies_count: int | None = None
    salary_text: str | None = None
    eligibility_text: str | None = None
    summary: str | None = None
    apply_url: str
    notification_url: str | None = None
    source_url: str
    published_at: datetime | None = None
    deadline_at: datetime | None = None
    cleaned_description: str = ""
    needs_ai: bool = False
    stripped_injection_lines: int = 0
    scanned_pdf_manual_review: bool = False


def sanitize_untrusted_text(raw: str) -> tuple[str, int]:
    """Strip HTML tags and remove prompt-injection instruction lines before any downstream use."""
    if not raw:
        return "", 0
    unescaped = html.unescape(raw)
    no_scripts = SCRIPT_STYLE_RE.sub(" ", unescaped)
    with_breaks = BLOCK_TAG_RE.sub("\n", no_scripts)
    plain = TAG_RE.sub(" ", with_breaks)
    kept: list[str] = []
    dropped = 0
    for line in plain.splitlines():
        compact = re.sub(r"\s+", " ", line).strip()
        if not compact:
            continue
        if INJECTION_LINE_RE.search(compact):
            dropped += 1
            continue
        kept.append(compact)
    return "\n".join(kept), dropped


def _truncate_summary(text: str, max_len: int = 280) -> str | None:
    compact = re.sub(r"\s+", " ", text or "").strip()
    if not compact:
        return None
    if len(compact) <= max_len:
        return compact
    clipped = compact[:max_len].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return f"{clipped}..." if clipped else compact[:max_len]


def _detect_work_mode(text: str) -> str | None:
    low = text.lower()
    if any(tok in low for tok in ("remote", "work from home", "wfh")):
        return "remote"
    if "hybrid" in low:
        return "hybrid"
    if any(tok in low for tok in ("on-site", "onsite", "in-office", "walk-in")):
        return "onsite"
    return None


def _detect_employment_type(text: str) -> str | None:
    low = text.lower()
    if "intern" in low:
        return "internship"
    if "part-time" in low or "part time" in low:
        return "part_time"
    if "contract" in low or "temporary" in low:
        return "contract"
    if "full-time" in low or "full time" in low:
        return "full_time"
    return None


def _should_invoke_ai(
    clean_desc: str,
    *,
    organization: str | None,
    eligibility_text: str | None,
    salary_text: str | None,
    vacancies_count: int | None,
    deadline_at: datetime | None,
) -> bool:
    if not clean_desc or len(clean_desc) < 120:
        return False
    if not organization:
        return True
    if eligibility_text is None and ELIGIBILITY_CUE_RE.search(clean_desc):
        return True
    if salary_text is None and SALARY_CUE_RE.search(clean_desc):
        return True
    if vacancies_count is None and VACANCY_CUE_RE.search(clean_desc):
        return True
    if deadline_at is None and DEADLINE_CUE_RE.search(clean_desc):
        return True
    return False


def parse_record_deterministic(record: CollectedRecord) -> ParsedJob:
    """Code-first extraction. Marks needs_ai=True ONLY when unstructured text contains cues code could not extract."""
    registry = get_country_registry()
    country_cfg = registry.get(record.country_code)

    clean_desc, dropped = sanitize_untrusted_text(record.raw_description)
    dropped += int(record.extra.get("stripped_injection_lines") or 0)
    combined = f"{record.title}\n{record.location_text or ''}\n{clean_desc}"
    locations = [record.location_text.strip()] if record.location_text and record.location_text.strip() else []

    region_code = (
        country_cfg.match_region(record.location_text)
        or country_cfg.match_region(f"{record.title} {clean_desc[:500]}")
        or record.extra.get("source_region_code")
    )
    if not region_code and record.category in NATIONAL_GOVT_CATEGORIES:
        region_code = country_cfg.default_national_region()

    is_govt = country_cfg.is_govt_category(record.category)
    if is_govt:
        govt = extract_govt_fields(combined, country_cfg)
        advt_no = record.advertisement_no or govt.advertisement_no
        vacancies = record.vacancies_count if record.vacancies_count is not None else govt.vacancies_count
        salary = record.salary_text or govt.salary_text
        eligibility = record.eligibility_text.strip() if record.eligibility_text else govt.eligibility_text
        published = record.published_at or govt.published_at
        deadline = record.deadline_at or govt.deadline_at
    else:
        advt_no = record.advertisement_no or extract_advertisement_no(combined)
        vacancies = record.vacancies_count if record.vacancies_count is not None else extract_vacancies(clean_desc)
        salary = record.salary_text or extract_pay_scale(clean_desc, country_cfg.currency)
        eligibility = record.eligibility_text.strip() if record.eligibility_text else extract_eligibility_and_age(clean_desc)
        pub_parsed, dl_parsed = extract_dates_from_text(clean_desc, country_cfg)
        published = record.published_at or pub_parsed
        deadline = record.deadline_at or dl_parsed

    notif_url = record.notification_url
    if not notif_url and is_govt:
        m = PDF_LINK_RE.search(record.raw_description)
        if m:
            notif_url = m.group(0)

    organization = record.organization.strip() if record.organization else None
    work_mode = record.work_mode or _detect_work_mode(combined)
    emp_type = record.employment_type or _detect_employment_type(combined)
    summary = _truncate_summary(clean_desc, 280)

    resolved_category = record.category
    skills: list[str] = []
    experience_text: str | None = None
    if not is_govt:
        priv = extract_private_fields(
            source_category=record.category,
            title=record.title.strip(),
            organization=organization,
            clean_description=clean_desc,
            work_mode=work_mode,
            country_cfg=country_cfg,
        )
        resolved_category = priv.refined_category
        organization = priv.normalized_organization or organization
        skills = priv.skills
        experience_text = priv.experience_text

    needs_ai = _should_invoke_ai(
        clean_desc,
        organization=organization,
        eligibility_text=eligibility,
        salary_text=salary,
        vacancies_count=vacancies,
        deadline_at=deadline,
    )

    return ParsedJob(
        country_code=country_cfg.code,
        category=resolved_category,
        region_code=region_code,
        title=record.title.strip(),
        organization=organization,
        department=record.department.strip() if record.department else None,
        advertisement_no=advt_no,
        locations=locations,
        work_mode=work_mode,
        employment_type=emp_type,
        experience_text=experience_text,
        skills=skills,
        vacancies_count=vacancies,
        salary_text=salary,
        eligibility_text=eligibility,
        summary=summary,
        apply_url=record.apply_url.strip(),
        notification_url=notif_url,
        source_url=record.source_url.strip(),
        published_at=published,
        deadline_at=deadline,
        cleaned_description=clean_desc,
        needs_ai=needs_ai,
        stripped_injection_lines=dropped,
        scanned_pdf_manual_review=bool(record.extra.get("scanned_pdf_manual_review")),
    )
