"""Representative acceptance tests for all 18 NVIE content categories (F01-F18)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.extraction.categories import (
    CATEGORY_CATALOG,
    aggregate_f17_skills_demand,
    cluster_f11_it_news,
    extract_f01_central_govt,
    extract_f03_private_job,
    extract_f04_bpo_bps,
    extract_f05_hiring_status,
    extract_f06_walkin,
    extract_f07_startup_hiring,
    extract_f08_internship,
    extract_f09_exam_update,
    extract_f10_freeze_layoff,
    extract_f12_ai_launch,
    extract_f13_free_ai_sub,
    extract_f14_course_cert,
    extract_f15_scholarship,
    extract_f16_hackathon,
    extract_f18_funding_expansion,
)
from app.registry.coverage import build_jurisdiction_coverage
from app.registry.excel_registry import import_sources_xlsx

ROOT = Path(__file__).resolve().parents[1]
NOW = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)


def test_catalog_contains_all_18_features() -> None:
    assert set(CATEGORY_CATALOG.keys()) == {f"F{i:02d}" for i in range(1, 19)}


def test_f01_central_govt_requires_official_advt_and_deadline() -> None:
    ok = extract_f01_central_govt("ASO", "Notice", "05/2026", "https://upsc.gov.in/05.pdf", NOW + timedelta(days=20))
    assert ok.recommended_status == "active"
    bad = extract_f01_central_govt("ASO", "Notice", None, None, None)
    assert bad.recommended_status == "draft"
    assert "missing_official_advertisement" in bad.flags


def test_f02_state_and_ut_coverage_reports_28_states_and_8_uts() -> None:
    res = import_sources_xlsx(ROOT / "data" / "NVIE_Sources.xlsx", dry_run=True)
    cov = build_jurisdiction_coverage([r.model_dump() for r in res["records"]], country_code="IN")
    assert cov["states_count"] == 28
    assert cov["uts_count"] == 8
    assert cov["total_healthy"] == 0
    assert cov["next_expansion_batch_target"] == 5


def test_f03_private_it_non_it() -> None:
    r = extract_f03_private_job("Looking for 2-4 years experience in Java.", "Acme", "Pune", sector="IT")
    assert r.metadata["experience"] == "2-4 years"
    assert r.metadata["sector"] == "IT"


def test_f04_bpo_bps_process_shift_mode() -> None:
    r = extract_f04_bpo_bps("Blended voice and chat support, night shift, work from home.")
    assert r.metadata == {"process": "blended", "shift": "night", "work_mode": "remote"}


def test_f05_company_hiring_status_stale_becomes_unknown() -> None:
    fresh = extract_f05_hiring_status("hiring", NOW - timedelta(days=3), "https://co.example/careers", now=NOW)
    assert fresh.metadata["status"] == "hiring"
    stale = extract_f05_hiring_status("hiring", NOW - timedelta(days=45), "https://co.example/careers", now=NOW)
    assert stale.metadata["status"] == "unknown"
    assert stale.metadata["stale"] is True


def test_f06_walkin_venue_batch_and_expiry() -> None:
    r = extract_f06_walkin("Venue: Tech Park Hall B. 2026 batch. https://co.example/register", NOW - timedelta(days=1), now=NOW)
    assert r.metadata["venue"] == "Tech Park Hall B"
    assert r.metadata["batch"] == "2026"
    assert r.recommended_status == "expired"


def test_f07_startup_distinguishes_launch_from_confirmed_opening() -> None:
    launch = extract_f07_startup_hiring("StartupX launches new widget", "Product announcement.")
    assert launch.metadata["record_kind"] == "company_launch"
    assert launch.recommended_status == "draft"
    hiring = extract_f07_startup_hiring("StartupX is hiring backend engineer", "Apply now.")
    assert hiring.metadata["record_kind"] == "confirmed_opening"
    assert hiring.recommended_status == "active"


def test_f08_internship_duration_stipend_ppo() -> None:
    r = extract_f08_internship("Duration: 6 months. Stipend: INR 25,000/month. Eligibility: Final year CS. PPO available.")
    assert r.metadata["duration"] == "6 months"
    assert "25,000" in r.metadata["stipend"]
    assert r.metadata["conversion_to_ft"] is True


def test_f09_exams_admit_cards_results_linked_to_cycle() -> None:
    ok = extract_f09_exam_update("SSC CGL Admit Card released", "Download hall ticket", "SSC-CGL-2026")
    assert ok.metadata["update_type"] == "admit_card"
    assert ok.recommended_status == "active"
    unlinked = extract_f09_exam_update("Result declared", "Check PDF", None)
    assert unlinked.recommended_status == "draft"


def test_f10_freeze_layoff_mandatory_draft() -> None:
    r = extract_f10_freeze_layoff("TechCorp announces layoffs", "Cloud division", NOW, division="Cloud", geography="US")
    assert r.metadata["signal_type"] == "layoff"
    assert r.recommended_status == "draft"


def test_f11_it_news_clustering_preserves_attribution() -> None:
    clusters = cluster_f11_it_news([
        {"title": "CloudCo launches next generation quantum chip", "source": "Feed A", "url": "https://a.example/1"},
        {"title": "CloudCo launches next generation quantum chip today", "source": "Feed B", "url": "https://b.example/2"},
        {"title": "Database benchmark results published", "source": "Feed C", "url": "https://c.example/3"},
    ])
    assert len(clusters) == 2
    assert clusters[0]["source_count"] == 2


def test_f12_ai_launch_stages() -> None:
    assert extract_f12_ai_launch("Model X", "Now generally available").metadata["availability_stage"] == "public_ga"
    assert extract_f12_ai_launch("Model Y", "Research preview waitlist").metadata["availability_stage"] == "preview"
    assert extract_f12_ai_launch("Model Z", "Unveiled at keynote").metadata["availability_stage"] == "announcement"


def test_f13_free_ai_subscription_fields() -> None:
    r = extract_f13_free_ai_sub("Eligibility: Verified students. Region: India and US. Renewal: Reverts to paid monthly.", NOW + timedelta(days=90))
    assert "Verified students" in r.metadata["eligibility"]
    assert "India" in r.metadata["region"]
    assert r.metadata["expires_at"] is not None


def test_f14_free_course_vs_paid_certificate() -> None:
    r = extract_f14_course_cert("Python Basics", "Audit for free. Upgrade for paid certificate.")
    assert r.metadata["free_learning"] is True
    assert r.metadata["paid_certificate"] is True
    assert r.metadata["access_type"] == "paid_certificate"


def test_f15_scholarship_sponsor_eligibility() -> None:
    r = extract_f15_scholarship("Sponsor: Science Foundation. Eligibility: Undergraduate STEM students.", "2027-01-01", "2027-03-01")
    assert r.metadata["sponsor"] == "Science Foundation"
    assert r.metadata["window_end"] == "2027-03-01"


def test_f16_hackathon_team_size_and_dates() -> None:
    r = extract_f16_hackathon("Team size: 2-4 members. Prizes available.", "2027-01-20", "2027-02-10")
    assert r.metadata["team_size"] == "2-4 members"
    assert r.metadata["registration_deadline"] == "2027-01-20"


def test_f17_skills_demand_deduplicates_before_counting() -> None:
    res = aggregate_f17_skills_demand([
        {"id": "j1", "skills": ["Python", "SQL", "Python"]},
        {"id": "j1", "skills": ["Python", "SQL"]},  # duplicate job ID ignored
        {"id": "j2", "skills": ["Python", "Go"]},
    ], window_days=30)
    assert res["sample_size"] == 2
    assert res["top_skills"][0] == {"skill": "Python", "job_count": 2}


def test_f18_funding_expansion_never_infers_open_jobs() -> None:
    r = extract_f18_funding_expansion("FinCo raises $50M Series B", "Expanding platform.", NOW, "https://news.example/finco")
    assert r.metadata["amount"] == "$50M"
    assert r.metadata["open_jobs_inferred"] is False
    assert r.recommended_status == "active"
