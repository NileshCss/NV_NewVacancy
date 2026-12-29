/**
 * smartmatch.api.js
 * Reads a resume file, builds an OpenAI prompt, sends it to the
 * Supabase "analyze-resume" Edge Function, and returns parsed results.
 */
const client = async () => (await import('../services/supabase.js')).supabase

// ── Helpers ───────────────────────────────────────────

import { readCV } from '../components/career/readCV.mjs'

const MODE_INSTRUCTIONS = {
  full: `Perform a FULL analysis: ATS score, job match, skill gaps, strengths, weaknesses with recommendations, salary projection, and skill roadmap.`,
  ats_only: `Perform ATS scoring ONLY: return a detailed ATS score with breakdown (skills, experience, education, completeness, keywords).`,
  skill_gap: `Perform skill gap analysis ONLY: return detected skills, missing critical skills, and a learning roadmap.`,
}

function buildSystemPrompt(mode) {
  return `You are SmartMatch™, an expert AI resume analyzer for the Indian job market.

${MODE_INSTRUCTIONS[mode] || MODE_INSTRUCTIONS.full}

ALWAYS respond with valid JSON matching this structure (include ALL fields even if empty/zero):
{
  "success": true,
  "data": {
    "parsed": {
      "name": "string",
      "email": "string",
      "phone": "string",
      "total_experience_years": 0,
      "education": [],
      "projects": [],
      "skills": {
        "languages": [],
        "frontend": [],
        "backend": [],
        "databases": [],
        "cloud_devops": []
      }
    },
    "ats": {
      "score": 0,
      "grade": "D",
      "verdict": "string",
      "percentile": "string",
      "breakdown": {
        "skills":       { "raw_score": 0, "missing_critical": [] },
        "experience":   { "raw_score": 0 },
        "education":    { "raw_score": 0 },
        "completeness": { "raw_score": 0 },
        "keywords":     { "raw_score": 0, "missing_high_value": [] }
      }
    },
    "job_match": {
      "enabled": false,
      "score": 0,
      "verdict": "string",
      "apply_recommended": false,
      "breakdown": { "skills": 0, "experience": 0, "education": 0, "keywords": 0 },
      "required_matched": [],
      "required_missing": []
    },
    "strengths": [],
    "weaknesses": [
      { "severity": "critical|high|medium", "title": "string", "description": "string", "score_boost": 0, "before": "", "after": "" }
    ],
    "top_actions": [
      { "action": "string", "score_boost": 0, "time_estimate": "string" }
    ],
    "salary": {
      "current_band": "string",
      "after_rewrite": "string",
      "after_3months": "string",
      "after_6months": "string"
    },
    "skill_roadmap": [
      { "phase": "string", "duration": "string", "skills": [], "milestone": "string", "salary_unlocked": "string" }
    ],
    "meta": {
      "experience_level": "fresher|junior|mid|senior|lead"
    }
  }
}`
}

// ── Main export ───────────────────────────────────────

/**
 * Analyze a resume file.
 * @param {File}   file    — The uploaded resume file
 * @param {string} jobDesc — Optional job description text
 * @param {string} mode    — 'full' | 'ats_only' | 'skill_gap' | 'rewrite'
 * @returns {Promise<object>} parsed analysis data
 */
export async function analyzeResume(file, jobDesc = '', mode = 'full', analyze = callEdgeFunction) {
  const resumeText = await readCV(file)
  if (mode === 'rewrite') return { ...generateLocalAnalysis(resumeText, jobDesc), sourceText:resumeText }

  // 2. Build messages array for OpenAI
  const systemPrompt = buildSystemPrompt(mode)
  let userContent = `Here is the resume to analyze:\n\n---\n${resumeText.slice(0, 12000)}\n---`
  if (jobDesc && jobDesc.trim()) {
    userContent += `\n\nHere is the target job description:\n\n---\n${jobDesc.slice(0, 6000)}\n---\n\nPlease set job_match.enabled = true and score the match.`
  }
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user',   content: userContent },
  ]

  // 3. Call Edge Function with timeout
  try {
    const result = await analyze(messages)
    const { rewritten_bullets, ...analysis } = result
    return { ...analysis, sourceText:resumeText }
  } catch (edgeErr) {
    console.warn('[smartmatch.api] Edge function failed:', edgeErr.message)
    console.warn('[smartmatch.api] Falling back to local analysis from resume text...')
    // Fallback: generate results locally from the resume text
    return { ...generateLocalAnalysis(resumeText, jobDesc), sourceText:resumeText }
  }
}

