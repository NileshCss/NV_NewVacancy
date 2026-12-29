# NewVacancy Intelligence Engine (NVIE) + US Class of 2027 — Release Handoff

- **Date:** 2026-12-29
- **PR Stack:** `#3` (`phase1/launch-reliability` → `main`) → `#4` (Stage 0) → `#5` (Stage 1) → `#6` (Stage 2) → `#7` (Stage 3) → `#8` (Stage 4) → `#9` (Stage 5) → `#10` (Stage 6)
- **Feature Verification Counts (Local / Fixture / PGlite / Browser):**
  - **NVIE:** **30 / 30** implemented & verified locally (`F01`–`F30`)
  - **US Class of 2027:** **12 / 12** implemented & verified locally (`U01`–`U12`)
  - **Healthy live production sources vs 800 target:** **0 / 800 enabled in production** (181 seeded disabled rows: 169 IN + 12 US, 169 with URL/endpoint, 12 missing URL; read-only live probe passed on `boards-api.greenhouse.io/v1/boards/gitlab/jobs` → `200`, `244` jobs).

## Key Artifacts

- Architecture & ER Diagram: [ARCHITECTURE.md](ARCHITECTURE.md)
- Feature Tracker (F01–F30 & U01–U12): [TRACKER.md](TRACKER.md)
- Machine-readable Checkpoint: [CHECKPOINT.json](CHECKPOINT.json)
- Single-Sheet Excel Source Registry (181 rows, 25 columns, frozen header, auto-filter): `nvie/data/NVIE_Sources.xlsx`
- Reversible Migration: `nvie/migrations/versions/0004_stage1_registry_and_pipeline.py` (+ `0001`–`0003`)
- Portal Adapter (default disabled `NVIE_INTEGRATION_ENABLED=false`): `backend/src/nvie/adapter.js`, `backend/src/routes/nvie.routes.js`
- Admin Monitor UI: `frontend/src/pages/admin/NvieMonitorPanel.jsx`
- Local Load & Rollback Benchmark: `nvie/scripts/local_load_test.py`

## Final Verification Results (Stage 6)

| Check | Command / Scope | Result |
|---|---|---|
| NVIE unit/integration suite | `nvie/.venv/Scripts/python.exe -m pytest -q` | **58 passed, 0 failed, 0 skipped** |
| Node backend & US 2027 suites | `node --test backend/tests/*.test.js` (with `PGLITE_MODULE`) | **65 passed, 0 failed, 0 skipped** |
| Job expiry suite | `node --test backend/src/cron/expireJobs.test.js` | **20 passed, 0 failed, 0 skipped** |
| Local load benchmark | `nvie/.venv/Scripts/python.exe scripts/local_load_test.py` | **2,292.8 ops/s**, `p50=0.134ms`, `p95=0.231ms` |
| Isolated schema rollback rehearsal | `StageBase.metadata` create → drop → recreate | **7 → 0 → 7 tables** |
| Flag-off rollback | `GET http://localhost:5000/api/nvie/status` | **503 `{"enabled":false}`** (portal unaffected) |
| Production Vite build | `VITE_API_URL=/api` → `frontend/dist` | **2,713 modules, exit 0** |
| Single-link HTTP checks | `node frontend/check-local.mjs` | **Pass** (`/`, `/login`, `/cv`, `/us-2027`, `/us-2027-offline`, JS/CSS, `/health`, `404`/`401`) |
| Headless Chrome E2E (1366px + 375px) | U12 + India regression | **Pass, 0 runtime errors, 0 horizontal overflow** |

## Separate US Class of 2027 Pilot Readiness Decisions

| Capability | Status | Decision / Gate |
|---|---|---|
| **Discovery & matching** | Ready for controlled preview pilot | Needs licensed US ZIP centroids + authorized employer listing feeds before real student launch. |
| **Manual applications** | Ready for controlled preview pilot | Editable résumé + versioning + cover note diff + approval hash verified locally; links hand off externally. |
| **Automated submission (AutoApply)** | **Disabled / Sandbox only** | Blocked on explicit written employer submission permission + board API credentials. |
| **Billing ($5.50/wk, $19.50/mo, $215.50/yr)** | **Preview only** | Blocked on Stripe test/live account keys, legal disclosures, and owner confirmation of 7-day interval. |

## Local Operations Runbook

- **Run local single-link portal:** `npm run local` (opens `http://localhost:5000`, US route at `/us-2027`, offline demo at `/us-2027-offline`).
- **Export / dry-run validate Excel registry:**
  - `nvie\.venv\Scripts\python.exe nvie\scripts\manage_registry.py export`
  - `nvie\.venv\Scripts\python.exe nvie\scripts\manage_registry.py import --dry-run`
- **Simulate one alert (sandbox):** `nvie\.venv\Scripts\python.exe -m pytest nvie/tests/test_stage5_alerts_admin.py -v`
- **Run load & rollback check:** `nvie\.venv\Scripts\python.exe nvie\scripts\local_load_test.py`
- **Disable NVIE in portal immediately:** set `NVIE_INTEGRATION_ENABLED=false` (default) and restart Express.
- **Disable a source:** set `enabled=false` via `PATCH /api/v1/admin/sources/{source_id}` or `NVIE_Sources.xlsx` re-import.
- **Resume later:** read `docs/nvie/CHECKPOINT.json` and run `VERIFY` or staging rollout checks once credentials/authorizations are provided.

## Remaining External Blockers (Before Production Rollout)

1. Rotate the Supabase service key previously shared in chat before production launch.
2. Docker / live PostgreSQL 16 + Redis + Meilisearch staging host for running `alembic upgrade head` (`0001`–`0004`) against real Postgres.
3. Written terms/permission evidence & API credentials to move any of the 181 seeded rows from `disabled` to `enabled` (toward the 800-source target).
4. Authorized Greenhouse test board submission credentials (`CAREER_PARTNER_TEST`), SMTP sink (`CAREER_SMTP_URL`), and Stripe test keys (`CAREER_STRIPE_KEY`).
5. Visual C++ Redistributable DLL on Windows if native PyMuPDF (`fitz`) is desired instead of the verified `pypdf`/pure-Python fallback.
6. Explicit owner approval before merging the PR stack into `main` (merging into `main` triggers Vercel production auto-deploy).

## Smallest Safe Next Step

Review and merge Draft PRs `#3` → `#10` into a staging branch first, connect an isolated staging Postgres/Redis + SMTP sink + Stripe test mode, rotate production Supabase credentials, and verify 5 permission-cleared sources before expanding toward 25/100/250/500/800.
