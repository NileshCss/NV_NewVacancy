from __future__ import annotations

import json
from typing import Any

from app.collectors.base import BaseCollector, CollectedRecord, parse_iso_datetime
from app.collectors.compliance import compliant_get


class SmartRecruitersCollector(BaseCollector):
    adapter_type = "smartrecruiters"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        data = json.loads(raw_payload)
        rows = data.get("content", []) if isinstance(data, dict) else []
        records: list[CollectedRecord] = []
        for row in rows[:200]:
            title = str(row.get("name") or "").strip()
            ref_url = str(row.get("ref") or "").strip()
            company_id = (row.get("company") or {}).get("identifier") or source_meta.get("organization") or ""
            job_id = row.get("id")
            public_url = (
                f"https://jobs.smartrecruiters.com/{company_id}/{job_id}"
                if company_id and job_id
                else ref_url
            )
            if not title or not public_url:
                continue
            loc_obj = row.get("location") or {}
            loc_parts = [loc_obj.get("city"), loc_obj.get("region"), loc_obj.get("country")]
            loc_text = ", ".join(p for p in loc_parts if p) or None
            dept = (row.get("department") or {}).get("label")
            emp_type = (row.get("typeOfEmployment") or {}).get("label")
            records.append(
                CollectedRecord(
                    country_code=str(source_meta["country_code"]).upper(),
                    category=str(source_meta["category"]),
                    title=title,
                    organization=(row.get("company") or {}).get("name") or source_meta.get("organization") or source_meta.get("name"),
                    department=dept,
                    location_text=loc_text,
                    work_mode="Remote" if loc_obj.get("remote") else None,
                    employment_type=emp_type,
                    raw_description=str((row.get("jobAd") or {}).get("sections", {}).get("jobDescription", {}).get("text") or ""),
                    apply_url=public_url,
                    source_url=public_url,
                    published_at=parse_iso_datetime(row.get("releasedDate")),
                    extra={"source_region_code": source_meta.get("region_code")},
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        url = source_meta.get("feed_url") or source_meta.get("url")
        if not url:
            raise ValueError("Missing source URL for SmartRecruiters collector")
        result = await compliant_get(
            url,
            client=client,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts"),
        )
        return result.text, self.parse(result.text, source_meta)
