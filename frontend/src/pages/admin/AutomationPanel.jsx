import React, { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pause, Play, RefreshCw, ExternalLink } from 'lucide-react'
import { adminFetch, clearBackendOfflineCache } from '../../services/api'
import { formatAutomationError } from '../../services/adminFetchCore'
import './automation.css'

const root = '/admin/automation'
const labels = {
  title: 'Title', organization: 'Organization', location: 'Location', salary_range: 'Salary as listed',
  last_date: 'Last date', job_description: 'Description', summary: 'Summary', name: 'Name',
  description: 'Description', expires_at: 'Expiry (ISO timestamp or YYYY-MM-DD)', is_free_tool: 'Free AI tool'
}
const dateTime = stamp => new Date(stamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const human = code => code.replaceAll('_', ' ').toLowerCase()
const titles = { jobs: 'Jobs', news: 'News', offers: 'Offers' }
const defaults = { openrouter:'prime-intellect/intellect-4:free', groq:'openai/gpt-oss-120b', ollama:'' }
const newSource = { name:'',category:'private',format:'rss',url:'',terms:'',hosts:'',organization:'',official:false,reuse_allowed:false }

function JobSourceForm({send,busy}) {
  const [source,setSource] = useState(newSource)
  const update = (key,value) => setSource(prev=>({...prev,[key]:value}))
  return <form className="nv-auto-box" onSubmit={event=>{
    event.preventDefault()
    send('/sources',{...source,hosts:source.hosts.split(',').map(host=>host.trim().toLowerCase()).filter(Boolean)})
    setSource(newSource)
  }}>
    <h3>Add a job source</h3>
    <p>Add a public RSS feed or an official JSON jobs API. Add each employer board separately. We check its robots.txt and keep new listings as drafts for review.</p>
    <div className="nv-auto-fields">
      <label>Source name<input required maxLength={100} value={source.name} onChange={e=>update('name',e.target.value)} placeholder="Employer careers"/></label>
      <label>Public feed or API URL<input required type="url" value={source.url} onChange={e=>update('url',e.target.value)} placeholder="https://jobs.example.org/feed"/></label>
      <label>Terms allowing reuse<input required type="url" value={source.terms} onChange={e=>update('terms',e.target.value)} placeholder="https://jobs.example.org/terms"/></label>
      <label>Feed format<select value={source.format} onChange={e=>update('format',e.target.value)}>
        <option value="rss">RSS / Atom</option><option value="json">Official JSON</option>
        <option value="greenhouse">Greenhouse employer API</option><option value="lever">Lever employer API</option>
      </select></label>
      <label>New Vacancy category<select value={source.category} onChange={e=>update('category',e.target.value)}>
        <option value="private">Private jobs</option><option value="govt">Government jobs</option>
      </select></label>
      <label>Allowed job-link hosts<input required value={source.hosts} onChange={e=>update('hosts',e.target.value)}
        placeholder="jobs.example.org, apply.example.org"/><small>Comma-separated hostnames only, without https://</small></label>
      {['greenhouse','lever'].includes(source.format) && <label>Official employer name<input required value={source.organization} onChange={e=>update('organization',e.target.value)}/></label>}
    </div>
    <label className="nv-source-attest"><input type="checkbox" required checked={source.official} onChange={e=>update('official',e.target.checked)}/> This is the employer or publisher's official feed or API.</label>
    <label className="nv-source-attest"><input type="checkbox" required checked={source.reuse_allowed} onChange={e=>update('reuse_allowed',e.target.checked)}/> I checked the linked terms and confirm they allow importing and republishing these listing details.</label>
    <p>Adding a source saves it disabled. Test it before enabling. Each enabled source can contribute up to 100 new draft listings each hour.</p>
    <button className="nv-auto-primary" disabled={busy}>Add source disabled</button>
  </form>
}

function JobSources({feeds,send,busy}) {
  const [checks,setChecks] = useState({})
  if (!feeds.length) return <section className="nv-auto-box"><h3>Job sources</h3><p>No approved feeds are configured. Add an official, terms-approved source below. Every source starts disabled.</p></section>
  return <section className="nv-auto-box">
    <h3>Government and private job sources</h3>
    <p>{feeds.filter(f=>f.enabled).length} enabled · New listings enter drafts until job auto-publishing is explicitly turned on.</p>
    <div className="nv-source-list">{feeds.map(source=><article key={source.id} className="nv-source">
      <div><strong>{source.name}</strong><span>{source.category==='govt'?'Government':'Private'} · {source.format.toUpperCase()}</span>
        <a href={source.terms} target="_blank" rel="noreferrer">Reuse terms ↗</a>
        {source.last_checked_at && <small>Last test {dateTime(source.last_checked_at)} IST · {source.last_count} entries</small>}
        {checks[source.id] && <p role={checks[source.id].error?'alert':'status'}>{checks[source.id].error || ('Feed returned '+checks[source.id].count+' entries.')}</p>}
      </div>
      <div className="nv-auto-actions">
        <button disabled={busy||checks[source.id]?.pending} onClick={async()=>{
          setChecks(v=>({...v,[source.id]:{pending:true}}))
          try { const result=await adminFetch(root+'/sources/'+source.id+'/check',{method:'POST',body:'{}',timeout:30000}); setChecks(v=>({...v,[source.id]:result})) }
          catch(error) { setChecks(v=>({...v,[source.id]:{error:error.message}})) }
        }}>{checks[source.id]?.pending?'Checking…':'Test feed'}</button>
        <button disabled={busy||(!source.last_checked_at&&!checks[source.id]?.checked_at)||Boolean(checks[source.id]?.pending)} className={source.enabled?'':'nv-auto-primary'}
          onClick={()=>send('/sources/'+source.id,{enabled:!source.enabled},'PATCH')}>
          {source.enabled?'Disable source':'Enable source'}
        </button>
      </div>
    </article>)}</div>
  </section>
}

function Review({ item, send, busy }) {
  const [values, setValues] = useState(item.payload)
  const submit = decision => send('/items/' + item.id, { decision, revision: item.revision, changes: values })
  return <details className="nv-review">
    <summary><span>{titles[item.kind]}</span> {item.payload.title || item.payload.name}</summary>
    <form onSubmit={e => { e.preventDefault(); submit('save') }}>
      <p><a href={item.source_url} target="_blank" rel="noreferrer">{item.source} <ExternalLink size={14} /></a> · {item.payload.category}
        {item.payload.checked_at && ' · Checked ' + dateTime(item.payload.checked_at) + ' IST'}</p>
      {Object.keys(values).filter(k => labels[k]).map(key => {
        const update = e => setValues({ ...values, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
        return <label key={key}>{labels[key]}
          {key === 'is_free_tool' ? <input type="checkbox" checked={values[key]} onChange={update} /> :
            ['summary','description','job_description'].includes(key) ?
              <textarea rows={5} value={values[key] ?? ''} onChange={update} /> :
              <input type={key === 'last_date' ? 'date' : 'text'} value={values[key] ?? ''} onChange={update} />}
        </label>
      })}
      <div className="nv-auto-actions">
        <button disabled={busy}>Save draft</button>
        <button type="button" disabled={busy} className="nv-auto-primary" onClick={() => submit('publish')}>Publish edits</button>
        <button type="button" disabled={busy} onClick={() => submit('reject')}>Reject</button>
      </div>
    </form>
  </details>
}

function Settings({ config, busy, send }) {
  const { id, paused, ...initial } = config
  const [values, setValues] = useState(initial)
  const set = (key, value) => setValues({ ...values, [key]:value })
  return <form className="nv-auto-box" onSubmit={e => { e.preventDefault(); send('/settings',values,'PATCH') }}>
    <h3>AI settings</h3>
    <div className="nv-auto-fields">
      <label>Provider<select value={values.provider} onChange={e => {
        const provider = e.target.value
        setValues({ ...values, provider, model: provider === config.provider ? config.model : defaults[provider] })
      }}>
        <option value="openrouter">OpenRouter (free)</option><option value="groq">Groq</option><option value="ollama">Local Ollama</option>
      </select></label>
      <label>Model<input required maxLength={100} value={values.model} onChange={e => set('model',e.target.value)}
        pattern={values.provider === 'openrouter' ? '.+/.+:free' : undefined}
        title={values.provider === 'openrouter' ? 'Enter a model ID ending in :free' : undefined} /></label>
      <label>Daily requests<input required type="number" min="0" max="10000" value={values.daily_cap} onChange={e => set('daily_cap', e.target.value === '' ? '' : Number(e.target.value))} /></label>
    </div>
    {values.provider === 'openrouter' && <p>
      {values.model === defaults.openrouter && 'Pinned to primeintellect/mxfp8. '}
      Provider fallbacks are off. <a href="https://openrouter.ai/models?variant=free" target="_blank" rel="noreferrer">Browse free models ↗</a>
    </p>}
    <fieldset><legend>Publish new imports without review</legend>
      {Object.entries(titles).map(([key,label]) => <label key={key}>
        <input type="checkbox" checked={values['auto_publish_' + key]} onChange={e => set('auto_publish_' + key,e.target.checked)} /> {label}
      </label>)}
    </fieldset>
    <button disabled={busy}>Save settings</button>
  </form>
}

export default function AutomationPanel({ isSuperAdmin }) {
  const client = useQueryClient()
  const [page,setPage] = useState(0)
  const explicitRetryRef = useRef(false)
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey:['automation', page],
    queryFn:({ signal }) => {
      const explicitRetry = explicitRetryRef.current
      explicitRetryRef.current = false
      // Always contact the backend immediately (never blocked by the 10s offline cache)
      // and allow up to 60s for Render free-tier cold starts.
      return adminFetch(root + '?page=' + page, {
        bypassOfflineCache: true,
        explicitRetry,
        timeout: 60000,
        signal,
      })
    },
    retry:false, refetchInterval:q => q.state.data?.runs.some(r => !r.finished_at) ? 6000 : false
  })
  const handleRetry = () => {
    clearBackendOfflineCache()
    explicitRetryRef.current = true
    return refetch()
  }
  const mutation = useMutation({
    mutationFn:({ path, body, method }) => adminFetch(root + path,{ method, body:JSON.stringify(body), timeout:30000 }),
    onSuccess: async () => {
      await Promise.all(['automation','jobs','news','affiliates','admin_jobs','admin_news','admin_affs']
        .map(key => client.invalidateQueries({ queryKey:[key] })))
    }
  })
  const send = (path, body = {}, method = 'POST') => mutation.mutate({ path, body, method })
  const busy = mutation.isPending
  if (isLoading) return <p role="status">Loading automation…</p>
  if (error) return <div className="nv-automation"><section className="nv-auto-box">
    <h2>AI Automation</h2>
    <p role="alert">{formatAutomationError(error)}</p>
    <button type="button" disabled={isFetching} onClick={handleRetry}>{isFetching ? 'Retrying…' : 'Retry'}</button>
  </section></div>
  const {config, calls, feeds, items, hasNext, errors, runs} = data
  return <div className="nv-automation">
    <section className="nv-auto-box">
      <div className="nv-auto-actions">
        <h2>AI Automation</h2>
        <button type="button" disabled={isFetching} onClick={handleRetry}><RefreshCw size={16}/> {isFetching ? 'Refreshing…' : 'Refresh'}</button>
        {isSuperAdmin && <button disabled={busy} className="nv-auto-primary" onClick={() => send('/settings',{paused:!config.paused},'PATCH')}>
          {config.paused ? <Play size={16}/> : <Pause size={16}/>} {config.paused ? 'Resume' : 'Pause'}
        </button>}
      </div>
      <p><strong>{config.paused ? 'Paused' : 'Running'}</strong> · {config.provider} / {config.model} · {calls} of {config.daily_cap} requests today (IST)</p>
      <progress aria-label="Daily AI usage" value={calls} max={config.daily_cap || 1} />
    <p>{data.scheduler === 'internal' ? 'Server schedule' : 'External schedule'} · {feeds.filter(f=>f.enabled).length} enabled job feeds</p>
      {isSuperAdmin && <div className="nv-auto-actions">
        <button disabled={busy || config.paused || !feeds.some(feed=>feed.enabled)} onClick={() => send('/run/import')}>Import now</button>
        <button disabled={busy || config.paused} onClick={() => send('/run/expire')}>Check expiry and links</button>
      </div>}
    </section>
    {mutation.error && <p role="alert">Action failed. {human(mutation.error.message)}. Refresh and check your changes.</p>}
    {mutation.isSuccess && <p role="status">{mutation.data.state === 'queued' ? 'Task queued.' : 'Changes saved.'}</p>}
    <section className="nv-auto-box">
      <h3>Drafts for review</h3>
      {items.length ? <p>Check the source before publishing. Rejected items stay out of future imports.</p> : <p>No drafts on this page.</p>}
      {items.map(item => <Review key={item.id + '-' + item.revision} item={item} send={send} busy={busy} />)}
      {(page > 0 || hasNext) && <div className="nv-auto-actions">
        <button disabled={!page} onClick={() => setPage(page-1)}>Previous</button>
        <span>Page {page+1}</span><button disabled={!hasNext} onClick={() => setPage(page+1)}>Next</button>
      </div>}
    </section>
    <JobSources feeds={feeds} send={send} busy={busy}/>
    {isSuperAdmin && <JobSourceForm send={send} busy={busy}/>}
    {isSuperAdmin && <Settings key={JSON.stringify(config)} config={config} send={send} busy={busy}/>}
    <section className="nv-auto-box">
      <h3>Recent runs</h3>
      {!runs.length && <p>No runs yet.</p>}
      {runs.map(r => <p key={r.id}>{dateTime(r.started_at)} IST · <strong>{r.task} · {r.state}</strong>
        {Object.entries(r.result || {}).map(([key,n]) => ' · ' + human(key) + ' ' + n)}</p>)}
      <h3>Errors</h3>
      {!errors.length && <p>No errors recorded.</p>}
      {errors.map(e => <p key={e.id}>{dateTime(e.created_at)} IST · {e.source || e.task} · {human(e.code)}</p>)}
    </section>
  </div>
}
