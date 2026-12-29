import { gradDate } from '../../../shared/resume.mjs'
export { gradDate, resume } from '../../../shared/resume.mjs'

export function letter(profile, job) {
  const relevant = job.found.length ? ' My relevant skills include ' + job.found.join(', ') + '.' : ''
  return [
    'Dear ' + job.company + ' hiring team,',
    'I am applying for the ' + job.title + ' position. I study ' + profile.major + ' at ' +
      profile.school + ' and expect to graduate in ' + gradDate(profile) + '.' + relevant,
    profile.highlights,
    'I would welcome the chance to discuss the role. Thank you for your consideration.',
    'Sincerely,\n' + profile.name
  ].filter(Boolean).join('\n\n')
}

export function downloadText(filename, text) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
