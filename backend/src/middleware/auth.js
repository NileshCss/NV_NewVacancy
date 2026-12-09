'use strict';
const jwt      = require('jsonwebtoken');
const supabase = require('../config/supabase');

/**
 * JWT Authentication middleware
 * Verifies Bearer token from Authorization header
 */
async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error:   'Authentication required',
        code:    'AUTH_REQUIRED',
      });
    }

    const token = header.slice(7);
    let userId = null;
    let userEmail = null;

    // Try Supabase JWT first
    const { data: { user }, error } =
      await supabase.auth.getUser(token);

    if (!error && user) {
      userId = user.id;
      userEmail = user.email;
    } else if (process.env.JWT_SECRET) {
      // Fallback: local JWT with explicit HS256 algorithm
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      userId = decoded.sub || decoded.id;
      userEmail = decoded.email;
    } else {
      throw new Error('Invalid or expired token');
    }

    // Enforce account suspension (is_blocked)
    const { data: profile, error: profErr } = await supabase
      .from('profiles')
      .select('id, role, is_blocked')
      .eq('id', userId)
      .single();

    if (profErr && profErr.code !== 'PGRST116') {
      return res.status(503).json({
        success: false,
        error:   'Unable to verify account status',
        code:    'AUTH_UNAVAILABLE',
      });
    }
    if (profile?.is_blocked) {
      return res.status(403).json({
        success: false,
        error:   'Account suspended',
        code:    'ACCOUNT_BLOCKED',
      });
    }

    req.user = { id: userId, email: userEmail, role: profile?.role || 'user' };
    next();

  } catch (err) {
    console.error('[Auth] Token verification failed:', err.message);
    return res.status(401).json({
      success: false,
      error:   'Invalid or expired token',
      code:    'AUTH_INVALID',
    });
  }
}

/**
 * Optional auth — continues without user if no token
 */
async function optionalAuth(req, res, next) {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      req.user = null;
      return next();
    }
    await authenticate(req, res, next);
  } catch {
    req.user = null;
    next();
  }
}

/**
 * Admin-only middleware
 */
async function requireAdmin(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false, error: 'Authentication required', code: 'AUTH_REQUIRED'
      });
    }
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, is_blocked')
      .eq('id', req.user.id)
      .single();

    if (profile?.is_blocked) {
      return res.status(403).json({
        success: false, error: 'Account suspended', code: 'ACCOUNT_BLOCKED'
      });
    }

    if (!['admin', 'super_admin'].includes(profile?.role)) {
      return res.status(403).json({
        success: false, error: 'Admin access required', code: 'FORBIDDEN'
      });
    }
    next();
  } catch (err) {
    console.error('[Auth][requireAdmin]', err.message);
    res.status(500).json({ success: false, error: 'Auth check failed' });
  }
}

module.exports = { authenticate, optionalAuth, requireAdmin };
