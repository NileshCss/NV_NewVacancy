# NewVacancy US student workspace

This development branch adds a separate route at `/us-2027`. The current portal stays at `/`. A link in the home page shortcuts opens the new route.

## Try it in Antigravity

Open the existing repository and use a terminal in its root. Check that the working tree is clean before switching branches.

```sh
git fetch origin
git switch usa-2027/student-workspace
cd frontend
npm ci
npm run dev
```

Open [the student page](http://localhost:5173/us-2027) and choose **Explore demo**. Use the port printed by Vite if 5173 is busy. No database credentials are needed for the demo. A signed-in account opens its own workspace, so use a signed-out session for sample data.

1. Try **Nearby** and **Remote**, then open the Harborline role. Power BI appears in the skills gap and stays out of the draft.
2. Select **Mark ready**, then **Review** and **Ready**. Reopen or skip the packet and check the counts.
3. Change a skill or the radius in **Profile**. Saving changes resets reviews. Demo ZIP codes are 60601, 60607, 60201 and 53202.
4. Open **Résumé** to check the factual text, download a text file or save a PDF through the print dialog.
5. **See plans** displays the proposed USD prices of $5.50 per seven days, $19.50 per month and $215.50 per year. The first interval is provisional.

The sample runs entirely in memory. Leaving the demo clears it. Signed-in requests never fall back to the sample records.

## Signed-in staging setup

Use a separate staging project with the portal's existing Supabase Auth and profiles schema. Confirm that previously exposed credentials have been rotated before using production accounts. Keep the repository root, including the shared directory, in both build contexts.

1. Apply [migration 030](../backend/supabase/migrations/030_usa_2027.sql) once to the staging database. It adds four tables and restricted functions. The browser cannot read or write these tables directly. The Express API validates the signed-in account and uses the service client.
2. Use the existing backend configuration with staging values for SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_KEY and FRONTEND_URL. Keep the service key on the server. Isolate unrelated scheduled jobs and messaging integrations from production.
3. Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY on the frontend. Point VITE_API_URL to the staging Express host. The development default is http://localhost:5000/api. Keep the existing auth callback URL on the staging allowlist.
4. Load permitted US ZIP centroids and verified Class of 2027 openings through a trusted database administrator. The migration intentionally starts empty. Use five-digit text for ZIP codes, absolute timestamps for deadlines, exact degree labels from shared/career.mjs and a unique HTTPS employer URL for each job. Set active and permitted only after review. An empty degrees array allows any degree. Locations without coordinates fall back to the same ZIP, remote work or explicit relocation.
5. Install backend dependencies in the repository root. Start the staging backend with `npm start` in the isolated environment, then use the frontend commands above. Verify registration and two-account isolation with staging users.

## API and behavior

| Request | Behavior |
| --- | --- |
| GET /api/career/workspace | Returns a profile, trial and ranked open matches with review decisions. A new student gets the registration form. |
| PUT /api/career/profile | Validates the profile. First save starts one 168-hour trial per account. Later saves preserve its start. |
| PUT /api/career/approvals/:id | Accepts decision, revision and jobRevision. Decisions are review, ready or skipped. Changed records and expired access return HTTP 409. |

The server checks active and permitted flags, deadline, qualification, availability and work location. A role match or at least one exact skill is required. The ranking assigns 30 points for the requested role and up to 70 for listed skills. Miles are measured between ZIP centroids. A visible workspace refreshes approximately every minute outside the editor and packet review. Registration is self-reported.

A review is private and never submits anything. Profile edits invalidate prior reviews. Opening edits invalidate the affected reviews. When the trial ends, the database blocks review changes. Students can still access their details, view matches and export documents. The pilot uses templates with student-supplied facts. Generative AI, external submission, scheduled background applications, outbound alerts, billing and automatic renewal remain unconnected.

## Verification and release

Run these checks from a checkout with both dependency sets installed.

```sh
node --test backend/tests/*.test.js
npm --prefix frontend run build
```

Before launch, verify OTP and OAuth redirects, mobile layout, printed PDFs, exact expiry behavior and account isolation against staging. Confirm data licenses, account deletion and retention rules. Benchmark the pilot's paged reads before expanding the feed. Future submission integrations need separate employer authorization and affirmative student consent. Any billing rollout needs explicit recurring consent, cancellation support, payment tests and applicable state review.

To roll back the UI and API, deploy the previous application revision. Preserve the additive tables for a reviewed recovery or retention decision.
