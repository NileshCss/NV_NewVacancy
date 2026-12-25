'use strict';

/**
 * freshersworld.scraper.js
 * Scrapes Freshersworld public job listings.
 *
 * NOTE: Freshersworld's robots.txt restricts many paths.
 * This scraper checks robots.txt and only scrapes allowed URLs.
 * Uses the sitemap-listed category pages which are generally allowed.
 */

const cheerio     = require('cheerio');
const BaseScraper = require('../base/BaseScraper');

// Active category listing URLs on Freshersworld
const LISTING_URLS = [
  'https://www.freshersworld.com/jobs/category/it-software-job-vacancies',
  'https://www.freshersworld.com/jobs/category/bsc-bca-bbm-job-vacancies',
  'https://www.freshersworld.com/jobs/category/core-technical-job-vacancies',
  'https://www.freshersworld.com/jobs/category/walkin-job-vacancies',
  'https://www.freshersworld.com/jobs/category/internship-job-vacancies',
];

class FreshersworldScraper extends BaseScraper {
  getSourceName() { return 'freshersworld'; }

  async fetchListingPages() {
    const allUrls = [];

    for (const listUrl of LISTING_URLS) {
      try {
        const allowed = await this.isAllowedByRobots(listUrl);
        if (!allowed) {
          console.info(`[Freshersworld] robots.txt disallows: ${listUrl}`);
          continue;
        }

        const html = await this.fetchHtml(listUrl);
        const $    = cheerio.load(html);

        // Freshersworld detail links follow /jobs/<slug>-<numericId>
        const links = [];
        $('a[href*="/jobs/"]').each((_, el) => {
          const href = ($(el).attr('href') || '').trim();
          if (!href) return;
          const full = href.startsWith('http')
            ? href
            : `https://www.freshersworld.com${href.startsWith('/') ? '' : '/'}${href}`;
          if (/^https?:\/\/(?:www\.)?freshersworld\.com\/jobs\/[a-z0-9-]+-\d+\/?$/i.test(full) && !links.includes(full)) {
            links.push(full);
          }
        });

        console.log(`[Freshersworld] ${listUrl}: ${links.length} job links`);
        allUrls.push(...links.slice(0, 8));

        await this.politeDelay();
      } catch (err) {
        console.error(`[Freshersworld] ${listUrl} failed: ${err.message}`);
      }
    }

    return [...new Set(allUrls)];
  }

  async parse(html, url) {
    const $ = cheerio.load(html);
    $('script,style,noscript,nav,footer,header,[class*="ad"],[id*="ad"]').remove();

    // Freshersworld job detail containers
    const selectors = [
      '.job-description', '.jobview-description', '#jobDetails',
      '.job-detail-content', 'main', 'article',
    ];

    let text = '';
    for (const sel of selectors) {
      const el = $(sel).first();
      const t = el.text().replace(/\s+/g, ' ').trim();
      if (el.length && t.length > 300) {
        text = t;
        break;
      }
    }

    if (text.length < 300) {
      const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
      if (bodyText.length > text.length) text = bodyText;
    }
    if (text.length < 80) return null;

    return { rawText: text.slice(0, 8000), url, sourceType: 'freshersworld' };
  }
}

module.exports = FreshersworldScraper;
