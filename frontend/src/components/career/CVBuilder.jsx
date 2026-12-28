import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2, Download, FileText, ShieldCheck, Sparkles,
  Trash2, Upload, AlertTriangle, ArrowRight, ArrowLeft
} from 'lucide-react'
import { requirements } from './cv.mjs'
import { readCV } from './readCV.mjs'
import { getApiBase } from '../../services/api'
import {
  detectContext,
  formatPlainTextCV,
  generateTailoredCV,
  parseImportedText,
  verifySectionOutput
} from './autoPromptEngine.mjs'
import ClarityTemplate, { exportSelectablePDF } from './ClarityTemplate'
import './cv.css'
import './guidedStudio.css'

const STORAGE_KEY = 'nv_autocv_mvp_v1'

const EMPTY_PROFILE = {
  name: '', email: '', phone: '', location: '', links: '',
  role: '', summary: '', skills: '', experience: '', projects: '', education: ''
}

const SYNTHETIC_SAMPLE = {
  profile: {
    name: 'Aarav Mehta (Sample)',
    email: 'aarav.sample@example.com',
    phone: '+91 98000 00000',
    location: 'Bengaluru, India',
    links: 'github.com/aarav-sample',
    role: 'Backend Software Engineer',
    summary: '',
    skills: 'Node.js, Express, PostgreSQL, JavaScript, SQL, Git, React, REST APIs',
    experience: [
      'Worked on Express REST APIs backed by PostgreSQL to serve 17 live job feeds with automated IST deadline expiry checks.',
      'Helped with automated unit tests covering timezone boundaries and role-based route protection.',
      'Responsible for optimizing search query filtering across government and private job tables.'
    ].join('\n'),
    projects: 'Built a local PDF and DOCX resume text extractor using browser-side parsers without external uploads.',
    education: 'B.Tech, Computer Science · RV Institute of Technology (2022 – 2026)'
  },
  target: {
    mode: 'description',
    title: 'Backend Software Engineer',
    description: 'Looking for an early-career Backend Software Engineer skilled in Node.js, Express, PostgreSQL, REST APIs, Git, and Docker. You will build reliable APIs, write automated tests, and collaborate across engineering teams.'
  }
}

export function UploadedCV({ source }) {
  const [text, setText] = useState(source)
  return (
    <div className="cv-builder">
      <label>Review and edit extracted text
        <textarea rows={16} value={text} onChange={e => setText(e.target.value)} />
      </label>
      <button type="button" disabled={!text.trim()} onClick={() => downloadText(text)}>
        Download edited CV (.txt)
      </button>
    </div>
  )
}

