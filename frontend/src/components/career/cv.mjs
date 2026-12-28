const lines = value => (value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
const words = text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.#/+\-][\p{L}\p{N}]+)*(?:\+\+|#)?/gu) || [])

// The target can change order only. No target text is interpolated into the draft.
export function draftCV(person, target) {
  const terms = words(target)
  const score = text => [...words(text)].filter(t => terms.has(t) && !['a','the','and','in','of','to','or','for','with'].includes(t)).length
  const rank = items => items.map(text => ({text, score:score(text)}))
    .sort((a,b) => b.score - a.score).map(item => item.text)
  const section = (label, items) => items.length ? label + '\n' + items.join('\n') : ''
  return [
    ...lines(person.name), ...lines(person.contact),
    section('TARGET ROLE', lines(person.role)),
    section('SKILLS', rank(lines(person.skills?.replace(/,/g, '\n')))),
    section('EXPERIENCE & PROJECTS', rank(lines(person.experience))),
    section('EDUCATION', lines(person.education))
  ].filter(Boolean).join('\n\n')
}

const topics = [
  ['Visa', /\b(?:visas?|h[-‑ ]?1b|f[-‑ ]?1|j[-‑ ]?1|o[-‑ ]?1|l[-‑ ]?1|tn status|stem opt)\b/i],
  ['Work authorization', /\b(?:work authori[sz]ation|employment authori[sz]ation|authori[sz]ed to work|right to work|work permits?|eligib(?:le|ility) to work|citizenship|citizens?|permanent residen(?:t|ce|cy)s?|green cards?|EAD|CPT|OPT(?![ -](?:in|out|to)\b))\b/i],
  ['Sponsorship', /\bsponsor(?:ship|ships|s|ed|ing)?\b/i]
]

export function requirements(description) {
  const quotes = []
  description.split(/\r?\n/).forEach((line, index) => {
    for (const sentence of line.trim().split(/(?<!\b[A-Za-z]\.)(?<=[.!?])\s+/)) {
      quotes.push({text:sentence, line:index+1})
    }
  })
  return topics.map(([label, pattern]) => ({
    label, sources:quotes.filter(({text}) => pattern.test(text) &&
      !(label === 'Visa' && /\bvisa (?:credit|debit|card|mastercard)\b/i.test(text)) &&
      !(label === 'Sponsorship' && /\b(?:events?|sports?|conference|marketing) sponsorship\b/i.test(text)))
  }))
}
