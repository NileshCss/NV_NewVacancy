export function portalSearch(term) {
  return 'job-search?' + new URLSearchParams({ q: term.trim() }).toString()
}

export function matchesSearch(job, input) {
  const words = input.trim().toLowerCase().split(/\s+/)
  const text = [job.title, job.organization, job.location, ...(Array.isArray(job.tags) ? job.tags : [])]
    .filter(Boolean).join(' ').toLowerCase()
  return words.every(word => word === 'it' ? /\bit\b/.test(text) : text.includes(word))
}
