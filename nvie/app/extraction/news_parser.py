from __future__ import annotations

import re
from datetime import datetime

from pydantic import BaseModel, Field

from app.collectors.base import CollectedRecord
from app.core.countries import get_country_registry
from app.extraction.code_parser import _truncate_summary, sanitize_untrusted_text

AI_LAUNCH_CUE_RE = re.compile(
    r"\b(?:ai\s+model|llm|large\s+language\s+model|open[\s\-]?weight|open[\s\-]?source\s+model|"
    r"launches?|released?|announces?\s+(?:new\s+)?(?:ai|model|api)|benchmark|foundation\s+model|"
    r"inference\s+engine|agentic|multimodal)\b",
    re.IGNORECASE,
)

TOPIC_TAGS: list[tuple[str, str]] = [
    ("AI Launch", r"\b(?:ai\s+model|launches?\s+.*ai|open[\s\-]?weight|foundation\s+model|new\s+model)\b"),
    ("LLM", r"\b(?:llm|large\s+language\s+model|gpt|claude|gemini|llama|mistral|qwen)\b"),
    ("OpenAI", r"\bopenai\b"),
    ("Anthropic", r"\banthropic\b"),
    ("Google AI", r"\b(?:google\s+deepmind|gemini|vertex\s+ai)\b"),
    ("Meta AI", r"\b(?:meta\s+ai|llama)\b"),
    ("Groq", r"\bgroq\b"),
    ("NVIDIA", r"\bnvidia\b"),
    ("Cloud", r"\b(?:aws|azure|google\s+cloud|cloud\s+computing|kubernetes)\b"),
    ("Cybersecurity", r"\b(?:cybersecurity|vulnerability|zero[\s\-]?day|breach|security)\b"),
    ("Semiconductors", r"\b(?:semiconductor|gpu|chip|chipmaker|npu)\b"),
    ("India Tech", r"\b(?:india|bengaluru|bangalore|hyderabad|upi|digital\s+india)\b"),
    ("Hiring", r"\b(?:hiring|jobs?|talent|engineering\s+team|workforce)\b"),
]

_COMPILED_TAGS: list[tuple[str, re.Pattern[str]]] = [
    (label, re.compile(pat, re.IGNORECASE)) for label, pat in TOPIC_TAGS
]


class ParsedArticle(BaseModel):
    country_code: str
    kind: str  # "tech_news" | "ai_launch"
    title: str
    original_summary: str
    tags: list[str] = Field(default_factory=list)
    source_name: str
    source_url: str
    published_at: datetime | None = None
    cleaned_text: str = ""
    stripped_injection_lines: int = 0
    needs_ai: bool = False


def extract_news_tags(text: str, extra_tags: list[str] | None = None) -> list[str]:
    tags: list[str] = []
    seen: set[str] = set()
    for raw in extra_tags or []:
        t = re.sub(r"\s+", " ", str(raw)).strip()[:40]
        if t and t.lower() not in seen:
            seen.add(t.lower())
            tags.append(t)
    for label, pattern in _COMPILED_TAGS:
        if pattern.search(text) and label.lower() not in seen:
            seen.add(label.lower())
            tags.append(label)
        if len(tags) >= 8:
            break
    return tags


def parse_article_record(record: CollectedRecord) -> ParsedArticle:
    """Deterministically extract a short factual news/AI-launch brief with source link preserved."""
    country_cfg = get_country_registry().get(record.country_code)
    clean_text, dropped = sanitize_untrusted_text(record.raw_description)
    dropped += int(record.extra.get("stripped_injection_lines") or 0)
    combined = f"{record.title}\n{clean_text}"

    if record.category == "ai_launch":
        kind = "ai_launch"
    elif AI_LAUNCH_CUE_RE.search(combined):
        kind = "ai_launch"
    else:
        kind = "tech_news"

    summary = _truncate_summary(clean_text, 320) or record.title.strip()[:320]
    tags = extract_news_tags(combined, extra_tags=record.extra.get("tags"))
    source_name = (record.organization or "External Source").strip()[:160]

    return ParsedArticle(
        country_code=country_cfg.code,
        kind=kind,
        title=record.title.strip()[:300],
        original_summary=summary,
        tags=tags,
        source_name=source_name,
        source_url=record.source_url.strip(),
        published_at=record.published_at,
        cleaned_text=clean_text,
        stripped_injection_lines=dropped,
        needs_ai=bool(clean_text and len(clean_text) >= 180),
    )
