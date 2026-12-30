const test = require('node:test');
const assert = require('node:assert/strict');
const partners = require('../src/career/partners');

test('U04: partners.listing & sync verify upstream metadata, withdrawal, dedupe, and empty state', async () => {
  const board = {
    token: 'exampleco', company: 'ExampleCo', listingPermission: true, metadata: true,
    careersHost: 'careers.exampleco.com',
  };
  const futureClose = '2027-08-01T23:59:59Z';
  const makePost = (id, title, overrides = {}) => ({
    id, title,
    absolute_url: `https://boards.greenhouse.io/exampleco/jobs/${id}`,
    updated_at: '2026-12-28T10:00:00Z',
    location: { name: 'Boston, MA' },
    metadata: [
      { name: 'nv_country', value: 'US' },
      { name: 'nv_year', value: '2027' },
      { name: 'nv_role', value: 'Software Engineer' },
      { name: 'nv_skills', value: ['Python', 'SQL'] },
      { name: 'nv_degrees', value: ['Bachelor'] },
      { name: 'nv_zip', value: '02138' },
      { name: 'nv_mode', value: 'Hybrid' },
      { name: 'nv_start', value: '2027-06-01' },
      { name: 'nv_close', value: futureClose },
      { name: 'nv_apply', value: false },
    ],
    ...overrides,
  });

  // In-memory stub DB tracking upserts and closures
  const rows = new Map();
  const db = {
    from(table) {
      assert.equal(table, 'career_openings');
      const state = { filters: {} };
      return {
        upsert(recs) {
          for (const r of recs) {
            const k = `${r.board}:${r.external_id}`;
            rows.set(k, { id: k, ...r });
          }
          return Promise.resolve({ data: recs, error: null });
        },
        select() { return this; },
        eq(col, val) { state.filters[col] = val; return this; },
        update(patch) {
          state.patch = patch;
          return {
            in(_col, ids) {
              for (const id of ids) if (rows.has(id)) Object.assign(rows.get(id), patch);
              return Promise.resolve({ data: [], error: null });
            }
          };
        },
        then(resolve) {
          const matched = [...rows.values()].filter(r =>
            Object.entries(state.filters).every(([c, v]) => r[c] === v));
          return resolve({ data: matched, error: null });
        }
      };
    }
  };

  // First sync: 2 valid jobs (plus 1 invalid missing country rejected)
  const feed1 = {
    meta: { total: 3 },
    jobs: [
      makePost(101, 'SWE New Grad'),
      makePost(102, 'Data Engineer'),
      makePost(103, 'UK Role', { metadata: [{ name: 'nv_country', value: 'UK' }] }),
    ]
  };
  const count1 = await partners.sync(db, board, async () => Response.json(feed1));
  assert.equal(count1, 2);
  assert.equal(rows.size, 2);
  assert.equal(rows.get('exampleco:101').zip, '02138');
  assert.equal(rows.get('exampleco:101').submission_allowed, false); // listing != submission

  // Second sync: re-run is idempotent (no dupes), job 102 withdrawn -> soft closed
  const feed2 = { meta: { total: 1 }, jobs: [makePost(101, 'SWE New Grad')] };
  await partners.sync(db, board, async () => Response.json(feed2));
  assert.equal(rows.size, 2);
  assert.equal(rows.get('exampleco:101').active, true);
  assert.equal(rows.get('exampleco:102').active, false);

  // Empty response never silently wipes board
  const countEmpty = await partners.sync(db, board, async () => Response.json({ meta: { total: 0 }, jobs: [] }));
  assert.equal(countEmpty, 0);
  assert.equal(rows.get('exampleco:101').active, true);
});

