const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createNvieClient, normalizeCountry, isNvieEnabled } = require('../src/nvie/adapter');
const { createNvieRouter } = require('../src/routes/nvie.routes');

async function callApp(app, path, method = 'GET') {
  const server = await new Promise(res => { const s = app.listen(0, () => res(s)); });
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  } finally {
    await new Promise(res => server.close(res));
  }
}

test('F29 & F30: NVIE flag defaults off, returns 503 safely, rejects bad country, enforces RBAC', async () => {
  assert.equal(isNvieEnabled({}), false);
  assert.equal(normalizeCountry('in'), 'IN');
  assert.equal(normalizeCountry('US'), 'US');
  assert.throws(() => normalizeCountry('UK'), /IN or US/);

  // Flag OFF -> 503 { enabled: false }
  const offApp = express();
  offApp.use('/api/nvie', createNvieRouter({
    client: createNvieClient({ NVIE_INTEGRATION_ENABLED: 'false' }),
    adminMw: (_req, _res, next) => next(),
    superAdminMw: (_req, _res, next) => next(),
  }));
  const offRes = await callApp(offApp, '/api/nvie/status');
  assert.equal(offRes.status, 503);
  assert.equal(offRes.body.enabled, false);

  // Flag ON + RBAC denial + country isolation
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    return Response.json({ country: new URL(url).searchParams.get('country'), total_healthy: 0 });
  };
  const onApp = express();
  onApp.use(express.json());
  onApp.use('/api/nvie', createNvieRouter({
    client: createNvieClient({
      NVIE_INTEGRATION_ENABLED: 'true',
      NVIE_BASE_URL: 'http://nvie.local',
      NVIE_ADMIN_API_KEY: 'fake-test-key',
    }, fakeFetch),
    adminMw: (req, res, next) => req.headers['x-role'] === 'admin' ? next() : res.status(403).json({ error: 'FORBIDDEN' }),
    superAdminMw: (_req, res) => res.status(403).json({ error: 'SUPER_ADMIN_ONLY' }),
  }));

  // Non-admin blocked
  assert.equal((await callApp(onApp, '/api/nvie/coverage?country=IN')).status, 403);
  // Invalid country blocked
  const badCov = await new Promise(async resolve => {
    const s = onApp.listen(0, async () => {
      const r = await fetch(`http://127.0.0.1:${s.address().port}/api/nvie/coverage?country=XX`, { headers: { 'x-role': 'admin' } });
      s.close(() => resolve({ status: r.status }));
    });
  });
  assert.equal(badCov.status, 400);

  // Valid admin IN vs US isolated
  const okIn = await new Promise(async resolve => {
    const s = onApp.listen(0, async () => {
      const r = await fetch(`http://127.0.0.1:${s.address().port}/api/nvie/coverage?country=US`, { headers: { 'x-role': 'admin' } });
      const b = await r.json();
      s.close(() => resolve({ status: r.status, body: b }));
    });
  });
  assert.equal(okIn.status, 200);
  assert.equal(okIn.body.country, 'US');
  assert.match(calls[0], /country=US/);
  assert.equal((await callApp(onApp, '/api/nvie/pause', 'POST')).status, 403);
});
