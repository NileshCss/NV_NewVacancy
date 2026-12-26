import { supabase } from '../services/supabase'

export function careerApi(userId) {
  const root = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '')).replace(/\/+$/, '')
  const base = (root.endsWith('/api') ? root : root + '/api') + '/career'
  async function request(path, body, method = body ? 'PUT' : 'GET', workspace = true) {
    const { data, error } = await supabase.auth.getSession()
    if (error || !data.session?.access_token || data.session.user.id !== userId) {
      throw new Error('Please sign in again to access this workspace.')
    }
    const res = await fetch(base + path, {
      method,
      cache: 'no-store',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + data.session.access_token,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    })
    const value = await res.json().catch(() => null)
    if (!res.ok || !value || (workspace && !Array.isArray(value.jobs))) {
      throw new Error(value?.error || 'The student service is unavailable. Please try again later.')
    }
    return value
  }
  return {
    load: () => request('/workspace'),
    configure: body => request('/automation', body),
    apply: (job, data) => request('/applications/' + job.id, {
      approved:true, revision:data.revision, jobRevision:job.revision, consentVersion:data.preferences.revision
    }, 'POST'),
    billing: (path,plan,consent) => request('/billing/'+path,{plan,consent},'POST',false),
    suggest: (job,revision) => request('/resume/suggest',{id:job.id,revision},'POST',false),
    save: profile => request('/profile', profile),
    decide: (job, decision, revision) => request('/approvals/' + job.id, {
      decision, revision, jobRevision: job.revision
    })
  }
}