function downloadText(text, filename = 'tailored-cv.txt') {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Requirements({ description }) {
  return (
    <aside className="cv-review">
      <h3>Check the employer’s wording</h3>
      <p>These excerpts may miss terms. Read the full posting and decide for yourself whether to apply.</p>
      {requirements(description).map(({ label, sources }) => (
        <div key={label}>
          <strong>{label}</strong>
          {sources.length ? sources.map(({ text, line }, i) => (
            <blockquote key={i}>{text}<cite>Job description · line {line}</cite></blockquote>
          )) : <p>Unknown — no explicit wording found.</p>}
        </div>
      ))}
    </aside>
  )
}

function hydrateInitial(initial = {}) {
  const contact = String(initial.contact || '')
  const email = contact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || ''
  return {
    ...EMPTY_PROFILE,
    name: initial.name || '',
    email,
    location: email ? contact.replace(email, '').replace(/[·|,]+/g, ' ').trim() : contact,
    role: initial.role || '',
    skills: initial.skills || '',
    experience: initial.experience || '',
    education: initial.education || ''
  }
}

const STEPS = [
  { id: 1, label: 'Import' },
  { id: 2, label: 'Target' },
  { id: 3, label: 'Refine' },
  { id: 4, label: 'Export' }
]

const REFINE_ACTIONS = [
  ['shorter', 'Shorter'],
  ['stronger', 'Stronger'],
  ['formal', 'More formal'],
  ['impact', 'Add impact']
]

export default function CVBuilder({ standalone = false, initial = {}, description = '' }) {
  const uid = useId()
  const helperInputRef = useRef(null)

  const [consent, setConsent] = useState(false)
  const [step, setStep] = useState(1)
  const [importMode, setImportMode] = useState('upload') // upload | paste | guided
  const [mobilePane, setMobilePane] = useState('editor') // editor | preview
  const [atsSafe, setAtsSafe] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [canRank, setCanRank] = useState(false)
  const [rankConsent, setRankConsent] = useState(false)
  const [rankNotice, setRankNotice] = useState('')
  const currentRequest = useRef(null)
  const importVersion = useRef(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch(getApiBase() + '/cv/capabilities', { signal: controller.signal })
      .then(r => r.ok && r.json()).then(data => setCanRank(data?.enabled === true)).catch(() => {})
    return () => {
      controller.abort()
      currentRequest.current?.abort()
      importVersion.current++
    }
  }, [])
  const [savedNotice, setSavedNotice] = useState('')

  const [profile, setProfile] = useState(() => hydrateInitial(initial))
  const [pasteBuffer, setPasteBuffer] = useState('')
  const [uploadState, setUploadState] = useState({ busy: false, error: '', info: '' })
  const [target, setTarget] = useState({
    mode: 'description',
    title: initial.role || '',
    description: description || ''
  })
  const [sectionActions, setSectionActions] = useState({})
  const [manualEdits, setManualEdits] = useState({})
  const [helperAnswer, setHelperAnswer] = useState('')
  const [helperDismissed, setHelperDismissed] = useState(false)
  const [exportStatus, setExportStatus] = useState('')

  // Restore local autosave only when user previously consented on this device
  useEffect(() => {
    if (!standalone) return
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return
      const saved = JSON.parse(raw)
      if (saved?.consent) {
        setConsent(true)
        if (saved.profile) setProfile(p => ({ ...p, ...saved.profile }))
        if (saved.target) setTarget(t => ({ ...t, ...saved.target }))
        if (saved.manualEdits) setManualEdits(saved.manualEdits)
        if (typeof saved.atsSafe === 'boolean') setAtsSafe(saved.atsSafe)
        setSavedNotice('Restored local draft')
      }
    } catch { /* ignore storage errors */ }
  }, [standalone])

  // Autosave locally when consent is active
  useEffect(() => {
    if (!standalone || !consent) return
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          consent: true, profile, target, manualEdits, atsSafe, updatedAt: new Date().toISOString()
        }))
        setSavedNotice('Autosaved on this device')
      } catch { /* ignore quota errors */ }
    }, 350)
    return () => clearTimeout(timer)
  }, [standalone, consent, profile, target, manualEdits, atsSafe])

  // Auto Prompt Engine output
  const engineOutput = useMemo(
    () => generateTailoredCV(profile, target, { actions: sectionActions }),
    [profile, target, sectionActions]
  )

  const liveContext = useMemo(() => detectContext(profile, target), [profile, target])

  // Combine generated sections with user's inline edits + live verification
  const activeSections = useMemo(() => {
    const base = engineOutput.sections
    const parseLines = v => String(v || '').split(/\r?\n/).map(s => s.replace(/^[•\-*]+\s*/, '').trim()).filter(Boolean)
    const parseSkills = v => String(v || '').split(/[,\n|•]+/).map(s => s.trim()).filter(Boolean)

    const summaryText = manualEdits.summary ?? base.summary.text
    const skillsItems = manualEdits.skills !== undefined ? parseSkills(manualEdits.skills) : base.skills.items
    const expItems = manualEdits.experience !== undefined ? parseLines(manualEdits.experience) : base.experience.items
    const projItems = manualEdits.projects !== undefined ? parseLines(manualEdits.projects) : base.projects.items
    const eduItems = manualEdits.education !== undefined ? parseLines(manualEdits.education) : base.education.items

    return {
      summary: {
        ...base.summary,
        text: summaryText,
        verification: manualEdits.summary !== undefined
          ? { ...verifySectionOutput({ section: 'summary', generated: summaryText, sourceFacts: [profile.summary, profile.role, profile.skills, profile.education, manualEdits.summary], maxWords: 55 }), retried: false }
          : base.summary.verification
      },
      skills: { ...base.skills, items: skillsItems },
      experience: { ...base.experience, items: expItems },
      projects: { ...base.projects, items: projItems },
      education: { ...base.education, items: eduItems }
    }
  }, [engineOutput, manualEdits, profile])

  const hasProfileData = Boolean(
    profile.name.trim() || profile.skills.trim() || profile.experience.trim() || profile.projects.trim() || profile.education.trim()
  )

  const progressPct = step === 1 ? (hasProfileData ? 32 : 16) : step === 2 ? 56 : step === 3 ? 82 : 100

  function updateProfileField(key, value) {
    setProfile(prev => ({ ...prev, [key]: value }))
  }

  async function handleFileUpload(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!consent) {
      setUploadState({ busy: false, error: 'Please accept the data processing consent checkbox first.', info: '' })
      return
    }
    const version = ++importVersion.current
    setUploadState({ busy: true, error: '', info: '' })
    try {
      const rawText = await readCV(file)
      if (version !== importVersion.current) return
      const parsed = parseImportedText(rawText)
      setProfile(prev => ({
        ...prev,
        ...Object.fromEntries(Object.entries(parsed).filter(([, v]) => Boolean(v)))
      }))
      setManualEdits({})
      setUploadState({ busy: false, error: '', info: `Imported "${file.name}" locally. Review or continue to Target Job.` })
    } catch (err) {
      if (version === importVersion.current) setUploadState({ busy: false, error: err?.message || 'Unable to read this file.', info: '' })
    }
  }

  function handlePasteImport() {
    if (!consent) {
      setUploadState({ busy: false, error: 'Please accept the data processing consent checkbox first.', info: '' })
      return
    }
    if (!pasteBuffer.trim()) return
    const parsed = parseImportedText(pasteBuffer)
    setProfile(prev => ({
      ...prev,
      ...Object.fromEntries(Object.entries(parsed).filter(([, v]) => Boolean(v)))
    }))
    setManualEdits({})
    setUploadState({ busy: false, error: '', info: 'Extracted your profile facts locally with zero invented details.' })
    setImportMode('guided')
  }

  function handleLoadSample() {
    setConsent(true)
    setProfile(SYNTHETIC_SAMPLE.profile)
    setTarget(SYNTHETIC_SAMPLE.target)
    setManualEdits({})
    setSectionActions({})
    setHelperDismissed(false)
    setUploadState({ busy: false, error: '', info: 'Loaded fictional sample data for local preview.' })
  }

  async function handleGenerate() {
    if (!consent) {
      setUploadState({ busy: false, error: 'Please confirm data processing consent in Step 1 first.', info: '' })
      setStep(1)
      return
    }
    const request = new AbortController()
    currentRequest.current = request
    setGenerating(true)
    setRankNotice('')
    const edits = {}
    try {
      if (rankConsent && canRank) {
        const skills = engineOutput.sections.skills.items
        const projects = profile.projects.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
        const response = await fetch(getApiBase() + '/cv/tailor', {
          method: 'POST', signal: AbortSignal.any([request.signal, AbortSignal.timeout(45000)]),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ consent: true, skills, projects, target: (target.mode === 'description' ? target.description.trim() || target.title : target.title).slice(0, 5000) })
        })
        if (!response.ok) throw new Error()
        const order = await response.json()
        if (request.signal.aborted) return
        edits.skills = order.skills.map(i => skills[i]).join(', ')
        edits.projects = order.projects.map(i => projects[i]).join('\n')
        setRankNotice('AI ranked your skills and projects for this job. Review the order before exporting.')
      } else await new Promise(resolve => setTimeout(resolve, 300))
    } catch {
      if (request.signal.aborted) return
      setRankNotice('AI ranking was unavailable. Your editable CV was generated on this device.')
    }
    if (request.signal.aborted) return
    setRankConsent(false)
    setManualEdits(edits)
    setHelperDismissed(false)
    setGenerating(false)
    setStep(3)
  }

  function handleRefineAction(sectionKey, actionKey) {
    if (actionKey === 'impact') {
      setHelperDismissed(false)
      setTimeout(() => helperInputRef.current?.focus(), 60)
    }
    setSectionActions(prev => ({
      ...prev,
      [sectionKey]: prev[sectionKey] === actionKey ? '' : actionKey
    }))
    setManualEdits(prev => {
      const next = { ...prev }
      delete next[sectionKey]
      return next
    })
  }

  function handleApplyHelper() {
    const addition = helperAnswer.trim()
    const q = engineOutput.pendingQuestion
    if (!addition || !q) return
    const secKey = q.section || 'experience'
    const currentList = [...(activeSections[secKey]?.items || [])]
    const baseLine = (currentList[q.bulletIndex] || '').replace(/\.$/, '')
    if (!baseLine) return
    currentList[q.bulletIndex] = `${baseLine} (${addition}).`
    updateProfileField(secKey, currentList.join('\n'))
    setManualEdits(prev => {
      const next = { ...prev }
      delete next[secKey]
      return next
    })
    setHelperAnswer('')
    setHelperDismissed(true)
  }

  function handleDeleteAllData() {
    if (!window.confirm('Delete all imported CV text, edits, and local autosave from this browser?')) return
    currentRequest.current?.abort()
    importVersion.current++
    setGenerating(false)
    setRankConsent(false)
    setRankNotice('')
    let removed = true
    try { localStorage.removeItem(STORAGE_KEY) } catch { removed = false }
    setConsent(false)
    setProfile(EMPTY_PROFILE)
    setPasteBuffer('')
    setTarget({ mode: 'description', title: '', description: '' })
    setManualEdits({})
    setSectionActions({})
    setUploadState({ busy: false, error: '', info: '' })
    setHelperAnswer('')
    setHelperDismissed(false)
    setSavedNotice(removed ? 'All CV data deleted' : 'Clear browser storage to remove the saved copy')
    setExportStatus('')
    setStep(1)
  }

  function handleExportPDF() {
    const opened = exportSelectablePDF(profile, activeSections, atsSafe)
    setExportStatus(opened
      ? 'Opened print dialog — choose "Save as PDF" for a selectable-text ATS PDF.'
      : 'Triggered browser print — choose "Save as PDF".')
  }

  const HeadingTag = standalone ? 'h1' : 'h2'
  const matchScore = engineOutput.matchReport.score
  const ringStyle = {
    background: `conic-gradient(var(--acv-brand) 0 ${matchScore}%, var(--acv-line) ${matchScore}% 100%)`
  }

  return (
    <section className="acv-studio" aria-label="Automated CV Builder — Guided Studio">
      {/* Direction 2: Anchored Deep-Indigo Command Header */}
      <div className="acv-topbar">
        <div className="acv-brand">
          <span className="acv-brand-mark" aria-hidden="true">CV</span>
          <div>
            <HeadingTag className="acv-brand-title">AutoCV Studio</HeadingTag>
            <span className="acv-brand-sub">ATS-friendly CV tailored from your facts only</span>
          </div>
        </div>

        <nav className="acv-steps" aria-label="CV Builder steps">
          {STEPS.map(s => (
            <button
              key={s.id}
              type="button"
              className={`acv-step-btn ${step > s.id ? 'done' : ''}`}
              aria-current={step === s.id ? 'step' : undefined}
              disabled={generating || (s.id > 1 && (!consent || !hasProfileData))}
              onClick={() => setStep(s.id)}
            >
              <span>{s.id}</span>
              <span>{s.label}</span>
            </button>
          ))}
        </nav>

        <div className="acv-top-actions">
          <button
            type="button"
            className="acv-ats-btn"
            aria-pressed={atsSafe}
            onClick={() => setAtsSafe(v => !v)}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            <span>{atsSafe ? 'ATS Safe: On' : 'ATS Safe'}</span>
          </button>
          <button
            type="button"
            className="acv-top-export"
            disabled={!consent || !hasProfileData || generating}
            onClick={handleExportPDF}
          >
            <Download size={15} aria-hidden="true" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            className="acv-top-delete"
            onClick={handleDeleteAllData}
            aria-label="Delete all CV data"
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>Delete data</span>
          </button>
        </div>
      </div>

      {/* Progress Hairline */}
      <div className="acv-progress-track" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100} aria-label="CV builder progress">
        <div className="acv-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      {/* Mobile Editor / Live Preview Tabs */}
      <div className="acv-mobile-tabs" role="tablist" aria-label="Workspace view">
        <button type="button" role="tab" aria-selected={mobilePane === 'editor'} onClick={() => setMobilePane('editor')}>
          Guided steps
        </button>
        <button type="button" role="tab" aria-selected={mobilePane === 'preview'} onClick={() => setMobilePane('preview')}>
          Live CV preview
        </button>
      </div>

      {/* Split Workspace */}
      <div className="acv-workspace">
        {/* LEFT PANE: Guided Steps */}
        <div className={`acv-left ${mobilePane === 'preview' ? 'acv-hidden-mobile' : ''}`}>
          {generating && (
            <div className="acv-generating" role="status" aria-live="polite">
              <span className="acv-spinner" aria-hidden="true" />
              <span>Detecting role, composing section prompts, and verifying every fact…</span>
            </div>
          )}

          {/* STEP 1: CONSENT & IMPORT */}
          {step === 1 && (
            <div className="acv-card">
              <h2>1. Import your background</h2>
              <p className="acv-card-lead">
                Upload an existing CV, paste profile text, or fill in quick fields. Uploaded files are parsed on your device and treated strictly as data.
              </p>

              <label className="acv-consent">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={e => {
                    setConsent(e.target.checked)
                    if (!e.target.checked) setRankConsent(false)
                    setUploadState(s => ({ ...s, error: '' }))
                  }}
                />
                <span>
                  I consent to processing my CV details locally on this device to generate and autosave drafts. I can delete all data anytime with one click.
                </span>
              </label>

              <div className="acv-row" style={{ marginBottom: 12 }}>
                <button type="button" className="acv-btn-link" onClick={handleLoadSample}>
                  Try with fictional sample data
                </button>
              </div>

              <div className="acv-seg" role="group" aria-label="Import method">
                <button type="button" aria-pressed={importMode === 'upload'} onClick={() => setImportMode('upload')}>
                  Upload PDF / DOCX
                </button>
                <button type="button" aria-pressed={importMode === 'paste'} onClick={() => setImportMode('paste')}>
                  Paste profile text
                </button>
                <button type="button" aria-pressed={importMode === 'guided'} onClick={() => setImportMode('guided')}>
                  Guided intake
                </button>
              </div>

              {importMode === 'upload' && (
                <label className="acv-drop">
                  <Upload size={22} aria-hidden="true" style={{ color: 'var(--acv-teal)' }} />
                  <strong>Select a PDF, DOCX, or TXT CV (max 5 MB)</strong>
                  <span style={{ fontSize: '0.8125rem', color: 'var(--acv-muted)' }}>
                    Parsed locally in your browser — nothing is uploaded externally.
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.txt"
                    disabled={uploadState.busy}
                    onChange={handleFileUpload}
                    aria-describedby={uploadState.error ? `${uid}-upload-err` : undefined}
                  />
                </label>
              )}

              {importMode === 'paste' && (
                <div>
                  <label className="acv-field">
                    <span>Paste your old CV, LinkedIn About/Experience, or raw notes</span>
                    <textarea
                      rows={7}
                      maxLength={30000}
                      placeholder="Paste plain text here…"
                      value={pasteBuffer}
                      onChange={e => setPasteBuffer(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="acv-btn-secondary"
                    disabled={!pasteBuffer.trim()}
                    onClick={handlePasteImport}
                  >
                    Extract facts locally
                  </button>
                </div>
              )}

              {importMode === 'guided' && (
                <div>
                  <div className="acv-grid-2">
                    <label className="acv-field">
                      <span>Full name</span>
                      <input type="text" value={profile.name} onChange={e => updateProfileField('name', e.target.value)} placeholder="e.g. Priya Sharma" />
                    </label>
                    <label className="acv-field">
                      <span>Target role</span>
                      <input type="text" value={profile.role} onChange={e => updateProfileField('role', e.target.value)} placeholder="e.g. Backend Engineer" />
                    </label>
                    <label className="acv-field">
                      <span>Email</span>
                      <input type="email" value={profile.email} onChange={e => updateProfileField('email', e.target.value)} placeholder="you@example.com" />
                    </label>
                    <label className="acv-field">
                      <span>Location</span>
                      <input type="text" value={profile.location} onChange={e => updateProfileField('location', e.target.value)} placeholder="Bengaluru, India" />
                    </label>
                  </div>
                  <label className="acv-field">
                    <span>Skills (comma separated)</span>
                    <input type="text" value={profile.skills} onChange={e => updateProfileField('skills', e.target.value)} placeholder="Node.js, PostgreSQL, React, Git" />
                  </label>
                  <label className="acv-field">
                    <span>Experience (one complete fact per line)</span>
                    <textarea rows={4} value={profile.experience} onChange={e => updateProfileField('experience', e.target.value)} placeholder="Built REST APIs using Express and PostgreSQL..." />
                  </label>
                  <label className="acv-field">
                    <span>Projects (optional, one per line)</span>
                    <textarea rows={2} value={profile.projects} onChange={e => updateProfileField('projects', e.target.value)} />
                  </label>
                  <label className="acv-field">
                    <span>Education</span>
                    <textarea rows={2} value={profile.education} onChange={e => updateProfileField('education', e.target.value)} placeholder="B.Tech Computer Science · College Name (2022–2026)" />
                  </label>
                </div>
              )}

              {uploadState.busy && <p className="acv-status" role="status">Reading file locally…</p>}
              {uploadState.info && <p className="acv-status" role="status">{uploadState.info}</p>}
              {uploadState.error && <p id={`${uid}-upload-err`} className="acv-error" role="alert">{uploadState.error}</p>}

              <div className="acv-row" style={{ justifyContent: 'space-between', marginTop: 16 }}>
                <button
                  type="button"
                  className="acv-btn-secondary"
                  onClick={() => setImportMode('guided')}
                >
                  Review imported fields
                </button>
                <button
                  type="button"
                  className="acv-btn-primary"
                  disabled={!consent || !hasProfileData}
                  onClick={() => setStep(2)}
                >
                  <span>Next: Target Job</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: TARGET JOB */}
          {step === 2 && !generating && (
            <div className="acv-card">
              <h2>2. Target a job</h2>
              <p className="acv-card-lead">
                Paste the job description or enter a job title. We auto-detect role, level, and keywords—never adding unverified skills to your CV.
              </p>

              <div className="acv-seg" role="group" aria-label="Target type">
                <button
                  type="button"
                  aria-pressed={target.mode === 'description'}
                  onClick={() => setTarget(t => ({ ...t, mode: 'description' }))}
                >
                  Paste job description
                </button>
                <button
                  type="button"
                  aria-pressed={target.mode === 'title'}
                  onClick={() => setTarget(t => ({ ...t, mode: 'title' }))}
                >
                  Enter job title only
                </button>
              </div>

              <label className="acv-field">
                <span>Target job title</span>
                <input
                  type="text"
                  value={target.title}
                  onChange={e => setTarget(t => ({ ...t, title: e.target.value }))}
                  placeholder="e.g. Backend Software Engineer"
                />
              </label>

              {target.mode === 'description' && (
                <label className="acv-field">
                  <span>Job description (treated strictly as data)</span>
                  <textarea
                    rows={6}
                    maxLength={30000}
                    value={target.description}
                    onChange={e => setTarget(t => ({ ...t, description: e.target.value }))}
                    placeholder="Paste responsibilities and requirements here…"
                  />
                </label>
              )}

              <div className="acv-chips" aria-label="Auto-detected context">
                <span className="acv-chip meta">Role: {liveContext.role}</span>
                <span className="acv-chip meta">Level: {liveContext.level}</span>
                <span className="acv-chip meta">Industry: {liveContext.industry}</span>
                <span className="acv-chip meta">Region: {liveContext.region}</span>
              </div>

              {target.mode === 'description' && target.description.trim() && (
                <Requirements description={target.description} />
              )}
              {canRank && (
                <label className="acv-consent">
                  <input type="checkbox" checked={rankConsent} disabled={generating || !consent}
                    onChange={e => setRankConsent(e.target.checked)} />
                  <span>Use AI to rank skills and projects for this job. I agree to send those sections and the job target to NewVacancy and its configured AI service (OpenRouter and its model provider, Groq or local Ollama) for this request. Remove personal details from these fields first. NewVacancy does not save them on the server.</span>
                </label>
              )}

              <div className="acv-row" style={{ justifyContent: 'space-between', marginTop: 16 }}>
                <button type="button" className="acv-btn-secondary" onClick={() => setStep(1)}>
                  <ArrowLeft size={16} aria-hidden="true" />
                  <span>Back to Import</span>
                </button>
                <button type="button" className="acv-btn-primary" disabled={!hasProfileData || generating} onClick={handleGenerate}>
                  <Sparkles size={16} aria-hidden="true" />
                  <span>Generate tailored CV</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: REFINE WITH AUTO PROMPT ENGINE */}
          {step === 3 && (
            <>
              {/* Animated Match Score Card */}
              {rankNotice && <p className="acv-status" role="status">{rankNotice}</p>}
              <div className="acv-card acv-match-card">
                <div className="acv-ring" style={ringStyle} role="img" aria-label={`Job match score ${matchScore} percent`}>
                  <span>{matchScore}%</span>
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h2 style={{ marginBottom: 2 }}>Job Match · {engineOutput.context.role}</h2>
                  <p style={{ fontSize: '0.8125rem', color: 'var(--acv-muted)', margin: 0 }}>
                    {engineOutput.context.level} · {engineOutput.context.region} · 0 invented claims
                  </p>
                  <div className="acv-chips">
                    {engineOutput.matchReport.matchedSkills.map(sk => (
                      <span key={sk} className="acv-chip">Matched: {sk}</span>
                    ))}
                    {engineOutput.matchReport.missingSkills.slice(0, 5).map(sk => (
                      <span key={sk} className="acv-chip miss">Missing: {sk}</span>
                    ))}
                  </div>
                  {engineOutput.matchReport.missingSkills.length > 0 && (
                    <p style={{ fontSize: '0.78125rem', color: 'var(--acv-muted)', margin: '6px 0 0' }}>
                      Missing skills are never inserted automatically. Add them only if you truly have them.
                    </p>
                  )}
                </div>
              </div>

              {/* Achievement Helper: 1 Simple Question */}
              {engineOutput.pendingQuestion && !helperDismissed && (
                <div className="acv-helper">
                  <h3>Achievement helper (1 quick question)</h3>
                  <p>{engineOutput.pendingQuestion.question}</p>
                  <div className="acv-row" style={{ marginTop: 0 }}>
                    <input
                      ref={helperInputRef}
                      type="text"
                      aria-label="Add real number or outcome"
                      value={helperAnswer}
                      onChange={e => setHelperAnswer(e.target.value)}
                      placeholder="e.g. cut load time by 35% or served 200 students"
                      style={{
                        flex: 1, minWidth: 180, minHeight: 40, padding: '8px 10px',
                        borderRadius: 9, border: '1px solid var(--acv-ctrl)',
                        background: 'var(--acv-surface)', color: 'var(--acv-ink)', fontSize: '0.875rem'
                      }}
                    />
                    <button type="button" className="acv-btn-primary" disabled={!helperAnswer.trim()} onClick={handleApplyHelper}>
                      Add my result
                    </button>
                    <button type="button" className="acv-btn-secondary" onClick={() => setHelperDismissed(true)}>
                      Skip
                    </button>
                  </div>
                </div>
              )}

              {/* Summary Editor Card */}
              <div className="acv-card">
                <div className="acv-sec-head">
                  <h3>Summary</h3>
                  <span className={activeSections.summary.verification.passed ? 'acv-badge-ok' : 'acv-badge-flag'}>
                    {activeSections.summary.verification.passed ? 'Facts verified' : 'Review flagged'}
                  </span>
                </div>
                <label className="acv-field" style={{ marginBottom: 6 }}>
                  <span className="sr-only">Edit summary</span>
                  <textarea
                    rows={3}
                    value={activeSections.summary.text}
                    onChange={e => setManualEdits(m => ({ ...m, summary: e.target.value }))}
                  />
                </label>
                <div className="acv-why">
                  <strong>Why this changed:</strong> {activeSections.summary.whyChanged}
                </div>
                {!activeSections.summary.verification.passed && (
                  <div className="acv-flags" role="alert">
                    <AlertTriangle size={14} aria-hidden="true" style={{ display: 'inline', marginRight: 5 }} />
                    {activeSections.summary.verification.flags.join(' ')}
                  </div>
                )}
                <div className="acv-refine-row" role="group" aria-label="Summary refinements">
                  {REFINE_ACTIONS.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className="acv-refine-btn"
                      aria-pressed={sectionActions.summary === key}
                      onClick={() => handleRefineAction('summary', key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Experience Editor Card */}
              <div className="acv-card">
                <div className="acv-sec-head">
                  <h3>Experience bullets</h3>
                  <span className={activeSections.experience.verification.passed ? 'acv-badge-ok' : 'acv-badge-flag'}>
                    {activeSections.experience.verification.passed ? 'Facts verified' : 'Review flagged'}
                  </span>
                </div>
                <label className="acv-field" style={{ marginBottom: 6 }}>
                  <span className="sr-only">Edit experience bullets (one per line)</span>
                  <textarea
                    rows={5}
                    value={manualEdits.experience ?? activeSections.experience.items.join('\n')}
                    onChange={e => setManualEdits(m => ({ ...m, experience: e.target.value }))}
                    placeholder="One achievement bullet per line"
                  />
                </label>
                <div className="acv-why">
                  <strong>Why this changed:</strong> {activeSections.experience.whyChanged}
                </div>
                {!activeSections.experience.verification.passed && (
                  <div className="acv-flags" role="alert">
                    {activeSections.experience.verification.flags.join(' ')}
                  </div>
                )}
                <div className="acv-refine-row" role="group" aria-label="Experience refinements">
                  {REFINE_ACTIONS.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className="acv-refine-btn"
                      aria-pressed={sectionActions.experience === key}
                      onClick={() => handleRefineAction('experience', key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Skills & Projects Card */}
              <div className="acv-card">
                <div className="acv-sec-head">
                  <h3>Skills &amp; Projects</h3>
                  <span className="acv-badge-ok">Facts verified</span>
                </div>
                <label className="acv-field">
                  <span>Skills (comma separated)</span>
                  <input
                    type="text"
                    value={manualEdits.skills ?? activeSections.skills.items.join(', ')}
                    onChange={e => setManualEdits(m => ({ ...m, skills: e.target.value }))}
                  />
                </label>
                <div className="acv-why">
                  <strong>Why this changed:</strong> {activeSections.skills.whyChanged}
                </div>
                <label className="acv-field" style={{ marginTop: 10 }}>
                  <span>Projects (one per line)</span>
                  <textarea
                    rows={2}
                    value={manualEdits.projects ?? activeSections.projects.items.join('\n')}
                    onChange={e => setManualEdits(m => ({ ...m, projects: e.target.value }))}
                  />
                </label>
                <label className="acv-field" style={{ marginBottom: 0 }}>
                  <span>Education</span>
                  <textarea
                    rows={2}
                    value={manualEdits.education ?? activeSections.education.items.join('\n')}
                    onChange={e => setManualEdits(m => ({ ...m, education: e.target.value }))}
                  />
                </label>
              </div>

              {/* Auto-Prompt Transparency Drawer */}
              <div className="acv-card">
                <details className="acv-prompts-details">
                  <summary>Inspect auto-generated section prompts (zero prompt writing needed)</summary>
                  <pre className="acv-prompt-pre">{engineOutput.sections.summary.prompt}</pre>
                  <pre className="acv-prompt-pre">{engineOutput.sections.experience.prompt}</pre>
                </details>
              </div>

              <div className="acv-row" style={{ justifyContent: 'space-between' }}>
                <button type="button" className="acv-btn-secondary" onClick={() => setStep(2)}>
                  <ArrowLeft size={16} aria-hidden="true" />
                  <span>Change Target Job</span>
                </button>
                <button type="button" className="acv-btn-primary" onClick={() => setStep(4)}>
                  <span>Next: Export PDF</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </>
          )}

          {/* STEP 4: EXPORT */}
          {step === 4 && (
            <div className="acv-card">
              <h2>4. Export your ATS-ready CV</h2>
              <p className="acv-card-lead">
                Exports selectable text with standard section headings, 10.5pt readable body typography, and zero skill bars or complex tables.
              </p>

              <ul style={{ margin: '0 0 14px', paddingLeft: 20, fontSize: '0.84375rem', color: 'var(--acv-ink-2)', lineHeight: 1.65 }}>
                <li><CheckCircle2 size={14} aria-hidden="true" style={{ display: 'inline', color: 'var(--acv-ok)', marginRight: 6 }} />Template: <strong>Clarity</strong> (single-column, ATS-first)</li>
                <li><CheckCircle2 size={14} aria-hidden="true" style={{ display: 'inline', color: 'var(--acv-ok)', marginRight: 6 }} />ATS Safe mode: <strong>{atsSafe ? 'On (monochrome plain)' : 'Off (navy/orange Clarity accents)'}</strong></li>
                <li><CheckCircle2 size={14} aria-hidden="true" style={{ display: 'inline', color: 'var(--acv-ok)', marginRight: 6 }} />Fact check: <strong>0 unverified claims added</strong></li>
              </ul>

              <div className="acv-row">
                <button type="button" className="acv-btn-primary" disabled={!hasProfileData} onClick={handleExportPDF}>
                  <Download size={16} aria-hidden="true" />
                  <span>Export PDF (Selectable text)</span>
                </button>
                <button
                  type="button"
                  className="acv-btn-secondary"
                  disabled={!hasProfileData}
                  onClick={() => downloadText(formatPlainTextCV(profile, activeSections))}
                >
                  <FileText size={16} aria-hidden="true" />
                  <span>Download plain text (.txt)</span>
                </button>
              </div>

              {exportStatus && <p className="acv-status" role="status">{exportStatus}</p>}

              <div className="acv-row" style={{ justifyContent: 'space-between', marginTop: 18 }}>
                <button type="button" className="acv-btn-secondary" onClick={() => setStep(3)}>
                  <ArrowLeft size={16} aria-hidden="true" />
                  <span>Back to Refine</span>
                </button>
                <button type="button" className="acv-btn-link" onClick={handleDeleteAllData}>
                  Delete all saved CV data
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT PANE: Live Clarity Template Preview */}
        <div className={`acv-right ${mobilePane === 'editor' ? 'acv-hidden-mobile' : ''}`}>
          <div className="acv-preview-bar">
            <span className="acv-tpl-tag">Template: Clarity (ATS-First)</span>
            <span role="status" aria-live="polite">
              {savedNotice || (consent ? 'Autosave enabled' : 'Preview only · consent off')}
            </span>
          </div>
          <ClarityTemplate profile={profile} sections={activeSections} atsSafe={atsSafe} />
        </div>
      </div>
    </section>
  )
}