test('U05: ZIP distance pairs, radius boundaries, hybrid/remote rules, and 70/30 score formula', async () => {
  const { distance, rankJobs } = await import('../../shared/career.mjs');
  const zips = {
    '60601': { lat: 41.886, lng: -87.618 },
    '60607': { lat: 41.874, lng: -87.651 },
    '60201': { lat: 42.056, lng: -87.693 },
    '53202': { lat: 43.05, lng: -87.895 },
  };
  const dClose = distance(zips['60601'], zips['60607']);
  const dFar = distance(zips['60601'], zips['53202']);
  assert.ok(dClose > 1 && dClose < 5);
  assert.ok(dFar > 75 && dFar < 90);
  assert.equal(distance(null, zips['60607']), null);

  const profile = {
    degree: 'Bachelor', available: '2027-06-01', role: 'Data Analyst',
    zip: '60601', radius: 25, remote: true, relocate: false,
    skills: ['SQL', 'Python', 'Excel'],
  };
  const future = '2027-09-01T00:00:00Z';
  const jobs = [
    // Exact role (30) + 2/4 skills (35) = 65
    { id: '1', company: 'A', title: 'Data Analyst', role: 'Data Analyst', city: 'Chicago', mode: 'Hybrid', zip: '60607', location: zips['60607'], degrees: ['Bachelor'], skills: ['SQL', 'Python', 'Tableau', 'R'], start_date: '2027-07-01', closes_at: future, active: true, permitted: true, revision: 'r1', url: 'https://a.example.com/1' },
    // Remote exact role (30) + 3/3 skills (70) = 100
    { id: '2', company: 'B', title: 'Data Analyst', role: 'Data Analyst', city: 'US', mode: 'Remote', zip: null, location: null, degrees: [], skills: ['SQL', 'Python', 'Excel'], start_date: '2027-07-01', closes_at: future, active: true, permitted: true, revision: 'r2', url: 'https://b.example.com/2' },
    // Beyond 25mi radius (Milwaukee ~81mi) -> excluded when relocate=false
    { id: '3', company: 'C', title: 'Data Analyst', role: 'Data Analyst', city: 'Milwaukee', mode: 'On-site', zip: '53202', location: zips['53202'], degrees: [], skills: ['SQL'], start_date: '2027-07-01', closes_at: future, active: true, permitted: true, revision: 'r3', url: 'https://c.example.com/3' },
    // Unknown coordinates & different ZIP -> excluded unless relocate=true
    { id: '4', company: 'D', title: 'Data Analyst', role: 'Data Analyst', city: 'Unknown', mode: 'Hybrid', zip: '99999', location: null, degrees: [], skills: ['SQL'], start_date: '2027-07-01', closes_at: future, active: true, permitted: true, revision: 'r4', url: 'https://d.example.com/4' },
    // Ineligible degree -> excluded
    { id: '5', company: 'E', title: 'Data Analyst', role: 'Data Analyst', city: 'Chicago', mode: 'Remote', zip: null, location: null, degrees: ['Doctorate'], skills: ['SQL'], start_date: '2027-07-01', closes_at: future, active: true, permitted: true, revision: 'r5', url: 'https://e.example.com/5' },
  ];

  const ranked = rankJobs(profile, zips['60601'], jobs, Date.parse('2026-12-29T00:00:00Z'));
  assert.deepEqual(ranked.map(j => [j.id, j.score]), [['2', 100], ['1', 65]]);
  assert.equal(ranked[0].miles, null);
  assert.equal(ranked[1].miles > 0, true);
  assert.deepEqual(ranked[1].missing, ['Tableau', 'R']);

  // With relocate=true, Milwaukee and unknown-coord jobs appear with explicit miles=null when unknown
  const reloc = rankJobs({ ...profile, relocate: true, remote: false }, zips['60601'], jobs, Date.parse('2026-12-29T00:00:00Z'));
  assert.ok(reloc.some(j => j.id === '3'));
  assert.equal(reloc.find(j => j.id === '4').miles, null);
  assert.ok(!reloc.some(j => j.id === '2')); // remote=false hides Remote
});
