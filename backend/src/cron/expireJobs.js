'use strict';

/**
 * expireJobs.js
 * Daily cron: mark expired jobs as status='expired'.
 *
 * Scheduled by jobs/expiryJob.js; dates use the Asia/Kolkata business day.
 * Never hard-deletes. Excluded from public queries via status filter.
 *
 * The same deadline check is used by scheduled and manual expiry.
 */

const { businessDate } = require('../utils/jobVisibility');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  { auth: { persistSession: false } }
);

async function runExpireJobs() {
  console.log('[ExpireJobs] 🗓️  Running daily expiry check...');
  const start = Date.now();

  try {
    const today = businessDate();

    // Expire jobs where last_date < today and still published/draft
    const { data, error } = await supabase
      .from('jobs')
      .update({ status: 'expired', is_active: false, updated_at: new Date().toISOString() })
      .lt('last_date', today)
      .in('status', ['published', 'draft'])
      .select('id');

    if (error) throw error;

    const count = (data || []).length;
    console.log(`[ExpireJobs] ✅ Marked ${count} job(s) as expired in ${Date.now() - start}ms`);
    return { expired: count };

  } catch (err) {
    console.error('[ExpireJobs] Error:', err.message);
    return { error: err.message };
  }
}

// Scheduling is centralized in jobs/expiryJob.js.
module.exports = { runExpireJobs };
