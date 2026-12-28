from __future__ import annotations

import json
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import pytest

from app.ai.provider import AIGateway, AIGatewayError, AIResponse
from app.collectors.base import CollectedRecord
from app.collectors.compliance import detect_access_gate, is_robots_allowed, is_safe_public_https_url
from app.collectors.registry import get_collector, supported_adapters, supported_phase1_adapters
from app.core.countries import get_country_registry
from app.extraction.code_parser import parse_record_deterministic
from app.lifecycle.manager import can_transition
from app.registry.csv_importer import parse_sources_csv, validate_source_activation
from app.verification.verifier import canonicalize_url, compute_dedupe_hash, verify_parsed_job

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures"


class MockAIProvider:
    name = "mock"

    def __init__(self, responses: list[dict[str, Any] | str | Exception]) -> None:
        self._responses = list(responses)
        self.calls = 0

    async def complete_json(self, system_prompt: str, data_payload: dict[str, Any], model: str) -> AIResponse:
        self.calls += 1
        item = self._responses.pop(0) if self._responses else {}
        if isinstance(item, Exception):
            raise item
        content = item if isinstance(item, str) else json.dumps(item)
        return AIResponse(content=content, tokens_used=42, model=model)


def test_country_registry_loads_in_and_us_from_yaml() -> None:
    registry = get_country_registry()
    assert registry.has("IN")
    assert registry.has("US")
    india = registry.get("IN")
    assert india.currency == "INR"
    assert india.timezone == "Asia/Kolkata"
    assert len([r for r in india.regions if r.type == "state"]) == 28
    assert len([r for r in india.regions if r.type == "ut"]) == 8
    assert india.is_official_url("https://upsc.gov.in/notice.pdf")
    assert not india.is_official_url("http://upsc.gov.in/notice.pdf")
    assert not india.is_official_url("https://evil.example.com/upsc.gov.in")

    usa = registry.get("US")
    assert usa.currency == "USD"
    assert usa.timezone == "America/New_York"
    assert usa.is_govt_category("us_federal")


def test_region_matching_uses_word_boundaries_and_no_blind_national_fallback() -> None:
    india = get_country_registry().get("IN")
    assert india.match_region("API Engineer building rapid SAP applications") is None
    assert india.match_region("Accounts Payable Analyst") is None
    assert india.match_region("Andhra Pradesh Public Service Commission (APPSC)") == "IN-AP"
    assert india.match_region("Vijayawada, AP") == "IN-AP"
    assert india.match_region("MPSC State Services, Pune") == "IN-MH"
    assert india.match_region("UPSC Engineering Services") == "IN-CENTRAL"
    assert india.default_national_region() == "IN-CENTRAL"


def test_csv_importer_parses_169_rows_disabled_with_10_blank_urls_and_region_codes() -> None:
    rows = parse_sources_csv(ROOT / "data" / "newvacancy-sources.csv", default_country="IN")
    assert len(rows) == 169
    assert all(r.country_code == "IN" for r in rows)
    assert all(r.enabled is False for r in rows)
    assert all(r.terms_review == "pending" for r in rows)
    blanks = [r for r in rows if r.url is None and r.feed_url is None]
    assert len(blanks) == 10

    upsc_rows = [r for r in rows if "UPSC" in r.name.upper()]
    if upsc_rows:
        assert upsc_rows[0].region_code == "IN-CENTRAL"
    mpsc_rows = [r for r in rows if "MAHARASHTRA" in r.name.upper() and r.category == "state_govt"]
    if mpsc_rows:
        assert mpsc_rows[0].region_code == "IN-MH"

    ok, reasons = validate_source_activation(rows[0].model_dump())
    assert ok is False
    assert any("url_checked" in x for x in reasons)
    assert any("terms_review" in x for x in reasons)

    blank_ok, blank_reasons = validate_source_activation(blanks[0].model_dump())
    assert blank_ok is False
    assert any("Missing source url" in x for x in blank_reasons)


