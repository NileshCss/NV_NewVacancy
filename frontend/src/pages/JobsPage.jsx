import React, { useState, useEffect, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from '../context/RouterContext'
import JobCard from '../components/JobCard'
import SkeletonCard from '../components/SkeletonCard'
import AffiliateSidebar from '../components/AffiliateSidebar'
import JobApplyModal from '../components/jobs/JobApplyModal'
import { fetchJobs } from '../services/api'
import { Search } from 'lucide-react'

// Safely decode a URL query-param string value.
// Returns '' when the param is absent or cannot be decoded.
function safeParam(params, key) {
  try { return decodeURIComponent(params.get(key) || '') }
  catch { return '' }
}

export default function JobsPage({ category }) {
  // ── Read initial state from URL query params ──────────────────────────────
  // This is how the homepage search hands off its query to this page.
  // RouterContext.query is a URLSearchParams object kept in sync with the URL.
  const { navigate, query } = useRouter()

  const [search,       setSearch]       = useState(() => safeParam(query, 'q'))
  const [stateFilter,  setStateFilter]  = useState(() => safeParam(query, 'state'))
  const [activeTag,    setActiveTag]    = useState(() => safeParam(query, 'tag'))
  const [showFilters,  setShowFilters]  = useState(false)
  const [page,         setPage]         = useState(() => Math.max(1, parseInt(safeParam(query, 'page'), 10) || 1))
  const [selectedJob,  setSelectedJob]  = useState(null)
  const [isSavedInitially, setIsSavedInitially] = useState(false)
  const PER_PAGE = 6

  const isGovt = category === 'govt'

  // ── Sync filter state → URL (replace so Back goes to previous page, not filter step) ──
  const syncUrl = useCallback((newSearch, newState, newTag, newPage) => {
    const parts = []
    if (newSearch)  parts.push(`q=${encodeURIComponent(newSearch)}`)
    if (newState)   parts.push(`state=${encodeURIComponent(newState)}`)
    if (newTag)     parts.push(`tag=${encodeURIComponent(newTag)}`)
    if (newPage > 1) parts.push(`page=${newPage}`)
    navigate(isGovt ? 'govt-jobs' : 'private-jobs', {
      replace: true,
      query: parts.join('&'),
    })
  }, [navigate, isGovt])

  // Re-read URL params when browser Back/Forward fires (popstate restores RouterContext.query)
  useEffect(() => {
    setSearch(safeParam(query, 'q'))
    setStateFilter(safeParam(query, 'state'))
    setActiveTag(safeParam(query, 'tag'))
    setPage(Math.max(1, parseInt(safeParam(query, 'page'), 10) || 1))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  // ── Fetch jobs for the selected category ──────────────────────────────────
  const { data: source, isLoading, isPending, isFetching, isFetched, isError } = useQuery({
    queryKey: ['jobs', category],
    queryFn: () => fetchJobs(category),
  })

  // Keep loading state active until initial fetch completes so we never flash "0 jobs found"
  const isInitialLoading = isPending || isLoading || (!isFetched && !source) || (isFetching && !source)
  const jobsList = Array.isArray(source) ? source : []

  const filtered = jobsList.filter(j => {
    const q = search.toLowerCase()
    const matchSearch = !search || j.title?.toLowerCase().includes(q) || j.organization?.toLowerCase().includes(q) || j.tags?.some(t => t.toLowerCase().includes(q))
    const matchState = !stateFilter || j.state === stateFilter || j.location?.includes(stateFilter)
    const matchTag = !activeTag || j.tags?.some(t => t.toLowerCase() === activeTag.toLowerCase())
    return matchSearch && matchState && matchTag
  })

  const totalPages = Math.ceil(filtered.length / PER_PAGE) || 1
  const paged = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE)

  // ── Filter change helpers — update local state AND URL ─────────────────────
  const applySearch = (val) => { setSearch(val); setPage(1); syncUrl(val, stateFilter, activeTag, 1) }
  const applyState  = (val) => { setStateFilter(val); setPage(1); syncUrl(search, val, activeTag, 1) }
  const applyTag    = (val) => { setActiveTag(val); setPage(1); syncUrl(search, stateFilter, val, 1) }
  const applyPage   = (val) => { setPage(val); syncUrl(search, stateFilter, activeTag, val) }

  const clearFilters = () => { setSearch(''); setStateFilter(''); setActiveTag(''); setPage(1); syncUrl('', '', '', 1) }

  const handleApplyClick = (job, isSaved) => {
    setSelectedJob(job)
    setIsSavedInitially(isSaved)
  }

  const STATES = ['UP', 'Bihar', 'Maharashtra', 'Delhi', 'Rajasthan', 'MP', 'Gujarat', 'Karnataka', 'Tamil Nadu', 'Telangana', 'West Bengal']
  const TAGS_GOVT = ['ssc', 'upsc', 'railway', 'banking', 'police', 'teaching', 'defence']
  const TAGS_PVT = ['it', 'software', 'finance', 'hr', 'marketing', 'ai', 'devops']


  return (
    <div>
      <div className="page-header" style={{ background: 'var(--bg-surface)' }}>
        <div className="container">
          <h1 style={{ color: 'var(--text-primary)' }}>{isGovt ? '🏛️' : '💼'} {isGovt ? 'Government Jobs' : 'Private Jobs'}</h1>
          <div className="page-header p" style={{ color: 'var(--text-secondary)' }}>{isGovt ? 'Latest SSC, UPSC, Railway, Banking & State Govt vacancies' : 'Top IT, Finance, Marketing & corporate openings in India'}</div>
          <div className="job-count-tag" style={{ color: 'var(--brand)' }}>
            {isInitialLoading ? (
              <span className="skeleton" style={{ display: 'inline-block', width: 112, height: 16, borderRadius: 6, verticalAlign: 'middle' }} aria-label="Loading job count" />
            ) : (
              `${filtered.length} ${filtered.length === 1 ? 'job' : 'jobs'} found`
            )}
          </div>
        </div>
      </div>

      <div className="container section">
        <div className="grid-main">
          <div>
            {/* Filter Row */}
            <div className="filter-row">
              <div className="filter-input" style={{ flex: 1, minWidth: '180px' }}>
                <Search className="filter-icon" size={16} aria-hidden="true" />
                <input
                  className="premium-search-input"
                  placeholder={`Search ${isGovt ? 'govt' : 'private'} jobs...`}
                  value={search}
                  onChange={e => applySearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                style={{ background: 'var(--bg-input)', color: showFilters ? 'var(--brand)' : 'var(--text-secondary)' }}
                className={`filter-btn ${showFilters ? 'active' : ''}`}
                onClick={() => setShowFilters(!showFilters)}
                aria-expanded={showFilters}
              >
                ⚙ Filters {(stateFilter || activeTag) && <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--brand)', display: 'inline-block' }} />}
              </button>
              {(search || stateFilter || activeTag) && (
                <button
                  type="button"
                  style={{ background: 'var(--bg-input)', color: 'var(--text-secondary)' }}
                  className="clear-btn"
                  onClick={clearFilters}
                >
                  ✕ Clear
                </button>
              )}
            </div>

            {showFilters && (
              <div className="filter-panel" style={{ background: 'var(--bg-card)' }}>
                <div className={`filter-panel-grid ${isGovt ? 'has-state' : ''}`}>
                  {isGovt && (
                    <div className="filter-section">
                      <label className="filter-label" htmlFor="jobs-state-filter">State</label>
                      <select
                        id="jobs-state-filter"
                        style={{ background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                        className="filter-select"
                        value={stateFilter}
                        onChange={e => applyState(e.target.value)}
                      >
                        <option value="">All India</option>
                        {STATES.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="filter-section">
                    <div className="filter-label">Category</div>
                    <div className="tag-pills">
                      {(isGovt ? TAGS_GOVT : TAGS_PVT).map(t => {
                        const isTagActive = activeTag.toLowerCase() === t
                        return (
                          <button
                            key={t}
                            type="button"
                            style={{ color: isTagActive ? 'var(--brand)' : 'var(--text-secondary)' }}
                            className={`tag-pill ${isTagActive ? 'active' : ''}`}
                            onClick={() => applyTag(isTagActive ? '' : t)}
                          >
                            {t}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Jobs */}
            {isError ? (
              <div className="empty-state">
                <div className="empty-icon">⚠️</div>
                <div className="empty-title" style={{ color: 'var(--text-primary)' }}>Failed to load jobs</div>
                <div className="empty-text" style={{ color: 'var(--text-muted)' }}>Please check your connection or try again later.</div>
              </div>
            ) : isInitialLoading ? (
              <div className="jobs-grid">{[1, 2, 3, 4, 5, 6].map(i => <SkeletonCard key={i} />)}</div>
            ) : paged.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">🔍</div>
                <div className="empty-title" style={{ color: 'var(--text-primary)' }}>No jobs found</div>
                <div className="empty-text" style={{ color: 'var(--text-muted)' }}>Try different keywords or clear filters</div>
              </div>
            ) : (
              <div className="jobs-grid">
                {paged.map(j => <JobCard key={j.id} job={j} onApplyClick={handleApplyClick} />)}
              </div>
            )}

            {totalPages > 1 && (
              <div className="pagination">
                <button type="button" style={{ background: 'var(--bg-input)', color: 'var(--text-secondary)' }} className="page-btn" disabled={page === 1} onClick={() => applyPage(page - 1)}>← Prev</button>
                <span className="page-info" style={{ color: 'var(--text-muted)' }}>Page {page} of {totalPages}</span>
                <button type="button" style={{ background: 'var(--bg-input)', color: 'var(--text-secondary)' }} className="page-btn" disabled={page === totalPages} onClick={() => applyPage(page + 1)}>Next →</button>
              </div>
            )}
          </div>
          <aside className="sidebar"><AffiliateSidebar /></aside>
        </div>
      </div>

      <JobApplyModal 
        job={selectedJob} 
        isOpen={!!selectedJob} 
        onClose={() => setSelectedJob(null)} 
        isSavedInitially={isSavedInitially}
      />
    </div>
  )
}
