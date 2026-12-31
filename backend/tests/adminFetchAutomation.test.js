'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { once } = require('node:events');
const express = require('express');
const cors = require('cors');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.invalid';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'mock';
process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'mock';

const auth = require('../src/middleware/rbac');
const { automation } = require('../src/automation/routes');

const coreUrl = pathToFileURL(
  path.resolve(__dirname, '../../frontend/src/services/adminFetchCore.js')
).href;

async function loadCore() {
  return import(coreUrl);
}

function makeMockDb() {
  return {
    from: (table) => ({
      data: [],
      select() { return this; },
      eq() { return this; },
      update(patch) { this.patch = patch; return this; },
      single() {
        return {
          data: this.patch || {
            id: 1,
            paused: true,
            provider: 'openrouter',
            model: 'prime-intellect/intellect-4:free',
            daily_cap: 50,
            auto_publish_jobs: false,
            auto_publish_news: false,
            auto_publish_offers: false,
          },
        };
      },
      maybeSingle() {
        return { data: table === 'automation_items' ? { revision: 1 } : null };
      },
      order() { return this; },
      limit() { return { data: [] }; },
      range() { return { data: [] }; },
    }),
  };
}

test('initial GET load succeeds for admin/super_admin and preserves 401/403 RBAC', async (t) => {
  const { createAdminFetch, formatAutomationError } = await loadCore();
  const app = express();
  app.use(cors({ origin: 'https://www.newvacancy.live', credentials: true }));

  t.mock.method(auth.supabaseRegular.auth, 'getUser', async (token) => {
    if (token === 'expired') return { data: { user: null }, error: { message: 'expired' } };
    return { data: { user: { id: token, email: `${token}@example.org` } } };
  });
  t.mock.method(auth.supabaseAdmin, 'from', () => ({
    select() { return this; },
    eq(_, id) { this.id = id; return this; },
    single() { return { data: { role: this.id, is_blocked: this.id === 'blocked' } }; },
  }));

  const service = automation({
    auth,
    db: makeMockDb(),
    enabled: true,
    internal: true,
    worker: { enqueue: async (task) => ({ task, state: 'queued' }) },
  });
  app.use(express.json());
  app.use('/api', service.router);

  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const apiBase = `http://127.0.0.1:${server.address().port}/api`;

  let currentToken = 'admin';
  const { adminFetch, getBackendOfflineUntil } = createAdminFetch({
    getApiBase: () => apiBase,
    getAccessToken: async () => currentToken,
  });

  // Initial load succeeds for admin
  const data = await adminFetch('/admin/automation?page=0', { bypassOfflineCache: true, timeout: 5000 });
  assert.equal(data.config.provider, 'openrouter');
  assert.equal(data.config.paused, true);
  assert.deepEqual(data.feeds, []);
  assert.equal(getBackendOfflineUntil(), 0);

  // Missing token -> 401, does NOT poison offline cache
  currentToken = null;
  await assert.rejects(
    () => adminFetch('/admin/automation?page=0', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.status, 401);
      assert.match(formatAutomationError(err), /Admin sign-in required/);
      return true;
    }
  );
  assert.equal(getBackendOfflineUntil(), 0);

  // Non-admin user -> 403, does NOT poison offline cache
  currentToken = 'user';
  await assert.rejects(
    () => adminFetch('/admin/automation?page=0', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.status, 403);
      assert.match(formatAutomationError(err), /Admin access denied/);
      return true;
    }
  );
  assert.equal(getBackendOfflineUntil(), 0);

  // Blocked admin -> 403, does NOT poison offline cache
  currentToken = 'blocked';
  await assert.rejects(
    () => adminFetch('/admin/automation?page=0', { bypassOfflineCache: true }),
    (err) => err.status === 403
  );
  assert.equal(getBackendOfflineUntil(), 0);

  // CORS header verified for www.newvacancy.live
  const corsRes = await fetch(`${apiBase}/admin/automation?page=0`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://www.newvacancy.live',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  assert.equal(corsRes.status, 204);
  assert.equal(corsRes.headers.get('access-control-allow-origin'), 'https://www.newvacancy.live');
});

