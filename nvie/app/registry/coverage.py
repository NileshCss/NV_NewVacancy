"""Jurisdiction coverage (28 Indian states + 8 UTs + central + US) and staged batch progress."""

from __future__ import annotations

from typing import Any

from app.core.countries import get_country_registry

EXPANSION_BATCHES = (5, 25, 100, 250, 500, 800)


def build_jurisdiction_coverage(sources: list[dict[str, Any]], country_code: str = "IN") -> dict[str, Any]:
    cfg = get_country_registry().get(country_code)
    by_region: dict[str, list[dict[str, Any]]] = {}
    for s in sources:
        if str(s.get("country") or s.get("country_code") or "").upper() != cfg.code:
            continue
        reg = str(s.get("state_ut") or s.get("region_code") or "")
        by_region.setdefault(reg, []).append(s)

    states: list[dict[str, Any]] = []
    uts: list[dict[str, Any]] = []
    other: list[dict[str, Any]] = []

    for r in cfg.regions:
        rows = by_region.get(r.code, [])
        healthy = sum(1 for x in rows if x.get("health") == "healthy" or x.get("health_status") == "healthy")
        stale = sum(1 for x in rows if x.get("health") == "stale" or x.get("health_status") == "stale")
        status = "verified" if healthy > 0 else ("stale" if stale > 0 else ("discovered_disabled" if rows else "missing"))
        entry = {
            "code": r.code,
            "name": r.name,
            "type": r.type,
            "status": status,
            "total_sources": len(rows),
            "healthy_sources": healthy,
            "stale_sources": stale,
        }
        if r.type == "state":
            states.append(entry)
        elif r.type == "ut":
            uts.append(entry)
        else:
            other.append(entry)

    all_country_sources = [s for s in sources if str(s.get("country") or s.get("country_code") or "").upper() == cfg.code]
    total_healthy = sum(1 for x in all_country_sources if x.get("health") == "healthy" or x.get("health_status") == "healthy")
    next_batch = next((b for b in EXPANSION_BATCHES if total_healthy < b), 800)

    return {
        "country": cfg.code,
        "states_count": len(states),
        "uts_count": len(uts),
        "states_verified": sum(1 for x in states if x["status"] == "verified"),
        "states_missing": sum(1 for x in states if x["status"] == "missing"),
        "uts_verified": sum(1 for x in uts if x["status"] == "verified"),
        "uts_missing": sum(1 for x in uts if x["status"] == "missing"),
        "total_healthy": total_healthy,
        "next_expansion_batch_target": next_batch,
        "expansion_batches": list(EXPANSION_BATCHES),
        "states": states,
        "uts": uts,
        "other": other,
    }
