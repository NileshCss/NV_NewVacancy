from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from app.collectors.base import BaseCollector, CollectedRecord
from app.collectors.compliance import compliant_get


def _ms_to_dt(ms: int | float | None) -> datetime | None:
    if not ms:
        return None
    try:
        return datetime.fromtimestamp(float(ms) / 1000.0, tz=timezone.utc)
    except Exception:
        return None


class LeverCollector(BaseCollector):
    adapter_type = "lever"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        rows = json.loads(raw_payload)
        if not isinstance(rows, list):
            return []
        records: list[CollectedRecord] = []
        for row in rows[:200]:
            title = str(row.get("text") or "").strip()
            url = str(row.get("hostedUrl") or "").strip()
            if not title or not url:
                continue
            cats = row.get("categories") or {}
            records.append(
                CollectedRecord(
                    country_code=str(source_meta["country_code"]).upper(),
                    category=str(source_meta["category"]),
                    title=title,
                    organization=source_meta.get("organization") or source_meta.get("name"),
                    department=cats.get("team") or cats.get("department"),
                    location_text=cats.get("location"),
                    employment_type=cats.get("commitment"),
                    work_mode=row.get("workplaceType"),
                    raw_description=str(row.get("descriptionPlain") or row.get("description") or ""),
                    apply_url=str(row.get("applyUrl") or url),
                    source_url=url,
                    published_at=_ms_to_dt(row.get("createdAt")),
                    extra={"source_region_code": source_meta.get("region_code")},
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        url = source_meta.get("feed_url") or source_meta.get("url")
        if not url:
            raise ValueError("Missing source URL for Lever collector")
        result = await compliant_get(
            url,
            client=client,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts"),
        )
        return result.text, self.parse(result.text, source_meta)
