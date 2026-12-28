'use strict';

/**
 * scraper.routes.js
 * Scraper + expiry-check API routes.
 * Mounted in server.js under /api/admin — so full paths are:
 *   POST /api/admin/scrape-job
 *   POST /api/admin/scrape-and-save
 *   POST /api/admin/trigger-expiry-check
 */

const { Router }       = require('express');
const rateLimit        = require('express-rate-limit');
const { requireAdmin, requireSuperAdmin } = require('../middleware/rbac');
const {
  scrapeJobPreview,
  manualExpiryCheck,
} = require('../controllers/scraper.controller');

const router = Router();

// ── Rate limits ──────────────────────────────────────────────────────────────
// 30 scrapes per admin per 15 minutes
const scraperLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max:      30,
  message:  { success: false, error: 'Too many scrape requests. Wait 15 minutes.', code: 'RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders:   false,
});

// 15 manual triggers per hour
const expiryLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max:      15,
  message:  { success: false, error: 'Expiry check rate limit reached. Try again later.' },
  standardHeaders: true,
  legacyHeaders:   false,
});

// ── Routes ───────────────────────────────────────────────────────────────────
// Preview — admin+: paste URL → get extracted JSON back (no DB write)
router.post('/scrape-job',           scraperLimit, requireAdmin,      scrapeJobPreview);

// Only approved sources can enter the automated publishing workflow.
router.post('/scrape-and-save', scraperLimit, requireAdmin, (_req,res) =>
  res.status(409).json({error:'Use AI Automation to import approved feeds.'}));

// Manual expiry check — admin & super_admin
router.post('/trigger-expiry-check', expiryLimit,  requireAdmin,      manualExpiryCheck);

module.exports = router;
