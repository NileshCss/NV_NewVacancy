#!/usr/bin/env python3
"""Run a read-only live source test against one permitted public endpoint (NVIE Phases 1-5)."""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx

from app.collectors.registry import get_collector
from app.extraction.code_parser import parse_record_deterministic
from app.extraction.hiring_intel import parse_hiring_signal
from app.extraction.news_parser import parse_article_record
from app.extraction.offer_parser import parse_offer_record
from app.verification.content_verifier import verify_article, verify_hiring_signal, verify_offer
from app.verification.verifier import verify_parsed_job


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--adapter",
        default="greenhouse",
        choices=["rss", "greenhouse", "lever", "ashby", "smartrecruiters", "html", "pdf"],
    )
    parser.add_argument("--url", default="https://boards-api.greenhouse.io/v1/boards/gitlab/jobs")
    parser.add_argument("--country", default="US")
    parser.add_argument("--category", default="us_private")
    parser.add_argument("--org", default="GitLab")
    parser.add_argument("--allow-playwright", action="store_true", default=False)
    parser.add_argument("--follow-pdfs", action="store_true", default=False)
    args = parser.parse_args()

    meta = {
        "country_code": args.country,
        "category": args.category,
        "name": args.org,
        "organization": args.org,
        "url": args.url,
        "feed_url": args.url,
        "rate_limit_rpm": 5,
        "allow_playwright": bool(args.allow_playwright),
        "crawl_config": {"follow_pdfs": bool(args.follow_pdfs), "max_pdfs": 3},
    }
    collector = get_collector(args.adapter)
    async with httpx.AsyncClient() as client:
        _, records = await collector.fetch_and_parse(meta, client)

    print(f"Fetched & parsed {len(records)} records from {args.url} (adapter={args.adapter}, category={args.category})")
    for rec in records[:5]:
        if args.category in {"tech_news", "ai_launch"}:
            art = parse_article_record(rec)
            ver = verify_article(art, source_is_approved=True)
            print(f" - [{art.kind}] {art.title} | tags={art.tags} | score={ver.confidence_score} | status={ver.recommended_status}")
        elif args.category == "free_offers":
            off = parse_offer_record(rec)
            ver = verify_offer(off, source_is_approved=True)
            print(f" - [{off.offer_label}] {off.title} | expires={off.expires_at} | score={ver.confidence_score} | status={ver.recommended_status}")
        elif args.category == "hiring_trends":
            sig = parse_hiring_signal(rec)
            ver = verify_hiring_signal(sig, source_is_approved=True)
            print(f" - [{sig.signal_type}] {sig.company_name}: {sig.summary[:80]} | status={ver.recommended_status}")
        else:
            parsed = parse_record_deterministic(rec)
            ver = verify_parsed_job(parsed, source_is_approved=True)
            print(
                f" - {parsed.title} | cat={parsed.category} | region={parsed.region_code} | skills={parsed.skills[:5]} "
                f"| exp={parsed.experience_text} | score={ver.confidence_score} | status={ver.recommended_status}"
            )


if __name__ == "__main__":
    asyncio.run(main())
