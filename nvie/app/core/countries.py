from __future__ import annotations

import re
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import yaml
from pydantic import BaseModel, Field, PrivateAttr

from app.core.config import settings


def _compile_alias_pattern(alias: str) -> re.Pattern[str]:
    norm = alias.strip().lower()
    prefix = r"(?<!\w)" if norm and (norm[0].isalnum() or norm[0] == "_") else ""
    suffix = r"(?!\w)" if norm and (norm[-1].isalnum() or norm[-1] == "_") else ""
    return re.compile(rf"{prefix}{re.escape(norm)}{suffix}")


class RegionConfig(BaseModel):
    code: str
    name: str
    type: str
    aliases: list[str] = Field(default_factory=list)


class CountryConfig(BaseModel):
    code: str
    name: str
    currency: str
    timezone: str
    languages: list[str]
    default_sources_csv: str | None = None
    official_domains: list[str] = Field(default_factory=list)
    govt_categories: list[str] = Field(default_factory=list)
    categories: list[str] = Field(default_factory=list)
    schedules: dict[str, str] = Field(default_factory=dict)
    regions: list[RegionConfig] = Field(default_factory=list)

    _regional_patterns: list[tuple[int, str, re.Pattern[str]]] = PrivateAttr(default_factory=list)
    _national_patterns: list[tuple[int, str, re.Pattern[str]]] = PrivateAttr(default_factory=list)

    def model_post_init(self, __context: Any) -> None:
        regional: list[tuple[int, str, re.Pattern[str]]] = []
        national: list[tuple[int, str, re.Pattern[str]]] = []
        for region in self.regions:
            target = national if region.type in {"national", "federal"} else regional
            for alias in region.aliases:
                cleaned = alias.strip().lower()
                if not cleaned:
                    continue
                target.append((len(cleaned), region.code, _compile_alias_pattern(cleaned)))
        # Match longer, more specific aliases first (e.g., "navi mumbai" before "mumbai").
        regional.sort(key=lambda item: item[0], reverse=True)
        national.sort(key=lambda item: item[0], reverse=True)
        self._regional_patterns = regional
        self._national_patterns = national

    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)

    def today_iso(self, now: datetime | None = None) -> str:
        dt = (now or datetime.now(self.tz())).astimezone(self.tz())
        return dt.date().isoformat()

    def is_govt_category(self, category: str) -> bool:
        return category in self.govt_categories

    def is_valid_category(self, category: str) -> bool:
        return category in self.categories

    def is_official_url(self, url: str | None) -> bool:
        if not url:
            return False
        parsed = urlparse(url.strip())
        if parsed.scheme.lower() != "https" or not parsed.hostname:
            return False
        if parsed.username or parsed.password:
            return False
        host = parsed.hostname.lower()
        return any(host == suffix.lstrip(".") or host.endswith(suffix) for suffix in self.official_domains)

    def default_national_region(self) -> str | None:
        for region in self.regions:
            if region.type in {"national", "federal"}:
                return region.code
        return None

    def match_region(self, text: str | None) -> str | None:
        if not text:
            return None
        hay = text.lower()
        for _, code, pattern in self._regional_patterns:
            if pattern.search(hay):
                return code
        for _, code, pattern in self._national_patterns:
            if pattern.search(hay):
                return code
        return None


class CountryRegistry:
    """Dynamically loads all YAML country configs without changing core code."""

    def __init__(self, config_dir: Path | None = None) -> None:
        self.config_dir = config_dir or settings.config_dir
        self._countries: dict[str, CountryConfig] = {}
        self.reload()

    def reload(self) -> None:
        loaded: dict[str, CountryConfig] = {}
        if self.config_dir.exists():
            for path in sorted(self.config_dir.glob("*.yaml")):
                data: dict[str, Any] = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
                cfg = CountryConfig(**data)
                loaded[cfg.code.upper()] = cfg
        self._countries = loaded

    def list_countries(self) -> list[CountryConfig]:
        return list(self._countries.values())

    def get(self, code: str) -> CountryConfig:
        key = (code or "").upper()
        if key not in self._countries:
            raise KeyError(f"Unsupported country code: {code}")
        return self._countries[key]

    def has(self, code: str) -> bool:
        return (code or "").upper() in self._countries

    def all_govt_categories(self) -> set[str]:
        out: set[str] = set()
        for cfg in self._countries.values():
            out.update(cfg.govt_categories)
        return out


@lru_cache(maxsize=1)
def get_country_registry() -> CountryRegistry:
    return CountryRegistry()
