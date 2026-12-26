# NewVacancy USA Class of 2027: execution plan

Status: development branch, not deployed. This document records requirements, acceptance gates and open decisions, not completed production features.

## Product requirements

Target 2027 graduates attending colleges and universities in the US, with graduation date and desired start date, qualification, skills, preferred roles, hometown/university/preferred work ZIP codes, radius in miles and remote/relocation preferences. Include self-reported work authorization/sponsorship needs only where relevant. Do not infer protected characteristics. Preserve existing accounts and working features during migration.

Seven-day free trial starts at successful registration (one trial per eligible account), with resume creation and review, ATS analysis, job discovery, authorized application assistance, approval inbox, status history and notifications. No payment method required for an initial trial unless a customer opts into a clearly disclosed renewal plan. At trial end, pause paid automation absent active entitlement; retain access to personal records and cancellation/data controls. Proposed USD pricing: $5.50/7 days (confirm interval), $19.50/month, $215.50/year. Fee and licensing review is required before billing for job-assistance services in target states. No guaranteed interviews or employment.

## Phase 1: verified source observations and changes

- Privileged credentials embedded in check_jobs.js and run_migration.js: use environment variables; rotate keys through the provider now, audit historical Git exposure and review access logs. Removing from current source does not invalidate previously exposed keys.
- Both schedulers registered in server.js with conflicting behavior and an incorrectly documented timezone: consolidate scheduled and manual deadline processing; use 02:00 Asia/Kolkata for the existing Indian job date semantics. US deadline handling must store expiry as an absolute time or company-location business calendar. Explicitly test all four continental US time zones and Alaska/Hawaii before launch.
- Public listing, search, recommendation and sitemap filtering must exclude expired jobs; search RPC needs a reviewed SQL migration to enforce predicates before pagination. Public API filters are a defense-in-depth interim fix, not a production database migration.
- Unsafe job URL fetching: restrict supported public HTTP(S) targets, resolve/validate/pin public IPv4, validate each redirect, cap redirects and response size; staging should verify DNS, redirects, timeouts, network egress policy and source licensing.
- Source expiry uncertain: never automatically close a job from a transient fetch error or AI-only closure assertion. A separate verified source closure workflow is future work; source verification is turned off by default until enabled in staging. Deadline expiry remains active.
- Upload MIME and extension must agree; check basic file signatures. Content scanning, archive decompression limits, file integrity and isolated parsing remain required.
- Remove raw query-string logging. Centralized authorization, sensitive-data redaction, DB-backed roles, rate limiting, dependency audit and distributed worker locks still need end-to-end testing.

## Architecture and API contract (proposed)

Preserve React/Vite + Node/Express. Replace Supabase database only after full schema and auth/storage inventory, working migration scripts, backups and rollback testing. Candidate data entities: users, candidate_profiles, resume_versions, jobs, source_permissions, match_results, application_intents, application_attempts, approvals, consent_records, trial_entitlements, subscriptions, billing_events, notifications, audit_logs. Store resume binaries in private object storage. Use stable original IDs for migrations; hash or encrypt sensitive data as appropriate. Never log secrets or document contents.

API slices:
- POST /api/career/profile; GET/PATCH /api/career/profile
- POST /api/career/resumes; GET /api/career/resumes/:id; POST /api/career/resumes/:id/approve
- GET /api/career/jobs; GET /api/career/matches; PATCH /api/career/preferences
- POST /api/career/autoapply/enable; POST /api/career/autoapply/pause
- GET /api/career/applications; GET /api/career/approvals; POST /api/career/approvals/:id/decision
- GET /api/career/entitlement; POST /api/billing/checkout; POST /api/billing/portal; POST /api/billing/webhook
- GET /api/admin/career/health, with restricted permissions and no raw student records.

Apply state machine: discovered → qualified → draft_prepared → approval_required or authorized → queued → submitting → submitted_with_receipt / needs_review / failed / skipped. Unique candidate + canonical job key, idempotent submission token, bounded retries, queue lease and reconciliation. Check eligibility, explicit candidate scope, source authorization, approved resume, deadline and entitlement at submission time. Personal declarations, unknown answers and unsupported sources always require manual review. No unauthorized website automation, fake qualifications, CAPTCHA bypass or blanket access to third-party student accounts. Pause automation when entitlement expires or permission is withdrawn. Live status reflects real events rather than fictitious counts. Do not submit real applications in tests.

Trial/Stripe test mode: signed webhook verification, idempotency, server-side entitlement, checkout price allowlist, explicit recurring consent, renewal reminders, cancellation and payment failure tests. No live charges without production approval and applicable legal review.

## Milestones and acceptance gates

1. Security, expiry, stability: credential rotation confirmed; local test suite, integration tests and staging API regression pass; database RPC and all listing paths verified, no expired jobs in public surfaces.
2. Business and competitor research: evidence-based feature matrix; choose initial pilot geography; validate state licensing and subscription requirements with appropriate counsel.
3. US registration and UI: responsive accessible homepage, student profile, ZIP/miles and degree/start-date filtering; seeded demo data clearly labeled.
4. SmartMatch: truthful resume generation with candidate review; exact skill normalization, weighted scoring, missing skills, interview support, export and retention controls. Existing engine preserved.
5. Job discovery: source agreements, deduplication, geo indexing, expiry jobs, new-grad eligibility, accurate source timestamps.
6. AutoApply: approved source adapters, approval notifications, every state transition audited, idempotence and retry tests, sandbox only until launch.
7. UI dashboard and admin: real events, trial remaining, permission controls, application history, worker monitoring, exports, account deletion request.
8. Billing and privacy: verified recurring-payment consent, 7-day timing, cancellation, test Stripe subscriptions, refund policy, privacy and terms.
9. MongoDB migration: inventory SQL functions/RLS/relationships, map authentication and storage, dry run, reconcile counts/reference integrity, staged cutover with rollback. Do not delete Supabase data prematurely.
10. Pilot launch: 100–500 consenting students; track match relevance, eligible jobs, actual submissions, interview invitations, conversion, costs and retention. Launch only after review.

## Required inputs for the next stage

A complete source checkout or sanitized ZIP (include lockfiles, migrations, frontend and backend source, omit .env files, tokens, credentials, personal data and node_modules) to execute full builds and end-to-end tests, because direct git clone is unavailable in this execution environment. GitHub connector has repository write access; changes remain on an isolated branch. Do not send production keys in chat. Confirm $5.50 is every seven days; choose pilot location and authorized data partners; configure test-mode services through secret managers. No production cutover in this branch.
