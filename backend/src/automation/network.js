'use strict';
const https = require('node:https');
const dns = require('node:dns/promises');
const ip = require('ipaddr.js');
const robots = require('robots-parser');
const { check, AutomationError } = require('./gateway');
const agent = 'NewVacancyBot';
const cooldowns = new Map();

function publicURL(value) {
  check(typeof value === 'string' && value.length <= 2000 && URL.canParse(value), 'INVALID_URL');
  const url = new URL(value);
  check(url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname), 'INVALID_URL');
  url.hash = '';
  return url;
}

function canonical(value) {
  const url = publicURL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

// Pin the validated public address on the TLS connection. Never follow redirects or send cookies.
async function request(url, probe = false) {
  const addresses = await dns.lookup(url.hostname, { family: 4, all: true });
  check(addresses.length && addresses.every(a => ip.parse(a.address).range() === 'unicast'), 'NON_PUBLIC_HOST');
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': agent, 'Accept-Encoding': 'identity' }, agent: false, family: 4,
      lookup: (_host, _opts, cb) => cb(null, addresses[0].address, 4),
      signal: AbortSignal.timeout(10000)
    }, res => {
      const status = res.statusCode;
      if (probe || status !== 200) {
        resolve({ status, retry: res.headers['retry-after'] });
        res.destroy();
        return;
      }
      const chunks = [];
      let length = 0;
      res.on('data', chunk => {
        length += chunk.length;
        if (length > 2000000) res.destroy(new AutomationError('FEED_TOO_LARGE'));
        else chunks.push(chunk);
      });
      res.on('end', () => resolve({ status, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}
async function readAllowed(value, probe = false, get = request) {
  const url = publicURL(value);
  check(!(cooldowns.get(url.origin) > Date.now()), 'HOST_COOLDOWN');
  const read = async (target, headersOnly) => {
    const result = await get(target, headersOnly);
    if (result.status === 429 || result.status === 503) {
      const until = Number(result.retry) * 1000 + Date.now() || Date.parse(result.retry) || 0;
      cooldowns.set(url.origin, Math.max(until, Date.now() + 60000));
    }
    return result;
  };
  const rulesUrl = new URL('/robots.txt', url);
  const rules = await read(rulesUrl);
  check(rules.status === 404 || rules.status === 200, 'ROBOTS_BLOCKED');
  if (rules.status === 200) {
    const policy = robots(rulesUrl.href, rules.text);
    check(policy.isAllowed(url.href, agent) !== false, 'ROBOTS_BLOCKED');
    const delay = policy.getCrawlDelay(agent);
    if (delay > 0) {
      check(delay <= 30, 'CRAWL_DELAY_TOO_LONG');
      await new Promise(resolve => setTimeout(resolve, delay * 1000));
      cooldowns.set(url.origin, Date.now() + delay * 1000);
    }
  }
  const result = await read(url, probe);
  if (!probe) check(result.status === 200, 'FEED_UNAVAILABLE');
  return result;
}
module.exports = { publicURL, canonical, readAllowed };