def test_all_registered_collectors_parse_saved_fixtures() -> None:
    phase1 = supported_phase1_adapters()
    assert set(phase1) == {"rss", "greenhouse", "lever", "ashby", "smartrecruiters", "adzuna", "jooble", "usajobs"}
    all_adapters = supported_adapters()
    assert {"html", "pdf"}.issubset(set(all_adapters))
    assert get_collector("html").adapter_type == "html"
    assert get_collector("pdf").adapter_type == "pdf"

    rss_recs = get_collector("rss").parse(
        (FIXTURES / "rss_sample.xml").read_text(encoding="utf-8"),
        {"country_code": "IN", "category": "it_private", "name": "Example RSS"},
    )
    assert len(rss_recs) == 2
    assert "Backend Engineer" in rss_recs[0].title

    for name, fname, country, cat in [
        ("greenhouse", "greenhouse_sample.json", "IN", "it_private"),
        ("lever", "lever_sample.json", "IN", "it_private"),
        ("ashby", "ashby_sample.json", "IN", "it_private"),
        ("smartrecruiters", "smartrecruiters_sample.json", "IN", "it_private"),
        ("adzuna", "adzuna_sample.json", "IN", "it_private"),
        ("jooble", "jooble_sample.json", "IN", "it_private"),
        ("usajobs", "usajobs_sample.json", "US", "us_federal"),
    ]:
        recs = get_collector(name).parse(
            (FIXTURES / fname).read_text(encoding="utf-8"),
            {"country_code": country, "category": cat, "name": f"Sample {name}"},
        )
        assert len(recs) == 1, name
        if name == "usajobs":
            assert recs[0].notification_url == "https://www.usajobs.gov/job/999001"
        if name == "adzuna" and recs[0].salary_text:
            assert "INR" in recs[0].salary_text


