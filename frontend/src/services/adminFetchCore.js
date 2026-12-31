const DEFAULT_TIMEOUT_MS = 15000
const OFFLINE_CACHE_MS = 10000

const NETWORK_ERROR_PATTERN = /failed to fetch|networkerror|load failed|fetch failed|econnrefused|enotfound|econnreset|socket|dns/i

function createAdminError(message, details = {}) {
  const error = new Error(message)
  Object.assign(error, details)
  return error
}

function looksLikeHtml(contentType, bodyText) {
  if (/text\/html|application\/xhtml\+xml/i.test(contentType || '')) return true
  const trimmed = (bodyText || '').trimStart()
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)
}

/**
 * Create an isolated adminFetch client + cache controller.
 * Keeps the 10s offline cooldown strictly for background GET/HEAD calls while
 * allowing explicit Retry / mutations to bypass and clear the cache immediately.
 */
export function createAdminFetch({
  fetchImpl = (...args) => globalThis.fetch(...args),
  getAccessToken = async () => null,
  getApiBase = () => '/api',
  now = () => Date.now(),
  defaultTimeoutMs = DEFAULT_TIMEOUT_MS,
  offlineCacheMs = OFFLINE_CACHE_MS,
} = {}) {
  let backendOfflineUntil = 0

  function clearBackendOfflineCache() {
    backendOfflineUntil = 0
  }

  function getBackendOfflineUntil() {
    return backendOfflineUntil
  }

  async function adminFetch(path, options = {}) {
    const method = String(options.method || 'GET').toUpperCase()
    const isReadOnly = method === 'GET' || method === 'HEAD'
    const shouldBypassCache = Boolean(options.bypassOfflineCache || options.explicitRetry || !isReadOnly)

    if (shouldBypassCache) {
      backendOfflineUntil = 0
    } else if (now() < backendOfflineUntil) {
      throw createAdminError(
        'Backend was recently unreachable. Click Retry to contact the server now.',
        { code: 'OFFLINE_CACHE', fromOfflineCache: true }
      )
    }

    const token = await getAccessToken({ explicitRetry: Boolean(options.explicitRetry) })
    const apiBase = getApiBase()

    const timeoutMs = Number.isFinite(options.timeout) && options.timeout > 0
      ? options.timeout
      : defaultTimeoutMs

    const controller = new AbortController()
    let timedOut = false
    const externalSignal = options.signal

    const onExternalAbort = () => {
      controller.abort(externalSignal?.reason)
    }

    if (externalSignal) {
      if (externalSignal.aborted) {
        onExternalAbort()
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true })
      }
    }

    const timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    const {
      timeout: _t,
      bypassOfflineCache: _b,
      explicitRetry: _r,
      signal: _s,
      ...fetchOpts
    } = options

    try {
      const res = await fetchImpl(`${apiBase}${path}`, {
        ...fetchOpts,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...fetchOpts.headers,
        },
        signal: controller.signal,
      })

      backendOfflineUntil = 0

      const contentType = res.headers?.get?.('content-type') || ''
      const rawText = typeof res.text === 'function' ? await res.text() : ''
      let json = null
      let parseFailed = false

      if (rawText.trim()) {
        try {
          json = JSON.parse(rawText)
        } catch {
          parseFailed = true
        }
      }

      if (!res.ok) {
        if (json && typeof json === 'object' && json.error) {
          throw createAdminError(json.error, {
            status: res.status,
            code: json.code || json.error,
            ...(json.validation_errors ? { validation_errors: json.validation_errors } : {}),
          })
        }

        if (res.status === 401) {
          throw createAdminError('Your admin session has expired. Please sign in again.', {
            status: 401,
            code: 'AUTH_REQUIRED',
          })
        }

        if (res.status === 403) {
          throw createAdminError('Admin permission is required to access this section.', {
            status: 403,
            code: 'FORBIDDEN',
          })
        }

        if (res.status === 404) {
          throw createAdminError('API route not found (HTTP 404). The deployed backend may be outdated.', {
            status: 404,
            code: 'ROUTE_NOT_FOUND',
          })
        }

        if ([502, 503, 504].includes(res.status)) {
          throw createAdminError(
            `The backend server is temporarily unavailable or waking up (HTTP ${res.status}). Click Retry in a moment.`,
            { status: res.status, code: 'BACKEND_UNAVAILABLE' }
          )
        }

        throw createAdminError(`Request failed (HTTP ${res.status})`, {
          status: res.status,
          code: `HTTP_${res.status}`,
        })
      }

      if (res.status === 204 || !rawText.trim()) {
        return {}
      }

      if (parseFailed || looksLikeHtml(contentType, rawText)) {
        const isHtml = looksLikeHtml(contentType, rawText)
        throw createAdminError(
          isHtml
            ? 'Received a web page instead of API data. Check that VITE_API_URL points to the deployed backend server.'
            : 'Backend returned an invalid non-JSON response.',
          {
            status: res.status,
            code: 'INVALID_API_RESPONSE',
            isHtmlResponse: isHtml,
          }
        )
      }

      return json
    } catch (err) {
      if (timedOut) {
        backendOfflineUntil = now() + offlineCacheMs
        const seconds = Math.max(1, Math.round(timeoutMs / 1000))
        throw createAdminError(
          `Request timed out after ${seconds}s. The backend server may be waking up — click Retry to try again.`,
          { code: 'REQUEST_TIMEOUT', isTimeout: true, timeoutMs }
        )
      }

      if (externalSignal?.aborted) {
        throw err
      }

      if (
        err?.status ||
        err?.code === 'INVALID_API_RESPONSE' ||
        err?.code === 'OFFLINE_CACHE'
      ) {
        throw err
      }

      if (err?.name === 'TypeError' || NETWORK_ERROR_PATTERN.test(err?.message || '')) {
        backendOfflineUntil = now() + offlineCacheMs
        throw createAdminError(
          'Network error: could not reach the backend server (offline, DNS failure, or blocked by CORS). Click Retry to try again.',
          { code: 'NETWORK_ERROR', isNetworkError: true, cause: err }
        )
      }

      throw err
    } finally {
      clearTimeout(timeoutId)
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort)
      }
    }
  }

  return {
    adminFetch,
    clearBackendOfflineCache,
    getBackendOfflineUntil,
  }
}

