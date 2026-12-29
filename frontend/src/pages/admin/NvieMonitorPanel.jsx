import React, { useEffect, useState, useCallback } from 'react'
import { Activity, Pause, Play, RefreshCw, ShieldAlert } from 'lucide-react'

export default function NvieMonitorPanel({ isSuperAdmin }) {
  const [country, setCountry] = useState('IN')
  const [status, setStatus] = useState({ loading: true, enabled: false, error: '' })
  const [coverage, setCoverage] = useState(null)
  const [failures, setFailures] = useState([])
  const [domains, setDomains] = useState([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (cc) => {
    setStatus(prev => ({ ...prev, loading: true, error: '' }))
    try {
      const sRes = await fetch('/api/nvie/status', { credentials: 'include' })
      if (sRes.status === 503) {
        setStatus({ loading: false, enabled: false, error: '' })
        return
      }
      if (!sRes.ok) throw new Error(`HTTP ${sRes.status}`)
      const [covR, failR, domR] = await Promise.all([
        fetch(`/api/nvie/coverage?country=${cc}`, { credentials: 'include' }),
        fetch(`/api/nvie/failures?country=${cc}`, { credentials: 'include' }),
        fetch(`/api/nvie/discovered-domains?country=${cc}`, { credentials: 'include' }),
      ])
      setCoverage(covR.ok ? await covR.json() : null)
      setFailures(failR.ok ? await failR.json() : [])
      setDomains(domR.ok ? await domR.json() : [])
      setStatus({ loading: false, enabled: true, error: '' })
    } catch (err) {
      setStatus({ loading: false, enabled: false, error: err.message })
    }
  }, [])

  useEffect(() => { load(country) }, [country, load])

  const control = async (action) => {
    setBusy(true)
    try {
      await fetch(`/api/nvie/${action}`, { method: 'POST', credentials: 'include' })
      await load(country)
    } finally {
      setBusy(false)
    }
  }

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
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <select aria-label="Country scope" value={country} onChange={e => setCountry(e.target.value)}
            style={{ padding: '0.45rem 0.7rem', borderRadius: 8, background: 'var(--bg-input)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}>
            <option value="IN">India (IN)</option>
            <option value="US">United States (US)</option>
          </select>
          <button type="button" className="btn btn-sm" onClick={() => load(country)} disabled={busy || status.loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          {isSuperAdmin && status.enabled && (
            <>
              <button type="button" className="btn btn-sm" onClick={() => control('pause')} disabled={busy}><Pause size={14} /> Pause</button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => control('resume')} disabled={busy}><Play size={14} /> Resume</button>
            </>
          )}
        </div>
      </div>

      {status.loading ? (
        <p role="status">Checking NVIE integration status…</p>
      ) : !status.enabled ? (
        <div role="status" style={{ padding: '1rem', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-card)' }}>
          <strong><ShieldAlert size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 6 }} />NVIE integration is disabled</strong>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem', marginTop: 6 }}>
            Existing India portal and US 2027 flows run unchanged. Set <code>NVIE_INTEGRATION_ENABLED=true</code> with <code>NVIE_BASE_URL</code> and <code>NVIE_ADMIN_API_KEY</code> on the backend to connect.
          </p>
          {status.error && <p style={{ color: 'var(--red)', fontSize: '0.8125rem', marginTop: 6 }}>{status.error}</p>}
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
