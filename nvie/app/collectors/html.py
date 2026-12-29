from __future__ import annotations

import re
from typing import Any
from urllib.parse import urljoin, urlparse

from app.collectors.base import BaseCollector, CollectedRecord
from app.collectors.compliance import (
    DEFAULT_MAX_TEXT_BYTES,
    ComplianceError,
    _respect_rate_limit,
    assert_allowed_host,
    assert_public_global_host_async,
    compliant_get,
    detect_access_gate,
    ensure_robots_allowed,
    is_safe_public_https_url,
)
from app.collectors.pdf import PDFNotificationCollector
from app.core.config import settings
from app.core.countries import get_country_registry
from app.extraction.code_parser import sanitize_untrusted_text
from app.extraction.govt_parser import extract_govt_fields, parse_flexible_date

try:
    from scrapy import Selector  # type: ignore
except ImportError:
    try:
        from parsel import Selector  # type: ignore
    except ImportError:
        Selector = None  # type: ignore

HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
NOISY_BLOCKS_RE = re.compile(
    r"<(?:script|style|noscript|iframe)[^>]*>.*?</(?:script|style|noscript|iframe)>",
    re.IGNORECASE | re.DOTALL,
)
NAV_FOOTER_RE = re.compile(
    r"<(?:nav|footer)[^>]*>.*?</(?:nav|footer)>",
    re.IGNORECASE | re.DOTALL,
)

RECRUITMENT_CUE_RE = re.compile(
    r"\b(?:recruitment|vacancy|vacancies|advt|advertisement|notification|exam|examination|"
    r"bulletin|career|jobs?|apply|posts?|apprentice|fellow|assistant|officer|engineer|clerk|constable)\b",
    re.IGNORECASE,
)
NOTIF_LINK_CUE_RE = re.compile(
    r"(?:\.pdf(?:\?|$)|notification|advt|advertisement|notice|bulletin|circular|corrigendum)",
    re.IGNORECASE,
)
APPLY_LINK_CUE_RE = re.compile(r"\b(?:apply\s+online|apply\s+now|register\s+online|application\s+form)\b", re.IGNORECASE)
IGNORED_SCHEMES_RE = re.compile(r"^(?:javascript|mailto|tel|data|vbscript):", re.IGNORECASE)

MAX_HTML_RECORDS = 150
MAX_FOLLOW_PDFS_HARD_CAP = 10


def _require_selector(html_text: str) -> Any:
    if Selector is None:
        raise RuntimeError("Scrapy (or parsel) is required for HTML extraction.")
    return Selector(text=html_text)


def _norm_ws(value: str | None) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def _resolve_link(base_url: str, href: str | None) -> str | None:
    raw = (href or "").strip()
    if not raw or raw.startswith("#") or IGNORED_SCHEMES_RE.match(raw):
        return None
    resolved = urljoin(base_url, raw) if base_url else raw
    parsed = urlparse(resolved)
    if parsed.scheme not in {"http", "https"}:
        return None
    return resolved


def _is_pdf_enrichment_allowed(url: str, source_meta: dict[str, Any], country_cfg: Any) -> bool:
    if not is_safe_public_https_url(url):
        return False
    if country_cfg.is_official_url(url):
        return True
    host = (urlparse(url).hostname or "").lower()
    allowed = [h.strip().lower().lstrip(".") for h in (source_meta.get("allowed_hosts") or []) if h and h.strip()]
    return any(host == entry or host.endswith(f".{entry}") for entry in allowed)


