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

let isExpireRunning = false;

/**
 * Check whether a single job row is past its deadline in IST / UTC.
 * Safely handles null/missing dates and multiple deadline column names
 * (`last_date`, `apply_deadline`, `deadline`, `expires_at`).
 */
function isJobExpired(job, todayIST, nowMs) {
  if (!job) return false;

  // 1. DATE column (YYYY-MM-DD): expires strictly after end-of-day IST
  const dateVal = job.last_date || job.lastDate || null;
  if (dateVal) {
    const normalized = String(dateVal).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized) && normalized < todayIST) {
      return true;
    }
  }

  // 2. Timestamp columns (ISO / TIMESTAMPTZ): expires once past current instant
  const tsVal = job.apply_deadline || job.expires_at || job.expiresAt || job.deadline || null;
  if (tsVal) {
    const parsed = Date.parse(tsVal);
    if (!Number.isNaN(parsed) && parsed < nowMs) {
      return true;
    }
  }

  return false;
}

/**
 * APPLY: mark expired jobs as status='expired' + is_active=false.
 * Idempotent — already-expired jobs are excluded.
 * Guarded against concurrent overlapping executions.
 *
 * @param {string} triggeredBy - 'cron' | admin email for audit log
 * @returns {Promise<{ checked: number, updated: number, expired: number, expiredIds: string[], triggeredBy: string, skipped?: boolean } | { error: string }>}
 */
async function runExpireJobs(triggeredBy = 'cron') {
  if (isExpireRunning) {
    console.warn('[ExpireJobs] Already running — skipping overlapping invocation');
    return { checked: 0, updated: 0, expired: 0, expiredIds: [], triggeredBy, skipped: true };
  }
  isExpireRunning = true;
  console.log('[ExpireJobs] Running expiry check... (triggeredBy:', triggeredBy, ')');
  const start = Date.now();

  try {
    const today  = getTodayIST();
    const nowMs  = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Fast path: atomic bulk update on last_date < today IST
    const { data, error } = await supabase
      .from('jobs')
      .update({ status: 'expired', is_active: false, updated_at: nowIso })
      .lt('last_date', today)
      .in('status', ['published', 'draft', 'flagged_review'])
      .not('last_date', 'is', null)
      .select('id');

    if (error) throw error;

    const expiredIds = (data || []).map((row) => row.id).filter(Boolean);
    const count = expiredIds.length;

    // Count remaining active jobs for accurate `checked` reporting (best-effort)
    let activeRemaining = 0;
    try {
      const { count: remCount } = await supabase
        .from('jobs')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true);
      activeRemaining = remCount || 0;
    } catch {}

    const checked = activeRemaining + count;
    console.log(`[ExpireJobs] Checked ${checked} job(s), marked ${count} as expired in ${Date.now() - start}ms`);

    // ── Audit log (non-blocking, best-effort) ────────────────────────────────
    try {
      const { error: auditErr } = await supabase.from('audit_logs').insert({
        action:       'EXPIRE_JOBS',
        entity_type:  'jobs',
        performed_by: triggeredBy,
        details: {
          checked,
          expired_count: count,
          expired_ids:   expiredIds,
          triggered_at:  nowIso,
          ist_date_used: today,
        },
      });
      if (auditErr) {
        console.warn('[ExpireJobs] Audit log write failed (non-fatal):', auditErr.message);
      }
    } catch (auditCatchErr) {
      console.warn('[ExpireJobs] Audit log write threw (non-fatal):', auditCatchErr.message);
    }

    return { checked, updated: count, expired: count, expiredIds, triggeredBy };

  } catch (err) {
    console.error('[ExpireJobs] Error:', err.message);
    return { error: err.message };
  } finally {
    isExpireRunning = false;
  }
}

function startExpireJobsCron() {
  // 12:05 AM IST daily (node-cron interprets fields in Asia/Kolkata directly)
  const schedule = process.env.EXPIRE_JOBS_CRON || '5 0 * * *';

  const task = cron.schedule(schedule, () => {
    console.log('[ExpireJobs] Daily expiry cron triggered');
    runExpireJobs('cron').catch(err =>
      console.error('[ExpireJobs] Unhandled cron error:', err.message)
    );
  }, { timezone: 'Asia/Kolkata' });

  console.log(`[ExpireJobs] Scheduled: "${schedule}" (Asia/Kolkata)`);
  return task;
}

module.exports = { startExpireJobsCron, runExpireJobs, previewExpiredJobs, getTodayIST, isJobExpired };
