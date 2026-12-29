from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import TYPE_CHECKING

from pydantic import BaseModel

if TYPE_CHECKING:
    from app.core.countries import CountryConfig

MONTHS: dict[str, int] = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

_MONTH_ALT = "|".join(sorted(MONTHS.keys(), key=len, reverse=True))

ISO_DATE_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
NUMERIC_DATE_RE = re.compile(r"\b(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\b")
DMY_TEXT_DATE_RE = re.compile(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?[\s,\-]+({_MONTH_ALT})\.?[\s,\-]+(\d{{4}})\b", re.IGNORECASE)
MDY_TEXT_DATE_RE = re.compile(rf"\b({_MONTH_ALT})\.?[\s]+(\d{{1,2}})(?:st|nd|rd|th)?,?[\s]+(\d{{4}})\b", re.IGNORECASE)

_DATE_TOKEN = (
    rf"(?:\d{{4}}-\d{{2}}-\d{{2}}"
    rf"|\d{{1,2}}[/.\-]\d{{1,2}}[/.\-]\d{{4}}"
    rf"|\d{{1,2}}(?:st|nd|rd|th)?[\s,\-]+(?:{_MONTH_ALT})\.?[\s,\-]+\d{{4}}"
    rf"|(?:{_MONTH_ALT})\.?[\s]+\d{{1,2}}(?:st|nd|rd|th)?,?[\s]+\d{{4}})"
)

DEADLINE_LABELED_RE = re.compile(
    rf"(?:last\s+date(?:\s+(?:for|of)\s+(?:online\s+|receipt\s+of\s+)?(?:application|submission|applying))?|"
    rf"closing\s+date(?:\s+(?:for|of)\s+(?:online\s+)?application)?|"
    rf"apply\s+(?:by|before)|submission\s+deadline|deadline|closes\s+on|closes)"
    rf"[:\s\-]+({_DATE_TOKEN})",
    re.IGNORECASE,
)

PUBLISHED_LABELED_RE = re.compile(
    rf"(?:opening\s+date(?:\s+(?:for|of)\s+(?:online\s+)?application)?|"
    rf"date\s+of\s+(?:publication|notification|advertisement)|"
    rf"notification\s+date|published\s+on|start\s+date|commencing\s+from)"
    rf"[:\s\-]+({_DATE_TOKEN})",
    re.IGNORECASE,
)

ADVT_NO_RE = re.compile(
    r"\b(?:advt\.?\s*(?:no\.?|number)|advertisement\s*(?:no\.?|number)|"
    r"notification\s*(?:no\.?|number)|cen\s*(?:no\.?|number)|"
    r"exam\s+notice\s*(?:no\.?|number)|vacancy\s+notice\s*(?:no\.?|number)|"
    r"recruitment\s*(?:no\.?|number))[:\s\-]*([A-Z0-9][A-Z0-9/\-_.()]{1,40})",
    re.IGNORECASE,
)

VACANCY_SUFFIX_RE = re.compile(r"\b(\d{1,3}(?:,\d{3})+|\d{1,6})\s*(?:\+?\s*)?(?:vacanc(?:y|ies)|posts?|openings?)\b", re.IGNORECASE)
VACANCY_PREFIX_RE = re.compile(
    r"\b(?:total\s+(?:no\.?\s*of\s+)?(?:vacancies|posts)|no\.?\s*of\s+(?:vacancies|posts)|"
    r"number\s+of\s+(?:vacancies|posts)|vacancies)[:\s\-]+(\d{1,3}(?:,\d{3})+|\d{1,6})\b",
    re.IGNORECASE,
)

PAY_IN_LEVEL_RE = re.compile(
    r"(?:pay\s+level[\s\-]*\d{1,2}[a-z]?(?:\s*\((?:₹|INR|Rs\.?)\s*[\d,]+\s*(?:-|to|–)\s*(?:₹|INR|Rs\.?)?\s*[\d,]+\))?"
    r"|\blevel[\s\-]*\d{1,2}[a-z]?\s*\((?:₹|INR|Rs\.?)\s*[\d,]+\s*(?:-|to|–)\s*(?:₹|INR|Rs\.?)?\s*[\d,]+\))",
    re.IGNORECASE,
)
PAY_IN_RANGE_RE = re.compile(
    r"(?:₹|INR|Rs\.?)\s*[\d,.]+(?:\s*(?:LPA|lakhs?|crores?|per month|p\.m\.|per annum|/-))?"
    r"(?:\s*(?:-|to|–)\s*(?:₹|INR|Rs\.?)?\s*[\d,.]+(?:\s*(?:LPA|lakhs?|crores?|per month|p\.m\.|per annum|/-))?)?",
    re.IGNORECASE,
)
PAY_US_RE = re.compile(
    r"(?:GS[\s\-]*\d{1,2}(?:\s*/\s*\d{1,2})?(?:\s*\([^)]{1,45}\))?|"
    r"(?:\$|USD\s*)\s*[\d,]+(?:\.\d+)?(?:\s*(?:k|K|per hour|/hr|per year|/yr))?"
    r"(?:\s*(?:-|to|–)\s*(?:\$|USD\s*)?\s*[\d,]+(?:\.\d+)?(?:\s*(?:k|K|per hour|/hr|per year|/yr))?)?)",
    re.IGNORECASE,
)

ELIGIBILITY_LINE_RE = re.compile(
    r"^\s*(?:essential\s+qualification|educational\s+qualification|qualification|eligibility|minimum\s+qualification|age\s+limit)[:\s\-]+(.+)$",
    re.IGNORECASE | re.MULTILINE,
)


class GovtFields(BaseModel):
    advertisement_no: str | None = None
    published_at: datetime | None = None
    deadline_at: datetime | None = None
    vacancies_count: int | None = None
    salary_text: str | None = None
    eligibility_text: str | None = None


def _to_utc_datetime(d: date, country_cfg: CountryConfig, *, end_of_day: bool) -> datetime:
    if end_of_day:
        dt = datetime(d.year, d.month, d.day, 23, 59, 59, tzinfo=country_cfg.tz())
    else:
        dt = datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=country_cfg.tz())
    return dt.astimezone(timezone.utc)


