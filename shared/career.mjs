// Shared by the Express API and the explicitly fictional, in-memory walkthrough.
export const degrees = ['Certificate', 'Associate', 'Bachelor', 'Master', 'Doctorate', 'Professional']
export const radii = [10, 25, 50, 100]
export const trialMs = 7 * 24 * 60 * 60 * 1000
const key = text => text.trim().replace(/\s+/g, ' ').toLowerCase()
const zipPattern = /^(?!00000)\d{5}$/

function clean(value, max, label, optional = false) {
  if (typeof value !== 'string' || (!optional && !value.trim()) ||
      value.trim().length > max || /[\x00-\x09\x0b-\x1f]/.test(value.trim()) ||
      (label !== 'Highlights' && value.includes('\n'))) {
    throw new Error('Check ' + label.toLowerCase() + ' (up to ' + max + ' characters).')
  }
  return value.trim()
}

export function validateProfile(input) {
  if (!input || !degrees.includes(input.degree)) throw new Error('Select your qualification.')
  if (!Number.isInteger(input.month) || input.month < 1 || input.month > 12) {
    throw new Error('Choose a graduation month in 2027.')
  }
  const date = input.available
  if (typeof date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Choose a valid start date.')
  }
  const zip = clean(input.zip, 5, 'ZIP code')
  if (!zipPattern.test(zip) || !radii.includes(input.radius)) throw new Error('Check your US ZIP code and search radius.')
  if (typeof input.remote !== 'boolean' || typeof input.relocate !== 'boolean') throw new Error('Check your work preferences.')
  if (!Array.isArray(input.skills) || !input.skills.length || input.skills.length > 30) {
    throw new Error('Enter between 1 and 30 skills, separated by commas.')
  }
  const skills = input.skills.map(s => clean(s, 50, 'Skill'))
  return {
    name: clean(input.name, 100, 'Full name'), school: clean(input.school, 140, 'School'),
    degree: input.degree, major: clean(input.major, 100, 'Field of study'), month: input.month,
    role: clean(input.role, 90, 'Target role'), available: date, zip, radius: input.radius,
    remote: input.remote, relocate: input.relocate,
    skills: [...new Map(skills.map(s => [key(s), s])).values()],
    highlights: clean(input.highlights ?? '', 2000, 'Highlights', true)
  }
}

export function trial(started, now = Date.now()) {
  const start = Date.parse(started)
  const end = start + trialMs
  return { ends: new Date(end).toISOString(), active: start <= now && now < end }
}

// Straight-line miles between ZIP centroids. Unknown coordinates are never treated as nearby.
export function distance(origin, destination) {
  if (!origin || !destination || ![origin.lat, origin.lng, destination.lat, destination.lng].every(Number.isFinite)) return null
  const rad = Math.PI / 180
  const a = Math.sin((destination.lat - origin.lat) * rad / 2) ** 2 +
    Math.cos(origin.lat * rad) * Math.cos(destination.lat * rad) *
    Math.sin((destination.lng - origin.lng) * rad / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.sqrt(Math.min(1, a)))
}

export function rankJobs(profile, origin, jobs, now = Date.now()) {
  const skills = new Set(profile.skills.map(key))
  const results = []
  for (const job of jobs) {
    if (!job.active || !job.permitted || !(Date.parse(job.closes_at) > now) ||
        (job.degrees.length && !job.degrees.includes(profile.degree)) ||
        (job.start_date && job.start_date < profile.available)) continue
    const remote = job.mode === 'Remote'
    const miles = remote ? null : job.zip === profile.zip ? 0 : distance(origin, job.location)
    if (remote ? !profile.remote : !profile.relocate && (miles === null || miles > profile.radius)) continue
    const role = key(job.role) === key(profile.role)
    const found = job.skills.filter(skill => skills.has(key(skill)))
    const missing = job.skills.filter(skill => !skills.has(key(skill)))
    if (!role && !found.length) continue
    const score = Math.round((role ? 30 : 0) + 70 * found.length / Math.max(job.skills.length, 1))
    results.push({
      id: job.id, company: job.company, title: job.title, city: job.city, mode: job.mode,
      closes_at: job.closes_at, start_date: job.start_date, revision: job.revision,
      miles: miles === null ? null : Math.round(miles * 10) / 10, score, role, found, missing,
      url: /^https:\/\/[^/\s]+\//i.test(job.url) ? job.url : null
    })
  }
  return results.sort((a, b) => b.score - a.score || Date.parse(a.closes_at) - Date.parse(b.closes_at))
}
