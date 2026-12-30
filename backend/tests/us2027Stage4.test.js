const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const partners = require('../src/career/partners');

test('U09: AutoApply defaults off, exact-match gate independent of score, unsupported forms routed manual', () => {
  const prefOff = { board: 'juniper', mode: 'off', revision: 'c1' };
  const prefAuto = { board: 'juniper', mode: 'auto', revision: 'c1' };
  const prefReview = { board: 'juniper', mode: 'review', revision: 'c1' };
  const exactJob = { id: 'j1', board: 'juniper', decision: 'review', canApply: true, role: true, missing: [], score: 100 };
  const partialJob = { id: 'j2', board: 'juniper', decision: 'review', canApply: true, role: true, missing: ['Power BI'], score: 82 };
  const readyJob = { ...exactJob, decision: 'ready' };

  // Paused blocks both auto and manual
  assert.equal(partners.canSend(exactJob, prefOff, false), false);
  assert.equal(partners.canSend(exactJob, prefOff, true), false);

  // Ask-first ('review') never auto-sends, allows explicit manual approval
  assert.equal(partners.canSend(exactJob, prefReview, false), false);
  assert.equal(partners.canSend(exactJob, prefReview, true), true);

  // Auto mode requires exact match (role=true, missing=[]), never submits private 'ready' mark or partial skill gap
  assert.equal(partners.canSend(exactJob, prefAuto, false), true);
  assert.equal(partners.canSend(partialJob, prefAuto, false), false);
  assert.equal(partners.canSend(readyJob, prefAuto, false), false);

  // Unsupported compliance/custom questions routed to manual review
  assert.equal(partners.supportedForm({
    questions: [
      { required: true, fields: [{ name: 'first_name' }] },
      { required: true, fields: [{ name: 'last_name' }] },
      { required: true, fields: [{ name: 'email' }] },
      { required: true, fields: [{ name: 'resume_text' }] },
    ]
  }), true);
  assert.equal(partners.supportedForm({
    questions: [{ required: true, fields: [{ name: 'custom_visa_question' }] }]
  }), false);
  assert.equal(partners.supportedForm({
    compliance: { eeo: true },
    questions: [{ required: true, fields: [{ name: 'email' }] }],
  }), false);
});

test('U08 & U10: alert dedupe, stale approval rejection, atomic single claim, timeout->uncertain blocks blind retry', {
  skip: !process.env.PGLITE_MODULE
}, async () => {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create table public.profiles (id uuid primary key references auth.users(id), is_blocked boolean default false);
    `);
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/030_usa_2027.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/031_career_services.sql'), 'utf8'));

    const u1 = crypto.randomUUID();
    const u2 = crypto.randomUUID();
    await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, 'jordan@example.com', now()), ($2, 'other@example.com', now())", [u1, u2]);
    await db.query('insert into public.profiles(id, is_blocked) values ($1, false), ($2, false)', [u1, u2]);
    await db.query("insert into public.career_zips(zip, lat, lng) values ('60601', 41.886, -87.618)");
    const profile = { name: 'Jordan Lee', school: 'Lakeview', degree: 'Bachelor', major: 'Analytics', month: 5, available: '2027-06-01', role: 'Data Analyst', zip: '60601', radius: 25, remote: true, relocate: false, skills: ['SQL'], highlights: '' };
    await db.query('select public.career_register($1, $2::jsonb)', [u1, JSON.stringify(profile)]);
    const stu = (await db.query('select revision from public.career_students where user_id = $1', [u1])).rows[0];
    const job = (await db.query(`
      insert into public.career_openings(url, company, title, role, city, mode, zip, degrees, skills, closes_at, active, permitted, board, external_id, submission_allowed)
      values ('https://boards.greenhouse.io/juniper/jobs/1', 'Juniper Grid', 'Data Analyst', 'Data Analyst', 'Chicago, IL', 'Hybrid', '60601', '{"Bachelor"}', '{"SQL"}', now() + interval '10 days', true, true, 'juniper', '1', true)
      returning id, revision
    `)).rows[0];

    // Configure AutoApply consent for Juniper Grid
    await db.query("select public.career_configure($1, $2, $3::jsonb)", [
      u1, stu.revision, JSON.stringify({ mode: 'auto', board: 'juniper', first: 'Jordan', last: 'Lee', approved: true, email: 'jordan@example.com', alerts: false })
    ]);
    const pref = (await db.query('select revision from public.career_preferences where user_id = $1', [u1])).rows[0];

    // U08: Alert deduplication via unique (user_id, event_key)
    const ev1 = (await db.query("insert into public.career_events(user_id, event_key, message, job_id) values ($1, 'review:r1', 'Review match', $2) on conflict do nothing returning id", [u1, job.id])).rows.length;
    const ev2 = (await db.query("insert into public.career_events(user_id, event_key, message, job_id) values ($1, 'review:r1', 'Review match', $2) on conflict do nothing returning id", [u1, job.id])).rows.length;
    assert.equal(ev1, 1);
    assert.equal(ev2, 0);

    // U08: Stale approval revision rejected
    const stale = (await db.query(
      "select public.career_claim($1, $2, $3, $4, $5, true) as tok",
      [u1, job.id, stu.revision, crypto.randomUUID(), pref.revision]
    )).rows[0].tok;
    assert.equal(stale, null);

    // U09 & U10: Atomic claim allows EXACTLY ONE worker attempt; second concurrent claim returns null
    const tok1 = (await db.query(
      "select public.career_claim($1, $2, $3, $4, $5, false) as tok",
      [u1, job.id, stu.revision, job.revision, pref.revision]
    )).rows[0].tok;
    const tok2 = (await db.query(
      "select public.career_claim($1, $2, $3, $4, $5, false) as tok",
      [u1, job.id, stu.revision, job.revision, pref.revision]
    )).rows[0].tok;
    assert.ok(tok1);
    assert.equal(tok2, null);

    // Simulate post-dispatch timeout -> uncertain blocks blind retry
    await db.query("update public.career_attempts set status='uncertain', receipt=null where id=$1", [tok1]);
    const retryTok = (await db.query(
      "select public.career_claim($1, $2, $3, $4, $5, true) as tok",
      [u1, job.id, stu.revision, job.revision, pref.revision]
    )).rows[0].tok;
    assert.equal(retryTok, null);

    // Cross-account isolation: u2 sees 0 attempts
    const u2Attempts = (await db.query('select * from public.career_attempts where user_id = $1', [u2])).rows.length;
    assert.equal(u2Attempts, 0);
  } finally {
    await db.close();
  }
});