def _safe_date(year: int, month: int, day: int) -> date | None:
    if not (1990 <= year <= 2100):
        return None
    try:
        return date(year, month, day)
    except ValueError:
        return None


def parse_calendar_date(raw: str | None, *, prefer_mdy: bool = False) -> date | None:
    if not raw:
        return None
    text = raw.strip()

    m = ISO_DATE_RE.search(text)
    if m:
        return _safe_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))

    m = DMY_TEXT_DATE_RE.search(text)
    if m:
        month = MONTHS.get(m.group(2).lower())
        if month:
            return _safe_date(int(m.group(3)), month, int(m.group(1)))

    m = MDY_TEXT_DATE_RE.search(text)
    if m:
        month = MONTHS.get(m.group(1).lower())
        if month:
            return _safe_date(int(m.group(3)), month, int(m.group(2)))

    m = NUMERIC_DATE_RE.search(text)
    if m:
        a, b, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if a > 12 and b <= 12:
            return _safe_date(year, b, a)
        if b > 12 and a <= 12:
            return _safe_date(year, a, b)
        if prefer_mdy:
            return _safe_date(year, a, b)
        return _safe_date(year, b, a)

    return None


def extract_all_calendar_dates(text: str, *, prefer_mdy: bool = False) -> set[date]:
    found: set[date] = set()
    if not text:
        return found
    for pattern in (ISO_DATE_RE, DMY_TEXT_DATE_RE, MDY_TEXT_DATE_RE, NUMERIC_DATE_RE):
        for match in pattern.finditer(text):
            d = parse_calendar_date(match.group(0), prefer_mdy=prefer_mdy)
            if d is not None:
                found.add(d)
    return found


