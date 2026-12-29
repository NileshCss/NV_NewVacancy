# NVIE + US Class of 2027 Architecture & Baseline

## System Overview

NewVacancy runs two cleanly separated tracks sharing one repository (`NileshCss/NV_NewVacancy`):

1. **India Portal + US Class of 2027 Workspace (`frontend/`, `backend/`, `shared/`)**
   - React/Vite SPA served by Express (`backend/src/server.js`) in unified mode (`npm run local`) or Vercel (`frontend/dist`) + Express API.
   - Active database: **Supabase PostgreSQL** (`backend/supabase/migrations/001`–`033`).
   - US Class of 2027 route (`/us-2027`) uses isolated `career_*` tables (`030_usa_2027.sql`, `031_career_services.sql`), shared pure modules (`shared/career.mjs`, `shared/resume.mjs`), and opt-in flags (`CAREER_WORKER`, `CAREER_PARTNER_TEST`, `CAREER_STRIPE_KEY`, `CAREER_OLLAMA`).
   - Express AI Automation queue (`AUTOMATION_ENABLED=true`) uses OpenRouter free model (`prime-intellect/intellect-4:free`) and disables legacy direct-publish cron jobs when enabled.
   - NVIE integration in Express sits strictly behind `NVIE_INTEGRATION_ENABLED=false` (default off).

2. **NVIE — NewVacancy Intelligence Engine (`nvie/`)**
   - Independent Python 3.12 / FastAPI / SQLAlchemy / Alembic / Celery / Redis / Meilisearch data-collection & verification engine.
   - Multi-country YAML configs (`nvie/config/countries/in.yaml`, `us.yaml`) with zero hardcoded country branches in core code.
   - Never deletes records (soft lifecycle: `draft` → `active` → `expired` / `rejected`, reversible reopen with history).
   - Treats all collected HTML/RSS/API/PDF text as untrusted data (block-tag-aware prompt-injection line stripping, SSRF guard, robots.txt, byte/time caps).

```mermaid
flowchart LR
  subgraph Sources["Permitted Sources"]
    RSS["RSS / Atom"]
    API["Official APIs (GH, Lever, Ashby, SR, USAJOBS, Adzuna, Jooble)"]
    HTML["Govt HTML"]
    PDF["Official PDFs"]
  end
  subgraph NVIE["NVIE Standalone Engine (nvie/)"]
    REG["Source Registry + NVIE_Sources.xlsx"]
    COL["Compliant Collectors + Resilience/Locks"]
    EXT["Deterministic Parsers + Optional AI Gateway"]
    VER["Verification (Dedupe, Scam Screen, Evidence, Confidence)"]
    DB[("NVIE Postgres / Isolated Test DB")]
    ALT["Alerts Engine (Sandbox Adapters)"]
    EXP["Versioned REST API /api/v1/*"]
  end
  subgraph Portal["Existing NewVacancy Portal"]
    BE["Express API (backend/)"]
    FE["React/Vite SPA (frontend/)"]
    SB[("Supabase Postgres")]
  end
  Sources --> COL
  REG --> COL
  COL --> EXT --> VER --> DB
  DB --> ALT
  DB --> EXP -->|"NVIE_INTEGRATION_ENABLED flag"| BE --> FE
  BE --> SB
```

## Entity-Relationship Diagram (NVIE Core + Stage 1 Extensions)

```mermaid
erDiagram
  COUNTRIES ||--o{ SOURCES : scopes
  SOURCES ||--o{ RAW_DOCUMENTS : fetches
  SOURCES ||--o{ INGESTION_RUNS : runs
  SOURCES ||--o{ JOBS : supplies
  SOURCES ||--o{ ARTICLES : supplies
  SOURCES ||--o{ OFFERS : supplies
  SOURCES ||--o{ HIRING_SIGNALS : supplies
  SOURCES ||--o{ FAILURE_QUEUE : logs_failures
  INGESTION_RUNS ||--o{ INGESTION_ERRORS : records
  RAW_DOCUMENTS ||--o{ JOBS : backs
  JOBS ||--o{ RECORD_REVISIONS : versions
  JOBS ||--o{ RECORD_EVIDENCE : evidences
  ALERT_SUBSCRIPTIONS ||--o{ ALERT_DELIVERIES : dispatches
  API_CLIENTS }o--|| COUNTRIES : accesses
  ADMIN_AUDIT_LOGS }o--|| SOURCES : audits
```

## Active Data Path & Rollback Strategy

- **Production/Supabase isolation:** NVIE uses its own PostgreSQL schema and Alembic migration history (`0001`–`0004`). It does **not** touch Supabase `jobs`, `news`, `affiliates`, or `career_*` tables.
- **Disabling NVIE in Portal:** Set `NVIE_INTEGRATION_ENABLED=false` (default) to return `503 { enabled: false }` from `/api/nvie/*` and restore exact prior portal behavior.
- **Disabling US 2027 Integrations:** Unset `CAREER_WORKER`, `CAREER_PARTNER_TEST`, and `CAREER_STRIPE_KEY` to return `/us-2027` to read-only / preview pricing while preserving all `career_*` student rows.
- **Alembic Rollback:** `alembic downgrade -1` (or `downgrade base`) cleanly removes Stage 1 additive tables and columns in isolated environments.
- **Git Branch Stack:** Each stage ships as its own stacked PR starting from `phase1/launch-reliability` (PR #3, merged cleanly with `origin/main` at `97e015c`).

## Pre-Existing Unrelated Processes & Files

- `backend/src/cron/dailyDigest.js` and `weeklyDigest.js` stay disabled in `LOCAL_APP=true` mode.
- `backend/src/cron/scrapeScheduler.js` and `jobs/expiryJob.js` are skipped when `AUTOMATION_ENABLED=true`.
- `test-auth-query.js` is an untracked debug script kept out of all commits.
- `nvie/app/collectors/pdf.py` falls back cleanly from PyMuPDF (`fitz`, blocked on Windows hosts without VC++ redistributable DLLs) to `pypdf` / stdlib content-stream extraction.