async def _render_html_with_playwright(url: str, source_meta: dict[str, Any], client: Any) -> tuple[str, str]:
    """Opt-in headless rendering strictly gated by allow_playwright=True and full compliance checks."""
    if not source_meta.get("allow_playwright"):
        raise ComplianceError(
            "PLAYWRIGHT_NOT_PERMITTED",
            "Playwright rendering is disabled unless source.allow_playwright=True is explicitly approved.",
        )

    await assert_public_global_host_async(url)
    assert_allowed_host(url, source_meta.get("allowed_hosts"))
    await ensure_robots_allowed(url, client=client, user_agent=settings.nvie_user_agent)
    host = (urlparse(url).hostname or "").lower()
    await _respect_rate_limit(host, int(source_meta.get("rate_limit_rpm") or settings.nvie_default_host_rpm))

    try:
        from playwright.async_api import async_playwright  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Playwright is not installed. Install optional playwright only when needed.") from exc

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        try:
            context = await browser.new_context(user_agent=settings.nvie_user_agent, java_script_enabled=True)
            page = await context.new_page()

            async def _route_guard(route: Any) -> None:
                req = route.request
                if req.resource_type in {"image", "media", "font"}:
                    await route.abort()
                    return
                if not is_safe_public_https_url(req.url):
                    await route.abort()
                    return
                await route.continue_()

            await page.route("**/*", _route_guard)
            response = await page.goto(url, wait_until="domcontentloaded", timeout=25_000)
            status_code = response.status if response else 200
            final_url = page.url or url
            html_text = await page.content()
            if len(html_text.encode("utf-8", errors="ignore")) > DEFAULT_MAX_TEXT_BYTES:
                raise ComplianceError("RESPONSE_TOO_LARGE", "Rendered HTML exceeded byte limit")
            gate = detect_access_gate(status_code, html_text)
            if gate:
                raise ComplianceError(gate, f"Stopped without bypassing gate ({gate}) on {host}")
            if status_code >= 400:
                raise ComplianceError(f"HTTP_{status_code}", f"Rendered page returned HTTP {status_code}")
            return final_url, html_text
        finally:
            await browser.close()


