export function gradDate(profile) {
  return new Date(2027, profile.month - 1).toLocaleString('en-US', { month: 'long', year: 'numeric' })
}

export function resume(profile, email) {
  const { name, school, degree, major, role, skills, highlights } = profile
  return [
    name + '\n' + email,
    'TARGET ROLE\n' + role,
    'EDUCATION\n' + school + '\n' + degree + ' · ' + major + ' · Expected ' + gradDate(profile),
    'SKILLS\n' + skills.join(' · '),
    highlights && 'PROJECTS & EXPERIENCE\n' + highlights
  ].filter(Boolean).join('\n\n')
}

// Generated prose is never copied into a résumé. Models may prioritize existing items only.
export function prioritize(items, order) {
  if (!Array.isArray(order) || order.some(i => !Number.isInteger(i) || i < 0 || i >= items.length)) {
    throw new Error('Incorrect ranking')
  }
  return [...new Set([...order,...items.keys()])].map(i => items[i])
}

export function tailor(profile, ranking) {
  const lines = profile.highlights.split('\n').filter(s => s.trim())
  return {
    ...profile, skills: prioritize(profile.skills, ranking.skills),
    highlights: prioritize(lines, ranking.projects).join('\n')
  }
}

export function localRank(profile, job) {
  const match = s => job.found.some(f => f.trim().toLowerCase() === s.toLowerCase())
  const projects = profile.highlights.split('\n').filter(s => s.trim())
  const relevance = line => job.found.filter(f => line.toLowerCase().includes(f.toLowerCase())).length
  return tailor(profile,{
    skills: [...profile.skills.keys()].filter(i => match(profile.skills[i])),
    projects: [...projects.keys()].sort((a,b) => relevance(projects[b]) - relevance(projects[a]))
  })
}

export function createResumeVersion(versions, text, label = 'Saved snapshot', now = new Date().toISOString()) {
  const clean = typeof text === 'string' ? text.trim() : ''
  if (!clean) throw new Error('Cannot save an empty résumé version.')
  const id = 'v' + (versions.length + 1)
  return [{ id, label, text: clean, savedAt: now }, ...versions].slice(0, 15)
}

export function diffLines(baseText, editedText) {
  const base = String(baseText || '').split('\n')
  const next = String(editedText || '').split('\n')
  const baseSet = new Set(base)
  const nextSet = new Set(next)
  const out = []
  for (const line of base) if (line && !nextSet.has(line)) out.push({ kind: 'removed', text: line })
  for (const line of next) if (line && !baseSet.has(line)) out.push({ kind: 'added', text: line })
  return out
}

export function atsGapSummary(profile, job) {
  const found = Array.isArray(job?.found) ? job.found : []
  const missing = Array.isArray(job?.missing) ? job.missing : []
  return {
    matched: found,
    missing,
    note: missing.length
      ? `Add these only if you have real experience with them: ${missing.join(', ')}. Never invent credentials.`
      : 'All listed role keywords already appear in your profile facts.',
  }
}

export function packetRevisionHash(profile, job, noteText = '') {
  const raw = JSON.stringify({
    jobId: job?.id || '',
    jobRevision: job?.revision || '',
    profileRole: profile?.role || '',
    skills: profile?.skills || [],
    highlights: profile?.highlights || '',
    note: String(noteText || ''),
  })
  let h = 2166136261
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return 'pkt_' + (h >>> 0).toString(16).padStart(8, '0')
}