test('timeout sets 10s cache for background GETs, but explicit Retry contacts server immediately and recovers', async (t) => {
  const { createAdminFetch, formatAutomationError } = await loadCore();

  let serverHits = 0;
  let stallFirstRequest = true;
  const app = express();
  app.get('/api/admin/automation', (req, res) => {
    serverHits += 1;
    if (stallFirstRequest) {
      stallFirstRequest = false;
      const timer = setTimeout(() => {
        if (!res.headersSent) res.json({ slow: true });
      }, 250);
      req.on('close', () => clearTimeout(timer));
      return;
    }
    res.json({
      config: { paused: true, provider: 'openrouter', model: 'prime-intellect/intellect-4:free', daily_cap: 50 },
      calls: 0,
      feeds: [],
      items: [],
      hasNext: false,
      errors: [],
      runs: [],
      scheduler: 'external',
    });
  });

  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const apiBase = `http://127.0.0.1:${server.address().port}/api`;

  let fakeNow = 100000;
  const { adminFetch, clearBackendOfflineCache, getBackendOfflineUntil } = createAdminFetch({
    getApiBase: () => apiBase,
    getAccessToken: async () => 'admin-jwt',
    now: () => fakeNow,
  });

  // 1. Initial load times out (simulating Render cold start > timeout)
  await assert.rejects(
    () => adminFetch('/admin/automation?page=0', { bypassOfflineCache: true, timeout: 60 }),
    (err) => {
      assert.equal(err.code, 'REQUEST_TIMEOUT');
      assert.equal(err.isTimeout, true);
      assert.match(formatAutomationError(err), /Request timed out/);
      return true;
    }
  );
  assert.equal(serverHits, 1);
  assert.equal(getBackendOfflineUntil(), fakeNow + 10000);

  // 2. Background GET within 10s IS short-circuited without hitting server
  fakeNow += 500;
  await assert.rejects(
    () => adminFetch('/admin/automation?page=0'),
    (err) => err.code === 'OFFLINE_CACHE' && err.fromOfflineCache === true
  );
  assert.equal(serverHits, 1, 'background GET should stay cached during 10s window');

  // 3. Explicit Retry immediately (< 1s later) bypasses cache, contacts server, and recovers!
  fakeNow += 100;
  clearBackendOfflineCache();
  const recovered = await adminFetch('/admin/automation?page=0', {
    bypassOfflineCache: true,
    explicitRetry: true,
    timeout: 5000,
  });
  assert.equal(serverHits, 2, 'explicit Retry must immediately contact the server');
  assert.equal(recovered.config.provider, 'openrouter');
  assert.equal(getBackendOfflineUntil(), 0, 'successful Retry clears offline cooldown');

  // 4. Subsequent normal GET succeeds without waiting 10s
  const followup = await adminFetch('/admin/automation?page=0');
  assert.equal(serverHits, 3);
  assert.equal(followup.scheduler, 'external');
});

