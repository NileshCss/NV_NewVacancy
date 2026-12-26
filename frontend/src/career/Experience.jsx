import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronRight, Compass, FileText, GraduationCap,
  Bell, Inbox, MapPin, Navigation, RefreshCw, UserRound
} from 'lucide-react'
import { ProfileForm } from './ProfileForm'
import { Job, JobList, Packet, Resume } from './Discovery'
import { demoApi } from './sample'
import { Plans, Coach, Automation } from './Services'
import './career.css'

const pages = [
  ['matches', Compass, 'Matches'], ['resume', FileText, 'Résumé'],
  ['reviews', Inbox, 'Review'], ['profile', UserRound, 'Profile'],
  ['automation', Bell, 'AutoApply'], ['plans', CalendarDays, 'Plans']
]

function Welcome({ start, enter }) {
  const example = useMemo(() => demoApi().load().jobs[0], [])
  return <>
    <div className="n27-hero">
      <section>
        <div className="n27-label"><GraduationCap /> US students · Class of 2027</div>
        <h1>Find your first job <em>close to home.</em></h1>
        <p>Build a résumé from your coursework and projects. Discover nearby and remote roles, then review a cover note for each match.</p>
        <div className="n27-actions">
          {enter && <button className="n27-primary" onClick={() => enter('signup')}>Start 7 days free <ArrowRight /></button>}
          <button onClick={start}>Explore demo <ArrowUpRight /></button>
        </div>
        <small>No card required. You decide where to apply.</small>
      </section>
      <section className="n27-board" aria-label="Sample job near a Chicago ZIP code">
        <div className="n27-board-top"><span><Navigation /> Chicago, IL</span><span>Sample search</span></div>
        <div className="n27-orbit" aria-hidden="true">
          <i /><i /><i /><b><MapPin /></b>
        </div>
        <div className="n27-box n27-feature">
          <Job job={example} onOpen={start} />
          <div className="n27-chips">{example.found.map(s => <span key={s}><Check /> {s}</span>)}</div>
        </div>
      </section>
    </div>
    <Plans />
  </>
}

export function Experience({ api, name, email, signOut, enter, home, offline = false }) {
  const [demo, setDemo] = useState(offline)
  const sample = useMemo(() => demo ? demoApi() : null, [demo])
  const source = demo ? sample : api
  return <div className="nv27">
    <header className="n27-header">
      <div className="n27-wrap n27-line">
        <button className="n27-brand" onClick={offline ? () => window.location.reload() : demo ? () => setDemo(false) : home}>
          <span><Navigation /></span>NewVacancy
        </button>
        <span className="n27-cohort">US / 2027</span>
        <div className="n27-actions">
          {demo ? <button onClick={offline ? () => window.location.reload() : () => setDemo(false)}>{offline ? 'Reset demo' : 'Exit demo'}</button> :
            api ? <button onClick={signOut}>Sign out</button> : <button onClick={() => enter('login')}>Sign in <ArrowRight /></button>}
        </div>
      </div>
    </header>
    <div className="n27-wrap">
      {demo && <div className="n27-banner"><strong>Interactive demo</strong> · Fictional jobs and student details. Changes last until you leave or reload.</div>}
      {source ? <Workspace key={demo ? 'demo' : 'account'} api={source} demo={demo}
        name={name} email={demo ? 'jordan@example.com' : email} /> :
        <Welcome enter={enter} start={() => { setDemo(true); window.scrollTo(0, 0) }} />}
    </div>
  </div>
}