/** Call the real Supabase edge function with a 25s timeout */
async function callEdgeFunction(messages) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25000)

  try {
    const { data, error } = await (await client()).functions.invoke('analyze-resume', {
      signal: controller.signal,
      body: { messages, max_tokens: 3500, temperature: 0.15 },
    })

    clearTimeout(timeout)

    if (error) throw new Error(error.message || 'Edge function error')

    const content = data?.choices?.[0]?.message?.content
    if (!content) throw new Error('Empty AI response')

    const parsed = JSON.parse(content)
    const result = parsed?.data || parsed
    if (!result?.parsed && !result?.ats) throw new Error('Unexpected format')
    return result
  } catch (err) {
    clearTimeout(timeout)
    throw err
  }
}

/** Extract basic info from resume text and generate local analysis */
function generateLocalAnalysis(text, jobDesc) {
  // Extract name (first non-empty line that looks like a name)
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  const nameLine = lines[0] || 'Candidate'

  // Extract email
  const emailMatch = text.match(/[\w.-]+@[\w.-]+\.\w{2,}/)
  const email = emailMatch ? emailMatch[0] : ''

  // Extract phone
  const phoneMatch = text.match(/[\+]?[\d\s\-().]{10,}/)
  const phone = phoneMatch ? phoneMatch[0].trim() : ''

  // Detect skills by matching common tech keywords
  const skillKeywords = {
    languages:    ['JavaScript','TypeScript','Python','Java','C++','C#','Go','Rust','PHP','Ruby','Swift','Kotlin','SQL','HTML','CSS','Dart'],
    frontend:     ['React','Angular','Vue','Next.js','Nuxt','Svelte','Redux','Tailwind','Bootstrap','SASS','jQuery','Material UI','Chakra'],
    backend:      ['Node.js','Express','Django','Flask','Spring','FastAPI','NestJS','Rails','Laravel','GraphQL','REST','gRPC','Prisma'],
    databases:    ['MongoDB','PostgreSQL','MySQL','Redis','DynamoDB','Firebase','Supabase','SQLite','Elasticsearch','Cassandra'],
    cloud_devops: ['AWS','Azure','GCP','Docker','Kubernetes','CI/CD','GitHub Actions','Jenkins','Terraform','Nginx','Linux','Vercel','Netlify'],
  }

  const detected = {}
  const mentions = (source, skill) => {
    const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp('(?:^|[^a-z0-9])' + escaped + '(?![a-z0-9])').test(source)
  }
  const textLower = text.toLowerCase()
  let totalSkills = 0
  for (const [cat, keywords] of Object.entries(skillKeywords)) {
    detected[cat] = keywords.filter(k => mentions(textLower, k))
    totalSkills += detected[cat].length
  }

  // Detect experience years
  const yearMatch = text.match(/(\d+)\+?\s*(?:years?|yrs?)\s*(?:of\s*)?(?:experience|exp)/i)
  const expYears = yearMatch ? parseInt(yearMatch[1]) : 0

  // Count projects
  const projectCount = (text.match(/project/gi) || []).length

  // Calculate ATS score based on what was found
  const skillScore    = Math.min(100, totalSkills * 7)
  const expScore      = Math.min(100, expYears * 20)
  const eduScore      = textLower.includes('bachelor') || textLower.includes('b.tech') || textLower.includes('b.e.') ? 80 : textLower.includes('master') ? 95 : 40
  const completeScore = (email ? 25 : 0) + (phone ? 25 : 0) + (expYears > 0 ? 25 : 0) + (totalSkills > 3 ? 25 : 0)
  const keywordScore  = Math.min(100, totalSkills * 5 + (textLower.includes('github') ? 10 : 0) + (textLower.includes('linkedin') ? 10 : 0))

  const atsScore = Math.round(skillScore * 0.4 + expScore * 0.25 + eduScore * 0.15 + completeScore * 0.1 + keywordScore * 0.1)
  const atsGrade = atsScore >= 85 ? 'A+' : atsScore >= 75 ? 'A' : atsScore >= 65 ? 'B+' : atsScore >= 55 ? 'B' : atsScore >= 45 ? 'C' : atsScore >= 35 ? 'D' : 'F'

  // Job match (if JD provided)
  const hasJd = Boolean(jobDesc && jobDesc.trim())
  const jdLower = (jobDesc || '').toLowerCase()
  const requested = hasJd ? Object.values(skillKeywords).flat().filter(s => mentions(jdLower, s)) : []
  const matchedSkills = requested.filter(s => mentions(textLower, s))
  const missingSkills = requested.filter(s => !mentions(textLower, s))
  const jmScore = hasJd ? Math.min(95, Math.round((matchedSkills.length / Math.max(1, matchedSkills.length + missingSkills.length)) * 100)) : 0

  // Determine experience level
  const expLevel = expYears >= 8 ? 'senior' : expYears >= 4 ? 'mid' : expYears >= 1 ? 'junior' : 'fresher'

  const criticalMissing = missingSkills

  return {
    parsed: {
      name: nameLine.slice(0, 60),
      email,
      phone,
      total_experience_years: expYears,
      education: [],
      projects: Array(Math.min(projectCount, 5)).fill({ name: 'Project' }),
      skills: detected,
    },
    ats: {
      score: atsScore,
      grade: atsGrade,
      verdict: atsScore >= 75 ? 'Strong Resume ✨' : atsScore >= 55 ? 'Good — Room for Improvement' : atsScore >= 40 ? 'Needs Work' : 'Major Improvement Needed',
      breakdown: {
        skills:       { raw_score: skillScore,    missing_critical: criticalMissing },
        experience:   { raw_score: expScore },
        education:    { raw_score: eduScore },
        completeness: { raw_score: completeScore },
        keywords:     { raw_score: keywordScore,  missing_high_value: criticalMissing.slice(0, 3) },
      },
    },
    job_match: {
      enabled: hasJd,
      score: jmScore,
      verdict: !hasJd ? 'No JD provided' : jmScore >= 75 ? 'Strong Match' : jmScore >= 50 ? 'Moderate Match' : 'Weak Match',
      breakdown: { skills: jmScore, experience: Math.min(100, expYears * 18), education: eduScore, keywords: keywordScore },
      required_matched: matchedSkills.slice(0, 10),
      required_missing: missingSkills,
    },
    strengths: [
      totalSkills > 5 && `Strong skill set with ${totalSkills} technologies detected`,
      expYears > 0 && `${expYears}+ years of relevant experience`,
      email && phone && 'Complete contact information provided',
      projectCount > 0 && `${projectCount} project(s) showcased`,
      detected.frontend.length > 0 && `Frontend skills: ${detected.frontend.join(', ')}`,
      detected.backend.length > 0 && `Backend skills: ${detected.backend.join(', ')}`,
    ].filter(Boolean),
    weaknesses: criticalMissing.map(skill => ({
      title: 'Check the listed skill: ' + skill,
      description: 'Only include it if you have used it and can describe your experience.',
      severity: 'medium'
    })),
    top_actions: [],
    skill_roadmap: [],
    meta: { experience_level: expLevel, local:true },
  }
}

/**
 * Get user's SmartMatch analysis history from Supabase DB
 * @param {string} userId
 * @returns {Promise<Array>}
 */
export async function getHistory(userId) {
  if (!userId) return []
  const { data, error } = await (await client())
    .from('smartmatch_results')
    .select('id, created_at, ats_score, match_count')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw new Error(error.message)
  return data ?? []
}

/**
 * Get a specific SmartMatch result by ID
 * @param {string} id
 * @returns {Promise<object>}
 */
export async function getAnalysis(id) {
  const { data, error } = await (await client())
    .from('smartmatch_results')
    .select('*')
    .eq('id', id)
    .single()
  if (error) throw new Error(error.message)
  return data
}
