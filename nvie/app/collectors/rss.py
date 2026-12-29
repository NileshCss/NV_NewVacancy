from __future__ import annotations

from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any

import feedparser

from app.collectors.base import BaseCollector, CollectedRecord, parse_iso_datetime
from app.collectors.compliance import compliant_get


def _parse_feed_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = parsedate_to_datetime(value)
        return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)
    except Exception:
        return parse_iso_datetime(value)


def _extract_entry_summary(entry: Any) -> str:
    summary = str(entry.get("summary") or entry.get("description") or "").strip()
    if summary:
        return summary
    contents = entry.get("content") or []
    if isinstance(contents, list):
        for item in contents:
            if isinstance(item, dict) and item.get("value"):
                return str(item["value"]).strip()
    return ""


class RSSCollector(BaseCollector):
    adapter_type = "rss"

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        upper = raw_payload.upper()
        if "<!DOCTYPE" in upper or "<!ENTITY" in upper:
            raise ValueError("Unsafe XML DOCTYPE/ENTITY declaration rejected")

        parsed = feedparser.parse(raw_payload)
        records: list[CollectedRecord] = []
        country = str(source_meta["country_code"]).upper()
        category = str(source_meta["category"])
        default_org = source_meta.get("organization") or source_meta.get("name")
        feed_url = source_meta.get("feed_url") or source_meta.get("url") or ""

        for entry in parsed.entries[:100]:
            title = str(entry.get("title") or "").strip()
            link = str(entry.get("link") or "").strip()
            if not title or not link:
                continue
            summary = _extract_entry_summary(entry)
            pub_dt = _parse_feed_dt(entry.get("published") or entry.get("updated"))
            records.append(
                CollectedRecord(
                    country_code=country,
                    category=category,
                    title=title,
                    organization=default_org,
                    raw_description=summary,
                    apply_url=link,
                    source_url=link or feed_url,
                    published_at=pub_dt,
                    extra={
                        "tags": [t.get("term") for t in entry.get("tags", []) if isinstance(t, dict) and t.get("term")],
                        "source_region_code": source_meta.get("region_code"),
                    },
                )
            )
        return records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        url = source_meta.get("feed_url") or source_meta.get("url")
        if not url:
            raise ValueError("Missing source URL for RSS collector")
        result = await compliant_get(
            url,
            client=client,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts"),
        )
        return result.text, self.parse(result.text, source_meta)
