import { ArrowRight, CalendarDays, Search, Landmark, BriefcaseBusiness, FileText } from 'lucide-react'
import React, { useState } from 'react'
import { useRouter } from '../context/RouterContext'
import { portalSearch } from '../utils/portalSearch'
import { useQuery } from '@tanstack/react-query'
import JobCard from '../components/JobCard'
import NewsCard from '../components/NewsCard'
import AffiliateSidebar from '../components/AffiliateSidebar'
import SkeletonCard from '../components/SkeletonCard'
import JobApplyModal from '../components/jobs/JobApplyModal'
import { fetchJobs, fetchNews, fetchAffiliates } from '../services/api'

export default function HomePage() {
  const { navigate } = useRouter()
  const [search, setSearch] = useState('')
  const [selectedJob, setSelectedJob] = useState(null)
  const [isSavedInitially, setIsSavedInitially] = useState(false)

  const { data: jobs, isLoading: jobsLoading, isError: jobsError, refetch: retryJobs } = useQuery({ queryKey: ['jobs'], queryFn: () => fetchJobs() })
  const { data: news, isLoading: newsLoading, isError: newsError, refetch: retryNews } = useQuery({ queryKey: ['news'], queryFn: fetchNews })
  const { data: affiliates, isLoading: affLoading } = useQuery({ queryKey: ['affiliates'], queryFn: fetchAffiliates })

  const featuredJobs = jobs?.filter(j => j.is_featured)?.slice(0, 6) || []
  const featuredNews = news?.filter(n => n.is_featured)?.slice(0, 4) || []
  const heroAff = affiliates?.find(a => a.placement === 'hero')

  const handleSearch = (e) => {
    e.preventDefault()
    const q = search.trim()
    if (q) {
      navigate(portalSearch(q))
    }
  }

  const handleApplyClick = (job, isSaved) => {
    setSelectedJob(job)
    setIsSavedInitially(isSaved)
  }

  const closing = (jobs || []).filter(job => /^\d{4}-\d{2}-\d{2}/.test(job.last_date))
    .sort((a,b) => a.last_date.localeCompare(b.last_date)).slice(0,3)
  const upcoming = closing.length > 0
  const board = upcoming ? closing : (jobs || []).slice(0,3)
  const date = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'})
  return (
    <div className="nv-home">
      <section className="nv-intro">
        <div className="nv-wrap nv-lead">
          <div>
            <h1>Find Your Next Job<br/> <span>Across India.</span></h1>
            <p>Search government notices and private openings by role, organisation or location.</p>
            <form role="search" onSubmit={handleSearch}>
              <label htmlFor="vacancy-search">Search vacancies</label>
              <div className="nv-search"><Search aria-hidden="true" size={22}/>
                <input id="vacancy-search" type="search" placeholder="Role, exam or city" value={search} required pattern=".*\S.*" onChange={e=>setSearch(e.target.value)}/>
                <button>Search</button>
              </div>
            </form>
            <div className="nv-suggest">Try {['SSC CGL','Banking','DevOps','C++'].map(q=><button key={q} onClick={()=>navigate(portalSearch(q))}>{q}</button>)}</div>
          </div>
          <aside className="nv-dates" aria-labelledby="deadlines">
            <h2 id="deadlines"><CalendarDays aria-hidden="true"/>{upcoming || jobsLoading ? 'Application deadlines' : 'Latest listings'}</h2>
            {jobsLoading ? <p role="status">Loading vacancies…</p> : jobsError ?
              <p role="alert">Vacancies are unavailable. <button onClick={()=>retryJobs()}>Retry</button></p> :
              board.length ? board.map(job=><button key={job.id} className="nv-opening" onClick={()=>handleApplyClick(job,false)}>
                {upcoming ? <time dateTime={job.last_date}>{date.format(new Date(job.last_date))}</time> :
                  <span className="nv-sector">{job.category === 'govt' ? <Landmark aria-label="Government"/> : <BriefcaseBusiness aria-label="Private"/>}</span>}
                <span>{job.title}<small>{job.organization}</small></span><ArrowRight size={18} aria-hidden="true"/>
              </button>) : <p>No open vacancies right now. Check back for new listings.</p>}
            <a href="/job-search" onClick={e => { if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return; e.preventDefault(); navigate('job-search') }}>View all jobs {jobs && !jobsError ? '(' + jobs.length.toLocaleString('en-IN') + ')' : ''}<ArrowRight size={17} aria-hidden="true"/></a>
          </aside>
        </div>
      </section>
      <nav aria-label="Browse jobs and tools" className="nv-wrap nv-routes">
        {[[Landmark,'Government jobs','govt-jobs','SSC, UPSC, railways and banking'],[BriefcaseBusiness,'Private jobs','private-jobs','Technology, finance and more'],[FileText,'Build a CV','cv','Tailor your details to a posting']].map(([Icon,title,id,sub])=>
          <a key={id} href={'/'+id} onClick={e => { if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return; e.preventDefault(); navigate(id) }}><Icon aria-hidden="true"/><span>{title}<small>{sub}</small></span><ArrowRight size={18} aria-hidden="true"/></a>)}
      </nav>
      <div className="container section">
        <div className="grid-main">
          <div>
            {!affLoading && heroAff && <a href={heroAff.redirect_url} target="_blank" rel="noopener noreferrer" className="nv-ad">Sponsored · {heroAff.name} — {heroAff.description}</a>}
            {/* Featured Jobs */}
            <div>
              <div className="section-header">
                <div>
                  <h2 className="section-title">Featured jobs</h2>
                  <div className="section-sub" style={{ color: 'var(--text-muted)' }}>Selected government and private openings</div>
                </div>
                <button className="see-all" onClick={() => navigate('job-search')} style={{ color: 'var(--brand-l)' }}>View all →</button>
              </div>
              
              {jobsError ? (
                <div className="empty-state">

                  <div className="empty-title" style={{ color: 'var(--text-primary)' }}>Failed to load jobs</div>
                  <div className="empty-text" style={{ color: 'var(--text-muted)' }}><button onClick={()=>retryJobs()}>Retry job listings</button></div>
                </div>
              ) : jobsLoading ? (
                <div className="jobs-grid">{[1, 2, 3, 4].map(i => <SkeletonCard key={i} />)}</div>
              ) : featuredJobs.length === 0 ? (
                <div className="empty-state">

                  <div className="empty-title" style={{ color: 'var(--text-primary)' }}>No featured jobs yet</div>
                  <div className="empty-text" style={{ color: 'var(--text-muted)' }}>Check back later for new opportunities.</div>
                </div>
              ) : (
                <div className="jobs-grid">
                  {featuredJobs.map(j => <JobCard key={j.id} job={j} onApplyClick={handleApplyClick} />)}
                </div>
              )}
            </div>

            {/* Latest News */}
            <div style={{ marginTop: '2.5rem' }}>
              <div className="section-header">
                <div>
                  <h2 className="section-title">Latest news</h2>
                  <div className="section-sub" style={{ color: 'var(--text-muted)' }}>Tech & Govt updates</div>
                </div>
                <button className="see-all" onClick={() => navigate('news')} style={{ color: 'var(--brand-l)' }}>All news →</button>
              </div>

              {newsError ? (
                <div className="empty-state">

                  <div className="empty-title" style={{ color: 'var(--text-primary)' }}>News unavailable. <button onClick={()=>retryNews()}>Retry news</button></div>
                </div>
              ) : newsLoading ? (
                 <div className="news-grid">{[1, 2].map(i => <SkeletonCard key={i} />)}</div>
              ) : featuredNews.length === 0 ? (
                 <div className="empty-state">

                  <div className="empty-title" style={{ color: 'var(--text-primary)' }}>No news found</div>
                </div>
              ) : (
                <div className="news-grid">
                  {featuredNews.map(a => <NewsCard key={a.id} article={a} />)}
                </div>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <aside className="sidebar">
            <AffiliateSidebar />
          </aside>
        </div>
      </div>

      {/* Job Apply Modal */}
      <JobApplyModal 
        job={selectedJob} 
        isOpen={!!selectedJob} 
        onClose={() => setSelectedJob(null)} 
        isSavedInitially={isSavedInitially}
      />
    </div>
  )
}
