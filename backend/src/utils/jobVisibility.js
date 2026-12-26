'use strict';

// Keep the existing market's deadline semantics until individual US vacancy timezones are added.
function businessDate(now = new Date(), timezone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = type => parts.find(part => part.type === type).value;
  return get('year') + '-' + get('month') + '-' + get('day');
}

function publicJobs(query, now = new Date()) {
  return query.eq('status', 'published')
    .or('is_active.eq.true,is_active.is.null')
    .or('last_date.is.null,last_date.gte.' + businessDate(now));
}

// Defense in depth for legacy search RPC results; database migration is needed
// for filtering before pagination and for direct RPC consumers.
function isPublicJob(job, now = new Date()) {
  return job?.status === 'published' && job.is_active !== false &&
    (!job.last_date || String(job.last_date).slice(0, 10) >= businessDate(now));
}
module.exports = { businessDate, publicJobs, isPublicJob };
