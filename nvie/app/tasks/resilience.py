from __future__ import annotations

import asyncio
import hashlib
import random
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Awaitable, Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.stage_models import FailureQueueItem, RecordRevision, RunCheckpoint


class PipelineOutcome(str, Enum):
    OK = "ok"
    UNCHANGED = "unchanged"
    ZERO_RESULTS = "zero_results"
    PARSER_FAILURE = "parser_failure"
    SOURCE_OUTAGE = "source_outage"


@dataclass
class FetchPayload:
    status_code: int
    body: str = ""
    etag: str | None = None
    last_modified: str | None = None
    headers: dict[str, str] | None = None


@dataclass
class CycleResult:
    source_code: str
    country_code: str
    outcome: PipelineOutcome
    fetched_count: int = 0
    stored_count: int = 0
    skipped_duplicate_count: int = 0
    attempts: int = 1
    last_good_at: datetime | None = None
    error_code: str | None = None
    error_message: str | None = None
    failure_id: str | None = None


class HostLockRegistry:
    """Serializes concurrent worker requests targeting the same host."""

    def __init__(self) -> None:
        self._locks: dict[str, asyncio.Lock] = {}

    def for_host(self, host: str) -> asyncio.Lock:
        key = host.strip().lower()
        lock = self._locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[key] = lock
        return lock


def parse_retry_after(value: str | None) -> float | None:
    if not value:
        return None
    try:
        secs = float(value.strip())
        return max(0.0, min(secs, 120.0))
    except ValueError:
        return None


def compute_backoff(attempt: int, base_delay: float = 0.2, cap: float = 30.0, jitter: float = 0.1) -> float:
    raw = min(cap, base_delay * (2 ** max(0, attempt - 1)))
    spread = raw * jitter * random.random()
    return raw + spread


def _hash_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8", errors="ignore")).hexdigest()


