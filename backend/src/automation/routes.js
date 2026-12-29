'use strict';
const express = require('express');
const { check, query, settings, dayIST, AutomationError, databaseGateway, freeModel } = require('./gateway');
const { createWorker } = require('./worker');
const { loadSources, validateSource, parseFeed, review } = require('./feeds');
const { readAllowed } = require('./network');
const { cvRoutes } = require('./cv');

function settingsPatch(input) {
  const booleans = ['paused','auto_publish_jobs','auto_publish_news','auto_publish_offers'];
  check(input && Object.keys(input).length);
  for (const [key,value] of Object.entries(input)) {
    if (booleans.includes(key)) check(typeof value === 'boolean');
    else if (key === 'provider') check(['openrouter','groq','ollama'].includes(value));
    else if (key === 'model') check(typeof value === 'string' && /^[\w./:-]{1,100}$/.test(value));
    else if (key === 'daily_cap') check(Number.isInteger(value) && value >= 0 && value <= 10000);
    else throw new AutomationError('INVALID_SETTING');
  }
  if (input.provider === 'openrouter') check(freeModel.test(input.model), 'FREE_MODEL_REQUIRED');
  return input;
}
function sourcePatch(input, { partial = false } = {}) {
  check(input && typeof input === 'object' && !Array.isArray(input));
  const keys = new Set(['name','category','format','url','terms','hosts','organization','official','reuse_allowed','enabled']);
  check(Object.keys(input).length && Object.keys(input).every(key => keys.has(key)), 'INVALID_SOURCE');
  if (!partial || 'official' in input) check(input.official === true, 'SOURCE_NOT_CONFIRMED');
  if (!partial || 'reuse_allowed' in input) check(input.reuse_allowed === true, 'SOURCE_NOT_CONFIRMED');
  if (!partial || ['name','category','format','url','terms','hosts'].some(key => key in input)) {
    const merged = {
      kind:'jobs', name:input.name, category:input.category, format:input.format,
      url:input.url, terms:input.terms, hosts:input.hosts,
      organization:input.organization, official:input.official,
      reuseAllowed:input.reuse_allowed
    };
    validateSource(merged);
  }
  if ('enabled' in input) check(typeof input.enabled === 'boolean');
  return input;
}
function endpoint(fn) {
  return async (req,res) => {
    res.set('Cache-Control','no-store');
    try {
      res.json(await fn(req));
    } catch (err) {
      if (err instanceof AutomationError) return res.status(err.status).json({error:err.code});
      res.status(503).json({error:'AUTOMATION_UNAVAILABLE'});
    }
  };
}
function automation({ db, auth, enabled, internal, worker, ai = databaseGateway(db) }) {
  worker ||= createWorker(db,ai);
  const router = express.Router();
  router.use('/cv',cvRoutes({ enabled, ai, report:err => worker.report('cv',err) }));
  const admin = express.Router();
  router.use('/admin/automation',admin);
  admin.use(auth.requireAdmin);
  admin.use((_req,res,next) => enabled ? next() : res.status(503).json({error:'AUTOMATION_DISABLED'}));
  admin.get('/',endpoint(async req => {
    const page = Number(req.query.page || 0);
    check(Number.isInteger(page) && page >= 0 && page <= 100000);
    const [config,usage,items,runs,errors] = await Promise.all([
      settings(db),
      query(db.from('automation_usage').select('calls').eq('day',dayIST()).maybeSingle()),
      query(db.from('automation_items').select('*').eq('status','draft').order('created_at').order('id')
        .range(page * 10,page * 10 + 10)),
      query(db.from('automation_runs').select('*').order('started_at',{ascending:false}).limit(10)),
      query(db.from('automation_errors').select('*').order('created_at',{ascending:false}).limit(25))
    ]);
    const feeds = await query(db.from('automation_sources').select('*').order('created_at'));
    return { config, calls:usage?.calls || 0, items:items.slice(0,10), hasNext:items.length>10,
      runs, errors, feeds, scheduler:internal ? 'internal' : 'external' };
  }));
  admin.patch('/settings',auth.authorize(['super_admin']),endpoint(req =>
    query(db.from('automation_settings').update(settingsPatch(req.body)).eq('id',1).select().single())));
  admin.post('/sources',auth.authorize(['super_admin']),endpoint(async req => {
    const body = sourcePatch(req.body);
    const source = await query(db.from('automation_sources').insert({
      ...body, enabled:false, created_by:req.user.id, updated_at:new Date().toISOString()
    }).select().single());
    return {source};
  }));
  admin.patch('/sources/:id',auth.authorize(['super_admin']),endpoint(async req => {
    check(/^[0-9a-f-]{36}$/i.test(req.params.id));
    const current = await query(db.from('automation_sources').select('*').eq('id',req.params.id).maybeSingle());
    check(current,'SOURCE_NOT_FOUND',404);
    const merged = {...current,...req.body};
    validateSource({kind:'jobs',name:merged.name,category:merged.category,format:merged.format,
      url:merged.url,terms:merged.terms,hosts:merged.hosts,organization:merged.organization,
      official:merged.official,reuseAllowed:merged.reuse_allowed});
    const body = sourcePatch({...req.body,official:req.body?.official ?? current.official,
      reuse_allowed:req.body?.reuse_allowed ?? current.reuse_allowed},{partial:true});
    if (body.enabled === true) check(current.last_checked_at,'CHECK_SOURCE_FIRST',409);
    const source = await query(db.from('automation_sources').update({
      ...body, updated_at:new Date().toISOString()
    }).eq('id',req.params.id).select().single());
    return {source};
  }));
  admin.post('/sources/:id/check',endpoint(async req => {
    check(/^[0-9a-f-]{36}$/i.test(req.params.id));
    const row = await query(db.from('automation_sources').select('*').eq('id',req.params.id).maybeSingle());
    check(row,'SOURCE_NOT_FOUND',404);
    const source = validateSource({ ...row, kind:'jobs', reuseAllowed:row.reuse_allowed });
    const feed = await readAllowed(source.url);
    const entries = parseFeed(source,feed.text);
    const checkedAt = new Date().toISOString();
    await query(db.from('automation_sources').update({
      last_checked_at:checkedAt,last_count:entries.length
    }).eq('id',row.id));
    return {success:true,checked_at:checkedAt,count:entries.length,
      sample:entries.slice(0,3).map(entry=>({title:entry.title || '',link:entry.url || ''}))};
  }));
  admin.post('/items/:id',endpoint(async req => {
    check(/^[0-9a-f-]{36}$/i.test(req.params.id) && Number.isInteger(req.body?.revision));
    const item = await query(db.from('automation_items').select('*').eq('id',req.params.id).maybeSingle());
    check(item && item.revision === req.body.revision, 'STALE_REVIEW',409);
    const published = await review(db,item,req.body.decision,req.body.changes,req.user.id);
    return {success:true, published};
  }));
  admin.post('/run/:task',auth.authorize(['super_admin']),endpoint(req => worker.enqueue(req.params.task)));

  if (enabled) {
    // Route existing scheduled entry points through the same pause and deduplication checks.
    for (const [path,task] of [['run-scrapers','import'],['run-expire','expire']]) {
      router.post('/admin/'+path,auth.requireServiceOrSuperAdmin,endpoint(async req => {
        if (internal && req.user.id === 'service') return {success:true,skipped:true};
        return {success:true,run:await worker.enqueue(task)};
      }));
    }
    router.post('/admin/trigger-expiry-check',auth.requireAdmin,endpoint(async () =>
      ({success:true,queued:true,run:await worker.enqueue('expire')})));
    router.post('/admin/scrape-job',auth.requireAdmin,(_req,res) =>
      res.status(409).json({error:'Use approved sources in AI Automation or enter job details manually.'}));
  }
  return { router, start:() => enabled ? worker.start(internal) : [] };
}
module.exports = { automation, settingsPatch, sourcePatch };
