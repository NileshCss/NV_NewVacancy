'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const rules = import('../../shared/career.mjs');
const student = {
  name: 'Test Student', school: 'Example College', degree: 'Bachelor', month: 5, major: 'Economics',
  role: 'Analyst', skills: ['SQL', 'Excel'], zip: '02108', available: '2027-05-01',
  remote: true, relocate: false, radius: 10
};
const now = Date.parse('2027-03-10T11:00:00Z');
const job = {
  title: 'Analyst I', role: 'analyst', company: 'Sample', mode: 'Hybrid', zip: '02108',
  skills: ['SQL', 'Excel'], degrees: ['Bachelor'], closes_at: '2027-03-10T11:00:01Z',
  active: true, permitted: true, start_date: '2027-05-01'
};

test('seven days are exactly 168 hours across daylight saving and exclude the end instant', async () => {
  const { trial } = await rules;
  const start = new Date(now).toISOString();
  assert.equal(trial(start, now - 1).active, false);
  assert.equal(trial(start, now).active, true);
  assert.equal(trial(start, now + 604799999).active, true);
  assert.deepEqual(trial(start, now + 604800000), { active: false, ends: '2027-03-17T11:00:00.000Z' });
});

test('registration keeps leading ZIP zeros and allowlists fields without trusting billing or account values', async () => {
  const { validateProfile } = await rules;
  assert.deepEqual(validateProfile({ ...student, skills: ['SQL ', 'sql', 'Excel'], user_id: 'other', started_at: '2100', paid: true }),
    { ...student, highlights: '', skills: ['sql', 'Excel'] });
  for (const change of [{ zip: '2123' }, { remote: 'true' }, { month: 0 }, { month: 13 },
    { available: '2027-02-29' }, { skills: [null] }, { skills: [] }, { degree: 'invalid' }, { name: '  ' },
    { radius: -3 }, { highlights: 'x'.repeat(2001) }, { school: 'a\nb' }]) {
    assert.throws(() => validateProfile({ ...student, ...change }));
  }
});

test('qualification, earliest start date, availability and source permission are hard filters', async () => {
  const { rankJobs } = await rules;
  const jobs = [job, ...[{ degrees: ['Master'] }, { start_date: '2027-04-30' },
    { closes_at: '2027-03-10T06:00:00-05:00' }, { closes_at: null }, { active: false },
    { permitted: false }, { role: 'Other', skills: ['Art'] }].map(change => ({ ...job, ...change }))];
  assert.equal(rankJobs(student, null, jobs, now).length, 1);
  assert.equal(rankJobs(student, null, jobs, now + 1000).length, 0);
});

test('skills use exact case-insensitive matches, no substrings, with transparent score and gaps', async () => {
  const { rankJobs } = await rules;
  const [best, other] = rankJobs(student, null, [{ ...job, skills: ['MySQL', ' excel '] }, job], now);
  assert.equal(best.score, 100);
  assert.equal(other.score, 65);
  assert.deepEqual(other.missing, ['MySQL']);
  assert.deepEqual(other.found, [' excel ']);
});

test('unknown coordinates fail closed for nearby matches, independent of remote and relocation', async () => {
  const { rankJobs, distance } = await rules;
  const origin = { lat: 40, lng: -88 };
  const jobs = [{ ...job, zip: '12345' }, { ...job, zip: '12346', location: { lat: 40.1, lng: -88 } },
    { ...job, zip: '12347', location: { lat: 40.2, lng: -88 } }, { ...job, mode: 'Remote', zip: null }];
  assert.deepEqual(rankJobs(student, origin, jobs, now).map(j => j.miles), [6.9, null]);
  assert.equal(rankJobs({ ...student, remote: false }, null, jobs, now).length, 0);
  assert.equal(rankJobs({ ...student, relocate: true, remote: false }, origin, jobs, now).length, 3);
  assert.equal(distance(origin, { lat: null, lng: 0 }), null);
});

test('sample packets use only supplied evidence and reset decisions when the profile changes', async () => {
  const { demoApi, sampleProfile } = await import('../../frontend/src/career/sample.js');
  const { resume, letter } = await import('../../frontend/src/career/documents.js');
  const api = demoApi();
  const initial = api.load();
  assert.equal(initial.jobs.length, 4);
  const partial = initial.jobs.find(j => j.missing.includes('Power BI'));
  assert.ok(partial);
  assert.doesNotMatch(letter(sampleProfile, partial), /Power BI/);
  assert.match(resume(sampleProfile, 'test@example.com'), /May 2027/);
  assert.equal(api.decide(partial, 'ready').jobs.find(j => j.id === partial.id).decision, 'ready');
  assert.ok(demoApi().load().jobs.every(j => j.decision === 'review'));
  const changed = api.save({ ...sampleProfile, major: 'Finance' });
  assert.equal(changed.trial.ends, initial.trial.ends);
  assert.ok(changed.jobs.every(j => j.decision === 'review'));
});