/**
 * Format a clear user-facing error for Admin > AI Automation while preserving
 * exact backend status/code distinctions.
 */
export function formatAutomationError(error) {
  if (!error) return 'Could not load automation.'
  const code = error.code || error.message

  if (code === 'AUTOMATION_DISABLED' || error.message === 'AUTOMATION_DISABLED') {
    return 'Automation is off on this server. Back up Supabase and apply migrations 031, 032 and 033 before enabling it. Manual job posting and local CV editing are available.'
  }
  if (code === 'AUTOMATION_UNAVAILABLE' || error.message === 'AUTOMATION_UNAVAILABLE') {
    return 'Automation database tables are unavailable on the backend. Verify migrations 031, 032 and 033 and Supabase service credentials.'
  }
  if (error.status === 401) {
    return `Admin sign-in required (${error.message}). Refresh or sign in again with an admin account, then click Retry.`
  }
  if (error.status === 403) {
    return `Admin access denied (${error.message}). An active admin or super-admin account is required.`
  }
  if (
    code === 'REQUEST_TIMEOUT' ||
    code === 'NETWORK_ERROR' ||
    code === 'INVALID_API_RESPONSE' ||
    code === 'BACKEND_UNAVAILABLE' ||
    code === 'ROUTE_NOT_FOUND' ||
    code === 'OFFLINE_CACHE'
  ) {
    return `Could not load automation: ${error.message}`
  }

  return `Could not load automation. ${error.message}`
}

/**
 * Returns true only when the backend explicitly reported the NVIE feature flag is off.
 */
export function isNvieDisabledError(error) {
  return Boolean(
    error &&
    error.status === 503 &&
    /nvie integration is disabled/i.test(error.message || '')
  )
}

