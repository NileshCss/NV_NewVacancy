# NewVacancy Intelligence Engine (NVIE) — Phases 1–5 Complete

Independent multi-country backend intelligence engine built with **FastAPI, PostgreSQL 16, Redis 7, Celery, Scrapy, PyMuPDF, Feedparser, Meilisearch, and Docker** to serve **NewVacancy India (`IN`)** and **NewVacancy USA (`US`)** from one codebase (zero core-code changes to add countries).

## Phases Completed

| Phase | Deliverables | Key Modules |
|---|---|---|
| **1 — Core, Registry & API Collectors** | Country YAML registry (`IN` 28 states + 8 UTs, `US` 50 states + DC), 169-row India CSV importer (all disabled by default), compliance layer (SSRF/async DNS/`robots.txt`/redirects/byte caps), RSS + 7 API collectors, Groq AI gateway with anti-hallucination guard, Meilisearch + PG fallback, Admin review & pause APIs, Phase 1 audit fixes. | `app/core/`, `app/registry/`, `app/collectors/compliance.py`, `app/collectors/rss.py`, `app/collectors/apis/`, `app/ai/` |
| **2 — Government Pages & PDFs** | `Scrapy` HTML collector (CSS config + heuristic + opt-in Playwright gate), `PyMuPDF` PDF collector (magic header, size/page caps, scanned PDF manual-review flag), India/US flexible date & pay/vacancy/Advt. No. parser, local-timezone soft-expiry & safe `404`/`410` dead-link checker. | `app/collectors/html.py`, `app/collectors/pdf.py`, `app/extraction/govt_parser.py`, `app/lifecycle/expiry.py` |
| **3 — Private Employers** | Canonical employer normalization (`TCS`, `HCLTech`, `Stripe`, etc.), punctuation-safe skill extraction (`C++`, `C#`, `.NET`, `Node.js`, `CI/CD`, BPO/BFSI skills), explicit experience extraction, YAML-driven category refinement (`it_private`, `bpo_bps`, `banking`, `us_remote`), `skill` query filter on `/api/v1/jobs`. | `app/extraction/private_parser.py` |
| **4 — News, AI Launches & Offers** | Short factual news/AI-launch brief builder with tags + source attribution, grounded AI summary method (`summarize_article`), conservative 5-label offer classifier (`free`, `free_trial`, `student_only`, `paid_certificate`, `limited_time` — never mislabels trials as `free`), offer soft-expiry, content verification & admin review queues. | `app/extraction/news_parser.py`, `app/extraction/offer_parser.py`, `app/verification/content_verifier.py` |
| **5 — Hiring Intelligence, CV Builder & USA** | Evidence-backed hiring signals (`hiring_surge`, `campus_drive`, `freeze`, `layoff`, `trend_report` with mandatory verbatim `evidence_excerpt` & `evidence_url`; `layoff`/`freeze` always routed to `draft`), fact-preserving CV Builder with minimal-retention ephemeral sessions (zero PII in PostgreSQL), pure-Python valid `%PDF-1.4` selectable-text export (optional `weasyprint`), and starter USA registry (`data/us-sources.csv`, 12 rows disabled by default). | `app/extraction/hiring_intel.py`, `app/cv/builder.py`, `app/cv/pdf_export.py`, `app/api/v1/cv.py`, `data/us-sources.csv` |

## Database Migrations
- `0001_initial_nvie_schema.py` — 15 country-scoped, never-delete tables.
- `0002_phase2_govt_and_lifecycle.py` — `sources.crawl_config`, `jobs.advertisement_no`, `jobs.dead_link_failures`, scoped govt `notification_url` constraint, expiry/link indexes.
- `0003_phase3_to_5_extensions.py` — `jobs.skills`, `jobs.experience_text`, `articles.verification_flags`, `offers.verification_flags`, `hiring_signals.dedupe_hash` / `verification_flags` / `status_reason`, and content query indexes.

## REST API Surface (`/api/v1`)
- **Public (`X-API-Key` country-scoped):** `/health`, `/countries`, `/jobs`, `/jobs/search`, `/jobs/{id}`, `/news`, `/news/{id}`, `/offers`, `/offers/{id}`, `/hiring-intelligence`, `/hiring-intelligence/companies/{company_name}`
- **CV Builder (minimal retention):** `POST /cv/generate`, `PUT /cv/sessions/{id}`, `POST /cv/sessions/{id}/export/pdf`, `POST /cv/export/pdf`, `DELETE /cv/sessions/{id}`
- **Admin:** `/admin/sources/*`, `/admin/lifecycle/expire`, `/admin/lifecycle/check-links`, `/admin/review` (jobs), `/admin/review/articles/*`, `/admin/review/offers/*`, `/admin/review/signals/*`, `/admin/health/sources`, `/admin/runs`, `/admin/errors`, `/admin/ai/settings`, `/admin/pause`, `/admin/resume`
- **OpenAPI Docs:** `/docs` and `/api/v1/openapi.json`

## Quick Start & Tests (once Python 3.12+ and Docker Desktop are installed)

```powershell
cd nvie
Copy-Item .env.example .env   # Fill in secrets (never commit .env)
docker compose up -d --build
```

```powershell
cd nvie
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
pytest -v
python scripts/test_live_source.py --adapter greenhouse --url https://boards-api.greenhouse.io/v1/boards/gitlab/jobs --country US --category us_private --org GitLab
python scripts/test_live_source.py --adapter rss --url https://blogs.nvidia.com/feed/ --country US --category ai_launch --org NVIDIA
python scripts/test_live_source.py --adapter rss --url https://www.freecodecamp.org/news/rss/ --country IN --category free_offers --org freeCodeCamp
```

## Currently Untested Locally
Because **Python 3.12+** and **Docker Desktop** are not installed on this Windows host (and nothing was installed):
1. Running `pytest -v` across `tests/test_phase1.py` through `tests/test_phase5.py`.
2. Running `alembic upgrade head` (`0001` -> `0002` -> `0003`) against PostgreSQL 16.
3. Booting `docker compose up` (`api`, `celery-worker`, `celery-beat`, `postgres`, `redis`, `meilisearch`).
4. Runtime execution of `scrapy`, `PyMuPDF` (`fitz`), optional `playwright`, and optional `weasyprint`.
5. Live Groq `openai/gpt-oss-120b` calls through `GroqProvider` and Python execution of `scripts/test_live_source.py`.
