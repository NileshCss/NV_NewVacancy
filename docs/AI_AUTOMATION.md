# NewVacancy automation

The React/Vite frontend can stay on Vercel. Run one persistent Node 22+ Express process with outbound HTTPS and Supabase PostgreSQL. Use Node 24 for the test commands below. No Redis or separate queue server is needed. The same process handles API requests, serial AI calls and background work.

## Before changing the database

1. Verify the target project, access controls and migrations through 030. Check the live schema against 001, 022, 031 and 032. Publishing uses the public site's jobs, news and affiliates tables. The separate v2 managers do not contain imported content.
2. Take a recoverable Supabase backup. For a separate PostgreSQL archive, use a secure PostgreSQL service profile pointing to the intended database. Keep the archive outside the repository in encrypted storage. Do not put passwords in the command or source files.

```powershell
$archive = Join-Path $env:USERPROFILE ("newvacancy-before-031-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".dump")
pg_dump --dbname=service=newvacancy --format=custom --no-owner --no-acl --file=$archive
if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
pg_restore --list $archive
if ($LASTEXITCODE -ne 0) { throw 'Unreadable archive' }
```

3. Verify a test restore in an isolated compatible project, check job, news and offer counts, and keep the recovery point. Back up storage objects separately if needed. Stop on any backup or schema discrepancy.
4. Apply [migration 031](../backend/supabase/migrations/031_ai_automation.sql) once in staging first. It creates restricted staging, usage and operations tables plus two service-only RPCs. It adds metadata columns and revokes job DELETE from browser roles. Existing job rows are retained. Settings start paused with every auto-publish flag off.
5. Apply [migration 032](../backend/supabase/migrations/032_openrouter_free.sql) after 031. If 031 is already installed, run only 032. It changes the original Groq default to OpenRouter and preserves custom overrides. Pause active automation before changing providers and verify the provider and model before resuming.
6. Apply [migration 033](../backend/supabase/migrations/033_automation_job_sources.sql) to enable source management in the admin panel.

```powershell
psql --dbname=service=newvacancy --set=ON_ERROR_STOP=on --file=backend/supabase/migrations/031_ai_automation.sql
if ($LASTEXITCODE -ne 0) { throw 'Migration 031 failed' }
psql --dbname=service=newvacancy --set=ON_ERROR_STOP=on --file=backend/supabase/migrations/032_openrouter_free.sql
if ($LASTEXITCODE -ne 0) { throw 'Migration 032 failed' }
psql --dbname=service=newvacancy --set=ON_ERROR_STOP=on --file=backend/supabase/migrations/033_automation_job_sources.sql
```

## Install and configure

Run `npm ci` at the root and `npm --prefix frontend ci` for the UI. Keep the existing Supabase login, admin roles and FRONTEND_URL. Set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_KEY and OPENROUTER_API_KEY on the server. Use the hosting secret store or backend/.env. Set a separate BACKEND_SERVICE_TOKEN only for external scheduling. No AI keys belong in Vite. Vercel needs VITE_API_URL pointing to the Express origin with /api, VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.

```dotenv
AUTOMATION_ENABLED=true
AUTOMATION_SCHEDULER=internal
AUTOMATION_IMPORT_CRON=5 * * * *
EXPIRE_JOBS_CRON=5 0 * * *
SCRAPER_ENABLED=false
```

Use `npm run build` and `npm start` for the combined host. With separate hosting use `npm start` for the backend and the existing frontend build on Vercel. `npm run local` skips scheduled tasks by default. Set LOCAL_AUTOMATION_WORKER=true with AUTOMATION_ENABLED=true and AUTOMATION_SCHEDULER=internal to run the worker on this machine while the server is running. Local email digests and WhatsApp stay disabled. Run only one worker per database and turn off the local worker before starting a hosted one.

## Approved sources

Manage job feeds in the admin panel. News and offer feeds use the server's AUTOMATION_SOURCES JSON array with kind set to news or offers. Use only verified sources with official and reuseAllowed set to true. Restart after editing the environment. Job entries in this array are ignored so they cannot bypass the admin enable switch.

Add sources from **Admin → AI Automation** after migrations 031–033. Choose government or private, enter an official feed or JSON endpoint, add the applicable terms URL and exact public job-link hostnames. Confirm the publisher and reuse terms. A new source is saved disabled. Use **Test feed** to check robots.txt, parse the feed and inspect its entry count. Then enable it. Imported listings are draft by default. The separate **Publish new imports without review → Jobs** switch enables immediate publication. Start with draft review and only enable it for sources you trust.

The confirmations for official origin and reuse permission are operator attestations. The website cannot decide whether a platform license permits republication. Do not add platforms that disallow this. Keep credentials out of URLs.