class HTMLGovtCollector(BaseCollector):
    adapter_type = "html"

    def _parse_configured(
        self,
        raw_html: str,
        source_meta: dict[str, Any],
        cfg: dict[str, Any],
    ) -> list[CollectedRecord]:
        cleaned_html = NOISY_BLOCKS_RE.sub(" ", HTML_COMMENT_RE.sub(" ", raw_html))
        sel = _require_selector(cleaned_html)
        country_code = str(source_meta["country_code"]).upper()
        country_cfg = get_country_registry().get(country_code)
        category = str(source_meta["category"])
        base_url = str(source_meta.get("feed_url") or source_meta.get("url") or "").strip()
        default_org = source_meta.get("organization") or source_meta.get("name")

        records: list[CollectedRecord] = []
        seen: set[tuple[str, str]] = set()
        for row in sel.css(cfg["row_selector"])[:MAX_HTML_RECORDS]:
            row_html = row.get() or ""
            row_text, dropped = sanitize_untrusted_text(row_html)
            if not row_text:
                continue

            title = _norm_ws(" ".join(row.css(cfg["title_selector"] + "::text").getall())) if cfg.get("title_selector") else ""
            if not title:
                title = _norm_ws(row.css("a::text").get())
            if not title:
                continue

            link_href = row.css(cfg["link_selector"] + "::attr(href)").get() if cfg.get("link_selector") else row.css("a::attr(href)").get()
            pdf_href = row.css(cfg["pdf_selector"] + "::attr(href)").get() if cfg.get("pdf_selector") else None
            apply_href = row.css(cfg["apply_selector"] + "::attr(href)").get() if cfg.get("apply_selector") else None

            resolved_link = _resolve_link(base_url, link_href)
            resolved_pdf = _resolve_link(base_url, pdf_href)
            resolved_apply = _resolve_link(base_url, apply_href) or resolved_link or resolved_pdf or base_url

            notif_url = resolved_pdf
            if not notif_url and resolved_link and NOTIF_LINK_CUE_RE.search(resolved_link):
                notif_url = resolved_link

            govt = extract_govt_fields(row_text, country_cfg)
            pub_raw = _norm_ws(" ".join(row.css(cfg["date_selector"] + "::text").getall())) if cfg.get("date_selector") else ""
            dl_raw = _norm_ws(" ".join(row.css(cfg["deadline_selector"] + "::text").getall())) if cfg.get("deadline_selector") else ""
            advt_raw = _norm_ws(" ".join(row.css(cfg["advt_selector"] + "::text").getall())) if cfg.get("advt_selector") else ""

            published_at = parse_flexible_date(pub_raw, country_cfg, end_of_day=False) if pub_raw else govt.published_at
            deadline_at = parse_flexible_date(dl_raw, country_cfg, end_of_day=True) if dl_raw else govt.deadline_at
            advt_no = advt_raw or govt.advertisement_no

            dedupe_key = (title.lower(), notif_url or resolved_apply)
            if dedupe_key in seen:
                continue
            seen.add(dedupe_key)

            records.append(
                CollectedRecord(
                    country_code=country_code,
                    category=category,
                    title=title[:280],
                    organization=default_org,
                    advertisement_no=advt_no[:120] if advt_no else None,
                    vacancies_count=govt.vacancies_count,
                    salary_text=govt.salary_text,
                    eligibility_text=govt.eligibility_text,
                    raw_description=row_text,
                    apply_url=resolved_apply,
                    notification_url=notif_url,
                    source_url=base_url or resolved_apply,
                    published_at=published_at,
                    deadline_at=deadline_at,
                    extra={
                        "source_region_code": source_meta.get("region_code"),
                        "stripped_injection_lines": dropped,
                        "parser_mode": "css_config",
                    },
                )
            )
        return records

    def _parse_heuristic(self, raw_html: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        stripped = NAV_FOOTER_RE.sub(" ", NOISY_BLOCKS_RE.sub(" ", HTML_COMMENT_RE.sub(" ", raw_html)))
        sel = _require_selector(stripped)
        country_code = str(source_meta["country_code"]).upper()
        country_cfg = get_country_registry().get(country_code)
        category = str(source_meta["category"])
        base_url = str(source_meta.get("feed_url") or source_meta.get("url") or "").strip()
        default_org = source_meta.get("organization") or source_meta.get("name")

        candidates = sel.css("table tbody tr, table tr, article, .notice, .recruitment, .vacancy, li")
        records: list[CollectedRecord] = []
        seen: set[tuple[str, str]] = set()

        for node in candidates:
            if len(records) >= MAX_HTML_RECORDS:
                break
            anchors = node.css("a[href]")
            if not anchors:
                continue

            row_text, dropped = sanitize_untrusted_text(node.get() or "")
            if not row_text or len(row_text) < 12:
                continue

            notif_url: str | None = None
            apply_url: str | None = None
            primary_url: str | None = None
            primary_title = ""

            for a in anchors:
                href = _resolve_link(base_url, a.attrib.get("href"))
                if not href:
                    continue
                label = _norm_ws(" ".join(a.css("::text").getall()))
                low_label = label.lower()

                if APPLY_LINK_CUE_RE.search(low_label):
                    if apply_url is None:
                        apply_url = href
                    continue

                is_pdf = href.lower().split("?")[0].endswith(".pdf")
                if is_pdf or NOTIF_LINK_CUE_RE.search(href) or NOTIF_LINK_CUE_RE.search(low_label):
                    if notif_url is None or (is_pdf and not notif_url.lower().split("?")[0].endswith(".pdf")):
                        notif_url = href

                if primary_url is None and len(label) >= 8 and not APPLY_LINK_CUE_RE.search(low_label):
                    primary_url = href
                    primary_title = label

            if not notif_url and not RECRUITMENT_CUE_RE.search(row_text):
                continue

            # Prefer explicit heading/title cell text over generic "Download PDF" link text.
            title = primary_title
            if not title or re.fullmatch(r"(?:download|pdf|view|click here|notification|details|link)", title.lower()):
                text_candidates = [
                    _norm_ws(t)
                    for t in node.css("h1::text, h2::text, h3::text, h4::text, .title::text, td::text").getall()
                ] + [_norm_ws(line) for line in row_text.splitlines()]
                for candidate in text_candidates:
                    if 8 <= len(candidate) <= 220 and not re.fullmatch(
                        r"(?:advt\.?\s*no\.?\s*[\w/\-.]+|[\d./\-]+|download|pdf|apply(?:\s+online)?)",
                        candidate.lower(),
                    ):
                        title = candidate
                        break

            if not title or len(title) < 6:
                continue
            final_apply = apply_url or primary_url or notif_url or base_url
            if not final_apply:
                continue

            dedupe_key = (title.lower(), notif_url or final_apply)
            if dedupe_key in seen:
                continue
            seen.add(dedupe_key)

            govt = extract_govt_fields(row_text, country_cfg)
            records.append(
                CollectedRecord(
                    country_code=country_code,
                    category=category,
                    title=title[:280],
                    organization=default_org,
                    advertisement_no=govt.advertisement_no,
                    vacancies_count=govt.vacancies_count,
                    salary_text=govt.salary_text,
                    eligibility_text=govt.eligibility_text,
                    raw_description=row_text,
                    apply_url=final_apply,
                    notification_url=notif_url,
                    source_url=base_url or final_apply,
                    published_at=govt.published_at,
                    deadline_at=govt.deadline_at,
                    extra={
                        "source_region_code": source_meta.get("region_code"),
                        "stripped_injection_lines": dropped,
                        "parser_mode": "heuristic",
                    },
                )
            )
        return records

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        crawl_cfg = source_meta.get("crawl_config") or {}
        if isinstance(crawl_cfg, dict) and crawl_cfg.get("row_selector"):
            return self._parse_configured(raw_payload, source_meta, crawl_cfg)
        return self._parse_heuristic(raw_payload, source_meta)

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        url = source_meta.get("feed_url") or source_meta.get("url")
        if not url:
            raise ValueError("Missing source URL for HTML collector")

        if source_meta.get("allow_playwright"):
            final_url, html_text = await _render_html_with_playwright(url, source_meta, client)
        else:
            result = await compliant_get(
                url,
                client=client,
                rate_limit_rpm=source_meta.get("rate_limit_rpm"),
                allowed_hosts=source_meta.get("allowed_hosts"),
            )
            final_url, html_text = result.url, result.text

        meta = {**source_meta, "url": final_url, "feed_url": final_url}
        records = self.parse(html_text, meta)

        crawl_cfg = source_meta.get("crawl_config") or {}
        if isinstance(crawl_cfg, dict) and crawl_cfg.get("follow_pdfs") and records:
            country_cfg = get_country_registry().get(str(source_meta["country_code"]).upper())
            max_pdfs = min(max(1, int(crawl_cfg.get("max_pdfs", 5))), MAX_FOLLOW_PDFS_HARD_CAP)
            pdf_collector = PDFNotificationCollector()
            fetched_pdfs = 0
            for rec in records:
                if fetched_pdfs >= max_pdfs:
                    break
                if not rec.notification_url or not rec.notification_url.lower().split("?")[0].endswith(".pdf"):
                    continue
                if not _is_pdf_enrichment_allowed(rec.notification_url, source_meta, country_cfg):
                    continue
                try:
                    pdf_meta = {
                        **source_meta,
                        "url": rec.notification_url,
                        "feed_url": rec.notification_url,
                        "apply_url": rec.apply_url,
                    }
                    pdf_text, pdf_recs = await pdf_collector.fetch_and_parse(pdf_meta, client)
                    fetched_pdfs += 1
                except (ComplianceError, RuntimeError, ValueError):
                    continue
                if not pdf_recs:
                    continue
                detail = pdf_recs[0]
                if detail.extra.get("scanned_pdf_manual_review"):
                    rec.extra["scanned_pdf_manual_review"] = True
                    continue
                # Fill ONLY missing structured fields from the official PDF without overwriting HTML values.
                if not rec.advertisement_no and detail.advertisement_no:
                    rec.advertisement_no = detail.advertisement_no
                if rec.vacancies_count is None and detail.vacancies_count is not None:
                    rec.vacancies_count = detail.vacancies_count
                if not rec.salary_text and detail.salary_text:
                    rec.salary_text = detail.salary_text
                if not rec.eligibility_text and detail.eligibility_text:
                    rec.eligibility_text = detail.eligibility_text
                if rec.published_at is None and detail.published_at is not None:
                    rec.published_at = detail.published_at
                if rec.deadline_at is None and detail.deadline_at is not None:
                    rec.deadline_at = detail.deadline_at
                if pdf_text and len(pdf_text) > len(rec.raw_description):
                    rec.raw_description = f"{rec.raw_description}\n\n{pdf_text[:6000]}"

        return html_text, records


def build_scrapy_spider(source_meta: dict[str, Any]) -> type[Any]:
    """Create a standalone Scrapy spider class reusing HTMLGovtCollector.parse() for CLI crawls."""
    import scrapy  # type: ignore

    url = str(source_meta.get("feed_url") or source_meta.get("url") or "")
    host = (urlparse(url).hostname or "").lower()

    class GovtNoticeSpider(scrapy.Spider):
        name = f"nvie_govt_{re.sub(r'[^a-z0-9_]+', '_', str(source_meta.get('name') or 'portal').lower())}"
        allowed_domains = [host] if host else []
        start_urls = [url] if url else []
        custom_settings = {
            "ROBOTSTXT_OBEY": True,
            "USER_AGENT": settings.nvie_user_agent,
            "DOWNLOAD_DELAY": max(1.0, 60.0 / max(1, int(source_meta.get("rate_limit_rpm") or settings.nvie_default_host_rpm))),
            "CONCURRENT_REQUESTS_PER_DOMAIN": 1,
            "REDIRECT_MAX_TIMES": 5,
        }

        def parse(self, response: Any) -> Any:
            collector = HTMLGovtCollector()
            meta = {**source_meta, "url": response.url, "feed_url": response.url}
            for rec in collector.parse(response.text, meta):
                yield rec.model_dump(mode="json")

    return GovtNoticeSpider
