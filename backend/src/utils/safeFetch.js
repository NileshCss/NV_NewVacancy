'use strict';

/**
 * safeFetch.js
 * SSRF-hardened HTTP client built on axios:
 *  - Only allows http:// and https:// URLs
 *  - Resolves DNS before connecting and blocks loopback, private, link-local,
 *    cloud metadata (169.254.169.254), multicast, and reserved IPv4/IPv6 ranges
 *  - Disables automatic redirects and validates every redirect hop against the
 *    same IP/protocol policy (preventing redirect-based SSRF)
 *  - Enforces timeout and maxContentLength caps
 */

const axios = require('axios');
const dns   = require('dns').promises;
const net   = require('net');

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function isPrivateOrReservedIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true;                                // 0.0.0.0/8 (unspecified)
  if (a === 10) return true;                               // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true;       // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true;                              // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true;                 // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true;        // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true;                 // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true;    // 198.18.0.0/15 (benchmark)
  if (a >= 224) return true;                               // multicast & reserved
  return false;
}

function isPrivateOrReservedIPv6(ip) {
  const norm = ip.toLowerCase();
  if (norm === '::' || norm === '::1') return true;
  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:169.254.169.254)
  if (norm.startsWith('::ffff:')) {
    const v4 = norm.slice(7);
    if (net.isIPv4(v4)) return isPrivateOrReservedIPv4(v4);
  }
  if (norm.startsWith('fc') || norm.startsWith('fd')) return true; // fc00::/7 unique local
  if (/^fe[89ab]/.test(norm)) return true;                         // fe80::/10 link-local
  if (norm.startsWith('ff')) return true;                          // ff00::/8 multicast
  return false;
}

function isBlockedIp(ip) {
  if (net.isIPv4(ip)) return isPrivateOrReservedIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateOrReservedIPv6(ip);
  return true;
}

/**
 * Validates that a URL is public http(s) and resolves only to public IPs.
 * Throws an Error with code 'SSRF_BLOCKED' if rejected.
 */
async function assertSafeUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    const err = new Error('Invalid URL format');
    err.code = 'INVALID_URL';
    throw err;
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    const err = new Error('Only http:// and https:// URLs are allowed');
    err.code = 'SSRF_BLOCKED';
    throw err;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    const err = new Error('Target host is not permitted');
    err.code = 'SSRF_BLOCKED';
    throw err;
  }

  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      const err = new Error('Private or reserved IP addresses are not permitted');
      err.code = 'SSRF_BLOCKED';
      throw err;
    }
    return parsed;
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    const err = new Error(`Could not resolve host: ${hostname}`);
    err.code = 'ENOTFOUND';
    throw err;
  }

  if (!records || records.length === 0 || records.some((r) => isBlockedIp(r.address))) {
    const err = new Error('Target host resolves to a private or reserved IP address');
    err.code = 'SSRF_BLOCKED';
    throw err;
  }

  return parsed;
}

/**
 * Perform an SSRF-safe GET request with validated redirect hops.
 */
async function safeGet(url, options = {}) {
  const maxRedirects = options.maxRedirects ?? 5;
  const timeout = options.timeout ?? 15000;
  const maxContentLength = options.maxContentLength ?? 5 * 1024 * 1024;

  let currentUrl = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeUrl(currentUrl);

    const res = await axios.get(currentUrl, {
      ...options,
      timeout,
      maxContentLength,
      maxBodyLength: maxContentLength,
      maxRedirects: 0,
      validateStatus: (status) => status >= 200 && status < 400,
    });

    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      if (hop === maxRedirects) {
        const err = new Error('Too many redirects');
        err.code = 'ERR_TOO_MANY_REDIRECTS';
        throw err;
      }
      currentUrl = new URL(res.headers.location, currentUrl).toString();
      continue;
    }

    return res;
  }
}

module.exports = { assertSafeUrl, safeGet, isBlockedIp };