test('distinguishes HTML SPA fallback, 502/503 gateway HTML, AUTOMATION_DISABLED, network errors, and caller abort', async (t) => {
  const { createAdminFetch, formatAutomationError } = await loadCore();

  const app = express();
  app.get('/api/spa-fallback', (_req, res) => {
    res.status(200).type('text/html').send('<!DOCTYPE html><html><head><title>NewVacancy</title></head><body></body></html>');
  });
  app.get('/api/gateway-502', (_req, res) => {
    res.status(502).type('text/html').send('<html><body>502 Bad Gateway</body></html>');
  });
  app.get('/api/disabled', (_req, res) => {
    res.status(503).json({ error: 'AUTOMATION_DISABLED' });
  });
  app.get('/api/unavailable', (_req, res) => {
    res.status(503).json({ error: 'AUTOMATION_UNAVAILABLE' });
  });
  app.get('/api/slow-cancel', (req, res) => {
    const timer = setTimeout(() => {
      if (!res.headersSent) res.json({ ok: true });
    }, 500);
    req.on('close', () => clearTimeout(timer));
  });

  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const apiBase = `http://127.0.0.1:${server.address().port}/api`;

  const { adminFetch, getBackendOfflineUntil } = createAdminFetch({
    getApiBase: () => apiBase,
    getAccessToken: async () => 'admin-jwt',
  });

  // 200 text/html (Vercel catch-all rewrite when VITE_API_URL is unset)
  await assert.rejects(
    () => adminFetch('/spa-fallback', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.code, 'INVALID_API_RESPONSE');
      assert.equal(err.isHtmlResponse, true);
      assert.match(formatAutomationError(err), /VITE_API_URL/);
      return true;
    }
  );
  assert.equal(getBackendOfflineUntil(), 0);

  // 502 HTML from Render edge while booting
  await assert.rejects(
    () => adminFetch('/gateway-502', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.code, 'BACKEND_UNAVAILABLE');
      assert.match(formatAutomationError(err), /waking up \(HTTP 502\)/);
      return true;
    }
  );
  assert.equal(getBackendOfflineUntil(), 0);

  // 503 AUTOMATION_DISABLED
  await assert.rejects(
    () => adminFetch('/disabled', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.status, 503);
      assert.equal(err.message, 'AUTOMATION_DISABLED');
      assert.match(formatAutomationError(err), /Automation is off on this server/);
      return true;
    }
  );
  assert.equal(getBackendOfflineUntil(), 0);

  // 503 AUTOMATION_UNAVAILABLE
  await assert.rejects(
    () => adminFetch('/unavailable', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.status, 503);
      assert.match(formatAutomationError(err), /migrations 031, 032 and 033/);
      return true;
    }
  );

  // External signal abort (component unmount) does NOT report timeout or poison cache
  const external = new AbortController();
  setTimeout(() => external.abort(), 30);
  await assert.rejects(
    () => adminFetch('/slow-cancel', { bypassOfflineCache: true, timeout: 5000, signal: external.signal }),
    (err) => err.name === 'AbortError' && !err.isTimeout
  );
  assert.equal(getBackendOfflineUntil(), 0);

  // Network/CORS TypeError sets offline cache for background GET, but explicit Retry recovers immediately
  let failNetwork = true;
  let calls = 0;
  const netClient = createAdminFetch({
    getApiBase: () => 'https://api.example.invalid/api',
    fetchImpl: async () => {
      calls += 1;
      if (failNetwork) throw new TypeError('Failed to fetch');
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ recovered: true }),
      };
    },
  });

  await assert.rejects(
    () => netClient.adminFetch('/admin/automation?page=0', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.code, 'NETWORK_ERROR');
      assert.equal(err.isNetworkError, true);
      assert.match(formatAutomationError(err), /CORS/);
      return true;
    }
  );
  assert.ok(netClient.getBackendOfflineUntil() > 0);
  assert.equal(calls, 1);

  failNetwork = false;
  const ok = await netClient.adminFetch('/admin/automation?page=0', { explicitRetry: true });
  assert.equal(calls, 2, 'explicitRetry must bypass offline cache immediately after network error');
  assert.equal(ok.recovered, true);
  assert.equal(netClient.getBackendOfflineUntil(), 0);
});

test('NVIE monitor via adminFetch distinguishes flag-off 503 from HTML SPA fallback and auth errors', async (t) => {
  const { createAdminFetch, isNvieDisabledError } = await loadCore();
  const { createNvieClient } = require('../src/nvie/adapter');
  const { createNvieRouter } = require('../src/routes/nvie.routes');

  const app = express();
  app.use('/api/nvie', createNvieRouter({
    client: createNvieClient({ NVIE_INTEGRATION_ENABLED: 'false' }),
    adminMw: (_req, _res, next) => next(),
    superAdminMw: (_req, _res, next) => next(),
  }));
  app.get('/api/spa-nvie', (_req, res) => {
    res.status(200).type('text/html').send('<!DOCTYPE html><html><body>SPA</body></html>');
  });

  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const apiBase = `http://127.0.0.1:${server.address().port}/api`;

  const { adminFetch } = createAdminFetch({
    getApiBase: () => apiBase,
    getAccessToken: async () => 'admin-jwt',
  });

  // Real backend flag-off 503 -> cleanly recognized as NVIE disabled (not a JSON parse crash)
  await assert.rejects(
    () => adminFetch('/nvie/status', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.status, 503);
      assert.equal(isNvieDisabledError(err), true);
      return true;
    }
  );

  // Misrouted HTML response -> clearly reported as INVALID_API_RESPONSE, NOT "NVIE disabled"
  await assert.rejects(
    () => adminFetch('/spa-nvie', { bypassOfflineCache: true }),
    (err) => {
      assert.equal(err.code, 'INVALID_API_RESPONSE');
      assert.equal(isNvieDisabledError(err), false);
      return true;
    }
  );
});

