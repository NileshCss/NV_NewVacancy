from __future__ import annotations

import json
from typing import Any

from app.collectors.base import BaseCollector, CollectedRecord, parse_iso_datetime
from app.collectors.compliance import compliant_get


class GreenhouseCollector(BaseCollector):
    adapter_type = "greenhouse"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        data = json.loads(raw_payload)
        rows = data.get("jobs", []) if isinstance(data, dict) else []
        records: list[CollectedRecord] = []
        for row in rows[:200]:
            title = str(row.get("title") or "").strip()
            url = str(row.get("absolute_url") or "").strip()
            if not title or not url:
                continue
            depts = [d.get("name") for d in (row.get("departments") or []) if isinstance(d, dict) and d.get("name")]
            loc = row.get("location", {}).get("name") if isinstance(row.get("location"), dict) else None
            records.append(
                CollectedRecord(
                    country_code=str(source_meta["country_code"]).upper(),
                    category=str(source_meta["category"]),
                    title=title,
                    organization=source_meta.get("organization") or source_meta.get("name"),
                    department=depts[0] if depts else None,
                    location_text=loc,
                    raw_description=str(row.get("content") or ""),
                    apply_url=url,
                    source_url=url,
                    published_at=parse_iso_datetime(row.get("updated_at")),
                    extra={"source_region_code": source_meta.get("region_code")},
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        url = source_meta.get("feed_url") or source_meta.get("url")
        if not url:
            raise ValueError("Missing source URL for Greenhouse collector")
        result = await compliant_get(
            url,
            client=client,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts"),
        )
        return result.text, self.parse(result.text, source_meta)
