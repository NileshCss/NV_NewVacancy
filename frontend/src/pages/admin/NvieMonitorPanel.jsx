import React, { useEffect, useState, useCallback, useRef } from 'react'
import { Activity, Pause, Play, RefreshCw, ShieldAlert } from 'lucide-react'
import { adminFetch, clearBackendOfflineCache } from '../../services/api'
import { isNvieDisabledError } from '../../services/adminFetchCore'

const btnStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '0.45rem 0.8rem',
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'var(--bg-card)',
  color: 'var(--text-primary)',
  cursor: 'pointer',
  fontSize: '0.875rem',
  fontWeight: 500,
}

export default function NvieMonitorPanel({ isSuperAdmin }) {
  const [country, setCountry] = useState('IN')
  const [status, setStatus] = useState({ mode: 'loading', error: '' })
  const [actionError, setActionError] = useState('')
  const [coverage, setCoverage] = useState(null)
  const [failures, setFailures] = useState([])
  const [domains, setDomains] = useState([])
  const [busy, setBusy] = useState(false)
  const abortRef = useRef(null)

  const load = useCallback(async (cc, { explicitRetry = false } = {}) => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    if (explicitRetry) clearBackendOfflineCache()
    setStatus(prev => ({ mode: 'loading', error: prev.mode === 'enabled' ? '' : prev.error }))
    setActionError('')

    const fetchOpts = {
      bypassOfflineCache: true,
      explicitRetry,
      timeout: 60000,
      signal: controller.signal,
    }

    try {
      await adminFetch('/nvie/status', fetchOpts)
      const [cov, fail, dom] = await Promise.all([
        adminFetch(`/nvie/coverage?country=${encodeURIComponent(cc)}`, fetchOpts),
        adminFetch(`/nvie/failures?country=${encodeURIComponent(cc)}`, fetchOpts),
        adminFetch(`/nvie/discovered-domains?country=${encodeURIComponent(cc)}`, fetchOpts),
      ])
      if (controller.signal.aborted) return
      setCoverage(cov || null)
      setFailures(Array.isArray(fail) ? fail : [])
      setDomains(Array.isArray(dom) ? dom : [])
      setStatus({ mode: 'enabled', error: '' })
    } catch (err) {
      if (controller.signal.aborted) return
      if (isNvieDisabledError(err)) {
        setStatus({ mode: 'disabled', error: '' })
        return
      }
      setStatus({ mode: 'error', error: err.message || 'Could not reach the NVIE backend.' })
    }
  }, [])

  useEffect(() => {
    load(country)
    return () => abortRef.current?.abort()
  }, [country, load])

  const control = async (action) => {
    setBusy(true)
    setActionError('')
    try {
      await adminFetch(`/nvie/${action}`, {
        method: 'POST',
        body: '{}',
        timeout: 30000,
      })
      await load(country, { explicitRetry: true })
    } catch (err) {
      setActionError(err.message || `Failed to ${action} NVIE.`)
    } finally {
      setBusy(false)
    }
  }

  const loading = status.mode === 'loading'
  const enabled = status.mode === 'enabled'

  return (
    <section aria-labelledby="nvie-panel-title" style={{ display: 'grid', gap: '1rem' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h2 id="nvie-panel-title" style={{ fontSize: '1.25rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={20} aria-hidden="true" /> NVIE Source & Alert Monitor
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>
            Isolated intelligence service behind feature flag. Countries stay strictly separated.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <select aria-label="Country scope" value={country} onChange={e => setCountry(e.target.value)}
            style={{ padding: '0.45rem 0.7rem', borderRadius: 8, background: 'var(--bg-input)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}>
            <option value="IN">India (IN)</option>
            <option value="US">United States (US)</option>
          </select>
          <button
            type="button"
            className="btn btn-sm"
            style={btnStyle}
            onClick={() => load(country, { explicitRetry: true })}
            disabled={busy || loading}
          >
            <RefreshCw size={14} /> {loading ? 'Checking…' : 'Refresh'}
          </button>
          {isSuperAdmin && enabled && (
            <>
              <button type="button" className="btn btn-sm" style={btnStyle} onClick={() => control('pause')} disabled={busy}>
                <Pause size={14} /> Pause
              </button>
              <button type="button" className="btn btn-sm btn-primary" style={btnStyle} onClick={() => control('resume')} disabled={busy}>
                <Play size={14} /> Resume
              </button>
            </>
          )}
        </div>
      </div>

      {actionError && (
        <p role="alert" style={{ color: 'var(--red)', fontSize: '0.875rem', margin: 0 }}>
          {actionError}
        </p>
      )}

      {loading ? (
        <p role="status">Checking NVIE integration status…</p>
      ) : status.mode === 'disabled' ? (
        <div role="status" style={{ padding: '1rem', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-card)' }}>
          <strong><ShieldAlert size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 6 }} />NVIE integration is disabled</strong>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem', marginTop: 6 }}>
            Existing India portal and US 2027 flows run unchanged. Set <code>NVIE_INTEGRATION_ENABLED=true</code> with <code>NVIE_BASE_URL</code> and <code>NVIE_ADMIN_API_KEY</code> on the backend to connect.
          </p>
        </div>
      ) : status.mode === 'error' ? (
        <div role="alert" style={{ padding: '1rem', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-card)', display: 'grid', gap: '0.6rem', justifyItems: 'start' }}>
          <strong><ShieldAlert size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 6 }} />Could not load NVIE Monitor</strong>
          <p style={{ color: 'var(--red)', fontSize: '0.875rem', margin: 0 }}>{status.error}</p>
          <button
            type="button"
            className="btn btn-sm"
            style={btnStyle}
            onClick={() => load(country, { explicitRetry: true })}
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
          <div style={{ padding: '1rem', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-card)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Jurisdiction coverage ({country})</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{coverage?.total_healthy ?? 0} healthy</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {country === 'IN' ? `${coverage?.states_verified ?? 0}/28 states · ${coverage?.uts_verified ?? 0}/8 UTs` : 'Target batch: ' + (coverage?.next_expansion_batch_target ?? 5)}
            </div>
          </div>
          <div style={{ padding: '1rem', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-card)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Failure queue</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{failures.length}</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Parser & outage retries preserved</div>
          </div>
          <div style={{ padding: '1rem', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-card)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Discovered domains</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{domains.length}</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Pending manual review (never auto-enabled)</div>
          </div>
        </div>
      )}
    </section>
  )
}