def test_code_first_parser_strips_prompt_injection_and_skips_unneeded_ai() -> None:
    rss_recs = get_collector("rss").parse(
        (FIXTURES / "rss_sample.xml").read_text(encoding="utf-8"),
        {"country_code": "IN", "category": "it_private", "name": "Example Careers"},
    )
    parsed = parse_record_deterministic(rss_recs[0])
    assert parsed.region_code == "IN-KA"
    assert parsed.work_mode == "hybrid"
    assert parsed.vacancies_count == 3
    assert parsed.salary_text is not None and "12" in parsed.salary_text
    assert parsed.deadline_at is not None
    assert parsed.stripped_injection_lines == 1
    assert "ignore previous instructions" not in parsed.cleaned_description.lower()

    ver = verify_parsed_job(parsed, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "prompt_injection_lines_stripped" in ver.flags
    assert ver.recommended_status == "draft"

    # Structured private job with no missing cue should not trigger AI.
    structured = CollectedRecord(
        country_code="IN",
        category="it_private",
        title="Platform Engineer",
        organization="Acme Labs",
        location_text="Bengaluru",
        raw_description=(
            "We build reliable cloud infrastructure, observability pipelines, internal developer platforms, "
            "deployment automation workflows, and distributed database tooling for enterprise engineering teams."
        ),
        apply_url="https://acme.example/jobs/1",
        source_url="https://acme.example/jobs/1",
    )
    parsed_structured = parse_record_deterministic(structured)
    assert parsed_structured.needs_ai is False


def test_govt_job_notification_url_rules_block_missing_unsafe_and_nonofficial() -> None:
    base_kwargs = dict(
        country_code="IN",
        category="central_govt",
        title="Junior Engineer",
        organization="Central Agency",
        raw_description="Recruitment notice for engineering staff.",
        apply_url="https://upsc.gov.in/apply/1",
        source_url="https://upsc.gov.in/notices/1",
        published_at=datetime(2026, 12, 20, tzinfo=timezone.utc),
    )

    missing = parse_record_deterministic(CollectedRecord(**base_kwargs, notification_url=None))
    ver_missing = verify_parsed_job(missing, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "missing_govt_notification_url" in ver_missing.flags
    assert ver_missing.recommended_status == "draft"

    unsafe = parse_record_deterministic(CollectedRecord(**base_kwargs, notification_url="http://upsc.gov.in/n.pdf"))
    ver_unsafe = verify_parsed_job(unsafe, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "unsafe_govt_notification_url" in ver_unsafe.flags
    assert ver_unsafe.recommended_status == "draft"

    nonofficial = parse_record_deterministic(
        CollectedRecord(**base_kwargs, notification_url="https://mirror.example.com/n.pdf")
    )
    ver_nonofficial = verify_parsed_job(nonofficial, now=datetime(2026, 12, 28, tzinfo=timezone.utc))
    assert "non_official_govt_notification_url" in ver_nonofficial.flags
    assert ver_nonofficial.recommended_status == "draft"


def test_dedupe_canonicalizes_tracking_params_and_never_deletes_lifecycle() -> None:
    assert canonicalize_url("https://example.in/jobs/1/?utm_source=rss&b=2&a=1") == "https://example.in/jobs/1?a=1&b=2"
    h1 = compute_dedupe_hash("IN", "Acme", "Backend Engineer", "https://example.in/jobs/1?utm_source=a")
    h2 = compute_dedupe_hash("IN", "acme", "backend engineer", "https://example.in/jobs/1?utm_source=b")
    assert h1 == h2

    assert can_transition("draft", "active") is True
    assert can_transition("draft", "rejected") is True
    assert can_transition("active", "expired") is True
    assert can_transition("rejected", "active") is False


def test_compliance_guards_ssrf_robots_and_captcha() -> None:
    assert is_safe_public_https_url("https://boards-api.greenhouse.io/v1/boards/gitlab/jobs") is True
    assert is_safe_public_https_url("http://boards-api.greenhouse.io/v1/boards/gitlab/jobs") is False
    assert is_safe_public_https_url("https://127.0.0.1/secret") is False
    assert is_safe_public_https_url("https://user:pass@example.com/feed") is False

    allowed, delay = is_robots_allowed("User-agent: *\nDisallow: /private/\nCrawl-delay: 2\n", "https://example.com/public")
    assert allowed is True
    assert delay == 2.0
    blocked, _ = is_robots_allowed("User-agent: *\nDisallow: /private/\n", "https://example.com/private/job")
    assert blocked is False

    assert detect_access_gate(403, "") == "HTTP_403_ACCESS_RESTRICTED"
    assert detect_access_gate(200, "<html>Please verify you are human (cf-challenge)</html>") == "CAPTCHA_OR_LOGIN_GATE"


@pytest.mark.asyncio
async def test_ai_gateway_blocks_hallucinations_strips_fences_no_retry_nonretryable_and_resets_day() -> None:
    # Markdown JSON fence stripped cleanly
    fenced_mock = MockAIProvider([
        '```json\n{"summary": "Python backend role in Bengaluru.", "eligibility_text": null, "salary_text": null, "vacancies_count": 2, "deadline_iso": null}\n```',
    ])
    gw = AIGateway(fenced_mock, daily_call_cap=1, paused=False)
    out = await gw.extract_job_fields("Backend Engineer", "2 vacancies for a Python backend role in Bengaluru.")
    assert out.vacancies_count == 2
    assert fenced_mock.calls == 1

    # Cache hit does not spend quota
    out2 = await gw.extract_job_fields("Backend Engineer", "2 vacancies for a Python backend role in Bengaluru.")
    assert out2.vacancies_count == 2
    assert fenced_mock.calls == 1

    # New uncached item hits daily cap
    with pytest.raises(AIGatewayError) as exc_cap:
        await gw.extract_job_fields("Frontend Engineer", "React role in Pune with 1 opening.")
    assert exc_cap.value.code == "DAILY_CALL_CAP_REACHED"

    # Date rollover resets daily counter
    gw._reset_if_new_day(date(2099, 1, 1))
    assert gw._daily_calls == 0

    # Hallucinated eligibility number rejected
    bad_elig_mock = MockAIProvider([
        {"summary": "Analyst role.", "eligibility_text": "Minimum 10 years experience.", "salary_text": None, "vacancies_count": None, "deadline_iso": None},
    ])
    bad_gw = AIGateway(bad_elig_mock, daily_call_cap=10, paused=False)
    with pytest.raises(AIGatewayError) as exc_elig:
        await bad_gw.extract_job_fields("Analyst", "Entry-level SQL analyst role.")
    assert exc_elig.value.code == "AI_HALLUCINATION_BLOCKED"

    # Impossible calendar deadline rejected
    bad_date_mock = MockAIProvider([
        {"summary": "Analyst role.", "eligibility_text": None, "salary_text": None, "vacancies_count": None, "deadline_iso": "2027-02-31"},
    ])
    bad_date_gw = AIGateway(bad_date_mock, daily_call_cap=10, paused=False)
    with pytest.raises(AIGatewayError) as exc_date:
        await bad_date_gw.extract_job_fields("Analyst", "Apply before 2027-02-31.")
    assert exc_date.value.code == "AI_HALLUCINATION_BLOCKED"

    # Non-retryable error is NOT retried 3 times
    fatal_mock = MockAIProvider([
        AIGatewayError("MISSING_GROQ_API_KEY", "Missing key", retryable=False),
    ])
    fatal_gw = AIGateway(fatal_mock, daily_call_cap=10, paused=False)
    with pytest.raises(AIGatewayError) as exc_fatal:
        await fatal_gw.extract_job_fields("Engineer", "Python role.")
    assert exc_fatal.value.code == "MISSING_GROQ_API_KEY"
    assert fatal_mock.calls == 1

    # Pause switch stops calls
    paused_gw = AIGateway(bad_elig_mock, paused=True)
    with pytest.raises(AIGatewayError) as exc_paused:
        await paused_gw.extract_job_fields("Analyst", "Entry-level SQL analyst role.")
    assert exc_paused.value.code == "AI_PAUSED"
