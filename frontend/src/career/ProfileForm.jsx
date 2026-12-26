import { ArrowRight } from 'lucide-react'
import { degrees, radii, validateProfile } from '../../../shared/career.mjs'

export function ProfileForm({ profile, name, save, busy, cancel, report }) {
  const p = profile || { name, skills: [], radius: 25, remote: true }
  function submit(e) {
    e.preventDefault()
    const values = Object.fromEntries(new FormData(e.currentTarget))
    try {
      save(validateProfile({
        ...values, radius: +values.radius, month: +values.month,
        remote: !!values.remote, relocate: !!values.relocate,
        skills: values.skills.split(',').map(s => s.trim()).filter(Boolean)
      }))
    } catch (error) {
      report(error.message)
    }
  }

  return <form className="n27-box n27-form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <legend>Education</legend>
      <div className="n27-grid">
        <label>Full name<input name="name" required maxLength={100} autoComplete="name" defaultValue={p.name || ''} /></label>
        <label>US college or university<input name="school" required maxLength={140} defaultValue={p.school} placeholder="College name" /></label>
        <label>Qualification<select name="degree" required defaultValue={p.degree || ''}>
          <option value="" disabled>Select a qualification</option>
          {degrees.map(d => <option key={d}>{d}</option>)}
        </select></label>
        <label>Field of study<input name="major" required maxLength={100} defaultValue={p.major} placeholder="e.g. Economics" /></label>
        <label>Graduation month<select name="month" required defaultValue={p.month || ''}>
          <option value="" disabled>Select a month</option>
          {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>
            {new Date(2027, i).toLocaleString('en-US', { month: 'long', year: 'numeric' })}
          </option>)}
        </select></label>
        <label>Available to start<input required type="date" name="available" min="2000-01-01" max="2099-12-31" defaultValue={p.available} /></label>
      </div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Job preferences</legend>
      <div className="n27-grid">
        <label className="n27-wide">Target role<input name="role" required maxLength={90} defaultValue={p.role} placeholder="e.g. Financial Analyst" /></label>
        <label>Preferred US ZIP code<input required inputMode="numeric" autoComplete="postal-code" pattern="[0-9]{5}" maxLength={5} name="zip" defaultValue={p.zip} placeholder="e.g. 60601" /></label>
        <label>Search radius<select name="radius" defaultValue={p.radius}>
          {radii.map(r => <option key={r} value={r}>{r} miles</option>)}
        </select></label>
        <label className="n27-check"><input type="checkbox" name="remote" defaultChecked={p.remote} /> Include remote roles</label>
        <label className="n27-check"><input type="checkbox" name="relocate" defaultChecked={p.relocate} /> Open to relocation across the US</label>
      </div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Résumé details</legend>
      <div className="n27-grid">
        <label className="n27-wide">Skills, separated by commas<input name="skills" required maxLength={1560} defaultValue={p.skills.join(', ')} placeholder="e.g. Excel, financial modeling, SQL" /></label>
        <label className="n27-wide">Projects and experience (optional)
          <textarea rows="5" name="highlights" maxLength={2000} defaultValue={p.highlights}
            placeholder="Describe projects or work you’ve done. These details appear as written in your résumé and cover notes." />
        </label>
      </div>
    </fieldset>
    <p>{profile ? 'Changes update your résumé and reset packet reviews and pause AutoApply. Your trial dates stay the same.'
      : 'Saving starts your seven-day trial. No payment details or automatic renewal.'}</p>
    <div className="n27-actions">
      <button className="n27-primary" disabled={busy} type="submit">{busy ? 'Saving…' : profile ? 'Save changes' : 'Start my free trial'} <ArrowRight /></button>
      {profile && <button type="button" disabled={busy} onClick={cancel}>Cancel</button>}
    </div>
  </form>
}
