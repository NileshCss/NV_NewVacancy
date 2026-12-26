'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const careerRouter = require('../src/routes/career.routes');

const userId = '00000000-0000-0000-0000-000000000001';
const otherId = '00000000-0000-0000-0000-000000000002';
const jobId = '00000000-0000-0000-0000-000000000003';
const revision = '00000000-0000-0000-0000-000000000004';
const jobRevision = '00000000-0000-0000-0000-000000000005';

async function start(t, db) {
  const app = express();
  app.use(express.json());
  app.use('/api/career', careerRouter(db, (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) return res.sendStatus(401);
    req.user = { id: userId, profile: token === 'missing' ? null :
      { id: token === 'wrong' ? otherId : userId, is_blocked: token === 'blocked' } };
    next();
  }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => server.close());
  return (path, body, token = 'ok') => fetch('http://127.0.0.1:' + server.address().port + '/api/career' + path, {
    method: body ? 'PUT' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
    body: JSON.stringify(body)
  });
}

test('workspace rejects unauthenticated, missing, blocked and mismatched account profiles', async t => {
  const request = await start(t, {});
  for (const token of [null, 'missing', 'blocked', 'wrong']) {
    const response = await request('/workspace', undefined, token);
    assert.equal(response.status, token ? 403 : 401);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
});

test('registers only the authenticated owner and returns permitted matches with current decisions', async t => {
  const { sampleProfile } = await import('../../frontend/src/career/sample.js');
  const writes = [];
  const reads = [];
  const db = {
    async rpc(name, parameters) {
      writes.push([name, parameters]);
      return { data: true };
    },
    from(table) {
      const filters = {};
      reads.push({ table, filters });
      const listing = {
        id: jobId, revision: jobRevision, active: true, permitted: true, role: 'Data Analyst',
        company: 'Example', title: 'Example role', degrees: [], mode: 'Remote', skills: ['SQL'],
        closes_at: new Date(Date.now() + 3600000).toISOString(), url: 'https://example.com/opening'
      };
      return {
        select() { return this; },
        eq(field, value) { filters[field] = value; return this; },
        order() { return this; },
        gt() { return this; },
        range() { return { data: [listing] }; },
        in() { return { data: [{ job_id: jobId, job_revision: jobRevision, decision: 'ready' }] }; },
        maybeSingle() {
          return { data: table === 'career_students' ?
            { profile: sampleProfile, revision, started_at: new Date().toISOString() } : null };
        }
      };
    }
  };
  const request = await start(t, db);
  assert.equal((await request('/profile', { ...sampleProfile, zip: 'bad' })).status, 400);
  assert.equal(writes.length, 0);
  const response = await request('/profile', { ...sampleProfile, user_id: otherId, started_at: '2030' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(writes, [['career_register', { candidate: userId, details: sampleProfile }]]);
  assert.deepEqual(reads[0].filters, { user_id: userId });
  assert.deepEqual(reads[2].filters, { active: true, permitted: true });
  assert.deepEqual(reads[3].filters, { user_id: userId, profile_revision: revision });
  assert.equal(body.jobs[0].decision, 'ready');
  assert.ok(body.trial.active);
});

test('rejects unsupported submission states and fails closed on a stale decision', async t => {
  const writes = [];
  const request = await start(t, {
    rpc(name, parameters) {
      writes.push([name, parameters]);
      return { data: false };
    }
  });
  const route = '/approvals/' + jobId;
  const payload = { revision, jobRevision, user_id: otherId, decision: 'submitted' };
  assert.equal((await request(route, payload)).status, 400);
  assert.equal(writes.length, 0);
  assert.equal((await request(route, { ...payload, decision: 'ready' })).status, 409);
  assert.deepEqual(writes, [['career_review', {
    candidate: userId, opening: jobId, student_version: revision, opening_version: jobRevision, choice: 'ready'
  }]]);
});
