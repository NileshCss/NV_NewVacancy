'use strict';
const cron = require('node-cron');
const { runExpireJobs } = require('../cron/expireJobs');
const { checkAndExpireJobs } = require('../services/expiryCheckerService');

let running = false;
let task = null;
async function triggerManualCheck() {
  if (running) return { error: 'Expiry check is already running' };
  running = true;
  try {
    const deadlines = await runExpireJobs();
    if (deadlines.error) return { error: 'Deadline expiry failed; check server logs' };
    // External source verification is opt-in until authorized sources and
    // outbound URL security have been verified in staging.
    const sources = process.env.EXPIRY_SOURCE_CHECK_ENABLED === 'true'
      ? await checkAndExpireJobs()
      : { checked: 0, expired: 0, errors: 0, skipped: 0 };
    return { ...sources, expired: deadlines.expired + sources.expired,
      deadlineExpired: deadlines.expired, sourceExpired: sources.expired };
  } finally { running = false; }
}
function startExpiryJob() {
  if (task) return task;
  const schedule = process.env.EXPIRE_JOBS_CRON || '0 2 * * *';
  if (!cron.validate(schedule)) throw new Error('Invalid EXPIRE_JOBS_CRON');
  task = cron.schedule(schedule, async () => {
    try {
      const result = await triggerManualCheck();
      if (result.error) console.error('[ExpiryJob] ' + result.error);
      else console.log('[ExpiryJob] Completed:', result);
    } catch (error) { console.error('[ExpiryJob] Failed:', error.message); }
  }, { timezone: 'Asia/Kolkata', noOverlap: true });
  return task;
}
module.exports = { startExpiryJob, triggerManualCheck };
