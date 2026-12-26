'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { businessDate, isPublicJob, publicJobs } = require('../src/utils/jobVisibility');
test('business date changes at midnight IST', () => {
  assert.equal(businessDate(new Date('2026-12-26T18:29:59Z')), '2026-12-26');
  assert.equal(businessDate(new Date('2026-12-26T18:30:00Z')), '2026-12-27');
});
test('today and open deadlines remain eligible; past and inactive jobs do not', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  const published = { status: 'published', is_active: true };
  assert.equal(isPublicJob({...published, last_date:'2026-12-27'}, now), true);
  assert.equal(isPublicJob({...published, last_date:null}, now), true);
  assert.equal(isPublicJob({...published, last_date:'2026-12-26'}, now), false);
  assert.equal(isPublicJob({...published, is_active:false}, now), false);
  assert.equal(isPublicJob({...published, status:'draft'}, now), false);
});
test('query applies public visibility filters before paging', () => {
  const filters = [];
  const query = { eq(...args){filters.push(args);return this;}, or(...args){filters.push(args);return this;} };
  assert.equal(publicJobs(query, new Date('2026-12-27T10:00:00Z')), query);
  assert.deepEqual(filters, [['status','published'],['is_active.eq.true,is_active.is.null'],['last_date.is.null,last_date.gte.2026-12-27']]);
});
