'use strict';

/**
 * scraperService.js
 * Fetches a job URL and returns cleaned text content.
 * Uses axios for HTTP and cheerio for HTML parsing.
 */

const axios   = require('axios');
const http = require('node:http');
const https = require('node:https');
const { parsePublicHttpUrl, resolvePublicTarget } = require('../utils/publicHttpUrl');
const cheerio = require('cheerio');
const { cleanScrapedContent, validateContent } = require('./cleanerService');
const { safeGet } = require('../utils/safeFetch');

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0',
];

function randomAgent() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

function isValidUrl(url) {
  try {
    parsePublicHttpUrl(url);
    return true;
  } catch { return false; }
}

function extractText(html) {
  const $ = cheerio.load(html);
  $('script,style,noscript,iframe,nav,footer,[class*="cookie"],[class*="ad-"],[class*="social"]').remove();

  const selectors = [
    'main', 'article', '[class*="job-detail"]', '[class*="vacancy"]',
    '[class*="job-content"]', '[id*="job-detail"]', '[role="main"]',
    '.content', '#content',
  ];

  for (const sel of selectors) {
    const el = $(sel).first();
    if (el.length && el.text().trim().length > 200) return el.text();
  }
  return $('body').text();
}

/**
 * Scrape a URL and return cleaned content.
 * @param {string} url
 * @returns {Promise<{ success: boolean, content: string, error?: string, isLikelyExpired: boolean, statusCode?: number, validation?: object }>}
 */
async function scrapeJobUrl(url) {
  if (!isValidUrl(url)) {
    return { success: false, content: '', error: 'Invalid URL format', isLikelyExpired: false };
  }

  try {
    let target = url;
    let response;
    const deadline = Date.now() + 15000;
    for (let redirects = 0; redirects <= 3; redirects++) {
      const resolved = await resolvePublicTarget(target);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Request timed out');
      const agent = resolved.url.protocol === 'https:'
        ? new https.Agent({ lookup: resolved.lookup, family: 4 })
        : new http.Agent({ lookup: resolved.lookup, family: 4 });
      try {
        response = await axios.get(resolved.url.href, {
          headers: { 'User-Agent': randomAgent(), 'Accept': 'text/html,application/xhtml+xml' },
          timeout: remaining,
          maxRedirects: 0,
          maxContentLength: 5 * 1024 * 1024,
          proxy: false,
          httpAgent: resolved.url.protocol === 'http:' ? agent : undefined,
          httpsAgent: resolved.url.protocol === 'https:' ? agent : undefined,
          validateStatus: status => (status >= 200 && status < 300) || [301,302,303,307,308].includes(status),
        });
      } finally { agent.destroy(); }
      if (![301,302,303,307,308].includes(response.status)) break;
      if (redirects === 3 || !response.headers.location) throw new Error('Redirect limit exceeded');
      target = new URL(response.headers.location, resolved.url).href;
    }
    if (typeof response.data !== 'string') throw new Error('Unexpected job page response');

    const contentType = String(response.headers?.['content-type'] || '').toLowerCase();
    if (contentType && !contentType.includes('text/') && !contentType.includes('html') && !contentType.includes('xml') && !contentType.includes('json')) {
      return { success: false, content: '', error: 'Unsupported content type (expected HTML/text)', isLikelyExpired: false };
    }

    const rawText  = extractText(typeof response.data === 'string' ? response.data : String(response.data || ''));
    const content  = cleanScrapedContent(rawText);
    const validation = validateContent(content);

    // Quick expiry detection from HTTP layer
    const isLikelyExpired = response.status === 404 || response.status === 410;

    return { success: true, content, validation, isLikelyExpired, statusCode: response.status };

  } catch (err) {
    let error = 'Failed to fetch URL';
    let isLikelyExpired = false;

    if (err.response) {
      const s = err.response.status;
      if (s === 404 || s === 410) { error = `Job page not found (${s})`; isLikelyExpired = true; }
      else if (s === 403) error = 'Access forbidden — website blocking scraping';
      else if (s === 429) error = 'Rate limited by website';
      else error = `HTTP ${s} error`;
    } else if (err.code === 'ECONNABORTED') {
      error = 'Request timed out (15s limit)';
    } else if (err.code === 'ENOTFOUND') {
      error = 'Domain not found — check the URL';
    }

    console.error('[Scraper] Fetch failed:', error);
    return { success: false, content: '', error, isLikelyExpired };
  }
}

module.exports = { scrapeJobUrl };
