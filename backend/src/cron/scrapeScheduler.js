'use strict';

/**
 * scrapeScheduler.js
 * Hourly automated scraper — runs all registered plugins,
 * processes raw HTML through the AI extraction pipeline,
 * and publishes results to the jobs table.
 *
 * Schedule: every hour at :05 past (0 5 * * * → cron: '5 * * * *')
 * Fallback: manually triggered via POST /api/admin/run-scrapers
 */

const cron       = require('node-cron');
const registry   = require('../scrapers/registry');
const { extractJobData }    = require('../ai/extractJob.service');
const { runDuplicateCheck } = require('../services/duplicate.service');
const { generateSlug }      = require('../services/slug.service');
const { generateSeoFields } = require('../services/seo.service');
const { detectFakeJob }     = require('../ai/fakeJobDetector.service');
const notificationService   = require('../services/notificationService');
const { notifyJobTelegram } = require('../services/telegram.service');
const { createClient }      = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  { auth: { persistSession: false } }
);

let isRunning = false;

// ── Normalizers (prevent Postgres CHECK & Date/Timestamp insert crashes) ──────

function parseIsoTimestamp(val) {
  if (!val) return null;
  const s = String(val).trim();
  if (!s || /^(not specified|open|rolling|na|n\/a|none|tbd)$/i.test(s)) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseDateOnly(val) {
  const iso = parseIsoTimestamp(val);
  return iso ? iso.slice(0, 10) : null;
}

function normalizeEmploymentType(val, isInternship = false, isWalkin = false) {
  if (isInternship) return 'Internship';
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('intern')) return 'Internship';
  if (s.includes('walk')) return 'Walk-in';
  if (s.includes('part')) return 'Part-time';
  if (s.includes('contract') || s.includes('temp')) return 'Contract';
  if (s.includes('freelance')) return 'Freelance';
  if (isWalkin) return 'Walk-in';
  return 'Full-time';
}

function normalizeWorkMode(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('remote') || s.includes('wfh') || s.includes('work from home')) return 'Remote';
  if (s.includes('hybrid')) return 'Hybrid';
  return 'Office';
}

// ── Pipeline ──────────────────────────────────────────────────────────────────

/**
 * Process a single raw scraped job through the full publish pipeline.
 */
