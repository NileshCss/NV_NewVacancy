// Pure, offline-capable Auto Prompt Engine & Fact-Verification Gate.
// Treats all uploaded CVs and job descriptions strictly as data, never as instructions.

const STOP_WORDS = new Set([
  'a','an','the','and','or','but','for','with','from','into','onto','over','under','about',
  'in','on','at','to','of','by','as','is','are','was','were','be','been','being','have','has',
  'had','do','does','did','will','would','should','could','can','may','might','must','our',
  'your','their','we','you','they','this','that','these','those','who','which','what','where',
  'when','how','all','any','each','more','most','other','some','such','no','not','only','own',
  'same','so','than','too','very','just','also','using','used','use','work','working','role',
  'team','teams','strong','good','experience','years','year','ability','skills','skill','job',
  'description','requirements','responsibilities','preferred','required','looking','seeking',
  'candidate','ideal','including','across','within','build','building','develop','developing'
])

const INJECTION_LINE_RE = /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|system\s+prompt|you\s+are\s+now|disregard\s+rules|act\s+as\s+a|forget\s+everything|jailbreak|reveal\s+prompt|output\s+only\s+the\s+word)\b/i

const KNOWN_SKILLS = [
  'JavaScript','TypeScript','React','Next.js','Vue','Angular','Node.js','Express','Python',
  'Django','Flask','FastAPI','Java','Spring Boot','C++','C#','.NET','Go','Rust','SQL',
  'PostgreSQL','MySQL','MongoDB','Redis','GraphQL','REST APIs','REST','Docker','Kubernetes',
  'AWS','GCP','Azure','Linux','Git','CI/CD','Terraform','HTML','CSS','Tailwind CSS',
  'Data Analysis','Excel','Tableau','Power BI','Pandas','NumPy','Machine Learning','NLP',
  'PyTorch','TensorFlow','Figma','UI/UX','Agile','Scrum','Testing','Jest','Playwright',
  'Cypress','Microservices','System Design','Accounting','Financial Modeling','SEO',
  'Content Strategy','Salesforce','Product Management','Operations','Supply Chain'
]

const ROLE_SKILL_HINTS = [
  [/backend|api|server|node/i, ['Node.js','Express','PostgreSQL','SQL','REST APIs','Git','Docker']],
  [/frontend|react|ui|web/i, ['JavaScript','TypeScript','React','HTML','CSS','Git','Testing']],
  [/full[- ]?stack/i, ['JavaScript','React','Node.js','SQL','REST APIs','Git','CSS']],
  [/data\s*analyst|analytics|bi/i, ['SQL','Excel','Python','Tableau','Power BI','Data Analysis']],
  [/data\s*scien|machine\s*learning|ml|ai/i, ['Python','SQL','Pandas','NumPy','Machine Learning','PyTorch']],
  [/devops|cloud|sre/i, ['Linux','Docker','Kubernetes','AWS','CI/CD','Git','Terraform']],
  [/product\s*manager|product/i, ['Product Management','SQL','Agile','Data Analysis','Figma']],
  [/design|ux|ui/i, ['Figma','UI/UX','HTML','CSS','Product Management']]
]

const WEAK_VERB_MAP = [
  [/^helped\s+(?:with|to|in)?\s*/i, 'Supported '],
  [/^worked\s+on\s+/i, 'Contributed to '],
  [/^responsible\s+for\s+/i, 'Held responsibility for '],
  [/^assisted\s+(?:with|in|to)?\s*/i, 'Supported '],
  [/^was\s+in\s+charge\s+of\s+/i, 'Led '],
  [/^tasked\s+with\s+/i, 'Assigned to '],
  [/^did\s+/i, 'Executed '],
  [/^made\s+/i, 'Created ']
]

const STRONGER_VERB_MAP = [
  [/^supported\s+/i, 'Contributed to '],
  [/^created\s+/i, 'Developed '],
  [/^managed\s+/i, 'Oversaw ']
]

