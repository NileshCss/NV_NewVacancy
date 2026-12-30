from __future__ import annotations

from datetime import datetime, timezone

from app.extraction.code_parser import ParsedJob
from app.lifecycle.expiry import filter_active_before_pagination, reopen_job_with_history
from app.verification.scam_screener import screen_job_for_scams
from app.verification.verifier import detect_duplicate_relation, verify_parsed_job


def _job(**kw) -> ParsedJob:
    base = dict(
        country_code="IN",
        category="central_govt",
        region_code="IN-CENTRAL",
        title="Assistant Section Officer",
        organization="UPSC",
        advertisement_no="05/2026",
        apply_url="https://upsc.gov.in/apply/05-2026",
        notification_url="https://upsc.gov.in/notices/05-2026.pdf",
        source_url="https://upsc.gov.in/notices/05-2026",
        published_at=datetime(2026, 12, 20, tzinfo=timezone.utc),
        deadline_at=datetime(2027, 2, 20, 18, 0, tzinfo=timezone.utc),
        cleaned_description="Official recruitment notice for Bachelor graduates.",
        eligibility_text="Bachelor's Degree",
        vacancies_count=240,
        salary_text=None,  # Missing salary must stay None
    )
    base.update(kw)
    return ParsedJob(**base)


def test_duplicate_distinct_fuzzy_and_corrigendum_relations() -> None:
    cand = _job()
    exact = detect_duplicate_relation(cand, [{"id": "1", "source_url": cand.source_url, "title": cand.title, "organization": "UPSC", "advertisement_no": "05/2026", "region_code": "IN-CENTRAL", "deadline_at": cand.deadline_at.isoformat()}])
    assert exact.relation == "exact_duplicate"

    ext = detect_duplicate_relation(_job(deadline_at=datetime(2027, 3, 15, 18, 0, tzinfo=timezone.utc)), [{"id": "1", "source_url": cand.source_url, "title": cand.title, "organization": "UPSC", "advertisement_no": "05/2026", "region_code": "IN-CENTRAL", "deadline_at": cand.deadline_at.isoformat()}])
    assert ext.relation == "corrigendum_or_extension"

    distinct = detect_duplicate_relation(_job(advertisement_no="06/2026", source_url="https://upsc.gov.in/notices/06-2026"), [{"id": "1", "source_url": cand.source_url, "title": cand.title, "organization": "UPSC", "advertisement_no": "05/2026", "region_code": "IN-CENTRAL"}])
    assert distinct.relation == "distinct_role"

    fuzzy = detect_duplicate_relation(_job(advertisement_no=None, source_url="https://upsc.gov.in/alt/aso", title="Assistant Section Officers"), [{"id": "2", "source_url": "https://upsc.gov.in/notices/aso", "title": "Assistant Section Officer", "organization": "UPSC", "advertisement_no": None, "region_code": "IN-CENTRAL"}])
    assert fuzzy.relation == "fuzzy_review_candidate"
    assert fuzzy.similarity >= 0.84


def test_scam_screening_conflicting_dates_scanned_missing_salary_and_injection() -> None:
    now = datetime(2026, 12, 29, tzinfo=timezone.utc)
    # Clean official job preserves salary_text=None and separates reliability vs completeness
    clean = _job()
    v_clean = verify_parsed_job(clean, now=now)
    assert v_clean.recommended_status == "active"
    assert v_clean.source_reliability_score > v_clean.record_completeness_score or v_clean.source_reliability_score >= 0.9
    assert "salary_text" not in v_clean.evidence_map
    assert v_clean.evidence_map["vacancies_count"] == "240"

    # Suspicious domain + payment request
    scam_res = screen_job_for_scams(
        title="Direct Govt Joining",
        text="Pay Rs. 2500 for offer letter. Contact WhatsApp only. 100% job guarantee.",
        apply_url="https://upsc-jobs.xyz/apply",
        is_official=False,
    )
    assert scam_res.risk_level == "high"
    assert "scam_payment_request" in scam_res.flags
    assert "scam_lookalike_govt_domain" in scam_res.flags
    v_scam = verify_parsed_job(_job(apply_url="https://bit.ly/fake", cleaned_description="Security deposit required"), now=now)
    assert v_scam.recommended_status == "draft"
    assert "scam_url_shortener" in v_scam.flags

    # Conflicting deadlines -> draft
    v_conflict = verify_parsed_job(clean, now=now, conflicting_deadlines=True)
    assert v_conflict.recommended_status == "draft"
    assert "conflicting_deadlines" in v_conflict.flags

    # Scanned notice -> draft
    v_scan = verify_parsed_job(_job(scanned_pdf_manual_review=True), now=now)
    assert v_scan.recommended_status == "draft"
    assert "scanned_pdf_manual_review" in v_scan.flags

    # Prompt injection -> draft
    v_inj = verify_parsed_job(_job(stripped_injection_lines=1), now=now)
    assert v_inj.recommended_status == "draft"
    assert "prompt_injection_lines_stripped" in v_inj.flags


def test_expiry_filters_before_pagination_and_reopen_preserves_history() -> None:
    now = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
    jobs = [
        {"id": "expired-1", "status": "active", "deadline_at": "2026-12-28T23:59:59+05:30"},
        {"id": "open-1", "status": "active", "deadline_at": "2027-01-10T23:59:59+05:30"},
        {"id": "open-2", "status": "active", "deadline_at": "2027-01-12T23:59:59+05:30"},
        {"id": "draft-1", "status": "draft", "deadline_at": "2027-01-12T23:59:59+05:30"},
    ]
    page, total = filter_active_before_pagination(jobs, "IN", now=now, offset=0, limit=1)
    assert total == 2
    assert [j["id"] for j in page] == ["open-1"]

    history: list[dict] = []
    expired_job = {"id": "expired-1", "status": "expired", "deadline_at": "2026-12-28T23:59:59+05:30"}
    new_dl = datetime(2027, 2, 1, 23, 59, tzinfo=timezone.utc)
    reopen_job_with_history(expired_job, history, new_deadline=new_dl, reason="corrigendum_extension", actor="admin:test", now=now)
    assert expired_job["status"] == "active"
    assert len(history) == 1
    assert history[0]["from_status"] == "expired"
    assert history[0]["to_status"] == "active"
