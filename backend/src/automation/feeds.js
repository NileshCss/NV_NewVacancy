'use strict';
const { createHash } = require('node:crypto');
const { load } = require('cheerio');
const { check, query, settings, dayIST, AutomationError } = require('./gateway');
const { publicURL, canonical, readAllowed } = require('./network');
const { summarize } = require('./news');

function plain(value, max = 5000, optional = false) {
  if (optional && (value == null || value === '')) return null;
  check(typeof value === 'string' && value.trim() && value.length <= max &&
    !/[<>\u0000-\u0008]/.test(value), 'INVALID_TEXT');
  return value.trim();
}
function clean(value) {
  if (value == null) return null;
  check(typeof value === 'string' && value.length <= 50000);
  const $ = load(value);
  $('script,style,iframe,noscript').remove();
  return $.text().replace(/\s+/g, ' ').trim();
}
function date(value) {
  if (!value) return null;
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value), 'INVALID_DATE');
  return value;
}

const categories = { jobs: ['private','govt'], news: ['tech','govt','education','general'], offers: ['tools','courses','books','exam-prep','general'] };
function validateSource(s) {
  check(s?.reuseAllowed === true && s.official === true && Object.hasOwn(categories,s.kind) &&
    ['rss','json','greenhouse','lever'].includes(s.format)
    && categories[s.kind]?.includes?.(s.category), 'SOURCE_NOT_APPROVED');
  publicURL(s.terms);
  publicURL(s.url);
  plain(s.name, 100);
  check(Array.isArray(s.hosts) && s.hosts.length && s.hosts.length <= 10 &&
    s.hosts.every(h => publicURL('https://' + h).hostname === h));
  if (['greenhouse','lever'].includes(s.format)) {
    check(s.kind === 'jobs');
    plain(s.organization, 160);
  }
  return s;
}
function sources() {
  const list = JSON.parse(process.env.AUTOMATION_SOURCES || '[]');
  check(Array.isArray(list) && list.length <= 30);
  return list.map(validateSource);
}
async function loadSources(db,{enabledOnly=true}={}) {
  let request = db.from('automation_sources').select('*').order('created_at');
  if (enabledOnly) request = request.eq('enabled',true);
  const rows = await query(request);
  return rows.map(row => validateSource({ ...row, kind:'jobs', reuseAllowed:row.reuse_allowed,
    official:row.official, organization:row.organization }));
}
function parseFeed(source, text) {
  if (source.format === 'rss') {
    check(!/<!DOCTYPE|<!ENTITY/i.test(text), 'UNSAFE_XML');
    const $ = load(text, { xml: true });
    check($('rss,feed,rdf\\:RDF').length, 'INVALID_FEED');
    return $('item,entry').toArray().map(el => {
      const field = key => $(el).children(key).first().text().trim();
      const link = $(el).children('link[rel="alternate"],link:not([rel])').first();
      return { title: field('title'), url: link.attr('href') || link.text(),
        description: field('description') || field('summary') || field('content'),
        organization: field('organization'), location: field('location'), last_date: field('last_date'),
        salary_range: field('salary_range'), expires_at: field('expires_at'), is_free_tool: field('is_free_tool') === 'true' };
    });
  }
  const data = JSON.parse(text);
  const rows = Array.isArray(data) ? data : data?.jobs || data?.items;
  check(Array.isArray(rows), 'INVALID_FEED');
  if (source.format === 'greenhouse') return rows.map(r => ({ title:r.title, url:r.absolute_url,
    location:r.location?.name, description:r.content }));
  if (source.format === 'lever') return rows.map(r => ({ title:r.text, url:r.hostedUrl,
    location:r.categories?.location, description:r.descriptionPlain }));
  return rows;
}