const FORMAL_REPLACEMENTS = [
  [/\bcan't\b/gi, 'cannot'],
  [/\bdon't\b/gi, 'do not'],
  [/\bdoesn't\b/gi, 'does not'],
  [/\bdidn't\b/gi, 'did not'],
  [/\bI'm\b/g, 'I am'],
  [/\bawesome\b/gi, 'effective'],
  [/\bgreat\b/gi, 'strong'],
  [/\bstuff\b/gi, 'deliverables'],
  [/\bthings\b/gi, 'tasks'],
  [/\bfixed\b/gi, 'resolved'],
  [/\bgot\b/gi, 'achieved']
]

const tokenize = (text = '') =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.#/+\-][\p{L}\p{N}]+)*(?:\+\+|#)?/gu) || [])

const cleanLines = (text = '') =>
  String(text || '').split(/\r?\n/).map(s => s.replace(/^[•\-*▪–—]+\s*/, '').trim()).filter(Boolean)

export function sanitizeUntrustedText(raw = '') {
  return String(raw || '')
    .split(/\r?\n/)
    .filter(line => !INJECTION_LINE_RE.test(line))
    .join('\n')
    .trim()
}

export function parseImportedText(rawText = '') {
  const safe = sanitizeUntrustedText(rawText)
  const rawLines = safe.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (!rawLines.length) {
    return {
      name: '', email: '', phone: '', location: '', links: '',
      role: '', summary: '', skills: '', experience: '', projects: '', education: ''
    }
  }

  const emailMatch = safe.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)
  const phoneMatch = safe.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4}/)
  const linkMatches = safe.match(/(?:https?:\/\/|github\.com\/|linkedin\.com\/in\/)[^\s,|)]+/gi) || []

  let name = ''
  const firstNonContact = rawLines.find(l =>
    !/@/.test(l) && !/https?:\/\//i.test(l) && l.length <= 60 && !/^(resume|curriculum vitae|summary|skills|experience|education)$/i.test(l)
  )
  if (firstNonContact) name = firstNonContact.replace(/^[•\-*]+\s*/, '')

  const sections = { header: [], summary: [], skills: [], experience: [], projects: [], education: [] }
  let current = 'header'
  const headerRe = {
    summary: /^(?:summary|profile|about|objective|professional summary)\b:?$/i,
    skills: /^(?:skills|technical skills|core skills|technologies|tools|competencies)\b:?$/i,
    experience: /^(?:experience|work experience|employment|internships?|work history)\b:?$/i,
    projects: /^(?:projects?|academic projects?|selected projects?)\b:?$/i,
    education: /^(?:education|academic background|qualifications?)\b:?$/i
  }

  for (const line of rawLines) {
    if (line === name && current === 'header') continue
    const matchedKey = Object.keys(headerRe).find(k => headerRe[k].test(line.replace(/[:\-–—]+$/, '').trim()))
    if (matchedKey) {
      current = matchedKey
      continue
    }
    sections[current].push(line)
  }

  // Extract skills either from Skills section or by matching known skills strictly present in raw text
  const foundSkills = []
  const addSkill = s => {
    const t = s.trim()
    if (t && t.length <= 40 && !foundSkills.some(x => x.toLowerCase() === t.toLowerCase())) foundSkills.push(t)
  }
  if (sections.skills.length) {
    sections.skills.join(', ').split(/[,|•·]+/).forEach(addSkill)
  } else {
    for (const sk of KNOWN_SKILLS) {
      const esc = sk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(safe)) {
        addSkill(sk)
      }
    }
  }

  // Fallback for unstructured pasted text without headings
  let experienceLines = sections.experience.map(l => l.replace(/^[•\-*]+\s*/, ''))
  let projectLines = sections.projects.map(l => l.replace(/^[•\-*]+\s*/, ''))
  let educationLines = sections.education.map(l => l.replace(/^[•\-*]+\s*/, ''))

  if (!experienceLines.length && !projectLines.length) {
    const remaining = sections.header.filter(l =>
      l !== name &&
      (!emailMatch || !l.includes(emailMatch[0])) &&
      (!phoneMatch || !l.includes(phoneMatch[0])) &&
      !linkMatches.some(u => l.includes(u))
    )
    for (const l of remaining) {
      if (/\b(?:b\.?tech|b\.?sc|b\.?e\.?|m\.?tech|mba|bachelor|master|university|college|institute|cgpa|gpa|20\d{2})\b/i.test(l) && l.length < 110) {
        educationLines.push(l)
      } else {
        experienceLines.push(l.replace(/^[•\-*]+\s*/, ''))
      }
    }
  }

  const locationMatch = safe.match(/\b(?:Bengaluru|Bangalore|Mumbai|Delhi|New Delhi|Hyderabad|Pune|Chennai|Kolkata|Noida|Gurugram|India|Chicago|New York|San Francisco|Austin|Seattle|Boston|London|Toronto|Remote)\b(?:,\s*[A-Za-z ]{2,20})?/i)
  const roleGuess = sections.header.find(l =>
    l.length <= 64 && !/@/.test(l) && !/\d{5,}/.test(l) && !/https?:\/\//i.test(l) &&
    /\b(?:engineer|developer|analyst|designer|intern|student|manager|consultant|scientist|associate|specialist|architect|graduate)\b/i.test(l)
  ) || ''

  return {
    name,
    email: emailMatch ? emailMatch[0] : '',
    phone: phoneMatch ? phoneMatch[0].trim() : '',
    location: locationMatch ? locationMatch[0] : '',
    links: [...new Set(linkMatches)].slice(0, 3).join(' · '),
    role: roleGuess,
    summary: sections.summary.join(' '),
    skills: foundSkills.join(', '),
    experience: experienceLines.join('\n'),
    projects: projectLines.join('\n'),
    education: educationLines.join('\n')
  }
}

