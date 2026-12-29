'use strict';

const express = require('express');
const { createNvieClient, normalizeCountry } = require('../nvie/adapter');

function createNvieRouter({ client = createNvieClient(), adminMw, superAdminMw } = {}) {
  if (!adminMw || !superAdminMw) {
    const rbac = require('../middleware/rbac');
    adminMw = adminMw || rbac.requireAdmin;
    superAdminMw = superAdminMw || rbac.requireSuperAdmin;
  }
  const router = express.Router();

  router.use((_req, res, next) => {
    if (!client.isEnabled()) {
      return res.status(503).json({ enabled: false, error: 'NVIE integration is disabled' });
    }
    return next();
  });

  router.get('/status', adminMw, (_req, res) => {
    res.json({ enabled: true, mode: 'proxy', countries: ['IN', 'US'] });
  });

  router.get('/coverage', adminMw, async (req, res) => {
    try {
      const country = normalizeCountry(req.query.country);
      res.json(await client.getCoverage(country));
    } catch (err) {
      res.status(err.status || 502).json({ error: err.message });
    }
  });

  router.get('/failures', adminMw, async (req, res) => {
    try {
      const country = normalizeCountry(req.query.country);
      res.json(await client.getFailures(country));
    } catch (err) {
      res.status(err.status || 502).json({ error: err.message });
    }
  });

  router.get('/discovered-domains', adminMw, async (req, res) => {
    try {
      const country = normalizeCountry(req.query.country);
      res.json(await client.getDiscoveredDomains(country));
    } catch (err) {
      res.status(err.status || 502).json({ error: err.message });
    }
  });

  router.post('/discovered-domains/:id/review', superAdminMw, async (req, res) => {
    try {
      res.json(await client.reviewDomain(req.params.id, req.body?.decision, req.body?.note));
    } catch (err) {
      res.status(err.status || 502).json({ error: err.message });
    }
  });

  router.post('/pause', superAdminMw, async (_req, res) => {
    try {
      res.json(await client.pause());
    } catch (err) {
      res.status(err.status || 502).json({ error: err.message });
    }
  });

  router.post('/resume', superAdminMw, async (_req, res) => {
    try {
      res.json(await client.resume());
    } catch (err) {
      res.status(err.status || 502).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createNvieRouter };
