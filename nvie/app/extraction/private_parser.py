from __future__ import annotations

import re
from typing import TYPE_CHECKING

from pydantic import BaseModel, Field

if TYPE_CHECKING:
    from app.core.countries import CountryConfig

KNOWN_EMPLOYERS: dict[str, str] = {
    "tcs": "TCS",
    "tata consultancy services": "TCS",
    "infosys": "Infosys",
    "wipro": "Wipro",
    "hcl": "HCLTech",
    "hcltech": "HCLTech",
    "hcl technologies": "HCLTech",
    "tech mahindra": "Tech Mahindra",
    "cognizant": "Cognizant",
    "accenture": "Accenture",
    "capgemini": "Capgemini",
    "genpact": "Genpact",
    "concentrix": "Concentrix",
    "teleperformance": "Teleperformance",
    "sutherland": "Sutherland",
    "icici bank": "ICICI Bank",
    "hdfc bank": "HDFC Bank",
    "axis bank": "Axis Bank",
    "kotak mahindra bank": "Kotak Mahindra Bank",
    "gitlab": "GitLab",
    "stripe": "Stripe",
    "amazon": "Amazon",
    "microsoft": "Microsoft",
    "google": "Google",
}

_LEGAL_SUFFIX_RE = re.compile(
    r"\s*,?\s*\b(?:pvt\.?\s*ltd\.?|private\s+limited|limited|ltd\.?|inc\.?|incorporated|llc|llp|corp\.?|corporation|technologies\s+pvt\.?\s*ltd\.?)\s*$",
    re.IGNORECASE,
)

# Ordered canonical display labels paired with safe boundary patterns (supports C++, C#, .NET, Node.js, CI/CD).
_SKILL_TERMS: list[tuple[str, str]] = [
    ("C++", r"c\+\+"),
    ("C#", r"c#"),
    (".NET", r"\.net"),
    ("Node.js", r"node\.js|nodejs"),
    ("Next.js", r"next\.js|nextjs"),
    ("TypeScript", r"typescript"),
    ("JavaScript", r"javascript"),
    ("Python", r"python"),
    ("Java", r"java"),
    ("Go", r"golang"),
    ("Rust", r"rust"),
    ("React", r"react(?:\.js)?"),
    ("Angular", r"angular"),
    ("Vue.js", r"vue(?:\.js)?"),
    ("SQL", r"sql"),
    ("PostgreSQL", r"postgres(?:ql)?"),
    ("MySQL", r"mysql"),
    ("MongoDB", r"mongodb"),
    ("Redis", r"redis"),
    ("FastAPI", r"fastapi"),
    ("Django", r"django"),
    ("Spring Boot", r"spring\s+boot"),
    ("Docker", r"docker"),
    ("Kubernetes", r"kubernetes|k8s"),
    ("Terraform", r"terraform"),
    ("CI/CD", r"ci/cd"),
    ("DevOps", r"devops"),
    ("AWS", r"aws|amazon\s+web\s+services"),
    ("GCP", r"gcp|google\s+cloud"),
    ("Azure", r"azure"),
    ("Power BI", r"power\s+bi"),
    ("Tableau", r"tableau"),
    ("Excel", r"(?:ms\s+|microsoft\s+)?excel"),
    ("SAP", r"sap"),
    ("Salesforce", r"salesforce"),
    ("Machine Learning", r"machine\s+learning"),
    ("Voice Process", r"voice\s+process"),
    ("Non-Voice", r"non[\s\-]?voice"),
    ("Chat Support", r"chat\s+support"),
    ("Technical Support", r"tech(?:nical)?\s+support"),
    ("Customer Support", r"customer\s+(?:support|service|care)"),
    ("BPO", r"bpo|bps"),
    ("KYC", r"kyc"),
    ("AML", r"aml"),
    ("BFSI", r"bfsi"),
    ("Tally", r"tally"),
]

_COMPILED_SKILLS: list[tuple[str, re.Pattern[str]]] = [
    (label, re.compile(rf"(?<![A-Za-z0-9_+#])(?:{pat})(?![A-Za-z0-9_+#])", re.IGNORECASE))
    for label, pat in _SKILL_TERMS
]

EXP_RANGE_RE = re.compile(
    r"\b(\d{1,2})\s*(?:-|to|–)\s*(\d{1,2})\s*(?:years?|yrs?)(?:\s+of\s+experience)?\b",
    re.IGNORECASE,
)
EXP_PLUS_RE = re.compile(
    r"\b(\d{1,2})\s*\+\s*(?:years?|yrs?)(?:\s+of\s+experience)?\b",
    re.IGNORECASE,
)
EXP_MIN_RE = re.compile(
    r"\b(?:min(?:imum)?\.?\s*)?(\d{1,2})\s*(?:years?|yrs?)\s+(?:of\s+)?experience\b",
    re.IGNORECASE,
)
FRESHER_RE = re.compile(r"\b(?:freshers?|entry[\s\-]?level|0\s*[\-–to]+\s*1\s*(?:year|yr))\b", re.IGNORECASE)

