import React from 'react'
import { useAuth } from '../context/AuthContext'
import { useRouter } from '../context/RouterContext'

const FEATURE_PREVIEWS = {
  affiliates: {
    icon: '🎁',
    badge: 'Members Only • Free Access',
    title: 'Exclusive Student Offers & Deals',
    description: 'Unlock curated partner discounts on exam prep courses, test series, laptops, and career tools handpicked for New_vacancy aspirants.',
    highlights: [
      'Verified discounts on top SSC, UPSC & IT learning platforms',
      'Early access to seasonal student deals & scholarship coupons',
      '100% free with your New_vacancy account',
    ],
  },
  smartmatch: {
    icon: '🧠',
    badge: 'AI Career Tool • Free',
    title: 'SmartMatch™ Resume Analyzer',
    description: 'Upload your resume to get an instant ATS compatibility score, skill gap breakdown, and tailored Govt & Private job matches.',
    highlights: [
      'Instant ATS score & section-by-section resume feedback',
      'Personalized skill gap roadmap & salary insights',
      'Matched opportunities across Govt & Private sectors',
    ],
  },
  'mock-tests': {
    icon: '📝',
    badge: 'Exam Prep • Free',
    title: 'Full-Length Mock Tests & Analytics',
    description: 'Practice with timed exam-pattern mock tests for SSC, UPSC, Railway, Banking, and more with instant scorecards and detailed solutions.',
    highlights: [
      'Real exam interface with timer & question navigator',
      'Instant accuracy, percentile & topic-wise breakdown',
      'Track your attempt history and progress over time',
    ],
  },
}

function getFeaturePreview(page = '') {
  if (page === 'offers' || page === 'affiliates') return FEATURE_PREVIEWS.affiliates
  if (page === 'smartmatch') return FEATURE_PREVIEWS.smartmatch
  if (page === 'mock-tests' || page.startsWith('mock-tests/')) return FEATURE_PREVIEWS['mock-tests']
  return {
    icon: '🔒',
    badge: 'Sign in Required',
    title: 'Sign in to continue',
    description: 'This feature requires a free New_vacancy account so we can save your progress and personalize your experience.',
    highlights: [
      'Save jobs & track application deadlines',
      'Access SmartMatch™, Mock Tests & Student Offers',
      'Sync across desktop and mobile seamlessly',
    ],
  }
}

/**
 * ProtectedRoute
 * --------------
 * Guards pages requiring standard student/user authentication.
 * Shows a clear feature preview & sign-in prompt instead of silently redirecting.
 */
export default function ProtectedRoute({ children }) {
  const { user, loading, initialized } = useAuth()
  const { page, navigate } = useRouter()

  // ── Still loading session ─────────────────────────────────────
  if (!initialized || loading) {
    return (
      <div style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '1rem',
        background: 'var(--bg-base)',
      }}>
        <div style={{
          width: 44,
          height: 44,
          border: '3px solid var(--brand)',
          borderTopColor: 'transparent',
          borderRadius: '50%',
          animation: 'spin 0.8s linear infinite',
        }} />
        <p style={{ color: 'var(--text-muted)', fontSize: '.9rem' }}>Verifying secure session...</p>
      </div>
    )
  }

  // ── Not signed in — show feature preview with clear CTA ───────
  if (!user) {
    const preview = getFeaturePreview(page)

    const goAuth = (target) => {
      sessionStorage.setItem('redirectAfterLogin', page)
      navigate(target)
    }

    return (
      <section className="gate-preview-page">
        <div className="gate-preview-card anim-up">
          <div className="gate-preview-badge">{preview.badge}</div>
          <div className="gate-preview-icon" aria-hidden="true">{preview.icon}</div>
          <h1 className="gate-preview-title">{preview.title}</h1>
          <p className="gate-preview-desc">{preview.description}</p>

          <ul className="gate-preview-list">
            {preview.highlights.map((item) => (
              <li key={item}>
                <span className="gate-preview-check" aria-hidden="true">✓</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="gate-preview-actions">
            <button
              type="button"
              className="btn btn-primary gate-preview-cta"
              onClick={() => goAuth('login')}
            >
              Sign in to continue →
            </button>
            <button
              type="button"
              className="btn gate-preview-secondary"
              onClick={() => goAuth('signup')}
            >
              Create free account
            </button>
          </div>

          <button
            type="button"
            className="gate-preview-back"
            onClick={() => navigate('home')}
          >
            ← Back to Home
          </button>
        </div>
      </section>
    )
  }

  // ── User is authenticated — render content ───────────────────
  return children
}
