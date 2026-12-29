const test = require('node:test');
const assert = require('node:assert/strict');

test('U06 & U07: résumé versioning, export preservation, ATS gaps, cover note diff & revision hash', async () => {
  const { resume, createResumeVersion, diffLines, atsGapSummary, packetRevisionHash } = await import('../../shared/resume.mjs');
  const { letter } = await import('../../frontend/src/career/documents.js');

  const profile = {
    name: 'Jordan Lee', school: 'Lakeview College', degree: 'Bachelor',
    major: 'Business Analytics', month: 5, available: '2027-06-01',
    role: 'Data Analyst', zip: '60601', radius: 25, remote: true, relocate: false,
    skills: ['SQL', 'Python', 'Tableau'],
    highlights: 'Transit Dashboard (2026): analyzed 12 campus routes using SQL.',
  };
  const job = {
    id: 'job-99', revision: 'rev-1', company: 'Harborline', title: 'Data Analyst',
    found: ['SQL', 'Python'], missing: ['Power BI'],
  };

  // U06: Export preserves project names, dates, skills & never invents credentials
  const exported = resume(profile, 'jordan@example.com');
  assert.match(exported, /Transit Dashboard \(2026\)/);
  assert.match(exported, /May 2027/);
  assert.match(exported, /SQL · Python · Tableau/);
  assert.doesNotMatch(exported, /Power BI/);

  const v1 = createResumeVersion([], exported, 'Initial', '2026-12-29T00:00:00Z');
  const v2 = createResumeVersion(v1, exported + '\nExtra verified note', 'Edited', '2026-12-29T00:05:00Z');
  assert.equal(v2.length, 2);
  assert.equal(v2[0].label, 'Edited');
  assert.throws(() => createResumeVersion(v2, '   '), /empty/);

  const gaps = atsGapSummary(profile, job);
  assert.deepEqual(gaps.missing, ['Power BI']);
  assert.match(gaps.note, /Never invent/);

  // U07: Cover note diff & revision hash binding
  const baseNote = letter(profile, job);
  const editedNote = baseNote + '\nI am excited to contribute to Harborline.';
  const diff = diffLines(baseNote, editedNote);
  assert.deepEqual(diff, [{ kind: 'added', text: 'I am excited to contribute to Harborline.' }]);

  const h1 = packetRevisionHash(profile, job, baseNote);
  const h2 = packetRevisionHash(profile, job, editedNote);
  const h3 = packetRevisionHash(profile, { ...job, revision: 'rev-2' }, baseNote);
  assert.notEqual(h1, h2);
  assert.notEqual(h1, h3);
});
