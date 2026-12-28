import React from 'react'

// Template 1 (MVP): Clarity — single-column, ATS-first, selectable text, 10.5pt body.
// Standard section headings, no text inside images, no skill bars, no complex tables.
export default function ClarityTemplate({ profile, sections, atsSafe }) {
  const contactParts = [profile.location, profile.email, profile.phone, profile.links]
    .map(s => (s || '').trim())
    .filter(Boolean)

  const summary = sections.summary?.text?.trim() || ''
  const skills = sections.skills?.items || []
  const experience = sections.experience?.items || []
  const projects = sections.projects?.items || []
  const education = sections.education?.items || []

  const hasAnyContent = Boolean(
    profile.name?.trim() || contactParts.length || summary || skills.length ||
    experience.length || projects.length || education.length
  )

  return (
    <article
      id="acv-paper"
      className={`acv-paper ${atsSafe ? 'acv-paper-ats' : ''}`}
      aria-label="Live CV preview — Clarity template"
    >
      {!hasAnyContent ? (
        <div className="acv-paper-empty">
          <p className="acv-paper-empty-title">Your live CV preview appears here</p>
          <p>Import a CV, paste profile text, or complete the quick guided intake on the left to build your tailored Clarity CV.</p>
        </div>
      ) : (
        <>
          <header className="acv-cv-head">
            <h2 className="acv-cv-name">{profile.name?.trim() || 'Your Name'}</h2>
            {profile.role?.trim() && <p className="acv-cv-role">{profile.role.trim()}</p>}
            {contactParts.length > 0 && (
              <p className="acv-cv-contact">{contactParts.join(' · ')}</p>
            )}
          </header>

          {summary && (
            <section className="acv-cv-sec" aria-label="Summary">
              <h3>SUMMARY</h3>
              <p>{summary}</p>
            </section>
          )}

          {skills.length > 0 && (
            <section className="acv-cv-sec" aria-label="Skills">
              <h3>SKILLS</h3>
              <p>{skills.join(', ')}</p>
            </section>
          )}

          {experience.length > 0 && (
            <section className="acv-cv-sec" aria-label="Experience">
              <h3>EXPERIENCE</h3>
              <ul>
                {experience.map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            </section>
          )}

          {projects.length > 0 && (
            <section className="acv-cv-sec" aria-label="Projects">
              <h3>PROJECTS</h3>
              <ul>
                {projects.map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            </section>
          )}

          {education.length > 0 && (
            <section className="acv-cv-sec" aria-label="Education">
              <h3>EDUCATION</h3>
              <div className="acv-cv-edu">
                {education.map((line, i) => <p key={i}>{line}</p>)}
              </div>
            </section>
          )}
        </>
      )}
    </article>
  )
}

export function exportSelectablePDF(profile, sections, atsSafe) {
  const esc = str => String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  const contact = [profile.location, profile.email, profile.phone, profile.links]
    .map(s => (s || '').trim()).filter(Boolean).map(esc).join(' &middot; ')

  const sec = (title, body) => body ? `<section><h2>${title}</h2>${body}</section>` : ''
  const bullets = items => items?.length
    ? `<ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`
    : ''

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${esc(profile.name || 'CV')} — Resume</title>
<style>
  @page { size: A4; margin: 14mm 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 10.5pt;
    line-height: 1.45;
    color: #111827;
    background: #ffffff;
  }
  header {
    padding-bottom: 8pt;
    margin-bottom: 10pt;
    border-bottom: ${atsSafe ? '1pt solid #111827' : '1.5pt solid #0F172A'};
  }
  h1 {
    margin: 0;
    font-family: Sora, Inter, sans-serif;
    font-size: 18pt;
    font-weight: 800;
    line-height: 1.15;
    color: #0F172A;
  }
  .role {
    margin: 3pt 0 0;
    font-size: 11pt;
    font-weight: 600;
    color: ${atsSafe ? '#111827' : '#B45309'};
  }
  .contact {
    margin: 4pt 0 0;
    font-size: 9.5pt;
    color: #374151;
  }
  section { margin-top: 10pt; page-break-inside: avoid; }
  h2 {
    margin: 0 0 4pt;
    font-family: Sora, Inter, sans-serif;
    font-size: 10pt;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: ${atsSafe ? '#111827' : '#0F172A'};
  }
  p { margin: 0 0 4pt; }
  ul { margin: 0; padding-left: 15pt; }
  li { margin: 0 0 3.5pt; }
</style>
</head>
<body>
  <header>
    <h1>${esc(profile.name || 'Your Name')}</h1>
    ${profile.role?.trim() ? `<p class="role">${esc(profile.role.trim())}</p>` : ''}
    ${contact ? `<p class="contact">${contact}</p>` : ''}
  </header>
  ${sec('SUMMARY', sections.summary?.text?.trim() ? `<p>${esc(sections.summary.text.trim())}</p>` : '')}
  ${sec('SKILLS', sections.skills?.items?.length ? `<p>${esc(sections.skills.items.join(', '))}</p>` : '')}
  ${sec('EXPERIENCE', bullets(sections.experience?.items))}
  ${sec('PROJECTS', bullets(sections.projects?.items))}
  ${sec('EDUCATION', sections.education?.items?.length ? sections.education.items.map(e => `<p>${esc(e)}</p>`).join('') : '')}
</body>
</html>`

  const win = window.open('', '_blank', 'width=860,height=980')
  if (!win) {
    window.print()
    return false
  }
  win.document.open()
  win.document.write(html)
  win.document.close()
  win.focus()
  setTimeout(() => { win.print() }, 250)
  return true
}
