"""Deterministic category extractors, metadata schemas, and freshness rules for F01-F18."""

from __future__ import annotations

import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from pydantic import BaseModel, Field

CATEGORY_CATALOG: dict[str, dict[str, Any]] = {
    "F01": {"slug": "central_govt", "label": "Central government vacancies", "freshness_hours": 24, "requires_official_url": True},
    "F02": {"slug": "state_ut_govt", "label": "State and UT vacancies", "freshness_hours": 24, "requires_official_url": True},
    "F03": {"slug": "private_it_non_it", "label": "Private IT and non-IT jobs", "freshness_hours": 48, "requires_official_url": False},
    "F04": {"slug": "bpo_bps", "label": "BPO and BPS hiring", "freshness_hours": 48, "requires_official_url": False},
    "F05": {"slug": "company_hiring_status", "label": "Company hiring status", "freshness_hours": 168, "requires_official_url": False},
    "F06": {"slug": "walkins_offcampus", "label": "Walk-ins and off-campus drives", "freshness_hours": 24, "requires_official_url": False},
    "F07": {"slug": "startup_hiring", "label": "Startup hiring", "freshness_hours": 72, "requires_official_url": False},
    "F08": {"slug": "internships_apprenticeships", "label": "Internships and apprenticeships", "freshness_hours": 72, "requires_official_url": False},
    "F09": {"slug": "exams_admit_results", "label": "Exams, admit cards and results", "freshness_hours": 12, "requires_official_url": True},
    "F10": {"slug": "freezes_layoffs", "label": "Hiring freezes and layoffs", "freshness_hours": 168, "requires_official_url": False},
    "F11": {"slug": "it_news", "label": "IT news", "freshness_hours": 24, "requires_official_url": False},
    "F12": {"slug": "ai_launches", "label": "AI tools and model launches", "freshness_hours": 24, "requires_official_url": False},
    "F13": {"slug": "free_ai_subscriptions", "label": "Free AI subscriptions", "freshness_hours": 48, "requires_official_url": False},
    "F14": {"slug": "free_courses_certs", "label": "Free courses and certifications", "freshness_hours": 72, "requires_official_url": False},
    "F15": {"slug": "scholarships_fellowships", "label": "Scholarships and fellowships", "freshness_hours": 168, "requires_official_url": False},
    "F16": {"slug": "hackathons_contests", "label": "Hackathons and coding contests", "freshness_hours": 48, "requires_official_url": False},
    "F17": {"slug": "skills_tech_demand", "label": "Skills and technology demand", "freshness_hours": 168, "requires_official_url": False},
    "F18": {"slug": "funding_expansion", "label": "Funding and expansion", "freshness_hours": 168, "requires_official_url": False},
}


class CategoryExtraction(BaseModel):
    feature_id: str
    category: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    recommended_status: str = "active"
    flags: list[str] = Field(default_factory=list)


def _match_first(pattern: str, text: str, flags: int = re.IGNORECASE) -> str | None:
    m = re.search(pattern, text or "", flags)
    return m.group(1).strip() if m else None


def extract_f01_central_govt(title: str, text: str, advt_no: str | None, notification_url: str | None, deadline_at: datetime | None) -> CategoryExtraction:
    flags = []
    if not notification_url:
        flags.append("missing_official_advertisement")
    if deadline_at is None:
        flags.append("missing_deadline")
    return CategoryExtraction(
        feature_id="F01", category="central_govt",
        metadata={"advt_no": advt_no, "notification_url": notification_url, "deadline_at": deadline_at.isoformat() if deadline_at else None},
        recommended_status="draft" if flags else "active", flags=flags,
    )


def extract_f03_private_job(text: str, employer: str | None, location: str | None, sector: str = "IT") -> CategoryExtraction:
    exp = _match_first(r"(\d+\s*(?:[-–to]+\s*\d+)?\+?\s*years?)", text)
    return CategoryExtraction(
        feature_id="F03", category="private_it_non_it",
        metadata={"sector": sector, "employer": employer, "location": location, "experience": exp},
    )


def extract_f04_bpo_bps(text: str) -> CategoryExtraction:
    low = (text or "").lower()
    process = "blended" if ("voice" in low and "chat" in low) else ("voice" if "voice" in low else ("chat" if "chat" in low or "non-voice" in low else None))
    shift = "night" if "night shift" in low or "us shift" in low else ("rotational" if "rotational" in low else ("day" if "day shift" in low else None))
    mode = "remote" if ("remote" in low or "wfh" in low or "work from home" in low) else ("hybrid" if "hybrid" in low else ("onsite" if "office" in low else None))
    return CategoryExtraction(feature_id="F04", category="bpo_bps", metadata={"process": process, "shift": shift, "work_mode": mode})


