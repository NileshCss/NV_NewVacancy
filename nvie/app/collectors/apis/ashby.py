from __future__ import annotations

import json
from typing import Any

from app.collectors.base import BaseCollector, CollectedRecord, parse_iso_datetime
from app.collectors.compliance import compliant_get


class AshbyCollector(BaseCollector):
    adapter_type = "ashby"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        data = json.loads(raw_payload)
        rows = data.get("jobs", []) if isinstance(data, dict) else []
        records: list[CollectedRecord] = []
        for row in rows[:200]:
            title = str(row.get("title") or "").strip()
            url = str(row.get("jobUrl") or row.get("applyUrl") or "").strip()
            if not title or not url:
                continue
            work_mode = "Remote" if row.get("isRemote") else row.get("workplaceType")
            comp = row.get("compensation", {}) if isinstance(row.get("compensation"), dict) else {}
            records.append(
                CollectedRecord(
                    country_code=str(source_meta["country_code"]).upper(),
                    category=str(source_meta["category"]),
                    title=title,
                    organization=source_meta.get("organization") or source_meta.get("name"),
                    department=row.get("department") or row.get("team"),
                    location_text=row.get("location"),
                    work_mode=work_mode,
                    employment_type=row.get("employmentType"),
                    salary_text=comp.get("compensationTierSummary") or None,
                    raw_description=str(row.get("descriptionPlain") or row.get("descriptionHtml") or ""),
                    apply_url=str(row.get("applyUrl") or url),
                    source_url=url,
                    published_at=parse_iso_datetime(row.get("publishedAt")),
                    extra={"source_region_code": source_meta.get("region_code")},
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        url = source_meta.get("feed_url") or source_meta.get("url")
        if not url:
            raise ValueError("Missing source URL for Ashby collector")
        result = await compliant_get(
            url,
            client=client,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts"),
        )
        return result.text, self.parse(result.text, source_meta)