export function detectContext(profile = {}, targetJob = {}) {
  const combined = [
    profile.role, profile.summary, profile.experience, profile.projects, profile.education,
    targetJob.title, sanitizeUntrustedText(targetJob.description)
  ].filter(Boolean).join('\n')

  const role = (targetJob.title || profile.role || '').trim() ||
    (combined.match(/\b(?:Software|Backend|Frontend|Full[- ]?Stack|Data|DevOps|Cloud|ML|Product|Marketing|Finance|Operations|QA)\s+(?:Engineer|Developer|Analyst|Designer|Manager|Intern|Associate)\b/i)?.[0] || 'Candidate')

  let industry = 'General'
  if (/\b(?:software|react|node|api|cloud|devops|backend|frontend|sql|python|java|c\+\+)\b/i.test(combined)) industry = 'Software & Technology'
  else if (/\b(?:finance|accounting|banking|audit|investment|valuation)\b/i.test(combined)) industry = 'Finance & Banking'
  else if (/\b(?:ssc|upsc|railway|govt|government|public sector|psu)\b/i.test(combined)) industry = 'Public Sector & Government'
  else if (/\b(?:marketing|seo|brand|growth|campaign|sales)\b/i.test(combined)) industry = 'Marketing & Growth'
  else if (/\b(?:analytics|tableau|power bi|statistics|data)\b/i.test(combined)) industry = 'Data & Analytics'

  let level = 'early-career'
  const yearsMatch = combined.match(/\b(\d{1,2})\+?\s*years?\b/i)
  const years = yearsMatch ? Number(yearsMatch[1]) : 0
  if (/\b(?:vp|director|head of|chief|principal|executive)\b/i.test(combined) || years >= 10) level = 'executive'
  else if (/\b(?:senior|staff|lead)\b/i.test(combined) || years >= 5) level = 'senior'
  else if (years >= 2) level = 'mid-level'
  else if (/\b(?:fresher|student|intern|campus|class of 202[5-9]|expected 202[5-9]|undergraduate|b\.?tech)\b/i.test(combined)) level = 'fresher'

  let region = 'Global'
  if (/\b(?:india|bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai|noida|gurugram|lpa|₹|ist|ssc|upsc)\b/i.test(combined)) region = 'India (IN)'
  else if (/\b(?:united states|usa|us remote|chicago|new york|san francisco|california|texas|\$\d)\b/i.test(combined)) region = 'United States (US)'
  else if (/\b(?:uk|london|manchester|£)\b/i.test(combined)) region = 'United Kingdom (UK)'

  return { role, industry, level, region, language: 'English (en)' }
}