function jobPayload(p) {
  const last_date = date(p.last_date);
  check(!last_date || last_date >= dayIST(), 'ALREADY_EXPIRED');
  return { title: plain(p.title, 200), organization: plain(p.organization, 160), category: p.category,
    location: plain(p.location, 200, true), job_description: plain(p.job_description, 12000, true),
    salary_range: plain(p.salary_range, 160, true), last_date };
}
function offerPayload(p) {
  let expiry = p.expires_at || null;
  if (expiry) {
    check(typeof expiry === 'string', 'INVALID_DATE');
    date(expiry.slice(0,10));
    if (expiry.length === 10) expiry += 'T23:59:59.999+05:30';
    check(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(expiry) &&
      Number.isFinite(Date.parse(expiry)), 'INVALID_DATE');
    check(Date.parse(expiry) > Date.now(), 'ALREADY_EXPIRED');
    expiry = new Date(expiry).toISOString();
  }
  check(typeof p.is_free_tool === 'boolean' && (!p.is_free_tool || p.category === 'tools'));
  check(typeof p.checked_at === 'string' && Number.isFinite(Date.parse(p.checked_at)));
  return { name:plain(p.name,200), description:plain(p.description,1500), category:p.category,
    checked_at:p.checked_at, expires_at:expiry, is_free_tool:p.is_free_tool };
}
function validatePayload(kind, p) {
  check(p && categories[kind]?.includes(p.category));
  if (kind === 'jobs') return jobPayload(p);
  if (kind === 'news') return { title:plain(p.title,200), category:p.category, summary:plain(p.summary,450) };
  if (kind === 'offers') return offerPayload(p);
  throw new AutomationError('UNSUPPORTED_KIND');
}
function fingerprint(kind, p) {
  const key = [kind, p.title || p.name, p.organization].join('|').toLowerCase().replace(/\s+/g, ' ').normalize();
  return createHash('sha256').update(key).digest('hex');
}
function identity(source, row) {
  const url = canonical(row.url);
  check(source.hosts.includes(new URL(url).hostname), 'UNAPPROVED_LINK_HOST');
  const title = plain(clean(row.title || row.name), 200);
  const base = { title, category: source.category };
  if (source.kind === 'jobs') base.organization = plain(clean(row.organization || source.organization), 160);
  return { source_url: url, source: source.name, kind: source.kind, fingerprint: fingerprint(source.kind, base), base };
}
async function prepare(source, row, base, ai) {
  const description = clean(row.description);
  if (source.kind === 'offers') return offerPayload({ name:base.title, description, category:base.category,
    is_free_tool:row.is_free_tool === true, expires_at:row.expires_at, checked_at:new Date().toISOString() });
  if (source.kind === 'news') {
    const summary = await summarize(base.title, plain(description, 16000), ai);
    return validatePayload('news', { ...base, summary });
  }
  if (source.kind === 'jobs') return jobPayload({ ...base, location:clean(row.location),
    salary_range:clean(row.salary_range), last_date:row.last_date, job_description:description });
  throw new AutomationError('UNSUPPORTED_KIND');
}
async function review(db, item, decision, changes, reviewer) {
  check(['save','publish','reject'].includes(decision) && item.status === 'draft');
  const body = decision === 'reject' ? item.payload : validatePayload(item.kind, {
    ...item.payload, ...changes, checked_at: item.payload.checked_at
  });
  return query(db.rpc('review_automation_item', { item_id:item.id, expected_revision:item.revision,
    decision, body, reviewer, new_fingerprint:fingerprint(item.kind, body) }));
}

async function importFeeds({ db, ai, report, feeds, read = readAllowed }) {
  const counts = { imported:0, published:0, duplicates:0, errors:0 };
  feeds ??= await loadSources(db);
  const fail = async (err, source) => {
    if (['AUTOMATION_PAUSED','AUTOMATION_DB_UNAVAILABLE'].includes(err.code)) throw err;
    counts.errors++;
    await report(err, source.name);
  };
  for (const source of feeds) {
    let rows;
    try {
      validateSource(source);
      check(!(await settings(db)).paused, 'AUTOMATION_PAUSED', 503);
      rows = parseFeed(source, (await read(source.url)).text);
    } catch (err) { await fail(err, source); continue; }
    for (const row of rows.slice(0, 100)) {
      try {
        const { base, ...item } = identity(source, row);
        const duplicate = await query(db.from('automation_items').select('id').eq('kind', item.kind)
          .eq('fingerprint', item.fingerprint).limit(1));
        if (duplicate.length) { counts.duplicates++; continue; }
        const sameURL = await query(db.from('automation_items').select('id').eq('kind',item.kind)
          .eq('source_url',item.source_url).limit(1));
        if (sameURL.length) { counts.duplicates++; continue; }
        item.payload = await prepare(source, row, base, ai);
        const config = await settings(db);
        check(!config.paused, 'AUTOMATION_PAUSED', 503);
        const draft = await query(db.from('automation_items').insert(item).select().single());
        counts.imported++;
        if (config['auto_publish_' + item.kind]) {
          await review(db, draft, 'publish', {}, null);
          counts.published++;
        }
      } catch (err) {
        if (err.code === 'DUPLICATE_OR_STALE') counts.duplicates++;
        else await fail(err, source);
        // A provider outage or cap must not block deterministic job and offer imports.
        if (['DAILY_LIMIT_OR_SETTINGS_CHANGED','AI_SETTINGS_CHANGED','PROVIDER_COOLDOWN','MISSING_GROQ_KEY','MISSING_OPENROUTER_KEY','PROVIDER_UNAVAILABLE'].includes(err.code)) break;
      }
    }
  }
  return counts;
}
module.exports = { sources, loadSources, validateSource, parseFeed, identity, prepare, validatePayload, review, importFeeds };
