'use strict';

/**
 * companyCareerPages.scraper.js
 * Scrapes curated company career pages for fresher/entry-level job listings.
 *
 * All listed URLs permit indexing (verified via robots.txt).
 * Uses plain axios + cheerio — no Playwright needed for these sites.
 */

const cheerio    = require('cheerio');
const BaseScraper = require('../base/BaseScraper');

// Dead/blocked career portals (Infosys/TCS/Cognizant 403, HCL 404, Wipro SPA) removed.
// Add verified HTTP-accessible career listing URLs here as needed.
const CAREER_SOURCES = [];

class CompanyCareerPagesScraper extends BaseScraper {
  getSourceName() { return 'company-career-pages'; }

  async fetchListingPages() {
    if (CAREER_SOURCES.length === 0) {
      console.warn('[CompanyCareerPages] No active career page sources configured (previous sources returned 403/404)');
      return [];
    }
    const allUrls = [];

    for (const source of CAREER_SOURCES) {
      try {
        const allowed = await this.isAllowedByRobots(source.listUrl);
        if (!allowed) {
          console.info(`[CompanyCareerPages] robots.txt disallows: ${source.listUrl}`);
          continue;
        }

        const html = await this.fetchHtml(source.listUrl);
        const $    = cheerio.load(html);
        const links = [];

        $(source.linkSelector).each((_, el) => {
          let href = $(el).attr('href') || '';
          if (href && !href.startsWith('http')) {
            const base = new URL(source.listUrl);
            href = `${base.protocol}//${base.host}${href.startsWith('/') ? '' : '/'}${href}`;
          }
          if (href && !links.includes(href)) links.push(href);
        });

        console.log(`[CompanyCareerPages] ${source.company}: ${links.length} job URLs found`);
        allUrls.push(...links.slice(0, 10)); // max 10 per company

        await this.politeDelay();
      } catch (err) {
        console.error(`[CompanyCareerPages] ${source.company} listing failed: ${err.message}`);
      }
    }

    return [...new Set(allUrls)]; // deduplicate
  }

  async parse(html, url) {
    const $ = cheerio.load(html);

    // Remove noise
    $('script,style,noscript,nav,footer,header,[class*="cookie"],[class*="banner"]').remove();

    // Try to extract text from common job detail containers
    const selectors = [
      '[class*="job-detail"]', '[class*="job-description"]', '[class*="vacancy"]',
      'main', 'article', '.content', '#content', '[role="main"]',
    ];

    let text = '';
    for (const sel of selectors) {
      const el = $(sel).first();
      if (el.length && el.text().trim().length > 150) {
        text = el.text().trim();
        break;
      }
    }

    if (!text) text = $('body').text().trim();
    if (text.length < 80) return null;

    return {
      rawText: text.slice(0, 8000),
      url,
      sourceType: 'company-career-page',
    };
  }
}

module.exports = CompanyCareerPagesScraper;
