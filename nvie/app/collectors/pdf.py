from __future__ import annotations

import re
from typing import Any

from app.collectors.base import BaseCollector, CollectedRecord
from app.collectors.compliance import (
    DEFAULT_MAX_PDF_BYTES,
    ComplianceError,
    compliant_get_bytes,
    detect_access_gate,
)
from app.core.countries import get_country_registry
from app.extraction.code_parser import sanitize_untrusted_text
from app.extraction.govt_parser import extract_govt_fields

MAX_PDF_PAGES = 30
MIN_SELECTABLE_TEXT_CHARS = 40

POST_TITLE_LABEL_RE = re.compile(
    r"^\s*(?:name\s+of\s+(?:the\s+)?post|post\s+name|position\s+title|subject|title)[:\s\-]+(.+)$",
    re.IGNORECASE | re.MULTILINE,
)
RECRUITMENT_HEADING_RE = re.compile(
    r"\b(?:recruitment\s+(?:of|for)|combined\s+[a-z\s]+examination|vacancy\s+notice\s+for)\s+[^\n]{4,140}",
    re.IGNORECASE,
)
BOILERPLATE_LINE_RE = re.compile(
    r"^(?:page\s+\d+|government\s+of\s+india|ministry\s+of|dated?\s*[:\-]|advt\.?\s*no\.?|\d+[./\-]\d+[./\-]\d+)$",
    re.IGNORECASE,
)


def _extract_pdf_text_fallback(pdf_bytes: bytes, *, max_pages: int = MAX_PDF_PAGES) -> tuple[str, int, bool]:
    """Pure-Python fallback when PyMuPDF native DLLs cannot load (supports uncompressed/FlateDecode streams)."""
    import io
    import zlib

    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(io.BytesIO(pdf_bytes))
        page_count = len(reader.pages)
        chunks = []
        for idx in range(min(page_count, max(1, max_pages))):
            txt = (reader.pages[idx].extract_text() or "").strip()
            if txt:
                chunks.append(txt)
        extracted = "\n\n".join(chunks).strip()
        is_scanned = page_count > 0 and len("".join(extracted.split())) < MIN_SELECTABLE_TEXT_CHARS
        return extracted, page_count, is_scanned
    except Exception:
        pass

    page_matches = re.findall(rb"/Type\s*/Page(?![sA-Za-z])", pdf_bytes)
    page_count = max(1, len(page_matches))
    lines: list[str] = []
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, re.DOTALL):
        chunk = match.group(1)
        try:
            chunk = zlib.decompress(chunk)
        except Exception:
            pass
        if b"BT" not in chunk or b"ET" not in chunk:
            continue
        for block in re.findall(rb"BT(.*?)ET", chunk, re.DOTALL):
            for lit in re.findall(rb"\((?:\\.|[^\\)])*\)", block):
                raw_s = lit[1:-1]
                raw_s = raw_s.replace(rb"\(", b"(").replace(rb"\)", b")").replace(rb"\\", b"\\")
                decoded = raw_s.decode("latin-1", errors="ignore").strip()
                if decoded:
                    lines.append(decoded)
    extracted = "\n".join(lines).strip()
    is_scanned = page_count > 0 and len("".join(extracted.split())) < MIN_SELECTABLE_TEXT_CHARS
    return extracted, page_count, is_scanned


def extract_pdf_text_bytes(pdf_bytes: bytes, *, max_pages: int = MAX_PDF_PAGES) -> tuple[str, int, bool]:
    """Extract selectable text from an official PDF via PyMuPDF (fitz), with safe fallback."""
    if len(pdf_bytes) > DEFAULT_MAX_PDF_BYTES:
        raise ComplianceError(
            "RESPONSE_TOO_LARGE",
            f"PDF payload exceeds {DEFAULT_MAX_PDF_BYTES} byte limit",
        )
    if not pdf_bytes.startswith(b"%PDF-"):
        snippet = pdf_bytes[:25_000].decode("utf-8", errors="ignore")
        gate = detect_access_gate(200, snippet)
        if gate:
            raise ComplianceError(gate, f"Expected PDF but encountered gate: {gate}")
        raise ComplianceError("INVALID_PDF_CONTENT", "Downloaded content does not start with %PDF- magic header")

    try:
        import fitz  # type: ignore  # PyMuPDF
    except (ImportError, OSError):
        return _extract_pdf_text_fallback(pdf_bytes, max_pages=max_pages)

    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        page_count = int(doc.page_count)
        pages_to_read = min(page_count, max(1, max_pages))
        chunks: list[str] = []
        for idx in range(pages_to_read):
            page_text = doc.load_page(idx).get_text("text") or ""
            if page_text.strip():
                chunks.append(page_text)
        extracted = "\n\n".join(chunks).strip()
        is_scanned = page_count > 0 and len("".join(extracted.split())) < MIN_SELECTABLE_TEXT_CHARS
        return extracted, page_count, is_scanned
    finally:
        doc.close()


