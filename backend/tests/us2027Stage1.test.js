const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

test('U02 & U03: profile persistence, leading ZIP zeros, cross-account isolation, and 168h trial boundaries', {
  skip: !process.env.PGLITE_MODULE
}, async () => {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const { validateProfile, trial, trialMs } = await import('../../shared/career.mjs');
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key);
    `);
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/030_usa_2027.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/031_career_services.sql'), 'utf8'));

    const u1 = crypto.randomUUID();
    const u2 = crypto.randomUUID();
    await db.query('insert into auth.users(id) values ($1), ($2)', [u1, u2]);

    // U02: Preserve leading zero in ZIP 02138 and full profile attributes
    const p1 = validateProfile({
      name: 'Ada Student', school: 'Boston Tech', degree: 'Bachelor', major: 'CS',
      month: 5, available: '2027-06-01', role: 'Software Engineer',
      zip: '02138', radius: 25, remote: true, relocate: false,
      skills: ['Python', 'SQL', 'python'],
      highlights: 'Capstone: Transit Tracker\nCoursework: Databases, Algorithms'
    });
    assert.equal(p1.zip, '02138');
    assert.deepEqual(p1.skills.map(s => s.toLowerCase()), ['python', 'sql']); // deduped case-insensitively

    await db.query('select public.career_register($1, $2::jsonb)', [u1, JSON.stringify(p1)]);
    const row1 = (await db.query('select profile, started_at, revision from public.career_students where user_id = $1', [u1])).rows[0];
    assert.equal(row1.profile.zip, '02138');
    const startedAt = new Date(row1.started_at).getTime();

    // U03: Trial boundary checks with simulated clock (168 hours exactly)
    assert.equal(trialMs, 168 * 60 * 60 * 1000);
    assert.equal(trial(row1.started_at, startedAt + trialMs - 1000).active, true);  // before expiry
    assert.equal(trial(row1.started_at, startedAt + trialMs).active, false);        // exact expiry instant
    assert.equal(trial(row1.started_at, startedAt + trialMs + 60000).active, false); // after expiry

    // Re-registration / profile edit NEVER restarts trial clock
    const p1Updated = { ...p1, radius: 50 };
    await db.query('select public.career_register($1, $2::jsonb)', [u1, JSON.stringify(p1Updated)]);
    const row1After = (await db.query('select profile, started_at, revision from public.career_students where user_id = $1', [u1])).rows[0];
    assert.equal(new Date(row1After.started_at).getTime(), startedAt);
    assert.notEqual(row1After.revision, row1.revision);
    assert.equal(row1After.profile.radius, 50);

    // U02: Direct anon/authenticated access blocked on career_students
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.career_students'), /permission denied/);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.career_students'), /permission denied/);
    await db.exec('reset role');

    // U02: Account 2 cannot alter Account 1's review decision using Account 1's revision
    await db.query("insert into public.career_zips(zip, lat, lng) values ('02138', 42.377, -71.117)");
    const opening = (await db.query(`
      insert into public.career_openings(url, company, title, role, city, mode, zip, degrees, skills, closes_at, active, permitted)
      values ('https://jobs.example.com/1', 'Acme', 'SWE', 'Software Engineer', 'Cambridge, MA', 'Hybrid', '02138', '{"Bachelor"}', '{"Python"}', now() + interval '10 days', true, true)
      returning id, revision
    `)).rows[0];

    const u2AttemptsU1Rev = (await db.query(
      "select public.career_review($1, $2, $3, $4, 'ready') as ok",
      [u2, opening.id, row1After.revision, opening.revision]
    )).rows[0].ok;
    assert.equal(u2AttemptsU1Rev, false);

    // Valid review during active trial succeeds
    const validOk = (await db.query(
      "select public.career_review($1, $2, $3, $4, 'ready') as ok",
      [u1, opening.id, row1After.revision, opening.revision]
    )).rows[0].ok;
    assert.equal(validOk, true);

    // U03: After expiry (simulate started_at 169h ago), DB rejects review changes while profile remains readable
    await db.query("update public.career_students set started_at = now() - interval '169 hours' where user_id = $1", [u1]);
    const expiredOk = (await db.query(
      "select public.career_review($1, $2, $3, $4, 'skipped') as ok",
      [u1, opening.id, row1After.revision, opening.revision]
    )).rows[0].ok;
    assert.equal(expiredOk, false);
    const stillReadable = (await db.query('select profile from public.career_students where user_id = $1', [u1])).rows[0];
    assert.equal(stillReadable.profile.zip, '02138');
    assert.equal(stillReadable.profile.highlights, p1.highlights);
  } finally {
    await db.close();
  }
});
