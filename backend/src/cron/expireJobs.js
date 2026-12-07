'use strict';

/**
 * expireJobs.js
 * Daily cron: mark expired jobs as status='expired'.
 *
 * Schedule: 2:00 AM IST daily ('0 20 * * *' UTC = 2:00 AM IST)
 * Never hard-deletes. Excluded from public queries via status filter.
 *
 * Supersedes the old jobs/expiryJob.js — the old file is kept for
 * backward compat (server.js still imports startExpiryJob from it).
 * This new cron is registered separately in server.js.
 */

const cron     = require('node-cron');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  { auth: { persistSession: false } }
);

/**
 * Compute the ISO date string for "today" in IST (UTC+5:30).
 * We compare last_date (a DATE column, stored as YYYY-MM-DD) against the
 * current IST date so that a job with last_date = today is NOT expired
 * until end-of-day IST.
 * @returns {string} e.g. "2026-10-11"
 */
function getTodayIST() {
  const istOffsetMs = 330 * 60 * 1000; // IST = UTC + 5h30m
  const istMs = Date.now() + istOffsetMs;
  return new Date(istMs).toISOString().split('T')[0];
}

/**
 * DRY-RUN: return ids+titles of jobs that WOULD be expired.
 * No DB mutations. Used by the admin "preview" step before confirming.
 *
 * @returns {Promise<{ count: number, jobs: Array<{id, title, organization, last_date}> }>}
 */
async function previewExpiredJobs() {
  const today = getTodayIST();

  const { data, error } = await supabase
    .from('jobs')
    .select('id, title, organization, last_date')
    .lt('last_date', today)
    .in('status', ['published', 'draft'])
    .not('last_date', 'is', null)
    .order('last_date', { ascending: true })
    .limit(200);

  if (error) throw error;

  return { count: (data || []).length, jobs: data || [], todayIST: today };
}

/**
 * APPLY: mark expired jobs as status='expired' + is_active=false.
 * Idempotent — already-expired jobs are excluded by the .in('status',...) filter.
 *
 * @param {string} triggeredBy - 'cron' | admin email for audit log
 * @returns {Promise<{ expired: number, triggeredBy: string } | { error: string }>}
 */
async function runExpireJobs(triggeredBy = 'cron') {
  console.log('[ExpireJobs] Running expiry check... (triggeredBy:', triggeredBy, ')');
  const start = Date.now();

  try {
    const today = getTodayIST();

    // Expire jobs where last_date < today and still published/draft
    const { data, error } = await supabase
      .from('jobs')
      .update({ status: 'expired', is_active: false, updated_at: new Date().toISOString() })
      .lt('last_date', today)
      .in('status', ['published', 'draft'])
      .not('last_date', 'is', null)
      .select('id');

    if (error) throw error;

    const count = (data || []).length;
    console.log(`[ExpireJobs] Marked ${count} job(s) as expired in ${Date.now() - start}ms`);

    // ── Audit log (non-blocking, best-effort) ────────────────────────────────
    supabase.from('audit_logs').insert({
      action:       'EXPIRE_JOBS',
      performed_by: triggeredBy,
      target_user:  null,
      meta: {
        expired_count: count,
        triggered_at:  new Date().toISOString(),
        ist_date_used: today,
      },
    }).catch(err => console.warn('[ExpireJobs] Audit log write failed (non-fatal):', err.message));

    return { expired: count, triggeredBy };

  } catch (err) {
    console.error('[ExpireJobs] Error:', err.message);
    return { error: err.message };
  }
}

function startExpireJobsCron() {
  // 2:00 AM IST = 20:30 UTC (IST = UTC+5:30)
  const schedule = process.env.EXPIRE_JOBS_CRON || '30 20 * * *';

  cron.schedule(schedule, () => {
    console.log('[ExpireJobs] Daily expiry cron triggered');
    runExpireJobs('cron').catch(err =>
      console.error('[ExpireJobs] Unhandled cron error:', err.message)
    );
  }, { timezone: 'Asia/Kolkata' });

  console.log(`[ExpireJobs] Scheduled: "${schedule}" (IST)`);
}

module.exports = { startExpireJobsCron, runExpireJobs, previewExpiredJobs, getTodayIST };
