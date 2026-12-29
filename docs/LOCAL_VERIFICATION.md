# NewVacancy local verification · 28 December 2026

Local review only. No release candidate, deployment, new PR or staging URL. The working changes are uncommitted.

## Reproduce

The original branch phase1/launch-reliability started at a8c4e3cbeff46a1358b373f89811bffc2dfcfaf1, two commits ahead of its tracking branch. Its cached origin/main was a943917. Fetched only project source from NileshCss/NV_NewVacancy. The sibling worktree new-vacancy-pilot-local uses local/pilot-verification at 737daaf43ed922cf40427ca418be7b99acd655f8, the merge of PR #2. Existing local work was preserved. The original checkout lacks the US migrations and uses number 030 for a different migration. Never combine migrations based on the numeric prefix alone.

Node 24.24.0 ran the scripts directly. No npm ci was performed. Existing frontend dependencies were reused via a local junction and backend dependencies via NODE_PATH in the pilot. The two approved packages stripe 23.4.0 and @electric-sql/pglite 0.3.14 were extracted into pilot node_modules after SHA-512 verification against its lockfile. No other packages installed. Do not run a clean install through the shared junction.

From the original root run `node frontend/local.mjs` or `npm run local` where npm is installed. Check with `node frontend/check-local.mjs`. This serves the portal and Express at http://localhost:5000. The optional sibling demo is bundled separately and uses fictional data in memory. No pilot worker, real provider, remote migration, application, checkout or outbound mail was used for testing. The original portal still has its existing service configuration. Use /cv or /us-2027 for the synthetic workflows. Other SmartMatch analysis modes may send text to a configured provider.

## Results

| Task | Status | Evidence | Next action | Owner |
|---|---|---|---|---|
| Original server and login | Verified | Home, login, editor, US demo, JS, CSS and health 200. API misses 404 and unauthenticated admin 401. Browser computed login orange #F69A59 and text #39200F. Normal and hover contrast 6.98 and 5.95. | Keep local startup separate from deployment | Engineering |
| Original regression | Verified | Baseline 20/20. Final node --test backend/src/cron/expireJobs.test.js backend/tests/*.test.js passed 25/25, 0 skipped. Search DevOps C++ and private listing fixture. | Verify production counts against an approved data snapshot | QA |
| Pilot regression | Verified | First attempt 14 passed and 3 test files failed to load. After two approved dependencies, node --test backend/tests/*.test.js passed 36/36, 0 skipped, including PGlite and mocked provider tests. Both Vite builds passed. Browserslist and chunks above 500 kB warned. | Clean independent install and CI run still required | Engineering |
| CV generation | Verified | Fictional editor was incorrectly given 99.9% uptime by the old fallback. Fixed fallback and ignored invented provider rewrite. Tested manual edits, skill order, source-only text, PDF, DOCX and TXT browser extraction. Legacy DOC requires conversion. | Test more layouts and screen readers. Scanned documents need OCR outside this workflow | QA |
| US student review | Verified | Guest demo loaded directly and at /us-2027. F-1 and OPT, authorization, negative and conflicting sponsorship text, empty descriptions and source line numbers checked. Synthetic extra fields discarded by validation and unchanged matching. No eligibility conclusion. | Partner listings lack full text. Students paste descriptions. Heuristics can miss or overmatch phrases | Product |
| Trial and matching | Verified | Fixture checks of 168 hours, DST, exact expiry, leading-zero ZIPs, missing coordinates, dates, degree, role and skill filtering. Portal tests cover India date and filter-before-pagination. | Broaden regional and concurrent registration coverage. Leave trial start unchanged | QA |
| Pilot history and export | Implemented but unverified | Session snapshots bounded to ten, deduplication and export unit-tested. Previous versions can be restored or removed. Full signed-in restore, printed PDFs and account-wide portability unverified. | Test account switching and decide retention before durable history | Product |
| Partner worker | Implemented but unverified | Local overlap, error and recovery tests. Super-admin-only GET /api/admin/career-worker provides process counters and last successful full feed sync. Generic IDs and request IDs no longer count as application receipts. No live worker started. | Verify admin access end to end and add durable queue, retries, multi-process recovery and reconciliation | Engineering |
| Providers and account safety | Blocked | No evidence of key rotation or access-log review. No authorized staging project, backups, callback configuration, licensed ZIPs, employer test board, mail sink or isolated live payment testing | Verify prerequisites without sharing secrets in chat | Nilesh and operations |
| Authentication and billing | Blocked | PGlite migrations and synthetic API, trial, checkout and webhook tests only. No Google OAuth, OTP, remote database or live provider verification | Verify in isolated environment only after separate approval | QA and operations |
| Privacy and release | Deferred | No account closure, durable deletion workflow, subscription cleanup or legal approval. No full CI, authenticated load test or production verification. | Define policy and implement before a pilot | Nilesh, engineering and counsel |

A small loopback smoke run made 40 successful requests at concurrency eight in 378 ms against the health and CV shell endpoints. This is not a database or capacity benchmark. The project still has large chunks. CV file readers load on demand.

## Browser evidence

The CV editor and pilot demo were checked with fictional details. Neither editor overflowed horizontally at the four widths. Screenshots are local, captured during the browser pass before the separate upload control was added. No claim of full accessibility conformance.

| Width | CV | US workspace |
|---|---|---|
| 360 | [Editor](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67fql4-5a5d8fcd.png) | [US demo](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67hgbp-427a2e47.png) |
| 390 | [Editor](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67fr2b-c3883092.png) | [US demo](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67hhqm-f3a04bde.png) |
| 768 | [Editor](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67fs6u-347ac31a.png) | [US demo](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67hjvz-ad6488a1.png) |
| 1440 | [Editor](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67fsqr-7ae1afee.png) | [US demo](C:/Users/Nilesh%20Singh/.t3/userdata/browser-artifacts/browser-screenshot-localhost-my67hl8c-5033c79d.png) |

## Release gates and rollback

Preserve the first completed US profile as trial start pending owner confirmation. Confirm the seven-day billing interval and review proposed USD 5.50 every seven days, USD 19.50 monthly and USD 215.50 yearly. Disclose first charge, renewal, cancellation path, refund handling, data use and retention. Review state job-assistance rules with counsel before offering services. No employment guarantee. Current local exports are partial. Deletion must account for billing status, outstanding attempts and retention obligations. No self-reported visa or citizenship storage should be added without an explicit purpose, deletion rules and access controls.

Keep career worker, partner tests, Stripe, SMTP, WhatsApp, scrapers and Ollama disabled during local review. Only after authorization, verify staging backups and migration history, then review 030_usa_2027.sql before 031_career_services.sql on the pilot branch. Verify tenant isolation, blocked users, grants and service roles in the target environment. Roll back by disabling writers, stopping workers, retaining audit and receipt records, reverting application code and reconciling snapshots before any data restoration. Never drop student tables as a shortcut. Reconcile uncertain outcomes before any retry.

Start with 5–10 consenting testers after security, legal and provider sign-off. Review match relevance, approval rate, confirmed submissions, duplicates, interviews, conversion, retention and cost per student before expanding to 100–500. Keep MongoDB separate pending schema mapping, dry run, reconciliation and demonstrated rollback. No launch, merge, external outreach, charging or submission without explicit approval.