- Sources require name, category, format, url, terms and a hosts list of exact lowercase destination hostnames. Only HTTPS with standard ports, public IPv4 and no redirects or login is supported. Requests honor robots exclusions, skip blocks and use a 2 MB feed limit. Import reads the first 100 entries per source per run. Choose a recent-first endpoint or separate permitted feed pages.
- RSS and Atom use format `rss` with title, link, description or summary. JSON uses an array or an object with items or jobs. Provide title and url, plus the fields below. Unknown formats and malformed dates fail closed.
- Jobs use category govt or private. Supply organization per item or as a verified employer constant on the source. Optional fields are location, description, salary_range and last_date (YYYY-MM-DD, IST). The listing link is also the application URL. Greenhouse and Lever formats accept the standard board jobs array and posting list respectively, with organization configured per employer. Only explicit facts are imported. The model never generates company, pay or dates.
- News accepts tech, govt, education and general. Configure AI and hiring bulletins separately. Provide description with complete factual sentences. AI chooses a sentence and topic by index. The server uses constrained rewrites and original reader guidance. Unchanged wording is quoted. Review phrasing and attribution before enabling automatic publication.
- Offers use tools, courses, books, exam-prep or general. Supply name or title, description, url, optional expires_at (ISO timestamp with offset or date through end of day IST), and is_free_tool=true only for explicitly free AI tools in the tools category. Checked time records feed inspection. It does not certify checkout price or availability. Missing expiry appears as unspecified.

## Operations

Sign in with an existing Supabase admin account and open **Admin → AI Automation**. Admins can inspect source links, edit draft fields, publish or reject, and see recent tasks and error codes. Save increments the revision. Reject keeps the record and prevents reimport. Source URLs are immutable. A publication transaction verifies revision and checks for existing public entries. A duplicate or stale review should be refreshed or rejected. Jobs with the same normalized title and employer are treated conservatively as duplicates even across different locations.

OpenRouter defaults to [INTELLECT-4 Free](https://openrouter.ai/prime-intellect/intellect-4:free) with model ID `prime-intellect/intellect-4:free` pinned to `primeintellect/mxfp8`. Streaming combines content deltas before JSON validation. The server logs the final reasoning-token count when supplied. No response text or chain of thought is logged. If the endpoint is unavailable, the request fails without provider fallback. The CV editor can still generate a local draft.

Super admins can manually enter another [free model](https://openrouter.ai/models?variant=free) ending in `:free`. Other free models use their own available route with fallbacks off. Confirm JSON mode support before switching. Groq (GROQ_API_KEY) and local Ollama remain explicit choices. Ollama uses loopback OLLAMA_BASE_URL, default http://127.0.0.1:11434. Automation and CV assist share a 50-attempt daily default, resetting at midnight IST. Zero disables AI calls. The queue spaces attempts by at least two seconds, retries transient failures twice with delays and respects Retry-After. Other existing features such as SmartMatch and chat retain their own provider settings and limits.

Resume, run one import manually and review drafts and errors. Test publication in staging. Each auto-publish flag applies to new imports only. Pausing stops new tasks and AI attempts. An in-flight network request or database write may finish. Manual review and the local CV builder stay available. To roll back, pause, stop the worker and disable AUTOMATION_ENABLED. Keep the new tables and published rows until the recovery plan is verified. The pre-existing date-only expiry cron remains active in disabled production mode. Old automatic HTML imports and direct scrape-and-publish are retired.

### Scheduling

Use one server instance. Internal scheduling runs imports hourly at :05 IST and expiry daily at 00:05 IST by default. Expiry closes past IST dates and elapsed timestamp deadlines, deactivates expired offers, and checks up to 30 oldest unchecked active application links per run on approved job hosts. Only 404 and 410 deactivate a listing. Other failures are logged and deferred. Each link is eligible once per 24 hours. Increase expiry frequency if the queue exceeds 30 listings per day and publisher terms permit. No jobs are deleted.

For external scheduling choose AUTOMATION_SCHEDULER=external and use the existing GitHub Actions workflows with BACKEND_URL and BACKEND_SERVICE_TOKEN. They POST to /api/admin/run-scrapers and /api/admin/run-expire using a Bearer service token. These enqueue tasks. Inspect the dashboard for actual completion. Internal mode ignores duplicate service-token triggers. Existing digest workflows are independent. Interrupted background runs are requeued on server startup. CV tasks stay in memory and are never replayed.

### CV privacy and testing

The /cv form, inline preview and browser Print → Save as PDF work locally. AI ranking is a separate one-request opt-in for skills, projects and up to 5,000 target characters. Remove sensitive text first. Explicit contact fields, uploads and full CVs are excluded. Email and phone redaction in free text is best effort. The server checks each returned list is an exact permutation, stores no CV body and limits requests to five per 15 minutes per IP. Configure a trusted reverse proxy and test client IP handling if applicable. Delete data clears the browser draft. External providers have their own retention policies.

Run `node --test backend/src/cron/expireJobs.test.js backend/tests/*.test.js`. To include the optional migration test, supply PGLITE_MODULE with an absolute path to an installed @electric-sql/pglite CommonJS entry (tested with 0.6.4). That test creates disposable PostgreSQL tables from 001/022, never connecting to Supabase. With the preview running, use `node frontend/check-local.mjs`.

Before production verify a real backup and restore, deployed schema and RLS, admin sign-in and mobile review, OpenRouter with synthetic data, approved feed formats and permissions, external scheduling, rate limits behind the actual proxy, and browser PDF output. No live providers, real feed imports or actual deployments are required for the test suite.
