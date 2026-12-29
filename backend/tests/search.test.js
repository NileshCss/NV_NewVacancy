'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('home search preserves private jobs, multiple keywords and URL punctuation', async () => {
  const { portalSearch, matchesSearch } = await import('../../frontend/src/utils/portalSearch.js');
  const sample = { title: 'DevOps Engineer', category: 'private', organization: 'Example', location: 'Boston', tags: ['C++'] };
  const query = portalSearch(' DevOps C++ ');
  assert.equal(query.split('?')[0], 'job-search');
  const term = new URLSearchParams(query.split('?')[1]).get('q');
  assert.equal(term, 'DevOps C++');
  assert.equal(matchesSearch(sample, term), true);
  assert.equal(matchesSearch(sample, 'devops boston'), true);
  assert.equal(matchesSearch({ title: 'SSC officer' }, term), false);
});
