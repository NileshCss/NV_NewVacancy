"""Controlled local load & rollback benchmark for NVIE pipeline components."""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import create_engine, inspect

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.db.stage_models import StageBase
from app.extraction.categories import aggregate_f17_skills_demand, extract_f08_internship
from app.extraction.code_parser import ParsedJob
from app.verification.verifier import verify_parsed_job


def _pct(values: list[float], pct: float) -> float:
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(len(ordered) * pct)))
    return round(ordered[idx], 3)


def main() -> None:
    now = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
    iterations = 200
    latencies_ms: list[float] = []
    t_start = time.perf_counter()
    for i in range(iterations):
        t0 = time.perf_counter()
        job = ParsedJob(
            country_code="IN",
            category="central_govt",
            region_code="IN-CENTRAL",
            title=f"Assistant Officer {i}",
            organization="UPSC",
            advertisement_no=f"05/2026-{i}",
            apply_url=f"https://upsc.gov.in/apply/{i}",
            notification_url=f"https://upsc.gov.in/notices/{i}.pdf",
            source_url=f"https://upsc.gov.in/notices/{i}",
            published_at=now,
            cleaned_description="Official recruitment notice. Duration: 6 months. Stipend: INR 25,000.",
            eligibility_text="Bachelor's Degree",
            vacancies_count=10,
        )
        res = verify_parsed_job(job, now=now)
        _ = extract_f08_internship(job.cleaned_description)
        assert res.recommended_status in {"active", "draft"}
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
    elapsed_s = time.perf_counter() - t_start

    demand = aggregate_f17_skills_demand([{"id": f"j{i}", "skills": ["Python", "SQL"]} for i in range(500)])

    # Isolated schema rollback & recreate rehearsal
    eng = create_engine("sqlite:///:memory:")
    StageBase.metadata.create_all(eng)
    up_count = len(inspect(eng).get_table_names())
    StageBase.metadata.drop_all(eng)
    down_count = len(inspect(eng).get_table_names())
    StageBase.metadata.create_all(eng)
    reup_count = len(inspect(eng).get_table_names())

    print(json.dumps({
        "iterations": iterations,
        "elapsed_s": round(elapsed_s, 3),
        "throughput_per_s": round(iterations / max(elapsed_s, 0.001), 1),
        "p50_ms": _pct(latencies_ms, 0.50),
        "p95_ms": _pct(latencies_ms, 0.95),
        "demand_sample_size": demand["sample_size"],
        "schema_rollback_rehearsal": {"upgrade_tables": up_count, "downgrade_tables": down_count, "reupgrade_tables": reup_count},
    }, indent=2))
    assert up_count == reup_count and down_count == 0


if __name__ == "__main__":
    main()