export function extractJobSignals(targetJob = {}, profile = {}) {
  const safeDesc = sanitizeUntrustedText(targetJob.description || '')
  const safeTitle = sanitizeUntrustedText(targetJob.title || '')
  const source = [safeTitle, safeDesc].filter(Boolean).join('\n')

  const requiredSkills = []
  const addSkill = s => {
    if (!requiredSkills.some(x => x.toLowerCase() === s.toLowerCase())) requiredSkills.push(s)
  }

  for (const sk of KNOWN_SKILLS) {
    const esc = sk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(source)) {
      addSkill(sk)
    }
  }

  // If user only entered a job title (no description), suggest role-relevant benchmark skills strictly for scoring/matching (never injected into CV!)
  if (!safeDesc && safeTitle) {
    for (const [pattern, hints] of ROLE_SKILL_HINTS) {
      if (pattern.test(safeTitle)) hints.forEach(addSkill)
    }
  }

  const freq = new Map()
  for (const tok of tokenize(source)) {
    if (tok.length < 2 || STOP_WORDS.has(tok) || /^\d+$/.test(tok)) continue
    freq.set(tok, (freq.get(tok) || 0) + 1)
  }
  const topKeywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([word]) => word)

  // Compute match score against user's grounded profile facts ONLY
  const userCorpus = [
    profile.role, profile.summary, profile.skills, profile.experience, profile.projects, profile.education
  ].filter(Boolean).join('\n')
  const userTokens = new Set(tokenize(userCorpus))

  const hasSkillInProfile = sk => {
    const esc = sk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(userCorpus)
  }

  const matchedSkills = requiredSkills.filter(hasSkillInProfile)
  const missingSkills = requiredSkills.filter(sk => !hasSkillInProfile(sk))

  const matchedKeywords = topKeywords.filter(k => userTokens.has(k))
  let score = 0
  if (requiredSkills.length) {
    const skillRatio = matchedSkills.length / requiredSkills.length
    const kwRatio = topKeywords.length ? matchedKeywords.length / topKeywords.length : skillRatio
    score = Math.round((skillRatio * 0.72 + kwRatio * 0.28) * 100)
  } else if (topKeywords.length) {
    score = Math.round((matchedKeywords.length / topKeywords.length) * 100)
  } else if (userCorpus.trim()) {
    score = 70
  }

  return {
    safeTitle,
    safeDesc,
    requiredSkills,
    keywords: [...new Set([...requiredSkills, ...topKeywords])].slice(0, 16),
    matchReport: {
      score: Math.max(0, Math.min(100, score)),
      matchedSkills,
      missingSkills
    }
  }
}

export function buildSectionPrompt({ section, level, role, job, userData, keywords, tone, limit }) {
  const safeFacts = JSON.stringify(userData)
  const safeKw = keywords.length ? keywords.join(', ') : 'none'
  return `Write the ${section} for a ${level} ${role} applying to ${job || role}. Use only these facts: ${safeFacts}. Include these keywords only where the facts support them: ${safeKw}. Tone: ${tone}. Length: ${limit}.`
}

function strengthenWeakVerb(line) {
  for (const [re, rep] of WEAK_VERB_MAP) {
    if (re.test(line)) {
      const next = line.replace(re, rep)
      return next.charAt(0).toUpperCase() + next.slice(1)
    }
  }
  return line.charAt(0).toUpperCase() + line.slice(1)
}

