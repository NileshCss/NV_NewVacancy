'use strict';
const { cacheIncr } = require('../config/redis');

const LIMIT = parseInt(process.env.RATE_LIMIT_ANALYSES_PER_HOUR || '10', 10);
const WINDOW_MS = 3600 * 1000;

// In-memory fallback map when Redis is unavailable (prevents silent fail-open)
const memCounters = new Map();

function incrMemory(key) {
  const now = Date.now();
  const entry = memCounters.get(key);
  if (!entry || now > entry.expiresAt) {
    memCounters.set(key, { count: 1, expiresAt: now + WINDOW_MS });
    return 1;
  }
  entry.count += 1;
  return entry.count;
}

/**
 * Rate limiter for resume analysis endpoint
 * Allows LIMIT analyses per user per hour (Redis primary, in-memory fallback)
 */
async function analysisRateLimit(req, res, next) {
  try {
    const userId = req.user?.id || req.ip;
    const key    = `rl:analysis:${userId}`;
    let count    = await cacheIncr(key, 3600);
    if (!count || count <= 0) {
      count = incrMemory(key);
    }

    res.setHeader('X-RateLimit-Limit',     LIMIT);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, LIMIT - count));

    if (count > LIMIT) {
      return res.status(429).json({
        success: false,
        error:   `Rate limit exceeded. Max ${LIMIT} analyses per hour.`,
        code:    'RATE_LIMIT_EXCEEDED',
        retryAfter: '1 hour',
      });
    }
    next();
  } catch (err) {
    const userId = req.user?.id || req.ip;
    const count = incrMemory(`rl:analysis:${userId}`);
    if (count > LIMIT) {
      return res.status(429).json({
        success: false,
        error:   `Rate limit exceeded. Max ${LIMIT} analyses per hour.`,
        code:    'RATE_LIMIT_EXCEEDED',
        retryAfter: '1 hour',
      });
    }
    next();
  }
}

module.exports = { analysisRateLimit };