function Workspace({ api, name, email, demo }) {
  const [data, setData] = useState(null)
  const [page, setPage] = useState(() => !demo && new URLSearchParams(window.location.search).has('billing') ? 'plans' : 'matches')
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const seq = useRef(0)
  const request = useCallback(async (operation, done, silent = false) => {
    const token = ++seq.current
    if (!silent) setBusy(true)
    try {
      const result = await operation()
      if (seq.current !== token) return
      setData(result)
      setBusy(false)
      setClock(Date.now())
      setError('')
      done?.()
    } catch (err) {
      if (seq.current !== token) return
      setError(err.message || 'Unable to load your workspace.')
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    request(api.load)
    return () => { seq.current++ }
  }, [api, request])

  // Don't replace an open packet mid-review or discard unsaved edits during refresh.
  useEffect(() => {
    const timer = setInterval(() => {
      setClock(Date.now())
      if (!demo && !busy && data?.profile && !selected && page !== 'profile' && !document.hidden) {
        request(api.load, null, true)
      }
    }, page === 'automation' ? 15000 : 60000)
    return () => clearInterval(timer)
  }, [api, busy, data, demo, page, request, selected])

  function go(next, job = null) {
    // Invalidate any background refresh launched before navigation.
    if (!busy) seq.current++
    setPage(next)
    setSelected(job ? { ...job, profileRevision: data.revision } : null)
    setError('')
    window.scrollTo(0, 0)
  }
  const alert = error && <div className="n27-error" role="alert">{error}
    {page !== 'profile' && data?.profile && <button disabled={busy} onClick={() => request(api.load, () => go(page))}>Refresh</button>}
  </div>
  if (!data) return <div className="n27-empty">{alert || <p role="status">Opening workspace…</p>}
    {error && <button onClick={() => request(api.load)} disabled={busy}>Try again</button>}
  </div>
  const { profile, trial } = data
  const form = <ProfileForm profile={profile} name={name} busy={busy} report={setError} cancel={() => go('matches')}
    save={next => request(() => api.save(next), () => go('matches'))} />
  if (!profile) return <div className="n27-setup">
    <div className="n27-label"><GraduationCap /> Class of 2027</div>
    <h2>Build your student profile</h2>
    <p>We’ll use these details to draft your résumé and find relevant openings.</p>
    {form}{alert}
  </div>

  const jobs = data.jobs.filter(j => Date.parse(j.closes_at) > clock)
  const pending = jobs.filter(j => !j.attempt && j.decision === 'review').length
  const ready = jobs.filter(j => !j.attempt && j.decision === 'ready').length
  const remaining = Date.parse(trial.ends) - clock
  const trialActive = trial.active && remaining > 0
  const paid = data.billing?.status === 'active' && Date.parse(data.billing.until) > clock
  const active = trialActive || paid
  const days = Math.min(7, Math.ceil(remaining / 86400000))
  const current = selected && jobs.find(j => j.id === selected.id)
  const titles = {
    matches: 'Your job matches', reviews: 'Review inbox', profile: 'Student profile',
    resume: 'Your résumé', plans: 'Trial & plans', automation:'AutoApply & activity'
  }
  return <>
    <nav className="n27-tabs" aria-label="Student workspace">
      {pages.map(([id, Icon, label]) => <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
        <Icon />{label}{id === 'reviews' && pending > 0 && <b>{pending}</b>}
      </button>)}
    </nav>
    <div className="n27-heading">
      <div>
        <div className="n27-label">Class of 2027 · {profile.name}</div>
        <h2>{selected ? 'Application packet' : titles[page]}</h2>
      </div>
      {!selected && ['matches','automation','plans'].includes(page) && <button onClick={() => request(api.load)} disabled={busy}><RefreshCw /> Refresh</button>}
    </div>
    <div className="n27-layout">
      <section className="n27-content" aria-busy={busy}>
        {page !== 'profile' && alert}
        {page === 'matches' && !data.zipKnown && <div className="n27-banner">We don’t have coordinates for {profile.zip}. Only exact ZIP matches, remote roles or relocation preferences can be used.</div>}
        {selected ? current && current.revision === selected.revision && selected.profileRevision === data.revision ?
          <Packet job={current} profile={profile} email={email} back={() => go(page)} active={active} demo={demo} busy={busy}
            send={active && current.canApply && data.preferences.board === current.board && data.preferences.mode!=='off'
              ? () => request(()=>api.apply(current,data)) : null}
            decide={value => request(() => api.decide(current, value, data.revision))} /> :
          <div className="n27-empty">Your profile or this opening changed, or the position closed. <button onClick={() => go(page)}>Back to list</button></div> :
          page === 'profile' ? <>{form}{alert}</> :
          page === 'plans' ? <Plans api={api} data={data} demo={demo} /> :
          page === 'automation' ? <Automation key={data.preferences.revision} data={data} email={email} demo={demo}
            active={active} busy={busy} save={options=>request(()=>api.configure(options))} /> :
          page === 'resume' ? <>
            <Resume profile={profile} email={email} edit={() => go('profile')} />
            {active && <Coach key={data.revision} data={data} email={email} jobs={jobs} api={api} busy={busy}
              onSave={next=>request(()=>api.save(next),()=>go('matches'))}/>}
          </> :
          <JobList key={page} jobs={jobs} profile={profile} review={page === 'reviews'} open={job => go(page, job)} edit={() => go('profile')} />}
      </section>
      <aside>
        <section className="n27-box n27-summary">
          <div className="n27-label"><MapPin /> Your search</div>
          <h3>{profile.role}</h3>
          <p>{profile.relocate ? 'Across the US' : profile.radius + ' miles from ' + profile.zip}{profile.remote && ' + remote'}</p>
          <button onClick={() => go('profile')}>Edit preferences <ChevronRight /></button>
          <hr />
          <button onClick={() => go('reviews')} aria-live="polite"><Inbox /> {pending} to review <ChevronRight /></button>
          <p>{ready} ready for manual submission</p>
          <button onClick={()=>go('automation')}><Bell /> Activity & alerts <ChevronRight /></button>
        </section>
        <section className="n27-box n27-trial">
          <div className="n27-label"><CalendarDays /> {paid ? 'Subscription' : 'Seven-day trial'}</div>
          <h3>{paid ? 'Plan active' : trialActive ? days + (days === 1 ? ' day left' : ' days left') : 'Trial ended'}</h3>
          {!paid && <div className="n27-days" aria-hidden="true">{Array.from({ length: 7 }, (_, i) =>
            <i key={i} className={active && i < days ? 'n27-on' : ''} />)}</div>}
          <p>{active ? (data.billing.renewing ? 'Renews ' : 'Ends ') + new Date(paid ? data.billing.until : trial.ends).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'Review decisions are paused.'} {!data.billing.renewing && 'No automatic charge.'}</p>
          <button onClick={() => go('plans')}>See plans <ChevronRight /></button>
        </section>
      </aside>
    </div>
  </>
}
