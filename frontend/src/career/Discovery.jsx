import { useState } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronRight, Download,
  FileText, Globe2, MapPin, Search, Undo2, X
} from 'lucide-react'
import { downloadText, letter, resume } from './documents'
import { atsGapSummary, createResumeVersion, diffLines, packetRevisionHash } from '../../../shared/resume.mjs'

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
  const baseText = resume(profile, email)
  const [draft, setDraft] = useState(baseText)
  const [versions, setVersions] = useState([])
  const [note, setNote] = useState('')
  const saveSnapshot = () => {
    try {
      setVersions(prev => createResumeVersion(prev, draft, 'Draft ' + (prev.length + 1)))
      setNote('Saved version snapshot in this session.')
    } catch (err) {
      setNote(err.message)
    }
  }
  return <section className="n27-box n27-document">
    <div className="n27-line">
      <h3><FileText /> Résumé</h3>
      <button onClick={edit}>Edit profile</button>
    </div>
    <label htmlFor="n27-resume-editor" className="n27-muted">Editable factual draft (changes stay private to this session)</label>
    <textarea id="n27-resume-editor" rows={12} value={draft} onChange={e => setDraft(e.target.value)}
      style={{ width: '100%', fontFamily: 'monospace', marginTop: 8, padding: 10, borderRadius: 8, border: '1px solid var(--border)' }} />
    {note && <p className="n27-muted" role="status">{note}</p>}
    <div className="n27-actions">
      <button className="n27-primary" onClick={() => downloadText('NewVacancy-resume.txt', draft)}><Download /> Download résumé</button>
      <button onClick={saveSnapshot}>Save version</button>
      <button onClick={() => { setDraft(baseText); setNote('Reset to profile facts.') }}>Reset</button>
      <button onClick={() => window.print()}>Print / Save PDF</button>
    </div>
    {versions.length > 0 && <details style={{ marginTop: 12 }}>
      <summary>Version history ({versions.length})</summary>
      <ul>{versions.map(v => <li key={v.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
        <span>{v.label} · {new Date(v.savedAt).toLocaleTimeString()}</span>
        <button type="button" onClick={() => { setDraft(v.text); setNote('Restored ' + v.label + '.') }}>Restore</button>
        <button type="button" onClick={() => setVersions(prev => prev.filter(x => x.id !== v.id))}>Delete</button>
      </li>)}</ul>
    </details>}
  </section>
}

export function Packet({ send, job, profile, email, decide, back, active, busy, demo }) {
  const baseDraft = letter(profile, job)
  const [noteText, setNoteText] = useState(baseDraft)
  const [rejected, setRejected] = useState(false)
  const gaps = atsGapSummary(profile, job)
  const changes = diffLines(baseDraft, noteText)
  const pktHash = packetRevisionHash(profile, job, noteText)
  const resumeText = resume(profile, email)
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
    {gaps.missing.length > 0 && <p>{gaps.note}</p>}
    <h3>Draft cover note</h3>
    <small className="n27-muted">Approval hash: <code>{pktHash}</code> · Deterministic fallback active when AI is unavailable</small>
    <textarea aria-label="Draft cover note" rows={8} value={noteText} onChange={e => { setRejected(false); setNoteText(e.target.value) }}
      style={{ width: '100%', fontFamily: 'monospace', marginTop: 6, padding: 10, borderRadius: 8, border: '1px solid var(--border)' }} />
    <div className="n27-actions">
      <button type="button" onClick={() => { setNoteText(baseDraft); setRejected(false) }}>Regenerate base note</button>
      <button type="button" onClick={() => setRejected(true)}>Reject draft</button>
    </div>
    {rejected && <p className="n27-muted" role="status">Draft rejected — regenerate or edit before approving.</p>}
    {changes.length > 0 && <details style={{ marginTop: 8 }}>
      <summary>Review diff ({changes.length} {changes.length === 1 ? 'change' : 'changes'})</summary>
      <pre>{changes.map(c => (c.kind === 'added' ? '+ ' : '- ') + c.text).join('\n')}</pre>
    </details>}
    <details><summary>Review your résumé</summary><pre>{resumeText}</pre></details>
    <div className="n27-actions">
      <button onClick={() => downloadText('NewVacancy-packet.txt', noteText + '\n\n' + resumeText)}><Download /> Save packet</button>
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
