from __future__ import annotations

import json
from typing import Any
from zoneinfo import ZoneInfo

from app.collectors.base import BaseCollector, CollectedRecord, parse_iso_datetime
from app.collectors.compliance import compliant_get
from app.core.config import settings

US_EASTERN = ZoneInfo("America/New_York")


class USAJobsCollector(BaseCollector):
    adapter_type = "usajobs"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        data = json.loads(raw_payload)
        items = data.get("SearchResult", {}).get("SearchResultItems", []) if isinstance(data, dict) else []
        records: list[CollectedRecord] = []
        for item in items[:200]:
            desc = item.get("MatchedObjectDescriptor") or {}
            title = str(desc.get("PositionTitle") or "").strip()
            pos_uri = str(desc.get("PositionURI") or "").strip()
            apply_uris = desc.get("ApplyURI") or []
            apply_url = str(apply_uris[0]) if apply_uris else pos_uri
            if not title or not pos_uri:
                continue
            rem = desc.get("PositionRemuneration") or []
            salary_text = None
            if rem and isinstance(rem[0], dict):
                lo, hi = rem[0].get("MinimumRange"), rem[0].get("MaximumRange")
                interval = rem[0].get("RateIntervalCode") or ""
                if lo and hi:
                    salary_text = f"USD {lo} - {hi} ({interval})".strip()
            user_area = (desc.get("UserArea") or {}).get("Details") or {}
            records.append(
                CollectedRecord(
                    country_code=str(source_meta.get("country_code") or "US").upper(),
                    category=str(source_meta.get("category") or "us_federal"),
                    title=title,
                    organization=desc.get("OrganizationName") or "U.S. Federal Government",
                    department=desc.get("DepartmentName"),
                    location_text=desc.get("PositionLocationDisplay"),
                    salary_text=salary_text,
                    eligibility_text=desc.get("QualificationSummary"),
                    raw_description=str(user_area.get("JobSummary") or desc.get("QualificationSummary") or ""),
                    apply_url=apply_url,
                    # Official USAJOBS position URI serves as the verified government notification link
                    notification_url=pos_uri,
                    source_url=pos_uri,
                    published_at=parse_iso_datetime(desc.get("PublicationStartDate"), default_tz=US_EASTERN),
                    deadline_at=parse_iso_datetime(desc.get("ApplicationCloseDate"), default_tz=US_EASTERN),
                    extra={"source_region_code": source_meta.get("region_code")},
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        if not settings.usajobs_api_key or not settings.usajobs_user_agent:
            raise RuntimeError("USAJOBS_API_KEY and USAJOBS_USER_AGENT must be configured in environment variables.")
        url = source_meta.get("feed_url") or source_meta.get("url") or "https://data.usajobs.gov/api/search?ResultsPerPage=25"
        headers = {
            "Authorization-Key": settings.usajobs_api_key,
            "User-Agent": settings.usajobs_user_agent,
            "Host": "data.usajobs.gov",
        }
        result = await compliant_get(
            url,
            client=client,
            headers=headers,
            allowed_hosts=source_meta.get("allowed_hosts") or ["data.usajobs.gov"],
            check_robots=False,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
        )
        return result.text, self.parse(result.text, source_meta)