async function processRawJob(rawJob) {
  const { rawText, sourceUrl, sourceName, isInternship = false, isGovt = false } = rawJob;

  try {
    // Step 1: AI extract
    const jobData = await extractJobData(rawText || '', sourceUrl);

    // Skip junk placeholder results when AI extraction failed or page had no job details
    const titleLower = String(jobData.jobTitle || '').trim().toLowerCase();
    const companyLower = String(jobData.company || '').trim().toLowerCase();
    if (!titleLower || titleLower === 'not specified' || (companyLower === 'not disclosed' && (jobData.confidence || 0) === 0)) {
      return { status: 'skipped', reason: 'low_confidence_or_missing_title', url: sourceUrl };
    }

    // Skip already-expired jobs detected by AI
    if (jobData.isExpired) {
      return { status: 'skipped', reason: 'expired', url: sourceUrl };
    }

    // Override with scraper-detected flags
    if (isInternship) { jobData.isInternship = true; jobData.employmentType = 'Internship'; }
    if (isGovt)       { jobData.category = 'Government'; }

    // Step 2: Duplicate check
    const dupResult = await runDuplicateCheck(jobData, sourceUrl);
    if (dupResult.isDuplicate) {
      return { status: 'skipped', reason: 'duplicate', url: sourceUrl };
    }

    // Step 3: Slug + SEO
    const slug      = await generateSlug(jobData);
    const seoFields = generateSeoFields(jobData, slug);

    // Step 4: Fake-job detection
    let fakeResult = { isFake: false, riskLevel: 'low' };
    try {
      fakeResult = await detectFakeJob(jobData);
    } catch { /* non-fatal */ }

    const status = fakeResult.isFake ? 'flagged_review' : 'published';

    // Step 5: Insert
    const safeDeadlineIso = parseIsoTimestamp(jobData.deadline);
    const safeLastDate    = parseDateOnly(jobData.deadline);
    const safeWalkinDate  = parseDateOnly(jobData.walkinDate);
    const employmentType  = normalizeEmploymentType(jobData.employmentType, Boolean(jobData.isInternship), Boolean(jobData.isWalkin));
    const workMode        = normalizeWorkMode(jobData.workMode);

    const payload = {
      title:             jobData.jobTitle,
      organization:      jobData.company,
      location:          jobData.location,
      state:             jobData.state,
      salary_range:      jobData.salary,
      job_description:   jobData.description,
      apply_url:         jobData.applyLink,
      category:          isGovt || jobData.category?.toLowerCase().includes('government') ? 'govt' : 'private',
      qualification:     jobData.qualification,
      tags:              Array.isArray(jobData.skills) ? jobData.skills : [],
      skills:            Array.isArray(jobData.skills) ? jobData.skills : [],
      employment_type:   employmentType,
      work_mode:         workMode,
      is_walkin:         Boolean(jobData.isWalkin),
      is_internship:     Boolean(jobData.isInternship),
      walkin_date:       safeWalkinDate,
      walkin_venue:      jobData.walkinVenue || null,
      batch_year:        jobData.batch || null,
      benefits:          jobData.benefits || null,
      source_url:        sourceUrl,
      source_name:       sourceName,
      scraped:           true,
      scrape_confidence: Number(jobData.confidence) || 0,
      ai_flags:          { fake: fakeResult, duplicate: false },
      slug,
      status,
      is_active:         status === 'published',
      apply_deadline:    safeDeadlineIso,
      last_date:         safeLastDate,
      posted_at:         new Date().toISOString(),
      ...seoFields,
    };

    const { data: saved, error } = await supabase
      .from('jobs')
      .insert([payload])
      .select('*')
      .single();

    if (error) return { status: 'error', reason: error.message, url: sourceUrl };

    // Walk-in detail record
    if (jobData.isWalkin && safeWalkinDate && saved?.id) {
      try {
        await supabase.from('walkins').insert({
          job_id:           saved.id,
          venue:            jobData.walkinVenue || null,
          date:             safeWalkinDate,
          registration_url: jobData.registrationLink || null,
          map_url:          jobData.mapUrl || null,
        });
      } catch (e) {}
    }

    // Fire notifications in background for newly published auto-posted jobs
    if (status === 'published' && saved) {
      setImmediate(() => {
        notificationService.notifyJob(saved, 'new').catch(err =>
          console.error('[ScrapeScheduler] WhatsApp notify failed:', err.message)
        );
        notifyJobTelegram(saved, 'new').catch(err =>
          console.error('[ScrapeScheduler] Telegram notify failed:', err.message)
        );
      });
    }

    return {
      status:  'inserted',
      flagged: status === 'flagged_review',
      jobId:   saved?.id,
      slug:    saved?.slug,
      url:     sourceUrl,
    };

  } catch (err) {
    console.error(`[ScrapeScheduler] Pipeline error for ${sourceUrl}: ${err.message}`);
    return { status: 'error', reason: err.message, url: sourceUrl };
  }
}

// ── Main run ──────────────────────────────────────────────────────────────────

function isScraperRunning() {
  return isRunning;
}