def extract_f05_hiring_status(status: str, evidence_date: datetime | None, evidence_url: str | None, *, now: datetime | None = None, ttl_days: int = 30) -> CategoryExtraction:
    cur = now or datetime.now(timezone.utc)
    if evidence_date is None or evidence_url is None or (cur - evidence_date) > timedelta(days=ttl_days):
        return CategoryExtraction(
            feature_id="F05", category="company_hiring_status",
            metadata={"status": "unknown", "evidence_date": evidence_date.isoformat() if evidence_date else None, "evidence_url": evidence_url, "stale": True},
            flags=["stale_or_missing_evidence"],
        )
    return CategoryExtraction(
        feature_id="F05", category="company_hiring_status",
        metadata={"status": status, "evidence_date": evidence_date.isoformat(), "evidence_url": evidence_url, "stale": False},
    )


def extract_f06_walkin(text: str, event_date: datetime | None, *, now: datetime | None = None) -> CategoryExtraction:
    cur = now or datetime.now(timezone.utc)
    venue = _match_first(r"venue[:\s\-]+([^\n.;]+)", text)
    batch = _match_first(r"\b(202[0-9](?:\s*[/,-]\s*202[0-9])?)\s*(?:batch|passout)", text)
    reg_url = _match_first(r"(https://[^\s\"'<>]+register[^\s\"'<>]*)", text)
    expired = bool(event_date and event_date < cur)
    return CategoryExtraction(
        feature_id="F06", category="walkins_offcampus",
        metadata={"venue": venue, "batch": batch, "registration_url": reg_url, "event_date": event_date.isoformat() if event_date else None},
        recommended_status="expired" if expired else "active",
        flags=["event_expired"] if expired else [],
    )


def extract_f07_startup_hiring(title: str, text: str) -> CategoryExtraction:
    low = f"{title} {text}".lower()
    is_opening = bool(re.search(r"\b(?:hiring|apply now|open role|engineer|analyst|intern|developer|openings?)\b", low))
    is_launch = bool(re.search(r"\b(?:launches?|unveils?|announces?\s+product|stealth\s+exit)\b", low))
    kind = "confirmed_opening" if is_opening else ("company_launch" if is_launch else "ambiguous")
    return CategoryExtraction(
        feature_id="F07", category="startup_hiring",
        metadata={"record_kind": kind, "open_role_confirmed": is_opening},
        recommended_status="active" if is_opening else "draft",
        flags=[] if is_opening else ["not_a_confirmed_opening"],
    )


def extract_f08_internship(text: str) -> CategoryExtraction:
    duration = _match_first(r"duration[:\s\-]+([^\n.;,]+)", text) or _match_first(r"\b(\d+\s*(?:months?|weeks?))\b", text)
    stipend = _match_first(r"(?:stipend)[:\s\-]+([^\n.;]+)", text)
    eligibility = _match_first(r"(?:eligibility|open to)[:\s\-]+([^\n.;]+)", text)
    ppo = bool(re.search(r"\b(?:ppo|pre[- ]placement\s+offer|conversion|full[- ]time\s+offer)\b", text, re.IGNORECASE))
    return CategoryExtraction(
        feature_id="F08", category="internships_apprenticeships",
        metadata={"duration": duration, "stipend": stipend, "eligibility": eligibility, "conversion_to_ft": ppo},
    )


def extract_f09_exam_update(title: str, text: str, cycle_id: str | None) -> CategoryExtraction:
    low = f"{title} {text}".lower()
    kind = "admit_card" if "admit card" in low or "hall ticket" in low else ("result" if "result" in low or "merit list" in low else "exam_notice")
    flags = [] if cycle_id else ["missing_recruitment_cycle_id"]
    return CategoryExtraction(
        feature_id="F09", category="exams_admit_results",
        metadata={"update_type": kind, "recruitment_cycle_id": cycle_id},
        recommended_status="draft" if flags else "active", flags=flags,
    )


def extract_f10_freeze_layoff(title: str, text: str, evidence_date: datetime | None, division: str | None = None, geography: str | None = None) -> CategoryExtraction:
    low = f"{title} {text}".lower()
    sig = "layoff" if any(w in low for w in ("layoff", "laid off", "job cuts", "workforce reduction")) else "freeze"
    flags = ["sensitive_signal_manual_review"]
    if evidence_date is None:
        flags.append("missing_evidence_date")
    return CategoryExtraction(
        feature_id="F10", category="freezes_layoffs",
        metadata={"signal_type": sig, "evidence_date": evidence_date.isoformat() if evidence_date else None, "division": division, "geography": geography},
        recommended_status="draft", flags=flags,
    )


