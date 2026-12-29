# NV_NewVacancy
## Run locally

With dependencies installed in the root and frontend directories and the existing
environment files configured, run `npm run local` from the project root.
Open http://localhost:5000 once Express starts. Set PORT before starting to
choose another port. Stop with Ctrl+C and rerun after editing the frontend.

This command builds a separate local UI and serves it and /api from Express.
WhatsApp and scheduled tasks are disabled. The app still uses the configured
Supabase project, so changes made in the UI can affect real data.
Run `node frontend/check-local.mjs` in a second terminal to check the server.

Open /cv for the local editor. If the sibling new-vacancy-pilot-local checkout
is present, the local build also includes its synthetic offline demo at /us-2027.
The demo does not sign in, send applications or connect to the pilot backend.

A full-stack web application for browsing and managing new job vacancies, built with Node.js, MongoDB, and Java.
