'use strict';

/**
 * unstop.scraper.js
 * Scrapes Unstop (formerly Dare2Compete) public opportunity listings.
 *
 * Unstop's robots.txt restricts many paths.
 * This scraper uses ONLY the public /opportunities listing which is in sitemap.
 * robots.txt check enforced before every request.
 */

const cheerio     = require('cheerio');
const BaseScraper = require('../base/BaseScraper');

const LISTING_URLS = [
  'https://unstop.com/jobs',
  'https://unstop.com/internships',
  'https://unstop.com/competitions',
];

class UnstopScraper extends BaseScraper {
  getSourceName() { return 'unstop'; }

  async fetchListingPages() {
    // Unstop gates HTML requests behind a cookie/bot check ("Error: Cookies Disabled") and has no SSR __NEXT_DATA__.
    console.warn('[Unstop] Disabled: source requires browser cookies/JS rendering (returns cookie gate to HTTP clients)');
    return [];
  }

  async parse(html, url) {
    const $ = cheerio.load(html);

    // Try Next.js SSR data first
    const nextDataScript = $('script#__NEXT_DATA__').html();
    if (nextDataScript) {
      try {
        const nextData = JSON.parse(nextDataScript);
        const job = nextData?.props?.pageProps?.opportunity ||
                    nextData?.props?.pageProps?.job ||
                    nextData?.props?.pageProps?.data;

        if (job?.title) {
          return {
            rawText: JSON.stringify(job).slice(0, 8000),
            url,
            sourceType: 'unstop',
            structured: true,
          };
        }
      } catch { /* fall through to HTML parsing */ }
    }

    // HTML fallback
    $('script,style,noscript,nav,footer,header').remove();
    const text = $('main, .opportunity-detail, article, body').first().text().trim();

    if (text.length < 80) return null;
    return { rawText: text.slice(0, 8000), url, sourceType: 'unstop' };
  }
}

module.exports = UnstopScraper;
