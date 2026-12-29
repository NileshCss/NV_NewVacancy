'use strict';

function isNvieEnabled(env = process.env) {
  return env.NVIE_INTEGRATION_ENABLED === 'true';
}

function normalizeCountry(raw) {
  const code = String(raw || 'IN').trim().toUpperCase();
  if (code !== 'IN' && code !== 'US') {
    const err = new Error('Country must be IN or US');
    err.status = 400;
    throw err;
  }
  return code;
}

function createNvieClient(env = process.env, fetchImpl = fetch) {
  const baseUrl = (env.NVIE_BASE_URL || '').replace(/\/+$/, '');
  const apiKey = env.NVIE_ADMIN_API_KEY || '';

  async function request(method, path, { country, body } = {}) {
    if (!isNvieEnabled(env)) {
      const err = new Error('NVIE integration is disabled');
      err.status = 503;
      err.code = 'NVIE_DISABLED';
      throw err;
    }
    if (!baseUrl || !apiKey) {
      const err = new Error('NVIE_BASE_URL or NVIE_ADMIN_API_KEY is not configured');
      err.status = 503;
      err.code = 'NVIE_UNCONFIGURED';
      throw err;
    }
    const url = new URL(path, baseUrl + '/');
    if (country) url.searchParams.set('country', normalizeCountry(country));
    const res = await fetchImpl(url.href, {
      method,
      headers: {
        'X-API-Key': apiKey,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.detail || `NVIE HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  return {
    isEnabled: () => isNvieEnabled(env),
    getCoverage: (country) => request('GET', '/api/v1/coverage/jurisdictions', { country }),
    getFailures: (country) => request('GET', '/api/v1/admin/ops/failures', { country }),
    getDiscoveredDomains: (country) => request('GET', '/api/v1/admin/ops/discovered-domains', { country }),
    reviewDomain: (id, decision, note) => request('POST', `/api/v1/admin/ops/discovered-domains/${encodeURIComponent(id)}/review`, { body: { decision, note } }),
    pause: () => request('POST', '/api/v1/admin/pause'),
    resume: () => request('POST', '/api/v1/admin/resume'),
  };
}

module.exports = { isNvieEnabled, normalizeCountry, createNvieClient };
