import { rankJobs, trial, validateProfile } from '../../../shared/career.mjs'

import { localRank } from '../../../shared/resume.mjs'

export const sampleProfile = {
  name: 'Jordan Lee', school: 'Lakeview College', degree: 'Bachelor',
  major: 'Business Analytics', month: 5, available: '2027-06-01',
  role: 'Data Analyst', zip: '60601', radius: 25, remote: true, relocate: false,
  skills: ['SQL', 'Excel', 'Python', 'Tableau', 'Statistics'],
  highlights: 'Built a Tableau dashboard to track attendance for 12 campus events.\nUsed SQL and Python to compare weekly trends in a class project.'
}

const locations = {
  '60601': { lat: 41.886, lng: -87.618 },
  '60607': { lat: 41.874, lng: -87.651 },
  '60201': { lat: 42.056, lng: -87.693 },
  '53202': { lat: 43.05, lng: -87.895 }
}

export function demoApi() {
  const started = new Date().toISOString()
  const listings = [
    ['Juniper Grid', 'Data Analyst', 'Chicago, IL', '60607', 'Hybrid', ['SQL', 'Excel', 'Tableau', 'Python'], 6],
    ['Harborline', 'Data Analyst', 'United States', null, 'Remote', ['SQL', 'Excel', 'Power BI', 'Statistics'], 9],
    ['Pixel Orchard', 'Marketing Analyst', 'Evanston, IL', '60201', 'On-site', ['Tableau', 'Statistics', 'Google Analytics'], 4],
    ['Elm & Field', 'Operations Associate', 'United States', null, 'Remote', ['Excel', 'Reporting'], 13],
    ['Mosaic Vale', 'Data Analyst', 'Milwaukee, WI', '53202', 'Hybrid', ['Excel', 'Python', 'R'], 15]
  ].map(([company, role, city, zip, mode, skills, days], id) => ({
    id: String(id), role, company, title: role, city, zip, location: locations[zip],
    mode, skills, degrees: [], active: true, permitted: true, start_date: '2027-07-01',
    closes_at: new Date(Date.now() + days * 86400000).toISOString()
  }))
  let profile = sampleProfile
  const decisions = new Map()
  let preferences = { mode:'off', first:'Jordan', last:'Lee', alerts:false, revision:0 }
  const events = []
  const attempts = []
  const record = message => events.unshift({ id:events.length+1, message, created_at:new Date().toISOString() })
  function simulate(job) {
    if (attempts.some(a=>a.job_id===job.id)) return
    attempts.push({job_id:job.id,status:'simulated',receipt:'DEMO-'+job.id})
    record('Simulated application · '+job.company+' · '+job.title)
  }
  function load() {
    const origin = locations[profile.zip]
    return {
      profile, preferences, events:[...events], attempts:[...attempts], billing:{status:'none'}, access:true,
      features:{boards:[{token:'juniper',company:'Juniper Grid'}],worker:true,alerts:false,ai:false,billing:false}, trial: trial(started), zipKnown: Boolean(origin),
      jobs: rankJobs(profile, origin, listings).map(job => ({
        ...job, board:job.id==='0'?'juniper':null, canApply:job.id==='0',
        attempt:attempts.find(a=>a.job_id===job.id), decision: 'review', ...decisions.get(job.id)
      }))
    }
  }
  return {
    load,
    configure(options) {
      preferences={...preferences,...options,revision:preferences.revision+1}
      record(options.mode==='off'?'AutoApply paused':'Demo settings saved')
      if (options.mode==='auto') {
        load().jobs.filter(j=>j.canApply && j.role && !j.missing.length && j.decision==='review').forEach(simulate)
      }
      return load()
    },
    apply(job) { simulate(job); return load() },
    suggest(job) { return {source:'skills',profile:localRank(profile,job)} },
    save(input) {
      const next = validateProfile(input)
      if (JSON.stringify(next) !== JSON.stringify(validateProfile(profile))) {
        decisions.clear()
        preferences = {...preferences,mode:'off'}
        record('Profile updated · reviews reset')
      }
      profile = next
      return load()
    },
    decide(job, decision) {
      record(job.title+' · '+decision)
      decisions.set(job.id, { decision, decidedAt: new Date().toISOString() })
      return load()
    }
  }
}
