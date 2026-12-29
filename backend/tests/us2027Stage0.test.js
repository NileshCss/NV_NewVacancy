const test = require('node:test');
const assert = require('node:assert/strict');
const { renderUs2027Html, US_2027_META } = require('../src/career/htmlMeta');

test('U01: renderUs2027Html injects US title, description, OG and canonical without touching India HTML', () => {
  const indiaHtml = '<!DOCTYPE html><html><head><title>New_vacancy | NV — India\'s Job Portal</title></head><body><div id="root"></div></body></html>';
  const usHtml = renderUs2027Html(indiaHtml);

  assert.match(indiaHtml, /India's Job Portal/);
  assert.doesNotMatch(indiaHtml, /us-2027/);

  assert.match(usHtml, new RegExp(`<title>${US_2027_META.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</title>`));
  assert.match(usHtml, /<meta name="description" content="[^"]*Class of 2027[^"]*"\/>/);
  assert.match(usHtml, /<meta property="og:title" content="Class of 2027 US Student Workspace · NewVacancy"\/>/);
  assert.match(usHtml, /<link rel="canonical" href="https:\/\/www\.newvacancy\.live\/us-2027"\/>/);
  assert.doesNotMatch(usHtml, /India's Job Portal/);
});

test('U01: demoApi keeps fictional jobs and edits isolated in memory with zero external calls', async () => {
  const { demoApi } = await import('../../frontend/src/career/sample.js');
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; throw new Error('demo must not call fetch'); };
  try {
    const a = demoApi();
    const b = demoApi();
    const initialA = a.load();
    assert.equal(initialA.jobs.length > 0, true);
    assert.equal(initialA.features.billing, false);
    assert.equal(initialA.features.alerts, false);

    a.decide(initialA.jobs[0], 'ready');
    assert.equal(a.load().jobs.find(j => j.id === initialA.jobs[0].id).decision, 'ready');
    assert.equal(b.load().jobs.find(j => j.id === initialA.jobs[0].id).decision, 'review');

    // A private 'ready' mark must NEVER auto-submit even when AutoApply is switched on.
    a.configure({ mode: 'auto', first: 'Jordan', last: 'Lee', board: 'juniper', approved: true });
    assert.equal(a.load().attempts.length, 0);

    // An unreviewed exact match in a separate isolated demo session simulates once.
    b.configure({ mode: 'auto', first: 'Jordan', last: 'Lee', board: 'juniper', approved: true });
    assert.equal(b.load().attempts[0].status, 'simulated');
    assert.equal(a.load().attempts.length, 0);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});
