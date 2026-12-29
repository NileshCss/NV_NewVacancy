from __future__ import annotations

from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from app.collectors.compliance import ComplianceError
from app.collectors.html import HTMLGovtCollector
from app.collectors.pdf import PDFNotificationCollector, extract_pdf_text_bytes
from app.core.countries import get_country_registry
from app.extraction.code_parser import parse_record_deterministic
from app.extraction.govt_parser import (
    extract_advertisement_no,
    extract_dates_from_text,
    extract_eligibility_and_age,
    extract_pay_scale,
    extract_vacancies,
    parse_calendar_date,
    parse_flexible_date,
)
from app.lifecycle.expiry import check_dead_links_for_country
from app.verification.verifier import verify_parsed_job

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def test_govt_parser_handles_indian_and_us_dates_and_rejects_impossible_dates() -> None:
    india = get_country_registry().get("IN")
    usa = get_country_registry().get("US")

    assert parse_calendar_date("20/02/2027", prefer_mdy=False) == date(2027, 2, 20)
    assert parse_calendar_date("15-03-2027", prefer_mdy=False) == date(2027, 3, 15)
    assert parse_calendar_date("05.04.2027", prefer_mdy=False) == date(2027, 4, 5)
    assert parse_calendar_date("25 February 2027", prefer_mdy=False) == date(2027, 2, 25)
    assert parse_calendar_date("March 31, 2027", prefer_mdy=True) == date(2027, 3, 31)
    assert parse_calendar_date("31/02/2027", prefer_mdy=False) is None

    dl_in = parse_flexible_date("20/02/2027", india, end_of_day=True)
    assert dl_in is not None
    assert dl_in.astimezone(india.tz()).date() == date(2027, 2, 20)

    dl_us = parse_flexible_date("March 31, 2027", usa, end_of_day=True)
    assert dl_us is not None
    assert dl_us.astimezone(usa.tz()).date() == date(2027, 3, 31)

    pub_dt, dl_dt = extract_dates_from_text("Opening Date: 15/01/2027 | Last Date: 20/02/2027", india)
    assert pub_dt is not None and dl_dt is not None
    assert pub_dt < dl_dt

    assert extract_advertisement_no("Advt. No. 05/2026-EXAM") == "05/2026-EXAM"
    assert extract_vacancies("Advt. No. 2027/01 | Total Vacancies: 240") == 240
    assert extract_vacancies("2027 posts in notification") == 2027
    assert extract_vacancies("Advt 2027 posts") is None
    assert extract_pay_scale("Pay Level-10 (Rs. 56,100 - 1,77,500)", "INR") is not None
    assert extract_pay_scale("Entry level 2 role", "INR") is None
    assert extract_pay_scale("$85,000 - $112,000 per year", "USD") is not None
    elig = extract_eligibility_and_age(
        "Essential Qualification: Bachelor's Degree from a recognized University\nAge Limit: 21 to 30 years"
    )
    assert elig is not None and "Bachelor" in elig and "21 to 30" in elig