def parse_flexible_date(text: str | None, country_cfg: CountryConfig, *, end_of_day: bool = True) -> datetime | None:
    prefer_mdy = country_cfg.code.upper() == "US"
    d = parse_calendar_date(text, prefer_mdy=prefer_mdy)
    if d is None:
        return None
    return _to_utc_datetime(d, country_cfg, end_of_day=end_of_day)


def extract_dates_from_text(text: str, country_cfg: CountryConfig) -> tuple[datetime | None, datetime | None]:
    if not text:
        return None, None
    prefer_mdy = country_cfg.code.upper() == "US"
    published_at: datetime | None = None
    deadline_at: datetime | None = None

    m_pub = PUBLISHED_LABELED_RE.search(text)
    if m_pub:
        d = parse_calendar_date(m_pub.group(1), prefer_mdy=prefer_mdy)
        if d is not None:
            published_at = _to_utc_datetime(d, country_cfg, end_of_day=False)

    m_dl = DEADLINE_LABELED_RE.search(text)
    if m_dl:
        d = parse_calendar_date(m_dl.group(1), prefer_mdy=prefer_mdy)
        if d is not None:
            deadline_at = _to_utc_datetime(d, country_cfg, end_of_day=True)

    return published_at, deadline_at


def extract_advertisement_no(text: str) -> str | None:
    if not text:
        return None
    m = ADVT_NO_RE.search(text)
    if not m:
        return None
    val = m.group(1).strip().rstrip(".,;:")
    return val[:120] if val else None


def extract_vacancies(text: str) -> int | None:
    if not text:
        return None
    for pattern in (VACANCY_PREFIX_RE, VACANCY_SUFFIX_RE):
        for match in pattern.finditer(text):
            raw_num = match.group(1).replace(",", "")
            try:
                val = int(raw_num)
            except ValueError:
                continue
            if not (1 <= val <= 500_000):
                continue
            # Avoid confusing recruitment year (e.g., "2027 notification posts") if no clear count cue.
            if 1990 <= val <= 2099:
                before = text[max(0, match.start() - 12) : match.start()].lower()
                if any(tok in before for tok in ("advt", "year", "/", "dated", "no.")):
                    continue
            return val
    return None


def extract_pay_scale(text: str, currency: str) -> str | None:
    if not text:
        return None
    if currency.upper() == "INR":
        m = PAY_IN_LEVEL_RE.search(text)
        if m:
            return re.sub(r"\s+", " ", m.group(0)).strip()[:200]
        m = PAY_IN_RANGE_RE.search(text)
        if m:
            return re.sub(r"\s+", " ", m.group(0)).strip()[:200]
        return None
    m = PAY_US_RE.search(text)
    if m:
        return re.sub(r"\s+", " ", m.group(0)).strip()[:200]
    return None


def extract_eligibility_and_age(text: str) -> str | None:
    if not text:
        return None
    snippets: list[str] = []
    seen: set[str] = set()
    for line in text.splitlines():
        m = ELIGIBILITY_LINE_RE.match(line)
        if not m:
            continue
        compact = re.sub(r"\s+", " ", line).strip()
        key = compact.lower()
        if compact and key not in seen:
            seen.add(key)
            snippets.append(compact)
        if len(snippets) >= 3:
            break
    if not snippets:
        return None
    return " | ".join(snippets)[:800]


def extract_govt_fields(text: str, country_cfg: CountryConfig) -> GovtFields:
    pub_dt, dl_dt = extract_dates_from_text(text, country_cfg)
    return GovtFields(
        advertisement_no=extract_advertisement_no(text),
        published_at=pub_dt,
        deadline_at=dl_dt,
        vacancies_count=extract_vacancies(text),
        salary_text=extract_pay_scale(text, country_cfg.currency),
        eligibility_text=extract_eligibility_and_age(text),
    )