def cluster_f11_it_news(articles: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Group repeated stories covering the same headline tokens while preserving attribution."""
    clusters: list[dict[str, Any]] = []
    for art in articles:
        tokens = set(re.findall(r"[a-z0-9]{4,}", (art.get("title") or "").lower())) - {"with", "from", "that", "this", "into", "over", "after"}
        placed = False
        for c in clusters:
            overlap = len(tokens & c["_tokens"]) / max(1, len(tokens | c["_tokens"]))
            if overlap >= 0.5:
                c["sources"].append({"name": art.get("source"), "url": art.get("url")})
                c["_tokens"] |= tokens
                placed = True
                break
        if not placed:
            clusters.append({
                "lead_title": art.get("title"),
                "sources": [{"name": art.get("source"), "url": art.get("url")}],
                "_tokens": set(tokens),
            })
    return [{"lead_title": c["lead_title"], "sources": c["sources"], "source_count": len(c["sources"])} for c in clusters]


def extract_f12_ai_launch(title: str, text: str) -> CategoryExtraction:
    low = f"{title} {text}".lower()
    if any(w in low for w in ("generally available", "public release", "now available to everyone", "open-source release", "public ga")):
        stage = "public_ga"
    elif any(w in low for w in ("preview", "beta", "waitlist", "early access", "research preview")):
        stage = "preview"
    else:
        stage = "announcement"
    return CategoryExtraction(feature_id="F12", category="ai_launches", metadata={"availability_stage": stage})


def extract_f13_free_ai_sub(text: str, expires_at: datetime | None) -> CategoryExtraction:
    eligibility = _match_first(r"(?:eligibility|for)[:\s\-]+([^\n.;]+)", text)
    region = _match_first(r"(?:region|countries?|available in)[:\s\-]+([^\n.;]+)", text)
    renewal = _match_first(r"(?:renewal|auto[- ]?renew)[:\s\-]+([^\n.;]+)", text)
    return CategoryExtraction(
        feature_id="F13", category="free_ai_subscriptions",
        metadata={
            "eligibility": eligibility,
            "region": region,
            "expires_at": expires_at.isoformat() if expires_at else None,
            "renewal_conditions": renewal,
        },
    )


def extract_f14_course_cert(title: str, text: str) -> CategoryExtraction:
    low = f"{title} {text}".lower()
    paid_cert = bool(re.search(r"\b(?:paid certificate|certificate fee|upgrade for certificate|verified certificate \$)\b", low))
    free_learning = bool(re.search(r"\b(?:free course|audit for free|free to learn|free access|free learning)\b", low))
    return CategoryExtraction(
        feature_id="F14", category="free_courses_certs",
        metadata={
            "access_type": "paid_certificate" if paid_cert else "free_learning",
            "free_learning": free_learning or not paid_cert,
            "paid_certificate": paid_cert,
        },
    )


def extract_f15_scholarship(text: str, window_start: str | None = None, window_end: str | None = None) -> CategoryExtraction:
    sponsor = _match_first(r"(?:sponsor|offered by|funded by)[:\s\-]+([^\n.;]+)", text)
    eligibility = _match_first(r"(?:eligibility|open to)[:\s\-]+([^\n.;]+)", text)
    return CategoryExtraction(
        feature_id="F15", category="scholarships_fellowships",
        metadata={"sponsor": sponsor, "eligibility": eligibility, "window_start": window_start, "window_end": window_end},
    )


def extract_f16_hackathon(text: str, reg_deadline: str | None = None, event_date: str | None = None) -> CategoryExtraction:
    team_size = _match_first(r"team\s+size[:\s\-]+([^\n.;]+)", text) or _match_first(r"\b(\d+\s*[-–to]+\s*\d+\s*members?)\b", text)
    return CategoryExtraction(
        feature_id="F16", category="hackathons_contests",
        metadata={"team_size": team_size, "registration_deadline": reg_deadline, "event_date": event_date},
    )


def aggregate_f17_skills_demand(jobs: list[dict[str, Any]], *, window_days: int = 30) -> dict[str, Any]:
    """Deduplicate jobs by canonical ID/URL before aggregating skill counts."""
    seen_ids: set[str] = set()
    counts: Counter[str] = Counter()
    for job in jobs:
        jid = str(job.get("id") or job.get("url") or "")
        if not jid or jid in seen_ids:
            continue
        seen_ids.add(jid)
        for skill in set(s.strip() for s in (job.get("skills") or []) if s and s.strip()):
            counts[skill] += 1
    return {
        "window_days": window_days,
        "sample_size": len(seen_ids),
        "top_skills": [{"skill": s, "job_count": c} for s, c in counts.most_common(25)],
    }


def extract_f18_funding_expansion(title: str, text: str, evidence_date: datetime | None, evidence_url: str | None) -> CategoryExtraction:
    amount = _match_first(r"((?:\$|USD\s*|Rs\.?\s*|INR\s*)\d[\d.,]*\s*(?:M|B|million|billion|crore|Cr))", f"{title} {text}")
    flags = [] if (evidence_date and evidence_url) else ["missing_dated_evidence"]
    return CategoryExtraction(
        feature_id="F18", category="funding_expansion",
        metadata={
            "amount": amount,
            "evidence_date": evidence_date.isoformat() if evidence_date else None,
            "evidence_url": evidence_url,
            "open_jobs_inferred": False,  # NEVER infer open jobs from funding news
        },
        recommended_status="draft" if flags else "active", flags=flags,
    )
