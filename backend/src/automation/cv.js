'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { check, AutomationError } = require('./gateway');

function rankingInput(input) {
  check(input?.consent === true && Object.keys(input).every(k => ['consent','skills','projects','target'].includes(k)));
  const text = (value, limit) => {
    check(typeof value === 'string' && value.trim() && value.length <= limit);
    return value.replace(/\S+@\S+/g,'[email]').replace(/(?:\+?\d[\d ().-]{8,}\d)/g,'[phone]');
  };
  const list = (items, max, length) => {
    check(Array.isArray(items) && items.length <= max);
    return items.map(value => text(value, length));
  };
  const skills = list(input.skills, 60, 100);
  const projects = list(input.projects, 15, 800);
  check(skills.length + projects.length > 0);
  return { skills, projects, target:text(input.target, 5000) };
}
function verifiedOrder(input, output) {
  check(Object.keys(output).length === 2);
  for (const key of ['skills','projects']) {
    const order = output[key];
    check(Array.isArray(order) && order.length === input[key].length && new Set(order).size === order.length &&
      order.every(n => Number.isInteger(n) && n >= 0 && n < order.length));
  }
  return { skills:output.skills, projects:output.projects };
}

function rankingSchema(input) {
  const order = list => ({ type:'array', minItems:list.length, maxItems:list.length,
    items:{ type:'integer', minimum:0, maximum:Math.max(0,list.length - 1) } });
  return { type:'object', additionalProperties:false, required:['skills','projects'],
    properties:{skills:order(input.skills),projects:order(input.projects)} };
}

function cvRoutes({ ai, enabled, report, limit = 5 }) {
  const router = express.Router();
  router.use((_req,res,next) => { res.set('Cache-Control','no-store'); next(); });
  router.get('/capabilities', (_req,res) => res.json({ enabled }));
  router.post('/tailor', rateLimit({ windowMs: 15 * 60000, limit, standardHeaders:true, legacyHeaders:false,
    message:{ error:'CV_RATE_LIMIT' } }), async (req,res) => {
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
      check(enabled, 'AUTOMATION_DISABLED', 503);
      check(req.is('application/json'), 'JSON_REQUIRED', 415);
      const input = rankingInput(req.body);
      const indexed = (text,id) => ({id,text});
      const order = await ai('Rank skills and projects separately by relevance to target. Return numeric IDs only. For example, if skill 1 ranks above skill 0 and there are no projects, return {"skills":[1,0],"projects":[]}. Include every ID once in its own list, best match first. Never output the text itself.',
        { target:input.target, skills:input.skills.map(indexed), projects:input.projects.map(indexed) },
        result => verifiedOrder(input, result), AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]), rankingSchema(input));
      res.json(order);
    } catch (err) {
      if (res.destroyed) return;
      const status = err instanceof AutomationError ? err.status : 503;
      if (enabled && status >= 422) await report(err).catch(() => {});
      res.status(status).json({ error:status === 429 ? 'CV_LIMIT' : 'CV_ASSIST_UNAVAILABLE' });
    }
  });
  return router;
}
module.exports = { cvRoutes, verifiedOrder, rankingInput };