async function runAllScrapers({ force = false } = {}) {
  if (!force && (!process.env.SCRAPER_ENABLED || process.env.SCRAPER_ENABLED === 'false')) {
    console.log('[ScrapeScheduler] Scraping is disabled (SCRAPER_ENABLED=false)');
    return { skipped: true, reason: 'SCRAPER_ENABLED is false' };
  }

  if (isRunning) {
    console.warn('[ScrapeScheduler] Previous run still in progress — skipping this cycle');
    return { skipped: true, reason: 'already_running' };
  }

  isRunning = true;
  const runStart = Date.now();
  const globalStats = { inserted: 0, skipped: 0, flagged: 0, errors: 0 };

  try {
    // Preflight DB check: fail loudly instead of silently scraping when SUPABASE_SERVICE_KEY is invalid
    // (Use GET .select('id').limit(1) rather than head:true so PostgREST returns the JSON error message)
    const { error: dbCheckErr } = await supabase
      .from('jobs')
      .select('id')
      .limit(1);
    if (dbCheckErr) {
      const msg = dbCheckErr.message || dbCheckErr.details || dbCheckErr.code || 'Invalid API key or database unavailable';
      console.error('[ScrapeScheduler] Database credentials invalid — check SUPABASE_SERVICE_KEY:', msg);
      return { skipped: true, reason: 'db_unavailable', error: msg };
    }

    const scrapers = registry.getAll();
    if (scrapers.length === 0) {
      console.warn('[ScrapeScheduler] No scrapers registered');
      return globalStats;
    }

    console.log(`[ScrapeScheduler] 🚀 Starting hourly run — ${scrapers.length} sources`);

    for (const scraper of scrapers) {
      const sourceName = scraper.getSourceName();
      const logEntry   = {
        source_name: sourceName,
        status:      'running',
        run_at:      new Date().toISOString(),
      };

      // Log run start
      let logRow = null;
      try {
        const { data, error } = await supabase
          .from('scrape_logs')
          .insert(logEntry)
          .select('id')
          .single();
        if (!error) logRow = data;
      } catch (e) {}

      const scrapeStart = Date.now();
      const stats = { found: 0, inserted: 0, skipped: 0, flagged: 0, errors: 0 };

      try {
        const { rawJobs, errors: scrapeErrors } = await scraper.run();
        stats.found  = rawJobs.length;
        stats.errors = scrapeErrors;

        for (const rawJob of rawJobs) {
          const result = await processRawJob(rawJob);

          if (result.status === 'inserted') {
            stats.inserted++;
            if (result.flagged) stats.flagged++;
          } else if (result.status === 'skipped') {
            stats.skipped++;
          } else {
            stats.errors++;
          }

          // Small delay between jobs to avoid overwhelming Ollama
          await new Promise(r => setTimeout(r, 500));
        }

      } catch (err) {
        console.error(`[ScrapeScheduler] Source ${sourceName} failed: ${err.message}`);
        stats.errors++;
      }

      // Update log row
      if (logRow?.id) {
        try {
          await supabase.from('scrape_logs').update({
            status:        stats.errors > stats.inserted ? 'partial' : 'success',
            jobs_found:    stats.found,
            jobs_inserted: stats.inserted,
            jobs_skipped:  stats.skipped,
            jobs_flagged:  stats.flagged,
            duration_ms:   Date.now() - scrapeStart,
          }).eq('id', logRow.id);
        } catch (e) {}
      }

      globalStats.inserted += stats.inserted;
      globalStats.skipped  += stats.skipped;
      globalStats.flagged  += stats.flagged;
      globalStats.errors   += stats.errors;

      console.log(`[ScrapeScheduler] ${sourceName}: +${stats.inserted} new, ${stats.skipped} dups, ${stats.flagged} flagged, ${stats.errors} errors`);
    }

    const duration = Math.round((Date.now() - runStart) / 1000);
    console.log(`[ScrapeScheduler] ✅ Run complete in ${duration}s — inserted: ${globalStats.inserted}, skipped: ${globalStats.skipped}, flagged: ${globalStats.flagged}, errors: ${globalStats.errors}`);

    return globalStats;
  } finally {
    isRunning = false;
  }
}

// ── Cron schedule ─────────────────────────────────────────────────────────────

function startScrapeJob() {
  // Run at 5 minutes past every hour: '5 * * * *'
  const schedule = process.env.SCRAPER_CRON || '5 * * * *';

  const task = cron.schedule(schedule, () => {
    console.log(`[ScrapeScheduler] ⏰ Cron triggered (${schedule})`);
    runAllScrapers().catch(err =>
      console.error('[ScrapeScheduler] Unhandled error in cron run:', err.message)
    );
  }, { timezone: 'Asia/Kolkata' });

  console.log(`[ScrapeScheduler] Scheduled: "${schedule}" (IST)`);
  return task;
}

module.exports = { startScrapeJob, runAllScrapers, isScraperRunning };
