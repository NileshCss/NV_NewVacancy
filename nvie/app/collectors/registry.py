from __future__ import annotations

from app.collectors.apis.adzuna import AdzunaCollector
from app.collectors.apis.ashby import AshbyCollector
from app.collectors.apis.greenhouse import GreenhouseCollector
from app.collectors.apis.jooble import JoobleCollector
from app.collectors.apis.lever import LeverCollector
from app.collectors.apis.smartrecruiters import SmartRecruitersCollector
from app.collectors.apis.usajobs import USAJobsCollector
from app.collectors.base import BaseCollector
from app.collectors.html import HTMLGovtCollector
from app.collectors.pdf import PDFNotificationCollector
from app.collectors.rss import RSSCollector

_PHASE1_ADAPTERS: dict[str, type[BaseCollector]] = {
    "rss": RSSCollector,
    "greenhouse": GreenhouseCollector,
    "lever": LeverCollector,
    "ashby": AshbyCollector,
    "smartrecruiters": SmartRecruitersCollector,
    "adzuna": AdzunaCollector,
    "jooble": JoobleCollector,
    "usajobs": USAJobsCollector,
}

_ADAPTERS: dict[str, type[BaseCollector]] = {
    **_PHASE1_ADAPTERS,
    "html": HTMLGovtCollector,
    "pdf": PDFNotificationCollector,
}


def get_collector(adapter_type: str) -> BaseCollector:
    key = (adapter_type or "").lower()
    cls = _ADAPTERS.get(key)
    if cls is None:
        raise ValueError(f"Unknown collector adapter_type: '{adapter_type}'")
    return cls()


def supported_phase1_adapters() -> list[str]:
    return sorted(_PHASE1_ADAPTERS.keys())


def supported_adapters() -> list[str]:
    return sorted(_ADAPTERS.keys())
