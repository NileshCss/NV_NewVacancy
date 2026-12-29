# NVIE + US Class of 2027 Feature Tracker

- **Revision base:** `97e015c` (`phase1/launch-reliability`, merged with `origin/main` PR #2)
- **Track:** `all` (NVIE F01–F30 + US 2027 U01–U12)
- **Last updated:** 2026-12-29 (Stage 0)
- **Healthy live sources vs 800 target:** 0 enabled in production; 4 read-only live probes recorded previously (GitLab Greenhouse, NVIDIA RSS, freeCodeCamp RSS, USAJOBS); 181 disabled rows seeded across IN (169) and US (12).

| ID | Track | Stage | Priority | Dependencies | State | Acceptance Criteria | Evidence Path | Verification Env | Last Check | Blocker | Next Step |
|---|---|---|---|---|---|---|---|---|---|---|---|
| F01 | NVIE | 4 | P1 | F19,F20,F23 | in_progress | Central govt vacancy links official advt + deadline | `nvie/tests/test_phase2.py` | fixture | 2026-12-29 | Live govt WAF/robots | Add Stage 4 category schema & test |
| F02 | NVIE | 4 | P1 | F19,F20 | in_progress | 28 states + 8 UTs coverage report (verified/stale/missing) | `nvie/config/countries/in.yaml` | fixture | 2026-12-29 | State portal permissions | Add `coverage.py` report in Stage 4 |
| F03 | NVIE | 4 | P1 | F19,F20 | in_progress | Private IT/non-IT filter by sector, employer, location, exp | `nvie/tests/test_phase3.py` | fixture | 2026-12-29 | None | Expand Stage 4 metadata & test |
| F04 | NVIE | 4 | P2 | F19,F20 | in_progress | BPO/BPS process, shift, work_mode fields | `nvie/tests/test_phase3.py` | fixture | 2026-12-29 | None | Expand Stage 4 metadata & test |
| F05 | NVIE | 4 | P2 | F19,F26 | in_progress | Company hiring status with dated evidence; stale->unknown | `nvie/tests/test_phase5.py` | fixture | 2026-12-29 | None | Add freshness->unknown check |
| F06 | NVIE | 4 | P2 | F19,F23 | pending | Walk-ins/off-campus venue, batch, reg, event expiry | `nvie/app/extraction/code_parser.py` | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F07 | NVIE | 4 | P2 | F19,F26 | pending | Startup hiring separates launch from confirmed opening | `nvie/app/extraction/code_parser.py` | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F08 | NVIE | 4 | P2 | F19,F20 | pending | Internships/apprenticeships duration, stipend, conversion | `nvie/app/extraction/code_parser.py` | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F09 | NVIE | 4 | P2 | F01,F02 | pending | Exams, admit cards & results linked to cycle ID | — | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F10 | NVIE | 4 | P2 | F26 | in_progress | Freezes/layoffs dated evidence, division, mandatory draft | `nvie/tests/test_phase5.py` | fixture | 2026-12-29 | None | Verify in Stage 4 suite |
| F11 | NVIE | 4 | P2 | F19 | in_progress | IT news attribution + repeated-story grouping | `nvie/tests/test_phase4.py` | fixture | 2026-12-29 | None | Add story clustering in Stage 4 |
| F12 | NVIE | 4 | P2 | F19 | in_progress | AI launches distinguish announcement/preview/public_ga | `nvie/tests/test_phase4.py` | fixture | 2026-12-29 | None | Add launch stage field in Stage 4 |
| F13 | NVIE | 4 | P2 | F19,F23 | in_progress | Free AI subs eligibility, region, expiry, renewal | `nvie/tests/test_phase4.py` | fixture | 2026-12-29 | None | Expand fields in Stage 4 |
| F14 | NVIE | 4 | P2 | F19 | in_progress | Free courses vs paid certificate clearly separated | `nvie/tests/test_phase4.py` | fixture | 2026-12-29 | None | Expand test in Stage 4 |
| F15 | NVIE | 4 | P3 | F19,F23 | pending | Scholarships/fellowships eligibility, sponsor, window | — | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F16 | NVIE | 4 | P3 | F19,F23 | pending | Hackathons team size, registration, event date | — | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F17 | NVIE | 4 | P2 | F03,F21 | pending | Skills demand report window, sample size, dedupe counts | — | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F18 | NVIE | 4 | P3 | F26 | pending | Funding/expansion dated evidence, never infers open jobs | — | not_run | 2026-12-29 | None | Implement in Stage 4 |
| F19 | NVIE | 1 | P0 | — | verified_local | Canonical registry + 1-sheet `NVIE_Sources.xlsx` + dry-run diff | `nvie/data/NVIE_Sources.xlsx` | fixture | 2026-12-29 | None | Feed into Stage 2 pipeline |
| F20 | NVIE | 2 | P0 | F19 | verified_local | Scheduling, per-host limits, backoff, Retry-After, locks | `nvie/app/tasks/resilience.py` | fixture | 2026-12-29 | None | Wire Celery beat in prod |
| F21 | NVIE | 3 | P0 | F20 | verified_local | Exact + fuzzy dedupe preserving distinct roles & corrigenda | `nvie/app/verification/verifier.py` | fixture | 2026-12-29 | None | Surface in Stage 5 UI |
| F22 | NVIE | 3 | P0 | F20 | verified_local | Scam screening (domains, fees, personal contact, claims) | `nvie/app/verification/scam_screener.py` | fixture | 2026-12-29 | None | Monitor flagged queue |
| F23 | NVIE | 3 | P0 | F20 | verified_local | Local-TZ expiry before pagination + history + reopen | `nvie/app/lifecycle/expiry.py` | fixture | 2026-12-29 | None | Monitor in Stage 5 UI |
| F24 | NVIE | 2 | P0 | F20 | verified_local | Checkpoints, failure queue, manual replay, outage recovery | `nvie/tests/test_stage2_pipeline.py` | fixture | 2026-12-29 | None | Monitor in Stage 5 dashboard |
| F25 | NVIE | 3 | P1 | F20 | verified_local | PDF magic/size guard, text extraction, scanned->draft | `nvie/app/collectors/pdf.py` | fixture | 2026-12-29 | Win VC++ DLL for fitz (fallback active) | Verify in Stage 3 gate |
| F26 | NVIE | 3 | P1 | F21,F22 | verified_local | Separate reliability/completeness scores + evidence map | `nvie/tests/test_stage3_verification.py` | fixture | 2026-12-29 | None | Expose in API |
| F27 | NVIE | 2 | P2 | F19,F20 | verified_local | Domain discovery queued as pending_review (never auto-on) | `nvie/app/registry/discovery.py` | fixture | 2026-12-29 | None | Review queue in Stage 5 UI |
| F28 | NVIE | 5 | P1 | F23,F26 | pending | Multi-channel alerts, opt-in, quiet hours, dedupe, sandbox | — | not_run | 2026-12-29 | Live SMTP/WA creds (sandbox only) | Implement Stage 5 `alerts/engine.py` |
| F29 | NVIE | 5 | P1 | F19,F24,F28 | pending | Accessible responsive admin dashboard + RBAC + audit | — | not_run | 2026-12-29 | None | Implement Stage 5 `NvieMonitorPanel.jsx` |
| F30 | NVIE | 1,5 | P0 | — | in_progress | Shared backend, country isolation, reversible migrations, flag | `nvie/migrations/versions/0004_stage1_registry_and_pipeline.py` | fixture | 2026-12-29 | Docker/Postgres absent locally | Stage 5 Express adapter |
| U01 | US2027 | 0 | P0 | — | verified_local | Direct `/us-2027` metadata, India preserved, demo isolated | `backend/src/career/htmlMeta.js` | local_browser | 2026-12-29 | None | Re-check in Stage 6 E2E |
| U02 | US2027 | 1 | P0 | U01 | verified_local | Auth, profile persistence, leading ZIP zero, acct isolation | `backend/tests/us2027Stage1.test.js` | pglite | 2026-12-29 | Local mail sink for real OTP | Re-check in Stage 6 E2E |
| U03 | US2027 | 1 | P0 | U02 | verified_local | Card-free 168h server trial, boundary clocks, no restart | `backend/tests/us2027Stage1.test.js` | pglite | 2026-12-29 | None | Re-check in Stage 6 E2E |
| U04 | US2027 | 2 | P0 | U02,F19 | verified_local | Authorized US feed, withdrawal, dedupe, honest empty state | `backend/tests/us2027Stage2.test.js` | fixture | 2026-12-29 | Authorized partner board key | Re-check in Stage 6 E2E |
| U05 | US2027 | 2 | P0 | U04 | verified_local | Nearby/Remote filters, approx distance, 70/30 score match | `backend/tests/us2027Stage2.test.js` | fixture | 2026-12-29 | Licensed ZIP dataset for prod | Re-check in Stage 6 E2E |
| U06 | US2027 | 3 | P1 | U02 | verified_local | Editable résumé, versioning, PDF/text export, ATS gaps | `backend/tests/us2027Stage3.test.js` | fixture | 2026-12-29 | None | Re-check in Stage 6 E2E |
| U07 | US2027 | 3 | P1 | U05,U06 | verified_local | Per-match cover note diff, edit/reject/regen, rev hash | `backend/tests/us2027Stage3.test.js` | fixture | 2026-12-29 | None | Re-check in Stage 6 E2E |
| U08 | US2027 | 4 | P0 | U07 | in_progress | Review queue, alerts, approve/reject, stale 409, handoff | `backend/src/career/endpoints.js` | pending | 2026-12-29 | None | Add Stage 4 test |
| U09 | US2027 | 4 | P0 | U08 | in_progress | AutoApply off default, exact-match opt-in, precheck, manual | `backend/src/career/partners.js` | pending | 2026-12-29 | Authorized test board submission | Add Stage 4 test |
| U10 | US2027 | 4 | P0 | U09 | in_progress | Activity, timeout->uncertain, single sandbox receipt, isolation | `backend/src/career/partners.js` | pending | 2026-12-29 | None | Add Stage 4 test |
| U11 | US2027 | 5 | P1 | U03 | in_progress | $5.50/$19.50/$215.50, signed webhook, redirect-safe, IN separate | `backend/src/career/billing.js` | pending | 2026-12-29 | Stripe test keys for live sandbox | Add Stage 5 billing test |
| U12 | US2027 | 6 | P0 | U01..U11 | pending | Full desktop+mobile E2E, rollback, readiness decisions | — | not_run | 2026-12-29 | None | Run in Stage 6 |
