from __future__ import annotations

import ipaddress
import re
from datetime import datetime, timezone
from typing import Iterable
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.stage_models import DiscoveredDomain

URL_RE = re.compile(r"https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:/[^\s\"'<>)]*)?", re.IGNORECASE)
IGNORED_DOMAINS = frozenset({
    "w3.org", "schema.org", "fonts.googleapis.com", "fonts.gstatic.com",
    "googletagmanager.com", "google-analytics.com", "facebook.com", "twitter.com",
    "x.com", "instagram.com", "youtube.com", "youtu.be", "t.me", "whatsapp.com",
    "bit.ly", "tinyurl.com", "goo.gl", "linkedin.com",
})


def _is_public_domain(host: str) -> bool:
    low = host.strip().lower().rstrip(".")
    if not low or "." not in low or low in {"localhost"} or low.endswith((".local", ".internal")):
        return False
    try:
        ipaddress.ip_address(low)
        return False  # reject raw IP literals
    except ValueError:
        pass
    return not any(low == d or low.endswith("." + d) for d in IGNORED_DOMAINS)


def extract_candidate_urls(text: str, known_hosts: Iterable[str] = ()) -> list[tuple[str, str]]:
    """Return unique (domain, sample_url) pairs not already present in the registry."""
    known = {h.strip().lower().lstrip(".") for h in known_hosts if h and h.strip()}
    found: dict[str, str] = {}
    for match in URL_RE.findall(text or ""):
        cleaned = match.rstrip(".,;:)]}>\"'")
        host = (urlparse(cleaned).hostname or "").lower()
        if not _is_public_domain(host):
            continue
        if any(host == k or host.endswith("." + k) for k in known):
            continue
        found.setdefault(host, cleaned)
    return sorted(found.items())


def queue_discovered_domains(
    session: Session,
    *,
    text: str,
    country_code: str,
    discovered_from_source: str,
    known_hosts: Iterable[str] = (),
) -> list[DiscoveredDomain]:
    """Always stage newly discovered domains as pending_review — never auto-enable."""
    added: list[DiscoveredDomain] = []
    for domain, sample_url in extract_candidate_urls(text, known_hosts):
        existing = session.execute(
            select(DiscoveredDomain).where(
                DiscoveredDomain.country_code == country_code.upper(),
                DiscoveredDomain.domain == domain,
            )
        ).scalar_one_or_none()
        if existing is not None:
            continue
        row = DiscoveredDomain(
            country_code=country_code.upper(),
            domain=domain,
            sample_url=sample_url,
            discovered_from_source=discovered_from_source,
            status="pending_review",
            discovered_at=datetime.now(timezone.utc),
        )
        session.add(row)
        added.append(row)
    session.commit()
    return added


def review_discovered_domain(
    session: Session,
    domain_id: str,
    *,
    decision: str,
    note: str | None = None,
) -> DiscoveredDomain:
    if decision not in {"approved", "rejected"}:
        raise ValueError("decision must be 'approved' or 'rejected'")
    row = session.get(DiscoveredDomain, domain_id)
    if row is None:
        raise KeyError(f"DiscoveredDomain not found: {domain_id}")
    row.status = decision
    row.review_note = note
    row.reviewed_at = datetime.now(timezone.utc)
    session.commit()
    return row
