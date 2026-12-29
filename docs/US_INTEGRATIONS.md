# NewVacancy US integration guide

Follow [the workspace setup](US_STUDENT_WORKSPACE.md) first. Keep provider keys in backend environment variables. Use an isolated Supabase staging project with synthetic student accounts. Do not use production applicant data or an employer’s production recruiting board.

## Website and access

The existing homepage at `/` preserves the navigation, two job categories, search and theme switch. Home searches use `/job-search?q=...` across both categories. Counts use the fetched listing set. The scrolling feed only shows updates from the existing live updates service. The dashboard at `/us-2027` uses signed-in account IDs from the existing bearer middleware. The demo is independent of the API.

The first completed student profile starts 168 hours. Active paid access requires a verified subscription and a paid-through timestamp in the future. The database checks access again at send time. Profile changes invalidate the previous résumé approval. Students can export documents and pause applications after expiry.

## ZIP coordinates and discovery

Use a licensed centroid CSV with columns `zip,lat,lng` and five-digit ZIP codes. Run the validator from the repository root. The second command writes to staging only when CAREER_STAGING_URL matches SUPABASE_URL. Each batch upserts by ZIP, so a partial import can be resumed.

```sh
node backend/src/career/loadZips.js /path/to/centroids.csv
node backend/src/career/loadZips.js /path/to/centroids.csv --import-staging
```

Set CAREER_BOARDS to a JSON array of reviewed [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html) partners. The following disabled example illustrates a manually mapped opening. Replace all sample fields with the partner’s actual data. Store no keys here.

```json
[
  {
    "token": "example",
    "company": "Example partner",
    "listingPermission": false,
    "submissionPermission": false,
    "testBoard": false,
    "jobs": {
      "12345": {
        "country": "US",
        "year": "2027",
        "role": "Data Analyst",
        "skills": ["Excel", "SQL"],
        "degrees": ["Bachelor", "Master"],
        "mode": "Hybrid",
        "zip": "60601",
        "start": "2027-07-01",
        "close": "2027-05-15T17:00:00-05:00",
        "apply": false
      }
    }
  }
]
```

Only enable listingPermission for authorized boards. To discover postings automatically, set the board's metadata flag to true and expose the same fields as nv_country, nv_year, nv_role, nv_skills, nv_degrees, nv_mode, nv_zip, nv_start, nv_close and nv_apply in partner metadata. Explicit mappings take precedence. Skills and degrees must be arrays. Use Remote, Hybrid or On-site. A reviewed custom career domain can be specified in careersHost. Missing deadlines or qualifications, unapproved domains and incomplete metadata prevent ingestion. Removing a board from configuration hides its listings.

## Test submissions and notifications

- Set CAREER_WORKER=true on a dedicated staging instance. It polls permitted feeds on startup and every five minutes. It continues after the browser closes. The dashboard refreshes every minute and the activity tab every 15 seconds. This is a pilot worker for a small feed and a single instance.
- Only for an employer-provided test board, set testBoard, submissionPermission and the applicable job’s apply flag to true. Set CAREER_PARTNER_TEST=true and supply CAREER_GH_KEY_EXAMPLE for the example token. The key suffix is the uppercased board token. Test mode still calls the employer API. Verify it is an isolated test board before supplying an API key.
- A student must approve their résumé, provide names and choose one employer. Automatic mode requires an exact role, all skills and the saved filters. Review mode requires approval on each job. A private ready mark never sends anything. Additional declarations, custom questions and demographic forms stay on the employer site.
- The worker checks the latest posting and questions before an atomic send claim. A receipt records a confirmed response. Missing receipts, network uncertainty and stalled sends move to manual reconciliation. Check the partner records before resolving them. There is no automatic retry after the send boundary.
- Activity is visible in the portal. For optional email, use CAREER_SMTP_URL with smtps and CAREER_MAIL_FROM with a staging mail sink. Messages contain a dashboard link. Alerts are opt-in and sent for new activity only. Delivery is best effort. A reminder is recorded within 48 hours of renewal or expiry.

## Résumé review

Set CAREER_OLLAMA=true to enable [Ollama](https://docs.ollama.com/capabilities/structured-outputs) with OLLAMA_BASE_URL, OLLAMA_MODEL and optional OLLAMA_API_KEY. Use a private local service or a trusted HTTPS endpoint. The input contains skills, project lines and the target opening. Project text may contain personal details. Only numeric rankings are accepted. A deterministic skill ranking is available when the model is unavailable. Students can download the suggestion or approve it as their new profile.

## Stripe test environment

Use an isolated Stripe test account. Configure FRONTEND_URL, CAREER_STRIPE_KEY, CAREER_STRIPE_WEBHOOK and these recurring, licensed, USD test prices. The backend validates their amounts and intervals.

| Environment variable | Amount | Billing interval |
| --- | ---: | --- |
| CAREER_PRICE_WEEK | $5.50 | 1 week |
| CAREER_PRICE_MONTH | $19.50 | 1 month |
| CAREER_PRICE_YEAR | $215.50 | 1 year |

Register [the webhook](https://docs.stripe.com/webhooks) at `/api/career/billing/webhook` for checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, invoice.paid and invoice.payment_failed. Enable cancellation and payment-method management in the [test customer portal](https://docs.stripe.com/customer-management/integrate-customer-portal). Disable price changes in the portal. Live keys and live events are rejected. Only signed events trigger reconciliation with the latest subscription. A successful return URL grants no access.

Checkout requires explicit recurring consent. When fewer than 49 hours remain, the pilot asks students to wait until expiry because of the Checkout trial timestamp minimum. It never shortens the free interval. After expiry checkout starts immediately. An incomplete checkout locks the selected plan for up to 65 minutes. Test renewal, cancellation, failed payment, webhook replays and reconciliation before release.

## Remaining release gates

Run the test suite, both migrations in staging and a complete signed-in browser session including OTP, mobile layouts, printed résumé, a changed posting and a canceled subscription. Confirm credential rotation, provider permissions, retention and deletion workflows, payment disclosures, refund and privacy policies, and applicable regulatory review. Leave production charging and submission disabled during the pilot.
