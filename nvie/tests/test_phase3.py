from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from app.collectors.registry import get_collector
from app.core.countries import get_country_registry
from app.extraction.code_parser import parse_record_deterministic
from app.extraction.private_parser import extract_experience, extract_skills, normalize_employer_name
from app.registry.csv_importer import parse_sources_csv
from app.verification.verifier import verify_parsed_job

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures"


def test_employer_normalization_and_punctuation_safe_skills() -> None:
    assert normalize_employer_name("Tata Consultancy Services Pvt. Ltd.") == "TCS"
    assert normalize_employer_name("HCL Technologies Limited") == "HCLTech"
    assert normalize_employer_name("Stripe, Inc.") == "Stripe"

    skills = extract_skills("Strong C++, C#, .NET, Node.js, JavaScript, SQL, Docker, AWS, CI/CD, and KYC experience.")
    assert {"C++", "C#", ".NET", "Node.js", "JavaScript", "SQL", "Docker", "AWS", "CI/CD", "KYC"}.issubset(set(skills))
    assert "Java" not in skills  # Must NOT match inside JavaScript

    exp, fresher = extract_experience("0-2 years of experience; freshers can also apply")
    assert exp == "0-2 years"
    assert fresher is True
    exp2, fresher2 = extract_experience("5+ years in distributed systems")
    assert exp2 == "5+ years"
    assert fresher2 is False


def test_private_it_india_greenhouse_extraction_and_injection_flag() -> None:
    recs = get_collector("greenhouse").parse(
        (FIXTURES / "private_it_greenhouse.json").read_text(encoding="utf-8"),
        {"country_code": "IN", "category": "it_private", "name": "Example India Pvt. Ltd."},
    )
    assert len(recs) == 1
    parsed = parse_record_deterministic(recs[0])
    assert parsed.region_code == "IN-KA"
    assert parsed.work_mode == "hybrid"
    assert parsed.experience_text == "2-4 years"
    assert {"C++", "Python", "PostgreSQL", "Docker", "AWS"}.issubset(set(parsed.skills))
    assert parsed.stripped_injection_lines == 1
    assert "99 lpa" not in parsed.cleaned_description.lower()

    ver = verify_parsed_job(parsed, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "prompt_injection_lines_stripped" in ver.flags
    assert ver.recommended_status == "draft"


def test_private_bpo_india_rss_and_us_remote_lever() -> None:
    bpo_recs = get_collector("rss").parse(
        (FIXTURES / "private_bpo_rss.xml").read_text(encoding="utf-8"),
        {"country_code": "IN", "category": "bpo_bps", "name": "Example BPO"},
    )
    parsed_bpo = parse_record_deterministic(bpo_recs[0])
    assert parsed_bpo.category == "bpo_bps"
    assert parsed_bpo.region_code == "IN-TS"
    assert {"Voice Process", "Chat Support", "Customer Support"}.issubset(set(parsed_bpo.skills))
    assert parsed_bpo.experience_text == "0-1 years"
    assert parsed_bpo.salary_text is None  # Never invents missing salary

    us_recs = get_collector("lever").parse(
        (FIXTURES / "private_us_remote_lever.json").read_text(encoding="utf-8"),
        {"country_code": "US", "category": "us_private", "name": "Example US Inc."},
    )
    parsed_us = parse_record_deterministic(us_recs[0])
    assert parsed_us.category == "us_remote"
    assert parsed_us.region_code == "US-REMOTE"
    assert parsed_us.organization == "Example US Inc."
    assert {"TypeScript", "Go", "Kubernetes", "PostgreSQL", "AWS"}.issubset(set(parsed_us.skills))
    assert parsed_us.experience_text == "5+ years"
    assert parsed_us.salary_text is not None and "145,000" in parsed_us.salary_text


def test_us_sources_csv_imports_with_zero_core_code_changes() -> None:
    usa = get_country_registry().get("US")
    assert usa.default_sources_csv == "data/us-sources.csv"
    rows = parse_sources_csv(ROOT / "data" / "us-sources.csv", default_country="US")
    assert len(rows) == 12
    assert all(r.country_code == "US" for r in rows)
    assert all(r.enabled is False for r in rows)
    assert all(r.terms_review == "pending" for r in rows)
    assert any(r.adapter_type == "usajobs" for r in rows)
    assert any(r.adapter_type == "greenhouse" for r in rows)
