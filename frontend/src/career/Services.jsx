import { useState } from 'react'
import { Bell, Check, Pause, Sparkles, ArrowUpRight } from 'lucide-react'
import { resume, downloadText } from './documents'

const rates = { week: '$5.50', month: '$19.50', year: '$215.50' }

export function Plans({ data, api, demo }) {
  const [choice, choose] = useState('month')
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const bill = data?.billing
  const enabled = data?.features?.billing
  const existing = bill && !['none','canceled','incomplete_expired'].includes(bill.status)
  async function open(action) {
    setBusy(true)
    report('')
    try {
      const {url} = await api.billing(action,choice,agree)
      const target = new URL(url)
      if (!['https://checkout.stripe.com','https://billing.stripe.com'].includes(target.origin)) throw new Error('Invalid billing link.')
      window.location.assign(target.href)
    } catch (err) { report(err.message) }
    finally { setBusy(false) }
  }
  return <section className="n27-plans">
    <div className="n27-label">After the trial · USD</div>
    <h2>Choose your own pace.</h2>
    <p>{enabled ? 'Stripe test mode. Only use test payment details.' : 'Preview prices. No payments are collected here.'}</p>
    <div className="n27-rates">
      {Object.entries(rates).map(([key, price]) => enabled && !existing ?
        <button key={key} aria-pressed={choice===key} onClick={()=>{choose(key); setAgree(false)}}>
          <strong>{price}</strong> / {key}
        </button> : <div className="n27-box" key={key}><strong>{price}</strong> / {key}</div>)}
    </div>
    {existing && <p className="n27-banner">{rates[bill.plan]} per {bill.plan} · {bill.status} · {bill.renewing ? 'Renews automatically' : 'Automatic renewal off'}</p>}
    {enabled && !existing && (bill.waiting ?
      <p className="n27-banner">Your trial ends soon. Come back after it ends to subscribe without losing free time.</p> :
      <div className="n27-panel">
        <label className="n27-consent"><input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/>
          I agree to {rates[choice]} every {choice}, starting {data.trial.active ? new Date(data.trial.ends).toLocaleString() : 'at checkout'}.
          It renews automatically until I cancel in Manage billing.</label>
        <button className="n27-primary" disabled={!agree||busy} onClick={()=>open('checkout')}>Continue to test checkout <ArrowUpRight /></button>
      </div>)}
    {bill?.portal && enabled && <button disabled={busy} onClick={()=>open('portal')}>Manage billing or cancel <ArrowUpRight /></button>}
    {demo && <p>Billing is disabled in this demo.</p>}
    {error && <p role="alert" className="n27-error">{error}</p>}
  </section>
}

export function Coach({ data, email, api, jobs, onSave, busy }) {
  const [selected, select] = useState('')
  const [result, setResult] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, report] = useState('')
  const job = jobs.find(j=>j.id===selected)||jobs[0]
  if (!job) return null
  async function suggest() {
    report('')
    setWorking(true)
    try { setResult({ ...await api.suggest(job,data.revision), jobId:job.id, jobRevision:job.revision }) }
    catch (e) { report(e.message) }
    finally { setWorking(false) }
  }
  return <section className="n27-box n27-panel n27-document">
    <h3><Sparkles /> Tailor your résumé</h3>
    <p>{data.features.ai ? 'AI will rank your saved skills and project descriptions for this role. These details go to the configured Ollama service.' :
      'Use the listed skills to put relevant experience first. Only information you entered is used.'}</p>
    <label>Target opening<select disabled={working} value={job.id} onChange={e=>{select(e.target.value); setResult(null)}}>
      {jobs.map(j=><option key={j.id} value={j.id}>{j.title} · {j.company}</option>)}</select></label>
    <p>{job.found.length} of {job.found.length+job.missing.length} listed skills match your profile.
      {job.missing.length>0 && ' Missing skills include '+job.missing.join(', ')+'.'}</p>
    <button onClick={suggest} disabled={working||busy}>{working ? 'Ranking…' : data.features.ai ? 'Suggest with AI' : 'Preview tailored résumé'}</button>
    {error && <p role="alert">{error}</p>}
    {result && result.jobId===job.id && result.jobRevision===job.revision && <>
      <p role="status">{result.source==='ollama' ? 'AI-ranked draft' : 'Skill-ranked draft'} · Check the order before saving.</p>
      <pre>{resume(result.profile,email)}</pre>
      <p>Replacing your profile resets reviews and pauses AutoApply.</p>
      <div className="n27-actions">
        <button disabled={busy} className="n27-primary" onClick={()=>onSave(result.profile)}>Use this version</button>
        <button onClick={()=>downloadText('Tailored-resume.txt',resume(result.profile,email))}>Download draft</button>
      </div>
    </>}
  </section>
}