BPO_CUE_RE = re.compile(r"\b(?:bpo|bps|voice\s+process|non[\s\-]?voice|chat\s+support|customer\s+support|call\s+center|technical\s+support|process\s+associate)\b", re.IGNORECASE)
BANKING_CUE_RE = re.compile(r"\b(?:relationship\s+manager|branch\s+banking|retail\s+banking|loan\s+officer|credit\s+analyst|kyc|aml|bfsi)\b", re.IGNORECASE)
IT_CUE_RE = re.compile(r"\b(?:software\s+engineer|developer|devops|sre|backend|frontend|full[\s\-]?stack|data\s+engineer|cloud\s+engineer|qa\s+engineer|automation\s+engineer|machine\s+learning)\b", re.IGNORECASE)


class PrivateFields(BaseModel):
    normalized_organization: str | None = None
    skills: list[str] = Field(default_factory=list)
    experience_text: str | None = None
    refined_category: str
    is_fresher_friendly: bool = False


def normalize_employer_name(name: str | None) -> str | None:
    if not name:
        return None
    cleaned = re.sub(r"\s+", " ", name).strip()
    if not cleaned:
        return None
    stripped = _LEGAL_SUFFIX_RE.sub("", cleaned).strip(" ,.-")
    key = stripped.lower()
    if key in KNOWN_EMPLOYERS:
        return KNOWN_EMPLOYERS[key]
    return cleaned


def extract_skills(text: str, *, max_skills: int = 20) -> list[str]:
    if not text:
        return []
    found: list[str] = []
    seen: set[str] = set()
    for label, pattern in _COMPILED_SKILLS:
        if pattern.search(text):
            low = label.lower()
            if low not in seen:
                seen.add(low)
                found.append(label)
            if len(found) >= max_skills:
                break
    return found


def extract_experience(text: str) -> tuple[str | None, bool]:
    if not text:
        return None, False
    is_fresher = bool(FRESHER_RE.search(text))
    m = EXP_RANGE_RE.search(text)
    if m:
        lo, hi = int(m.group(1)), int(m.group(2))
        if 0 <= lo <= hi <= 40:
            return f"{lo}-{hi} years", (is_fresher or lo == 0)
    m = EXP_PLUS_RE.search(text)
    if m:
        yrs = int(m.group(1))
        if 0 <= yrs <= 40:
            return f"{yrs}+ years", (is_fresher or yrs == 0)
    m = EXP_MIN_RE.search(text)
    if m:
        yrs = int(m.group(1))
        if 0 <= yrs <= 40:
            return f"{yrs}+ years", (is_fresher or yrs == 0)
    if is_fresher:
        return "Fresher / Entry-level", True
    return None, False


def refine_private_category(
    source_category: str,
    title: str,
    text: str,
    work_mode: str | None,
    country_cfg: CountryConfig,
) -> str:
    """Refine category strictly within the country's YAML-defined categories (zero hardcoded country rules)."""
    cats = set(country_cfg.categories)
    combined = f"{title}\n{text}"

    # Keep explicit specialized source categories intact unless clearly generic private.
    if work_mode == "remote" and source_category in {"us_private", "private"} and "us_remote" in cats:
        return "us_remote"
    if source_category in {"it_private", "bpo_bps", "banking", "non_it_private", "us_remote"}:
        return source_category

    if BPO_CUE_RE.search(combined) and "bpo_bps" in cats:
        return "bpo_bps"
    if BANKING_CUE_RE.search(combined) and "banking" in cats:
        return "banking"
    if IT_CUE_RE.search(combined) and "it_private" in cats:
        return "it_private"
    return source_category


def extract_private_fields(
    *,
    source_category: str,
    title: str,
    organization: str | None,
    clean_description: str,
    work_mode: str | None,
    country_cfg: CountryConfig,
) -> PrivateFields:
    combined = f"{title}\n{clean_description}"
    skills = extract_skills(combined)
    exp_text, is_fresher = extract_experience(combined)
    refined = refine_private_category(source_category, title, clean_description, work_mode, country_cfg)
    return PrivateFields(
        normalized_organization=normalize_employer_name(organization),
        skills=skills,
        experience_text=exp_text,
        refined_category=refined,
        is_fresher_friendly=is_fresher,
    )
