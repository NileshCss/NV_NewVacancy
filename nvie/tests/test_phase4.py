from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest

from app.ai.provider import AIGateway, AIGatewayError, AIResponse
from app.collectors.registry import get_collector
from app.extraction.news_parser import parse_article_record
from app.extraction.offer_parser import classify_offer_label, parse_offer_record
from app.lifecycle.manager import can_transition
from app.verification.content_verifier import verify_article, verify_offer

FIXTURES = Path(__file__).resolve().parent / "fixtures"


class MockSummaryAI:
    name = "mock"

    def __init__(self, body: dict[str, Any]) -> None:
        self._body = body

    async def complete_json(self, system_prompt: str, data_payload: dict[str, Any], model: str) -> AIResponse:
        return AIResponse(content=json.dumps(self._body), tokens_used=30, model=model)


def test_news_and_ai_launch_parsing_and_injection_guard() -> None:
    tech_recs = get_collector("rss").parse(
        (FIXTURES / "tech_news_rss.xml").read_text(encoding="utf-8"),
        {"country_code": "IN", "category": "tech_news", "name": "Tech News Daily"},
    )
    assert len(tech_recs) == 2
    a1 = parse_article_record(tech_recs[0])
    assert a1.kind == "tech_news"
    assert "India Tech" in a1.tags or "Semiconductors" in a1.tags
    v1 = verify_article(a1, source_is_approved=True, auto_approve_threshold=0.85)
    assert v1.recommended_status == "active"

    a2 = parse_article_record(tech_recs[1])
    assert a2.stripped_injection_lines == 1
    assert "5000 servers" not in a2.cleaned_text.lower()
    v2 = verify_article(a2, source_is_approved=True)
    assert "prompt_injection_lines_stripped" in v2.flags
    assert v2.recommended_status == "draft"

    ai_recs = get_collector("rss").parse(
        (FIXTURES / "ai_launch_rss.xml").read_text(encoding="utf-8"),
        {"country_code": "US", "category": "ai_launch", "name": "AI Launches Feed"},
    )
    assert len(ai_recs) == 2
    launch = parse_article_record(ai_recs[0])
    assert launch.kind == "ai_launch"
    assert "LLM" in launch.tags or "Groq" in launch.tags


@pytest.mark.asyncio
async def test_ai_article_summary_blocks_invented_numbers() -> None:
    bad_gw = AIGateway(
        MockSummaryAI({"original_summary": "Startup raised 500 million dollars today.", "tags": ["AI"]}),
        paused=False,
    )
    with pytest.raises(AIGatewayError) as exc:
        await bad_gw.summarize_article("New AI SDK Launched", "A developer SDK launched today with fast inference.")
    assert exc.value.code == "AI_HALLUCINATION_BLOCKED"

    good_gw = AIGateway(
        MockSummaryAI({"original_summary": "A developer SDK launched today with fast inference.", "tags": ["AI", "SDK"]}),
        paused=False,
    )
    out = await good_gw.summarize_article("New AI SDK Launched", "A developer SDK launched today with fast inference.")
    assert "SDK" in out.tags


def test_offer_classifier_covers_all_5_labels_and_expires_old_offers() -> None:
    recs = get_collector("rss").parse(
        (FIXTURES / "free_offers_rss.xml").read_text(encoding="utf-8"),
        {"country_code": "IN", "category": "free_offers", "name": "Developer Offers"},
    )
    parsed = [parse_offer_record(r) for r in recs]
    labels = {p.title: p.offer_label for p in parsed}

    assert labels["Open-Source Code Formatter (Free Forever)"] == "free"
    assert labels["Cloud IDE 30-Day Free Trial"] == "free_trial"
    assert labels["GitHub Education Student Pack"] == "student_only"
    assert labels["Cloud Foundations Course (Audit Free, Paid Certificate)"] == "paid_certificate"
    assert labels["AI Prompting Workshop Bundle"] == "limited_time"

    # Never mislabel ambiguous free-sounding trial as unconditionally free
    assert classify_offer_label("Try Pro Free", "14-day trial period, credit card required.") == "free_trial"
    assert classify_offer_label("Mystery Deal", "Save big today.") == "limited_time"

    now = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)
    active_ver = verify_offer(parsed[0], source_is_approved=True, now=now, auto_approve_threshold=0.85)
    assert active_ver.recommended_status == "active"

    expired_ver = verify_offer(parsed[5], source_is_approved=True, now=now, auto_approve_threshold=0.85)
    assert "already_expired" in expired_ver.flags
    assert expired_ver.recommended_status == "expired"

    assert can_transition("active", "expired") is True
    assert can_transition("rejected", "active") is False
