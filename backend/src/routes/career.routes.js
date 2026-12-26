'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const rules = import('../../../shared/career.mjs');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const stale = 'This profile or opening changed, or the trial ended. Refresh to check the latest details.';

const { read } = require('../career/storage');
const { enrich, install } = require('../career/endpoints');

async function workspace(db, userId, services) {
  const { trial, rankJobs } = await rules;
  const student = await read(db.from('career_students').select('profile,started_at,revision')
    .eq('user_id', userId).maybeSingle());
  if (!student) return { profile: null, jobs: [] };
  const { profile, revision, started_at } = student;
  const origin = await read(db.from('career_zips').select('lat,lng').eq('zip', profile.zip).maybeSingle());
  const now = Date.now();
  const jobs = [];
  // Only read curated US listings. Never mix in legacy listings with date-only deadlines.
  const size = 200;
  for (let offset = 0; ; offset += size) {
    const openings = await read(db.from('career_openings').select('*,location:career_zips(lat,lng)')
      .eq('active', true).eq('permitted', true).gt('closes_at', new Date(now).toISOString())
      .order('closes_at').order('id').range(offset, offset + size - 1));
    if (!openings.length) break;
    const valid = openings.filter(job => !job.board || services?.boards.has(job.board));
    const bySource = new Map(valid.map(job => [job.id,job]));
    const matches = rankJobs(profile, origin, valid, now);
    if (matches.length) {
      const decisions = await read(db.from('career_decisions').select('job_id,job_revision,decision,decided_at')
        .eq('user_id', userId).eq('profile_revision', revision).in('job_id', matches.map(job => job.id)));
      const byId = new Map(decisions.map(row => [row.job_id, row]));
      for (const job of matches) {
        const row = byId.get(job.id);
        const current = row?.job_revision === job.revision;
        const source = bySource.get(job.id);
        jobs.push({ ...job, board:source.board, externalId:source.external_id, sourceUpdated:source.source_updated,
          canApply:!!(source.submission_allowed && services?.boards.get(source.board)?.key), decision: current ? row.decision : 'review', decidedAt: current ? row.decided_at : null });
      }
    }
    if (openings.length < size) break;
  }
  jobs.sort((a, b) => b.score - a.score || Date.parse(a.closes_at) - Date.parse(b.closes_at));
  const result = { profile, revision, trial: trial(started_at), zipKnown: Boolean(origin), jobs };
  return services ? enrich(db,userId,result,services) : result;
}

module.exports = function careerRouter(db, authenticate, services) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  }, authenticate, (req, res, next) => {
    if (!req.user?.id || req.user.profile?.id !== req.user.id || req.user.profile.is_blocked) {
      return res.status(403).json({ error: 'An active, verified account is required.' });
    }
    next();
  });

  router.use(rateLimit({
    windowMs: 60000,
    limit: 60,
    keyGenerator: req => req.user.id,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Please wait a minute before trying again.' }
  }));

  if (services) install(router,db,services,workspace);
  router.get('/workspace', async (req, res) => {
    res.json(await workspace(db, req.user.id, services));
  });
  router.put('/profile', async (req, res) => {
    const { validateProfile } = await rules;
    let details;
    try {
      details = validateProfile(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    await read(db.rpc('career_register', { candidate: req.user.id, details }));
    res.json(await workspace(db, req.user.id, services));
  });
  router.put('/approvals/:id', async (req, res) => {
    const { decision, revision, jobRevision } = req.body || {};
    const id = req.params.id;
    if (![id, revision, jobRevision].every(value => typeof value === 'string' && uuid.test(value)) ||
        !['ready', 'skipped', 'review'].includes(decision)) {
      return res.status(400).json({ error: 'Invalid review request.' });
    }
    const saved = await read(db.rpc('career_review', {
      candidate: req.user.id, opening: id, student_version: revision,
      opening_version: jobRevision, choice: decision
    }));
    if (!saved) return res.status(409).json({ error: stale });
    res.json(await workspace(db, req.user.id, services));
  });
  router.use((error, req, res, next) => {
    console.error('[career] Workspace operation failed', error.code || 'unavailable');
    res.status(503).json({ error: 'Student workspace unavailable. Please try again later.' });
  });
  return router;
};

module.exports.workspace = workspace;