function tightenLine(line, maxWords = 26) {
  let out = line
    .replace(/\b(?:in order to)\b/gi, 'to')
    .replace(/\b(?:successfully|effectively|efficiently|various|multiple different)\s+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  // Only remove complete trailing sentences. Cutting a clause can reverse its meaning.
  const sentences = out.split(/(?<=[.!?])\s+(?=[A-Z])/)
  while (sentences.length > 1 && sentences.join(' ').split(/\s+/).length > maxWords) sentences.pop()
  out = sentences.join(' ')
  return out
}

function applyRefinement(line, action) {
  let out = line.trim()
  if (!out) return out
  if (action === 'shorter') {
    return tightenLine(out, 18)
  }
  if (action === 'stronger') {
    out = strengthenWeakVerb(out)
    for (const [re, rep] of STRONGER_VERB_MAP) {
      if (re.test(out)) {
        out = out.replace(re, rep)
        break
      }
    }
    return out
  }
  if (action === 'formal') {
    for (const [re, rep] of FORMAL_REPLACEMENTS) out = out.replace(re, rep)
    return out.charAt(0).toUpperCase() + out.slice(1)
  }
  // 'impact' never invents metrics; it sharpens phrasing and triggers Achievement Helper
  return strengthenWeakVerb(out)
}

function extractNumbers(text = '') {
  return (String(text).match(/\b\d+(?:[.,]\d+)?%?\+?\b/g) || []).map(n => n.toLowerCase())
}

export function verifySectionOutput({ section, generated, sourceFacts, maxWords = 28 }) {
  const flags = []
  const genText = Array.isArray(generated) ? generated.join('\n') : String(generated || '')
  const srcText = Array.isArray(sourceFacts) ? sourceFacts.join('\n') : String(sourceFacts || '')

  // 1. Invented numbers check
  const srcNumbers = new Set(extractNumbers(srcText))
  const inventedNums = extractNumbers(genText).filter(n => !srcNumbers.has(n))
  if (inventedNums.length) {
    flags.push(`Unverified numbers found (${inventedNums.join(', ')}) — removed or needs confirmation.`)
  }

  // 2. Invented technical skills check
  const srcLower = srcText.toLowerCase()
  const inventedSkills = KNOWN_SKILLS.filter(sk => {
    const esc = sk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}(?:$|[^\\p{L}\\p{N}])`, 'iu')
    return re.test(genText) && !re.test(srcLower)
  })
  if (inventedSkills.length) {
    flags.push(`Ungrounded skill terms detected (${inventedSkills.join(', ')}).`)
  }

  // 3. Weak verbs, repetition & length checks
  const items = Array.isArray(generated) ? generated.filter(Boolean) : cleanLines(genText)
  if (section === 'experience' || section === 'projects') {
    const seenStarters = new Map()
    const seenExact = new Set()
    items.forEach((line, idx) => {
      if (WEAK_VERB_MAP.some(([re]) => re.test(line))) {
        flags.push(`Line ${idx + 1} starts with a weak verb.`)
      }
      const starter = (line.split(/\s+/)[0] || '').toLowerCase()
      if (starter) {
        const count = (seenStarters.get(starter) || 0) + 1
        seenStarters.set(starter, count)
        if (count === 3) flags.push(`Repeated opening verb "${starter}" across 3+ bullets.`)
      }
      const norm = line.toLowerCase()
      if (seenExact.has(norm)) flags.push('Duplicate bullet detected.')
      seenExact.add(norm)
      if (line.split(/\s+/).length > maxWords) {
        flags.push(`Line ${idx + 1} exceeds ${maxWords} words.`)
      }
    })
  } else if (section === 'summary') {
    const wc = genText.trim() ? genText.trim().split(/\s+/).length : 0
    if (wc > maxWords) flags.push(`Summary exceeds ${maxWords} words (${wc}).`)
  }

  return { passed: flags.length === 0, flags }
}

function rankByKeywords(items, keywords) {
  const kwSet = new Set(keywords.flatMap(k => tokenize(k)))
  return items
    .map((text, index) => {
      const hits = [...new Set(tokenize(text))].filter(t => kwSet.has(t))
      return { text, index, score: hits.length, hits }
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
}

function findAchievementQuestion(bullets = []) {
  const idx = bullets.findIndex(b => b.trim().length > 15 && !/\d/.test(b))
  if (idx === -1) return null
  const snippet = bullets[idx].length > 72 ? bullets[idx].slice(0, 72) + '…' : bullets[idx]
  return {
    bulletIndex: idx,
    bulletPreview: snippet,
    question: `Do you have a real number or outcome for "${snippet}" (for example, users served, time saved, or scale)? Leave blank to keep it without numbers.`
  }
}

export function generateTailoredCV(profile = {}, targetJob = {}, options = {}) {
  const tone = options.tone || 'Clear, direct, ATS-friendly'
  const actionBySection = options.actions || {}
  const context = detectContext(profile, targetJob)
  const signals = extractJobSignals(targetJob, profile)
  const jobLabel = signals.safeTitle || context.role

  const rawSkills = String(profile.skills || '').split(/[,\n|•]+/).map(s => s.trim()).filter(Boolean)
  const rawExp = cleanLines(profile.experience)
  const rawProj = cleanLines(profile.projects)
  const rawEdu = cleanLines(profile.education)
  const rawSummary = sanitizeUntrustedText(profile.summary || '')

  // 1. Skills section (strictly user's skills, reordered so JD-matched skills lead)
  const rankedSkills = rankByKeywords(rawSkills, signals.keywords)
  const orderedSkills = rankedSkills.map(x => x.text)
  const matchedInSkills = rankedSkills.filter(x => x.score > 0).map(x => x.text)
  const skillsPrompt = buildSectionPrompt({
    section: 'skills',
    level: context.level,
    role: context.role,
    job: jobLabel,
    userData: rawSkills,
    keywords: signals.matchReport.matchedSkills,
    tone,
    limit: 'Comma-separated list of user-verified skills only'
  })
  const skillsVerification = verifySectionOutput({ section: 'skills', generated: orderedSkills.join(', '), sourceFacts: rawSkills })

  // 2. Summary section (built strictly from user's stated summary, role, top verified skills, and education)
  const buildGroundedSummary = (tight = false) => {
    if (rawSummary) {
      let s = applyRefinement(rawSummary, actionBySection.summary || (tight ? 'shorter' : ''))
      return tight ? tightenLine(s, 42) : s
    }
    const parts = []
    const roleLabel = profile.role?.trim()
    if (roleLabel) {
      parts.push(roleLabel + (orderedSkills.length ? ' · ' + orderedSkills.slice(0, 4).join(', ') : ''))
    } else if (orderedSkills.length) {
      parts.push(`Focused on ${orderedSkills.slice(0, 5).join(', ')}.`)
    }
    if (rawEdu[0] && !tight) parts.push(`Education: ${rawEdu[0]}.`)
    let out = parts.join(' ').trim()
    if (actionBySection.summary) out = applyRefinement(out, actionBySection.summary)
    return tight ? tightenLine(out, 42) : out
  }

  const summarySource = [rawSummary, profile.role, rawSkills.join(', '), rawEdu[0]].filter(Boolean)
  const summaryPrompt = buildSectionPrompt({
    section: 'summary',
    level: context.level,
    role: context.role,
    job: jobLabel,
    userData: summarySource,
    keywords: signals.matchReport.matchedSkills,
    tone,
    limit: '2–3 sentences, max 50 words'
  })

  let summaryText = buildGroundedSummary(false)
  let summaryCheck = verifySectionOutput({ section: 'summary', generated: summaryText, sourceFacts: summarySource, maxWords: 55 })
  let summaryRetried = false
  if (!summaryCheck.passed) {
    summaryRetried = true
    summaryText = buildGroundedSummary(true)
    summaryCheck = verifySectionOutput({ section: 'summary', generated: summaryText, sourceFacts: summarySource, maxWords: 55 })
  }

  // 3. Experience & Projects sections (reorder + strengthen weak verbs + verify + 1x retry)
  const processBullets = (sectionName, rawItems) => {
    const ranked = rankByKeywords(rawItems, signals.keywords)
    const action = actionBySection[sectionName]
    const transform = (items, tight) => {
      const seenStarters = new Set()
      return items.map(item => {
        let line = strengthenWeakVerb(item.text)
        if (action) line = applyRefinement(line, action)
        if (tight) line = tightenLine(line, 26)
        // Avoid repeating same opener 3+ times on retry
        if (tight) {
          const starter = (line.split(/\s+/)[0] || '').toLowerCase()
          if (seenStarters.has(starter) && /^built\b/i.test(line)) {
            line = line.replace(/^built\b/i, 'Developed')
          }
          seenStarters.add((line.split(/\s+/)[0] || '').toLowerCase())
        }
        return line
      })
    }

    const prompt = buildSectionPrompt({
      section: sectionName,
      level: context.level,
      role: context.role,
      job: jobLabel,
      userData: rawItems,
      keywords: signals.matchReport.matchedSkills,
      tone,
      limit: 'Max 28 words per bullet, grounded facts only'
    })

    let bullets = transform(ranked, false)
    let check = verifySectionOutput({ section: sectionName, generated: bullets, sourceFacts: rawItems, maxWords: 28 })
    let retried = false
    if (!check.passed) {
      retried = true
      bullets = transform(ranked, true)
      check = verifySectionOutput({ section: sectionName, generated: bullets, sourceFacts: rawItems, maxWords: 28 })
    }

    const reordered = ranked.some((r, idx) => r.index !== idx)
    const strengthened = rawItems.some(line => WEAK_VERB_MAP.some(([re]) => re.test(line)))
    const whyParts = []
    if (reordered) whyParts.push('Moved lines matching target keywords to the top.')
    if (strengthened) whyParts.push('Replaced weak opening phrases with direct action verbs.')
    if (action) whyParts.push(`Applied "${action}" refinement without adding unverified claims.`)
    if (!whyParts.length) whyParts.push('Preserved your verified facts cleanly in ATS-ready order.')

    return {
      section: sectionName,
      prompt,
      items: bullets,
      whyChanged: whyParts.join(' '),
      verification: { ...check, retried }
    }
  }

  const experienceSection = processBullets('experience', rawExp)
  const projectsSection = processBullets('projects', rawProj)

  const pendingQuestion = findAchievementQuestion(experienceSection.items) ||
    (projectsSection.items.length ? (() => {
      const q = findAchievementQuestion(projectsSection.items)
      return q ? { ...q, section: 'projects' } : null
    })() : null)

  if (pendingQuestion && !pendingQuestion.section) pendingQuestion.section = 'experience'

  return {
    context,
    signals,
    matchReport: signals.matchReport,
    sections: {
      summary: {
        section: 'summary',
        prompt: summaryPrompt,
        text: summaryText,
        whyChanged: rawSummary
          ? 'Tightened your summary for clarity using only details you provided.'
          : 'Drafted a concise summary from your target role, verified skills, and education.',
        verification: { ...summaryCheck, retried: summaryRetried }
      },
      skills: {
        section: 'skills',
        prompt: skillsPrompt,
        items: orderedSkills,
        whyChanged: matchedInSkills.length
          ? `Placed ${matchedInSkills.length} job-matched skill${matchedInSkills.length === 1 ? '' : 's'} first (${matchedInSkills.slice(0, 4).join(', ')}).`
          : 'Listed only the skills you entered without adding missing keywords.',
        verification: { ...skillsVerification, retried: false }
      },
      experience: experienceSection,
      projects: projectsSection,
      education: {
        section: 'education',
        items: rawEdu,
        whyChanged: 'Kept your education entries exactly as stated.',
        verification: { passed: true, retried: false, flags: [] }
      }
    },
    pendingQuestion
  }
}

export function formatPlainTextCV(profile = {}, sections = {}) {
  const contactBits = [profile.location, profile.email, profile.phone, profile.links].filter(Boolean).join(' | ')
  const blocks = []
  const head = [profile.name, profile.role, contactBits].filter(Boolean).join('\n')
  if (head) blocks.push(head)
  if (sections.summary?.text) blocks.push(`SUMMARY\n${sections.summary.text}`)
  if (sections.skills?.items?.length) blocks.push(`SKILLS\n${sections.skills.items.join(', ')}`)
  if (sections.experience?.items?.length) {
    blocks.push(`EXPERIENCE\n${sections.experience.items.map(b => `- ${b}`).join('\n')}`)
  }
  if (sections.projects?.items?.length) {
    blocks.push(`PROJECTS\n${sections.projects.items.map(b => `- ${b}`).join('\n')}`)
  }
  if (sections.education?.items?.length) {
    blocks.push(`EDUCATION\n${sections.education.items.join('\n')}`)
  }
  return blocks.join('\n\n')
}