def _infer_pdf_title(clean_text: str, source_meta: dict[str, Any]) -> str:
    m_lbl = POST_TITLE_LABEL_RE.search(clean_text)
    if m_lbl:
        return re.sub(r"\s+", " ", m_lbl.group(1)).strip()[:200]
    m_rec = RECRUITMENT_HEADING_RE.search(clean_text)
    if m_rec:
        return re.sub(r"\s+", " ", m_rec.group(0)).strip()[:200]
    for line in clean_text.splitlines():
        compact = re.sub(r"\s+", " ", line).strip()
        if 8 <= len(compact) <= 180 and not BOILERPLATE_LINE_RE.match(compact):
            if any(ch.isalpha() for ch in compact):
                return compact
    return str(source_meta.get("name") or "Government Notification")[:200]


class PDFNotificationCollector(BaseCollector):
    adapter_type = "pdf"

    def parse_text_notification(
        self,
        raw_text: str,
        source_meta: dict[str, Any],
        *,
        scanned_pdf: bool = False,
        page_count: int | None = None,
    ) -> list[CollectedRecord]:
        country_code = str(source_meta["country_code"]).upper()
        country_cfg = get_country_registry().get(country_code)
        category = str(source_meta["category"])
        pdf_url = str(source_meta.get("feed_url") or source_meta.get("url") or "").strip()
        if not pdf_url:
            raise ValueError("Missing notification PDF URL in source metadata")

        clean_text, dropped = sanitize_untrusted_text(raw_text)
        if scanned_pdf:
            return [
                CollectedRecord(
                    country_code=country_code,
                    category=category,
                    title=str(source_meta.get("name") or "Scanned Government Notification")[:200],
                    organization=source_meta.get("organization") or source_meta.get("name"),
                    raw_description="",
                    apply_url=pdf_url,
                    notification_url=pdf_url,
                    source_url=pdf_url,
                    extra={
                        "source_region_code": source_meta.get("region_code"),
                        "scanned_pdf_manual_review": True,
                        "page_count": page_count,
                        "stripped_injection_lines": dropped,
                    },
                )
            ]

        if not clean_text:
            return []

        govt = extract_govt_fields(clean_text, country_cfg)
        title = _infer_pdf_title(clean_text, source_meta)
        return [
            CollectedRecord(
                country_code=country_code,
                category=category,
                title=title,
                organization=source_meta.get("organization") or source_meta.get("name"),
                advertisement_no=govt.advertisement_no,
                vacancies_count=govt.vacancies_count,
                salary_text=govt.salary_text,
                eligibility_text=govt.eligibility_text,
                raw_description=clean_text,
                apply_url=str(source_meta.get("apply_url") or pdf_url),
                notification_url=pdf_url,
                source_url=pdf_url,
                published_at=govt.published_at,
                deadline_at=govt.deadline_at,
                extra={
                    "source_region_code": source_meta.get("region_code"),
                    "scanned_pdf_manual_review": False,
                    "page_count": page_count,
                    "stripped_injection_lines": dropped,
                },
            )
        ]

    def parse(self, raw_payload: str, source_meta: dict[str, Any]) -> list[CollectedRecord]:
        """Parse already-extracted PDF text deterministically."""
        return self.parse_text_notification(raw_payload, source_meta)

    def parse_pdf_bytes(self, pdf_bytes: bytes, source_meta: dict[str, Any]) -> tuple[str, list[CollectedRecord]]:
        extracted, page_count, is_scanned = extract_pdf_text_bytes(pdf_bytes)
        records = self.parse_text_notification(
            extracted,
            source_meta,
            scanned_pdf=is_scanned,
            page_count=page_count,
        )
        return extracted, records

    async def fetch_and_parse(self, source_meta: dict[str, Any], client: Any) -> tuple[str, list[CollectedRecord]]:
        url = source_meta.get("feed_url") or source_meta.get("url")
        if not url:
            raise ValueError("Missing source URL for PDF collector")
        result = await compliant_get_bytes(
            url,
            client=client,
            rate_limit_rpm=source_meta.get("rate_limit_rpm"),
            allowed_hosts=source_meta.get("allowed_hosts"),
            max_bytes=DEFAULT_MAX_PDF_BYTES,
        )
        meta_with_final = {**source_meta, "url": result.url, "feed_url": result.url}
        return self.parse_pdf_bytes(result.data, meta_with_final)
