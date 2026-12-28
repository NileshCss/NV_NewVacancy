from __future__ import annotations

import json
from typing import Any

from app.collectors.base import BaseCollector, CollectedRecord, parse_iso_datetime
from app.collectors.compliance import compliant_post
from app.core.config import settings
from app.core.countries import get_country_registry


class JoobleCollector(BaseCollector):
    adapter_type = "jooble"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        data = json.loads(raw_payload)
        rows = data.get("jobs", []) if isinstance(data, dict) else []
        records: list[CollectedRecord] = []
        for row in rows[:200]:
            title = str(row.get("title") or "").strip()
            url = str(row.get("link") or "").strip()
            if not title or not url:
                continue
            salary = str(row.get("salary") or "").strip() or None
            records.append(
                CollectedRecord(
                    country_code=str(source_meta["country_code"]).upper(),
                    category=str(source_meta["category"]),
                    title=title,
                    organization=str(row.get("company") or "").strip() or source_meta.get("organization"),
                    location_text=str(row.get("location") or "").strip() or None,
                    employment_type=str(row.get("type") or "").strip() or None,
                    salary_text=salary,
                    raw_description=str(row.get("snippet") or ""),
                    apply_url=url,
                    source_url=url,
                    published_at=parse_iso_datetime(row.get("updated")),
                    extra={"source_region_code": source_meta.get("region_code")},
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        if not settings.jooble_api_key:
            raise RuntimeError("JOOBLE_API_KEY must be configured in environment variables.")
        url = f"https://jooble.org/api/{settings.jooble_api_key}"
        country_code = str(source_meta.get("country_code") or "IN").upper()
        default_loc = get_country_registry().get(country_code).name
        payload = {"keywords": source_meta.get("keywords", ""), "location": source_meta.get("location") or default_loc}
        result = await compliant_post(
            url,
            client=client,
            json_body=payload,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts") or ["jooble.org"],
        )
        return result.text, self.parse(result.text, source_meta)