export function Automation({ data, email, demo, busy, save, active }) {
  const {preferences:p, features:f, events, profile} = data
  const [mode,setMode] = useState(p.mode)
  const [board,setBoard] = useState(p.board||f.boards[0]?.token||'')
  const [approved,setApproved] = useState(false)
  const [alerts,setAlerts] = useState(p.alerts && f.alerts)
  function submit(e) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    save({mode,board,first:fields.get('first'),last:fields.get('last'),approved,alerts,revision:data.revision})
  }
  return <>
    <form onSubmit={submit} className="n27-box n27-panel">
      <div className="n27-line"><h3>AutoApply</h3><b className="n27-score">{!active||p.mode==='off'?'Paused':p.mode==='auto'?'Exact matches':'Ask first'}</b></div>
      <p>{demo?'Try the approval flow with sample jobs. Nothing leaves this demo.':'Test boards only. Automatic submissions require an approved employer and an active trial or plan.'}</p>
      {p.mode!=='off' && <button type="button" disabled={busy} onClick={()=>save({mode:'off',revision:data.revision,alerts:false})}><Pause/> Pause and turn off email</button>}
      {f.boards.length && active ? <>
        <label>Employer<select value={board} onChange={e=>{setBoard(e.target.value);setApproved(false)}}>
          {f.boards.map(b=><option key={b.token} value={b.token}>{b.company}</option>)}
        </select></label>
        <label>How should applications work?<select value={mode} onChange={e=>{setMode(e.target.value);setApproved(false)}}>
          <option value="off">Keep paused</option>
          <option value="review">Ask me before each application</option>
          {f.worker && <option value="auto">Automatically apply to exact matches</option>}
        </select></label>
        {mode!=='off' && <>
          <div className="n27-grid">
            <label>First name<input name="first" maxLength={80} defaultValue={p.first} required onChange={()=>setApproved(false)}/></label>
            <label>Last name<input name="last" maxLength={80} defaultValue={p.last} required onChange={()=>setApproved(false)}/></label>
          </div>
          <details><summary>Review the résumé to send</summary><pre>{resume(profile,email)}</pre></details>
          <p>AutoApply requires the role {profile.role}, every skill listed by the employer and your location preferences. Extra questions need your review. Changing your profile pauses submissions.</p>
          <label className="n27-consent"><input type="checkbox" checked={approved} required onChange={e=>setApproved(e.target.checked)}/>
            I approve this résumé, name and email for {f.boards.find(b=>b.token===board)?.company}. {mode==='auto'?'I authorize automatic test applications for exact matches.':'Ask before each test submission.'}</label>
        </>}
      </> : <p className="n27-banner">{active?'No authorized test employer is connected yet.':'Review and automatic submission are paused.'}</p>}
      {f.alerts && <label className="n27-consent"><input type="checkbox" checked={alerts} onChange={e=>setAlerts(e.target.checked)}/>Email me about matches, approvals and renewals.</label>}
      {(f.alerts || (f.boards.length>0 && active)) && <button type="submit" className="n27-primary" disabled={busy||(mode!=='off'&&!approved)}><Check/> Save preferences</button>}
    </form>
    <section className="n27-box n27-panel">
      <h3><Bell/> Activity</h3>
      {!events.length && <p>Your latest matches, approvals and subscription updates will appear here.</p>}
      {events.map(e=><div className="n27-event" key={e.id}><strong>{e.message}</strong><small>{new Date(e.created_at).toLocaleString()}</small></div>)}
      {!!events.length && <button onClick={()=>downloadText('NewVacancy-activity.json',JSON.stringify({events,attempts:data.attempts},null,2))}>Download activity</button>}
    </section>
  </>
}
