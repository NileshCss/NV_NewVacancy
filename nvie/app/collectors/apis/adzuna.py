from __future__ import annotations

import json
from typing import Any

from app.collectors.base import BaseCollector, CollectedRecord, parse_iso_datetime
from app.collectors.compliance import compliant_get
from app.core.config import settings
from app.core.countries import get_country_registry


def _safe_int(val: Any) -> int | None:
    if val is None or val == "":
        return None
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return None


class AdzunaCollector(BaseCollector):
    adapter_type = "adzuna"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        data = json.loads(raw_payload)
        rows = data.get("results", []) if isinstance(data, dict) else []
        records: list[CollectedRecord] = []
        country_code = str(source_meta["country_code"]).upper()
        currency = get_country_registry().get(country_code).currency
        for row in rows[:200]:
            title = str(row.get("title") or "").strip()
            url = str(row.get("redirect_url") or "").strip()
            if not title or not url:
                continue
            s_min, s_max = _safe_int(row.get("salary_min")), _safe_int(row.get("salary_max"))
            salary_text = None
            if s_min is not None and s_max is not None:
                salary_text = f"{currency} {s_min:,} - {s_max:,}"
            elif s_min is not None:
                salary_text = f"{currency} {s_min:,}+"
            records.append(
                CollectedRecord(
                    country_code=country_code,
                    category=str(source_meta["category"]),
                    title=title,
                    organization=(row.get("company") or {}).get("display_name") or source_meta.get("organization"),
                    location_text=(row.get("location") or {}).get("display_name"),
                    employment_type=row.get("contract_time") or row.get("contract_type"),
                    salary_text=salary_text,
                    raw_description=str(row.get("description") or ""),
                    apply_url=url,
                    source_url=url,
                    published_at=parse_iso_datetime(row.get("created")),
                    extra={"source_region_code": source_meta.get("region_code")},
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        if not settings.adzuna_app_id or not settings.adzuna_app_key:
            raise RuntimeError("ADZUNA_APP_ID and ADZUNA_APP_KEY must be configured in environment variables.")
        base = source_meta.get("feed_url") or source_meta.get("url")
        if not base:
            raise ValueError("Missing source URL for Adzuna collector")
        sep = "&" if "?" in base else "?"
        url = f"{base}{sep}app_id={settings.adzuna_app_id}&app_key={settings.adzuna_app_key}"
        result = await compliant_get(
            url,
            client=client,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts"),
            check_robots=False,
        )
        return result.text, self.parse(result.text, source_meta)