def test_html_collector_parses_central_govt_resolves_pdfs_and_flags_injection() -> None:
    html = (FIXTURES / "govt_central_listing.html").read_text(encoding="utf-8")
    collector = HTMLGovtCollector()
    recs = collector.parse(
        html,
        {
            "country_code": "IN",
            "category": "central_govt",
            "name": "UPSC",
            "organization": "Union Public Service Commission",
            "url": "https://upsc.gov.in/recruitment",
        },
    )
    assert len(recs) == 2
    assert recs[0].notification_url == "https://upsc.gov.in/notifications/05-2026-notification.pdf"
    assert recs[0].apply_url == "https://upsc.gov.in/apply/05-2026"
    assert recs[0].advertisement_no == "05/2026"
    assert recs[0].vacancies_count == 240
    assert recs[0].extra["stripped_injection_lines"] == 1
    assert "99 lpa" not in recs[0].raw_description.lower()

    parsed = parse_record_deterministic(recs[0])
    assert parsed.region_code == "IN-CENTRAL"
    assert parsed.stripped_injection_lines == 1
    ver = verify_parsed_job(parsed, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "prompt_injection_lines_stripped" in ver.flags
    assert ver.recommended_status == "draft"


def test_html_collector_state_psc_and_us_state_support() -> None:
    collector = HTMLGovtCollector()

    mpsc_html = (FIXTURES / "govt_state_psc.html").read_text(encoding="utf-8")
    mpsc_recs = collector.parse(
        mpsc_html,
        {
            "country_code": "IN",
            "category": "state_govt",
            "name": "MPSC",
            "organization": "Maharashtra Public Service Commission",
            "url": "https://mpsc.gov.in/advt",
        },
    )
    assert len(mpsc_recs) == 2
    parsed_ok = parse_record_deterministic(mpsc_recs[0])
    assert parsed_ok.region_code == "IN-MH"
    assert parsed_ok.notification_url == "https://mpsc.gov.in/advt/mpsc-2027-01.pdf"

    parsed_missing = parse_record_deterministic(mpsc_recs[1])
    ver_missing = verify_parsed_job(parsed_missing, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "missing_govt_notification_url" in ver_missing.flags
    assert ver_missing.recommended_status == "draft"

    wa_html = (FIXTURES / "govt_us_state.html").read_text(encoding="utf-8")
    wa_recs = collector.parse(
        wa_html,
        {
            "country_code": "US",
            "category": "us_state_govt",
            "name": "WA Careers",
            "organization": "Washington DOT",
            "url": "https://careers.wa.gov/list",
        },
    )
    assert len(wa_recs) == 1
    parsed_wa = parse_record_deterministic(wa_recs[0])
    assert parsed_wa.region_code == "US-WA"
    assert parsed_wa.notification_url == "https://careers.wa.gov/bulletins/DOT-2027-14.pdf"
    assert parsed_wa.deadline_at is not None


def test_html_collector_supports_configured_css_selectors() -> None:
    html = (FIXTURES / "govt_central_listing.html").read_text(encoding="utf-8")
    collector = HTMLGovtCollector()
    recs = collector.parse(
        html,
        {
            "country_code": "IN",
            "category": "central_govt",
            "name": "UPSC",
            "url": "https://upsc.gov.in/recruitment",
            "crawl_config": {
                "row_selector": "table.notices-table tbody tr",
                "title_selector": "td:nth-child(2) a",
                "link_selector": "td:nth-child(2) a",
                "pdf_selector": "td:nth-child(5) a[href$='.pdf']",
            },
        },
    )
    assert len(recs) == 2
    assert recs[0].extra["parser_mode"] == "css_config"
    assert recs[1].notification_url == "https://upsc.gov.in/notifications/06-2026-it-director.pdf"


@pytest.mark.asyncio
async def test_playwright_strictly_refused_when_not_permitted() -> None:
    from app.collectors.html import _render_html_with_playwright

    with pytest.raises(ComplianceError) as exc:
        await _render_html_with_playwright(
            "https://upsc.gov.in/recruitment",
            {"allow_playwright": False},
            client=MagicMock(),
        )
    assert exc.value.code == "PLAYWRIGHT_NOT_PERMITTED"


def test_pdf_collector_validates_header_rejects_html_and_parses_sample_pdf() -> None:
    with pytest.raises(ComplianceError) as exc_bad:
        extract_pdf_text_bytes(b"<html><body>Not a PDF</body></html>")
    assert exc_bad.value.code == "INVALID_PDF_CONTENT"

    with pytest.raises(ComplianceError) as exc_gate:
        extract_pdf_text_bytes(b"<html>Please verify you are human (cf-challenge)</html>")
    assert exc_gate.value.code == "CAPTCHA_OR_LOGIN_GATE"

    pdf_bytes = (FIXTURES / "govt_notification_sample.pdf").read_bytes()
    assert pdf_bytes.startswith(b"%PDF-1.4")
    collector = PDFNotificationCollector()
    meta = {
        "country_code": "IN",
        "category": "central_govt",
        "name": "SSC Notification",
        "organization": "Staff Selection Commission",
        "url": "https://ssc.gov.in/notices/05-2026-exam.pdf",
    }

    try:
        _, recs = collector.parse_pdf_bytes(pdf_bytes, meta)
    except RuntimeError as exc:
        pytest.skip(f"PyMuPDF not installed in this environment: {exc}")

    assert len(recs) == 1
    assert recs[0].notification_url == meta["url"]
    assert recs[0].advertisement_no == "05/2026-EXAM"
    assert recs[0].vacancies_count == 240
    assert recs[0].extra["stripped_injection_lines"] == 1
    assert "9999" not in recs[0].raw_description

    scanned_recs = collector.parse_text_notification("", meta, scanned_pdf=True, page_count=2)
    assert len(scanned_recs) == 1
    parsed_scanned = parse_record_deterministic(scanned_recs[0])
    ver_scanned = verify_parsed_job(parsed_scanned, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "scanned_pdf_manual_review" in ver_scanned.flags
    assert ver_scanned.recommended_status == "draft"


@pytest.mark.asyncio
async def test_dead_link_checker_expires_only_404_410_and_never_deletes(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace
    import app.lifecycle.expiry as expiry_mod

    class FakeResult:
        def __init__(self, pairs):
            self._pairs = pairs

        def all(self):
            return self._pairs

    class FakeSession:
        def __init__(self, pairs):
            self._pairs = pairs
            self.added = []
            self.committed = False

        async def execute(self, _stmt):
            return FakeResult(self._pairs)

        def add(self, obj):
            self.added.append(obj)

        async def commit(self):
            self.committed = True

    src = SimpleNamespace(id="src-1", allowed_hosts=["upsc.gov.in"], rate_limit_rpm=10)
    job_404 = SimpleNamespace(
        id="j-404",
        status="active",
        status_reason=None,
        dead_link_failures=0,
        last_link_checked_at=None,
        last_verified_at=None,
        updated_at=None,
        notification_url="https://upsc.gov.in/gone.pdf",
        apply_url="https://upsc.gov.in/gone.pdf",
    )
    job_403 = SimpleNamespace(
        id="j-403",
        status="active",
        status_reason=None,
        dead_link_failures=0,
        last_link_checked_at=None,
        last_verified_at=None,
        updated_at=None,
        notification_url="https://upsc.gov.in/waf.pdf",
        apply_url="https://upsc.gov.in/waf.pdf",
    )

    statuses = {"https://upsc.gov.in/gone.pdf": 404, "https://upsc.gov.in/waf.pdf": 403}

    async def fake_head_check(url: str, **_kwargs):
        return statuses[url], url

    monkeypatch.setattr(expiry_mod, "compliant_head_check", fake_head_check)
    monkeypatch.setattr(expiry_mod.MeiliSearchAdapter, "delete_jobs", lambda self, ids: True)

    session = FakeSession([(job_404, src), (job_403, src)])
    stats = await check_dead_links_for_country(session, "IN", verify_dns=False)

    assert stats["checked"] == 2
    assert stats["expired"] == 1
    assert stats["deferred"] == 1
    assert job_404.status == "expired"
    assert job_404.status_reason == "dead_link_404"
    assert job_404.dead_link_failures == 1
    assert job_403.status == "active"
    assert session.committed is True
