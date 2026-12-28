import { useState, useEffect } from 'react'
import { useRouter } from '../context/RouterContext'
import { getApiBase } from '../services/api'
import { Requirements } from '../components/career/CVBuilder'

const isLocalhost = (url) =>
  url.includes('localhost') || url.includes('127.0.0.1')

const isProductionOrigin = () =>
  typeof window !== 'undefined' &&
  !window.location.hostname.includes('localhost') &&
  !window.location.hostname.includes('127.0.0.1')


export default function JobDetailPage() {
  const { page, navigate } = useRouter()
  // Extract slug from "jobs/:slug"
  const slug = page.split('/')[1]

  const [job, setJob] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(null)  // { title, organization, last_date }

  useEffect(() => {
    if (slug) fetchJob()
  }, [slug])

  const fetchJob = async () => {
    setLoading(true)
    setError('')
    setExpired(null)
    try {
      const apiBase = getApiBase()
      // Guard: in production, if the API URL still points to localhost the
      // backend is not configured. Show an actionable message instead of a
      // silent network failure.
      if (isLocalhost(apiBase) && isProductionOrigin()) {
        setError(
          'Job details are unavailable — the backend API is not configured for this environment. ' +
          'Set VITE_API_URL in the Vercel project settings to your deployed backend URL.'
        )
        return
      }

      const res = await fetch(`${apiBase}/jobs/${slug}`)
      const data = await res.json()

      if (res.status === 410 && data.isExpired) {
        // Job exists but is expired — show dedicated expired UI
        setExpired(data.data || {})
        return
      }

      if (data.success && data.data) {
        setJob(data.data)
      } else {
        setError(data.error || 'Job not found')
      }
    } catch (err) {
      setError('Failed to fetch job details. Please check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }

  const trackApply = async () => {
    // Fire-and-forget apply tracking — never blocks the user from applying.
    if (job?.id) {
      const apiBase = getApiBase()
      if (!isLocalhost(apiBase) || !isProductionOrigin()) {
        fetch(`${apiBase}/jobs/${job.id}/apply`, { method: 'POST' }).catch(() => { })
      }
    }
    if (job?.apply_url) {
      window.open(job.apply_url, '_blank')
    }
  }

  if (loading) {
    return (
      <div className="container" style={{ padding: '4rem 1rem' }}>
        <div className="skeleton" style={{ height: 400, borderRadius: 20 }} />
      </div>
    )
  }

  // ── Expired job: show informative message, no apply button ────────────────
  if (expired !== null) {
    return (
      <div className="empty-state" style={{ marginTop: '5rem' }}>

        <h3 className="empty-title">This Vacancy Has Expired</h3>
        {expired.title && (
          <p style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: '.25rem' }}>
            {expired.title}
          </p>
        )}
        {expired.organization && (
          <p style={{ color: 'var(--text-secondary)', marginBottom: '.5rem' }}>
            {expired.organization}
          </p>
        )}
        {expired.last_date && !Number.isNaN(new Date(expired.last_date).getTime()) && (
          <p className="empty-text">
            Application deadline was{' '}
            <strong>{new Date(expired.last_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong>.
          </p>
        )}
        <p className="empty-text">Applications are no longer being accepted for this position.</p>
        <button className="btn btn-primary" onClick={() => navigate('home')} style={{ marginTop: '1rem' }}>
          Browse Open Jobs
        </button>
      </div>
    )
  }

  if (error || !job) {
    return (
      <div className="empty-state">

        <h3 className="empty-title">Job Not Found</h3>
        <p className="empty-text">This job may have been removed or the link is invalid.</p>
        <button className="btn btn-primary" onClick={() => navigate('home')} style={{ marginTop: '1rem' }}>
          Back to Home
        </button>
      </div>
    )
  }

  return (
    <div className="anim-fade" style={{ paddingBottom: '5rem' }}>
      {/* HEADER SECTION */}
      <div className="page-header" style={{ marginBottom: '2rem', padding: '3rem 0' }}>
        <div className="container">
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
            {job.is_walkin && <span className="badge badge-green">Walk-In</span>}
            {job.is_internship && <span className="badge" style={{ background: 'rgba(168,85,247,0.1)', color: '#d8b4fe' }}>Internship</span>}
            <span className="badge badge-blue">{job.category === 'govt' ? 'Government' : 'Private'}</span>
          </div>

          <h1 style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>{job.title}</h1>
          <div style={{ fontSize: '1.2rem', color: 'var(--link)', fontWeight: 600, paddingLeft: '0', margin: 0 }}>
            {job.organization}
          </div>
        </div>
      </div>

      <div className="container nv-job-detail" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: '2rem', alignItems: 'start' }}>

        {/* MAIN CONTENT */}
        <div style={{ background: 'rgba(22,32,50,0.6)', border: '1px solid var(--white-8)', borderRadius: '20px', padding: '2rem' }}>

          {/* META GRID */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,190px),1fr))', gap: '1.5rem', marginBottom: '2.5rem', background: 'var(--white-5)', padding: '1.5rem', borderRadius: '16px' }}>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.2rem' }}>Location</div>
              <div style={{ fontWeight: 600 }}>{job.location || 'Not specified'}</div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.2rem' }}>Salary</div>
              <div style={{ fontWeight: 600, color: 'var(--green)' }}>{job.salary_range || 'Not Disclosed'}</div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.2rem' }}>Experience</div>
              <div style={{ fontWeight: 600 }}>{job.qualification || 'Not specified'}</div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.2rem' }}>Type</div>
              <div style={{ fontWeight: 600 }}>{job.employment_type || 'Not specified'}</div>
            </div>
          </div>

          {/* DESCRIPTION */}
          <h3 style={{ fontSize: '1.3rem', marginBottom: '1rem', borderBottom: '1px solid var(--white-8)', paddingBottom: '0.5rem' }}>
            Job Description
          </h3>
          <div style={{ lineHeight: 1.7, color: 'var(--grey-3)', marginBottom: '2.5rem', whiteSpace: 'pre-wrap' }}>
            {job.job_description || 'No detailed description provided. Please refer to the official application link for more details.'}
          </div>

          <Requirements description={job.job_description || ''} />
          {/* SKILLS */}
          {job.skills?.length > 0 && (
            <>
              <h3 style={{ fontSize: '1.3rem', marginBottom: '1rem', borderBottom: '1px solid var(--white-8)', paddingBottom: '0.5rem' }}>
                Required Skills
              </h3>
              <div className="tag-pills" style={{ marginBottom: '2.5rem' }}>
                {job.skills.map(s => <span key={s} className="tag-pill">{s}</span>)}
              </div>
            </>
          )}

          {/* APPLY BOTTOM */}
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: '2rem' }}>
            <button className="btn btn-primary" style={{ padding: '1rem 3rem', fontSize: '1.1rem' }} disabled={!job.apply_url} onClick={trackApply}>
              Apply on Official Website ↗
            </button>
          </div>
        </div>

        {/* SIDEBAR */}
        <div style={{ position: 'sticky', top: '80px', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ background: 'var(--brand)', borderRadius: '16px', padding: '1.5rem', color: 'var(--text-primary)', textAlign: 'center' }}>
            <h3 style={{ marginBottom: '0.5rem' }}>Interested?</h3>
            <p style={{ fontSize: '0.85rem', marginBottom: '1.5rem', color: 'rgba(255,255,255,0.9)' }}>
              Opening the employer’s site records a link click. You decide whether to apply.
            </p>
            <button className="btn" style={{ width: '100%', background: '#fff', color: 'var(--brand)', fontWeight: 800 }} disabled={!job.apply_url} onClick={trackApply}>
              Apply Now
            </button>
          </div>

          <div style={{ background: 'rgba(22,32,50,0.6)', border: '1px solid var(--white-8)', borderRadius: '16px', padding: '1.5rem' }}>
            <h4 style={{ marginBottom: '1rem', fontSize: '0.9rem', color: 'var(--grey-4)', textTransform: 'uppercase' }}>Job Overview</h4>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', fontSize: '0.85rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Posted</span>
                <span style={{ fontWeight: 600 }}>{new Date(job.posted_at).toLocaleDateString()}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Last Date</span>
                <span style={{ fontWeight: 600, color: 'var(--red)' }}>{job.last_date ? new Date(job.last_date).toLocaleDateString() : 'Not specified'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Batch</span>
                <span style={{ fontWeight: 600 }}>{job.batch_year || 'Not specified'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Work Mode</span>
                <span style={{ fontWeight: 600 }}>{job.work_mode || 'Not specified'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Views</span>
                <span style={{ fontWeight: 600 }}>{job.view_count ?? 'Unknown'}</span>
              </div>
            </div>
          </div>

          {/* SEO JSON-LD injection */}
          {job.json_ld && (
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(job.json_ld) }} />
          )}
        </div>
      </div>
    </div>
  )
}
