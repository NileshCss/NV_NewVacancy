from __future__ import annotations

import re
from typing import Any

from app.core.config import settings

_SAFE_COUNTRY_RE = re.compile(r"^[A-Z0-9_-]{2,8}$")


def job_to_search_doc(job: Any) -> dict[str, Any]:
    return {
        "id": str(job.id),
        "country_code": job.country_code,
        "region_code": job.region_code,
        "category": job.category,
        "status": job.status,
        "title": job.title,
        "organization": job.organization,
        "advertisement_no": getattr(job, "advertisement_no", None),
        "experience_text": getattr(job, "experience_text", None),
        "skills": getattr(job, "skills", None) or [],
        "locations": job.locations or [],
        "work_mode": job.work_mode,
        "published_at": job.published_at.isoformat() if job.published_at else None,
        "deadline_at": job.deadline_at.isoformat() if job.deadline_at else None,
        "confidence_score": float(job.confidence_score) if job.confidence_score is not None else 0.0,
    }


class MeiliSearchAdapter:
    """Country-scoped Meilisearch index wrapper with client reuse. Gracefully no-ops if offline."""

    def __init__(self, url: str | None = None, api_key: str | None = None) -> None:
        self.url = url or settings.meilisearch_url
        self.api_key = api_key if api_key is not None else settings.meilisearch_api_key
        self._index_name = "nvie_jobs"
        self._cached_client: Any = None

    def _client(self) -> Any:
        if self._cached_client is None:
            import meilisearch  # type: ignore

            self._cached_client = meilisearch.Client(self.url, self.api_key or None, timeout=2)
        return self._cached_client

    def ensure_index(self) -> None:
        try:
            idx = self._client().index(self._index_name)
            idx.update_filterable_attributes(["country_code", "region_code", "category", "status", "work_mode"])
            idx.update_sortable_attributes(["published_at", "deadline_at", "confidence_score"])
        except Exception:
            pass

    def index_job(self, doc: dict[str, Any]) -> bool:
        return self.index_jobs_batch([doc])

    def index_jobs_batch(self, docs: list[dict[str, Any]]) -> bool:
        if not docs:
            return True
        try:
            self._client().index(self._index_name).add_documents(docs, primary_key="id")
            return True
        except Exception:
            return False

    def delete_job(self, job_id: str) -> bool:
        return self.delete_jobs([job_id])

    def delete_jobs(self, job_ids: list[str]) -> bool:
        if not job_ids:
            return True
        try:
            self._client().index(self._index_name).delete_documents(job_ids)
            return True
        except Exception:
            return False

    def search_jobs(self, query: str, country_code: str, limit: int = 20, offset: int = 0) -> dict[str, Any] | None:
        cc = (country_code or "").upper()
        if not _SAFE_COUNTRY_RE.fullmatch(cc):
            return None
        try:
            return self._client().index(self._index_name).search(
                query,
                {
                    "filter": f'country_code = "{cc}" AND status = "active"',
                    "limit": limit,
                    "offset": offset,
                },
            )
        except Exception:
            return None
