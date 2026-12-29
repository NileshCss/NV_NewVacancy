import { useState } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronRight, Download,
  FileText, Globe2, MapPin, Search, Undo2, X
} from 'lucide-react'
import { downloadText, letter, resume } from './documents'

const calendar = date => new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const location = job => job.mode === 'Remote' ? 'US remote' : [job.city, job.mode, job.miles != null ? '~' + job.miles + ' mi (approx.)' : 'Distance unknown'].filter(Boolean).join(' · ')
const status = { review: 'Needs review', ready: 'Ready', skipped: 'Skipped' }

function Mark({ job }) {
  return <span aria-hidden="true" className={'n27-mark n27-tint' + (job.company.charCodeAt(0) % 4)}>
    {job.company.slice(0, 1)}
  </span>
}

export function Job({ job, onOpen }) {
  return <button className="n27-job" onClick={onOpen}>
    <Mark job={job} />
    <span className="n27-copy">
      <strong>{job.title}</strong>
      <span>{job.company}</span>
      <small>{location(job)}</small>
    </span>
    <span className="n27-job-end">
      <b className="n27-score">{job.score}% match</b>
      <small>{job.attempt ? job.attempt.status : job.decision === 'review' ? 'Closes ' + calendar(job.closes_at) : status[job.decision]}</small>
    </span>
    <ChevronRight />
  </button>
}

export function JobList({ jobs, profile, review, open, edit }) {
  const [filter, setFilter] = useState(review ? 'review' : 'all')
  const options = review ? status : { all: 'All matches', nearby: 'Nearby', remote: 'Remote' }
  const visible = jobs.filter(job => {
    if (review) return !job.attempt && job.decision === filter
    if (job.decision === 'skipped') return false
    if (filter === 'nearby') return job.miles !== null && job.miles <= profile.radius
    return filter !== 'remote' || job.mode === 'Remote'
  })
  return <>
    <div className="n27-filters" role="group" aria-label="Filter openings">
      {Object.entries(options).map(([id, label]) => <button key={id} aria-pressed={filter === id}
        onClick={() => setFilter(id)}>{label}</button>)}
    </div>
    <section className="n27-box n27-list" aria-label="Open positions">
      {visible.map(job => <Job key={job.id} job={job} onOpen={() => open(job)} />)}
      {!visible.length && <div className="n27-empty">
        {review ? <Check /> : <Search />}
        <h3>{review ? 'No packets in this view' : 'No current matches here'}</h3>
        <p>{review ? 'Open a match to review its application packet.' : 'Try another filter or update your role and location preferences.'}</p>
        {!review && <button onClick={edit}>Edit preferences <ArrowRight /></button>}
      </div>}
    </section>
    <small className="n27-muted">{review ? 'Only open positions appear here. Marking a packet ready does not submit it.' :
      'Match scores use skill coverage (70%) and your target role (30%). Distances are approximate, measured between ZIP codes.'}</small>
  </>
}

export function Resume({ profile, email, edit }) {
  const text = resume(profile, email)
  return <section className="n27-box n27-document">
    <div className="n27-line">
      <h3><FileText /> Résumé</h3>
      <button onClick={edit}>Edit profile</button>
    </div>
    <pre>{text}</pre>
    <div className="n27-actions">
      <button className="n27-primary" onClick={() => downloadText('NewVacancy-resume.txt', text)}><Download /> Download résumé</button>
      <button onClick={() => window.print()}>Print / Save PDF</button>
    </div>
  </section>
}

export function Packet({ send, job, profile, email, decide, back, active, busy, demo }) {
  const draft = letter(profile, job)
  return <section className="n27-box n27-document">
    <button className="n27-back" onClick={back}><ArrowLeft /> Back to list</button>
    <div className="n27-line">
      <Mark job={job} />
      <div className="n27-copy"><strong>{job.title}</strong><span>{job.company}</span></div>
      <b className="n27-score">{job.score}% match</b>
    </div>
    <p className="n27-meta">{job.mode === 'Remote' ? <Globe2 /> : <MapPin />} {location(job)}</p>
    <p className="n27-meta"><CalendarDays /> Closes {new Date(job.closes_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} local time</p>
    {job.start_date && <p>Starts {new Date(job.start_date + 'T12:00:00').toLocaleDateString('en-US', { dateStyle: 'long' })}</p>}
    <h3>Why it matched</h3>
    <p>{job.role ? 'The role matches your target.' : 'Related through your skills.'}</p>
    <div className="n27-chips">{job.found.map(skill => <span key={skill}><Check />{skill}</span>)}</div>
    {job.missing.length > 0 && <p>Skills missing from your profile include {job.missing.join(', ')}.</p>}
    <h3>Draft cover note</h3>
    <pre>{draft}</pre>
    <details><summary>Review your résumé</summary><pre>{resume(profile, email)}</pre></details>
    <div className="n27-actions">
      <button onClick={() => downloadText('NewVacancy-packet.txt', draft + '\n\n' + resume(profile, email))}><Download /> Save packet</button>
      {!demo && job.url && <a href={job.url} rel="noopener noreferrer" target="_blank">Employer site <ArrowUpRight /></a>}
    </div>
    <hr />
    {job.attempt ? <div className="n27-banner" role="status">Application {job.attempt.status}
      {job.attempt.receipt && ' · '+job.attempt.receipt}
      {job.attempt.status==='uncertain' && ' · Check with the employer before taking any further action.'}</div> : <>
    <h3 role="status">{status[job.decision]}</h3>
    <p>{job.decidedAt && job.decision !== 'review' ? 'Updated ' + new Date(job.decidedAt).toLocaleString() + '. ' : ''}
      Mark ready saves a private checklist item. It does not send an application.</p>
    {send && job.decision!=='skipped' && <details>
      <summary>Approve a test submission</summary>
      <p>Send your approved name, email and résumé to {job.company}. The cover note stays private.</p>
      <button disabled={busy} className="n27-primary" onClick={send}>{demo?'Simulate application':'Approve and send test application'}</button>
    </details>}
    {!active ? <p>Your trial has ended. Review decisions are paused.</p> :
      <div className="n27-actions">
        {job.decision !== 'ready' && <button disabled={busy} className="n27-primary" onClick={() => decide('ready')}><Check /> Mark ready</button>}
        {job.decision !== 'skipped' && <button disabled={busy} onClick={() => decide('skipped')}><X /> Skip</button>}
        {job.decision !== 'review' && <button disabled={busy} onClick={() => decide('review')}><Undo2 /> Reopen</button>}
      </div>}
    </>}
  </section>
}