async def execute_collection_cycle(
    session: Session,
    *,
    source_code: str,
    country_code: str,
    host: str,
    fetcher: Callable[[dict[str, str]], Awaitable[FetchPayload]],
    parser: Callable[[str], list[dict[str, Any]]],
    host_locks: HostLockRegistry | None = None,
    max_retries: int = 2,
    timeout_seconds: float = 15.0,
    sleep_fn: Callable[[float], Awaitable[None]] = asyncio.sleep,
    now_fn: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
) -> CycleResult:
    """Resilient pipeline: lock -> conditional fetch with retries -> parse -> dedupe store -> checkpoint."""
    locks = host_locks or HostLockRegistry()
    now = now_fn()
    cp = session.execute(
        select(RunCheckpoint).where(
            RunCheckpoint.source_code == source_code,
            RunCheckpoint.cursor_key == "default",
        )
    ).scalar_one_or_none()
    if cp is None:
        cp = RunCheckpoint(source_code=source_code, country_code=country_code.upper(), cursor_key="default")
        session.add(cp)
        session.flush()

    req_headers: dict[str, str] = {}
    if cp.etag:
        req_headers["If-None-Match"] = cp.etag
    if cp.last_modified:
        req_headers["If-Modified-Since"] = cp.last_modified

    attempts = 0
    payload: FetchPayload | None = None
    last_err_code: str | None = None
    last_err_msg: str | None = None

    async with locks.for_host(host):
        for attempt in range(1, max_retries + 2):
            attempts = attempt
            try:
                resp = await asyncio.wait_for(fetcher(req_headers), timeout=timeout_seconds)
            except (asyncio.TimeoutError, TimeoutError) as exc:
                last_err_code = "TIMEOUT"
                last_err_msg = str(exc) or f"Timed out after {timeout_seconds}s"
            except Exception as exc:
                last_err_code = "NETWORK_ERROR"
                last_err_msg = str(exc)
            else:
                if resp.status_code == 304:
                    cp.last_outcome = PipelineOutcome.UNCHANGED.value
                    cp.updated_at = now
                    session.commit()
                    return CycleResult(
                        source_code=source_code, country_code=country_code.upper(),
                        outcome=PipelineOutcome.UNCHANGED, attempts=attempts, last_good_at=cp.last_good_at,
                    )
                if resp.status_code == 429 or resp.status_code >= 500:
                    last_err_code = f"HTTP_{resp.status_code}"
                    last_err_msg = f"Transient HTTP {resp.status_code}"
                    if attempt <= max_retries:
                        retry_after = parse_retry_after((resp.headers or {}).get("retry-after") or (resp.headers or {}).get("Retry-After"))
                        delay = retry_after if retry_after is not None else compute_backoff(attempt)
                        await sleep_fn(delay)
                        continue
                elif resp.status_code >= 400:
                    last_err_code = f"HTTP_{resp.status_code}"
                    last_err_msg = f"Non-retryable HTTP {resp.status_code}"
                    break
                else:
                    payload = resp
                    break

            if attempt <= max_retries:
                await sleep_fn(compute_backoff(attempt))

    if payload is None:
        cp.last_outcome = PipelineOutcome.SOURCE_OUTAGE.value
        cp.updated_at = now
        fq = FailureQueueItem(
            source_code=source_code, country_code=country_code.upper(),
            stage="fetch", error_code=last_err_code or "OUTAGE",
            error_message=last_err_msg or "Source unreachable",
            payload_ref={"host": host}, attempts=attempts, status="queued",
        )
        session.add(fq)
        session.commit()
        return CycleResult(
            source_code=source_code, country_code=country_code.upper(),
            outcome=PipelineOutcome.SOURCE_OUTAGE, attempts=attempts,
            last_good_at=cp.last_good_at, error_code=fq.error_code,
            error_message=fq.error_message, failure_id=fq.id,
        )

    body_hash = _hash_text(payload.body)
    if cp.last_content_hash and cp.last_content_hash == body_hash:
        cp.last_outcome = PipelineOutcome.UNCHANGED.value
        cp.etag = payload.etag or cp.etag
        cp.last_modified = payload.last_modified or cp.last_modified
        cp.updated_at = now
        session.commit()
        return CycleResult(
            source_code=source_code, country_code=country_code.upper(),
            outcome=PipelineOutcome.UNCHANGED, attempts=attempts, last_good_at=cp.last_good_at,
        )

    try:
        parsed_items = parser(payload.body)
    except Exception as exc:
        # Keep last_good_at & last_content_hash intact on parser breakage!
        cp.last_outcome = PipelineOutcome.PARSER_FAILURE.value
        cp.updated_at = now
        fq = FailureQueueItem(
            source_code=source_code, country_code=country_code.upper(),
            stage="parse", error_code="PARSER_FAILURE",
            error_message=str(exc), payload_ref={"body_hash": body_hash},
            attempts=1, status="queued",
        )
        session.add(fq)
        session.commit()
        return CycleResult(
            source_code=source_code, country_code=country_code.upper(),
            outcome=PipelineOutcome.PARSER_FAILURE, attempts=attempts,
            last_good_at=cp.last_good_at, error_code="PARSER_FAILURE",
            error_message=str(exc), failure_id=fq.id,
        )

    if not parsed_items:
        cp.last_outcome = PipelineOutcome.ZERO_RESULTS.value
        cp.last_content_hash = body_hash
        cp.etag = payload.etag or cp.etag
        cp.last_modified = payload.last_modified or cp.last_modified
        cp.updated_at = now
        session.commit()
        return CycleResult(
            source_code=source_code, country_code=country_code.upper(),
            outcome=PipelineOutcome.ZERO_RESULTS, attempts=attempts, last_good_at=cp.last_good_at,
        )

    stored = 0
    dupes = 0
    for item in parsed_items:
        entity_id = str(item.get("canonical_id") or item.get("apply_url") or _hash_text(str(item)))
        item_hash = _hash_text(str(sorted(item.items())))
        latest = session.execute(
            select(RecordRevision)
            .where(RecordRevision.entity_type == "job", RecordRevision.entity_id == entity_id)
            .order_by(RecordRevision.revision_no.desc())
            .limit(1)
        ).scalar_one_or_none()
        if latest and latest.content_hash == item_hash:
            dupes += 1
            continue
        rev_no = (latest.revision_no + 1) if latest else 1
        session.add(
            RecordRevision(
                country_code=country_code.upper(),
                entity_type="job",
                entity_id=entity_id,
                revision_no=rev_no,
                content_hash=item_hash,
                change_summary="initial_ingest" if rev_no == 1 else "updated_snapshot",
                snapshot=item,
                created_at=now,
            )
        )
        stored += 1

    cp.etag = payload.etag
    cp.last_modified = payload.last_modified
    cp.last_content_hash = body_hash
    cp.last_good_at = now
    cp.last_outcome = PipelineOutcome.OK.value if stored else PipelineOutcome.UNCHANGED.value
    cp.updated_at = now
    session.commit()
    return CycleResult(
        source_code=source_code,
        country_code=country_code.upper(),
        outcome=PipelineOutcome.OK if stored else PipelineOutcome.UNCHANGED,
        fetched_count=len(parsed_items),
        stored_count=stored,
        skipped_duplicate_count=dupes,
        attempts=attempts,
        last_good_at=cp.last_good_at,
    )


async def replay_failure_item(
    session: Session,
    failure_id: str,
    *,
    fetcher: Callable[[dict[str, str]], Awaitable[FetchPayload]],
    parser: Callable[[str], list[dict[str, Any]]],
) -> CycleResult:
    item = session.get(FailureQueueItem, failure_id)
    if item is None:
        raise KeyError(f"Failure item not found: {failure_id}")
    result = await execute_collection_cycle(
        session,
        source_code=item.source_code,
        country_code=item.country_code,
        host=str(item.payload_ref.get("host") or item.source_code),
        fetcher=fetcher,
        parser=parser,
        max_retries=1,
    )
    item.replayed_at = datetime.now(timezone.utc)
    item.attempts += 1
    if result.outcome in {PipelineOutcome.OK, PipelineOutcome.UNCHANGED, PipelineOutcome.ZERO_RESULTS}:
        item.status = "resolved"
    else:
        item.status = "failed_replay"
    session.commit()
    return result
