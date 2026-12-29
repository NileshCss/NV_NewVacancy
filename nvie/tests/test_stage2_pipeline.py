from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.db.stage_models import DiscoveredDomain, FailureQueueItem, RecordRevision, RunCheckpoint, StageBase
from app.registry.discovery import queue_discovered_domains, review_discovered_domain
from app.tasks.resilience import (
    FetchPayload,
    HostLockRegistry,
    PipelineOutcome,
    execute_collection_cycle,
    replay_failure_item,
)


def _session():
    eng = create_engine("sqlite:///:memory:")
    StageBase.metadata.create_all(eng)
    return sessionmaker(bind=eng, expire_on_commit=False)()


@pytest.mark.asyncio
async def test_pipeline_replay_twice_produces_single_record_and_304_unchanged() -> None:
    s = _session()
    t1 = datetime(2026, 12, 29, 4, 0, tzinfo=timezone.utc)
    payload = json.dumps([{"canonical_id": "gh-101", "title": "Engineer", "apply_url": "https://example.org/101"}])

    r1 = await execute_collection_cycle(
        s, source_code="SRC_A", country_code="US", host="boards-api.greenhouse.io",
        fetcher=lambda _h: asyncio.sleep(0, result=FetchPayload(200, payload, etag='"v1"')),
        parser=json.loads, now_fn=lambda: t1,
    )
    assert r1.outcome == PipelineOutcome.OK
    assert r1.stored_count == 1

    # Replay identical content -> UNCHANGED, still 1 revision row
    seen_headers: dict[str, str] = {}

    async def fetch_304(headers: dict[str, str]) -> FetchPayload:
        seen_headers.update(headers)
        return FetchPayload(304)

    r2 = await execute_collection_cycle(
        s, source_code="SRC_A", country_code="US", host="boards-api.greenhouse.io",
        fetcher=fetch_304, parser=json.loads, now_fn=lambda: t1,
    )
    assert seen_headers.get("If-None-Match") == '"v1"'
    assert r2.outcome == PipelineOutcome.UNCHANGED
    assert len(s.execute(select(RecordRevision)).scalars().all()) == 1


@pytest.mark.asyncio
async def test_pipeline_handles_timeout_429_broken_layout_outage_and_replay_recovery() -> None:
    s = _session()
    t_good = datetime(2026, 12, 29, 4, 0, tzinfo=timezone.utc)
    t_fail = datetime(2026, 12, 29, 5, 0, tzinfo=timezone.utc)
    sleeps: list[float] = []

    async def fake_sleep(d: float) -> None:
        sleeps.append(d)

    good = json.dumps([{"canonical_id": "j-1", "title": "Analyst", "apply_url": "https://a.org/1"}])
    await execute_collection_cycle(
        s, source_code="SRC_B", country_code="IN", host="a.org",
        fetcher=lambda _h: asyncio.sleep(0, result=FetchPayload(200, good)),
        parser=json.loads, sleep_fn=fake_sleep, now_fn=lambda: t_good,
    )

    # 1. Transient 429 with Retry-After=2 then succeeds
    seq = [FetchPayload(429, headers={"Retry-After": "2"}), FetchPayload(200, good)]
    r_429 = await execute_collection_cycle(
        s, source_code="SRC_B", country_code="IN", host="a.org",
        fetcher=lambda _h: asyncio.sleep(0, result=seq.pop(0)),
        parser=json.loads, max_retries=2, sleep_fn=fake_sleep, now_fn=lambda: t_fail,
    )
    assert r_429.outcome == PipelineOutcome.UNCHANGED
    assert r_429.attempts == 2
    assert sleeps[0] == 2.0

    # 2. Broken HTML layout -> PARSER_FAILURE, failure queued, last_good_at PRESERVED!
    r_parse = await execute_collection_cycle(
        s, source_code="SRC_B", country_code="IN", host="a.org",
        fetcher=lambda _h: asyncio.sleep(0, result=FetchPayload(200, "<html>broken layout</html>")),
        parser=json.loads, sleep_fn=fake_sleep, now_fn=lambda: t_fail,
    )
    assert r_parse.outcome == PipelineOutcome.PARSER_FAILURE
    assert r_parse.last_good_at.replace(tzinfo=timezone.utc) == t_good
    assert r_parse.failure_id is not None

    # 3. Timeout outage -> SOURCE_OUTAGE, failure queued, last_good_at STILL preserved
    async def slow(_h: dict[str, str]) -> FetchPayload:
        await asyncio.sleep(1.0)
        return FetchPayload(200, good)

    r_to = await execute_collection_cycle(
        s, source_code="SRC_B", country_code="IN", host="a.org",
        fetcher=slow, parser=json.loads, max_retries=1, timeout_seconds=0.05,
        sleep_fn=fake_sleep, now_fn=lambda: t_fail,
    )
    assert r_to.outcome == PipelineOutcome.SOURCE_OUTAGE
    assert r_to.error_code == "TIMEOUT"
    assert r_to.last_good_at.replace(tzinfo=timezone.utc) == t_good

    # 4. Manual replay recovers failure item cleanly
    recovered = await replay_failure_item(
        s, r_to.failure_id,
        fetcher=lambda _h: asyncio.sleep(0, result=FetchPayload(200, good)),
        parser=json.loads,
    )
    assert recovered.outcome == PipelineOutcome.UNCHANGED
    assert s.get(FailureQueueItem, r_to.failure_id).status == "resolved"


@pytest.mark.asyncio
async def test_concurrent_workers_serialize_by_host_lock() -> None:
    s1 = _session()
    s2 = _session()
    locks = HostLockRegistry()
    active = 0
    max_active = 0

    async def tracked_fetch(_h: dict[str, str]) -> FetchPayload:
        nonlocal active, max_active
        active += 1
        max_active = max(max_active, active)
        await asyncio.sleep(0.05)
        active -= 1
        return FetchPayload(200, "[]")

    res = await asyncio.gather(
        execute_collection_cycle(s1, source_code="W1", country_code="US", host="same.example.org", fetcher=tracked_fetch, parser=json.loads, host_locks=locks),
        execute_collection_cycle(s2, source_code="W2", country_code="US", host="same.example.org", fetcher=tracked_fetch, parser=json.loads, host_locks=locks),
    )
    assert max_active == 1
    assert all(r.outcome == PipelineOutcome.ZERO_RESULTS for r in res)


def test_discovery_queues_new_domains_pending_review_and_filters_noise() -> None:
    s = _session()
    text = """
    Check https://careers.newagency.gov.in/jobs and https://bit.ly/spam
    and https://twitter.com/x and https://already.gov.in/list and http://127.0.0.1/bad
    and https://10.0.0.1/internal
    """
    added = queue_discovered_domains(
        s, text=text, country_code="IN", discovered_from_source="IN_CENTRAL_GOVT_001",
        known_hosts=["already.gov.in"],
    )
    assert [d.domain for d in added] == ["careers.newagency.gov.in"]
    assert added[0].status == "pending_review"

    # Re-running does not duplicate
    added2 = queue_discovered_domains(
        s, text=text, country_code="IN", discovered_from_source="IN_CENTRAL_GOVT_001",
        known_hosts=["already.gov.in"],
    )
    assert added2 == []

    reviewed = review_discovered_domain(s, added[0].id, decision="approved", note="Official .gov.in verified")
    assert reviewed.status == "approved"
