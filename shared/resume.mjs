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
