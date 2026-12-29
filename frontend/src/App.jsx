import { lazy, Suspense, useEffect } from 'react'
import { useRouter } from './context/RouterContext'
import { useAuth }   from './context/AuthContext'
import Navbar    from './components/Navbar'
import './portal.css'
import Footer    from './components/Footer'
import HomePage  from './pages/HomePage'
import JobsPage  from './pages/JobsPage'
import NewsPage  from './pages/NewsPage'
import AffiliatesPage   from './pages/AffiliatesPage'
import LoginPage        from './pages/LoginPage'
import SignupPage       from './pages/SignupPage'
import SavedJobsPage    from './pages/SavedJobsPage'
import AdminPanel       from './pages/AdminPanel'
import AuthCallbackPage from './pages/AuthCallbackPage'
import ProtectedAdminRoute from './components/ProtectedAdminRoute'
import ProtectedRoute from './components/ProtectedRoute'
import SmartMatchPage   from './pages/SmartMatchPage'
import CVBuilder from './components/career/CVBuilder'
import ResetPasswordPage from './pages/ResetPasswordPage'
import ProfileCompletionModal from './components/auth/ProfileCompletionModal'
import WalkinsPage        from './pages/WalkinsPage'
import InternshipsPage    from './pages/InternshipsPage'
import AssistantPage      from './pages/AssistantPage'
import JobDetailPage      from './pages/JobDetailPage'
import ExamDirectory      from './pages/exam/ExamDirectory'
import ExamLandingPage    from './pages/exam/ExamLandingPage'
import MockTestList       from './pages/exam/MockTestList'
import MockTestPlayer     from './pages/exam/MockTestPlayer'
import MockTestResult     from './pages/exam/MockTestResult'


const CareerPage = lazy(() => import('./career/CareerPage'))

// Pages that don't show the Footer
const NO_FOOTER_PAGES = new Set(['us-2027', 'login', 'signup', 'admin', 'auth/callback', 'reset-password', 'auth/reset-password'])

export default function App() {
  const { page, navigate } = useRouter()
  useEffect(() => {
    const names = { home: 'Government and private jobs in India', cv: 'Build your CV', login: 'Sign in', signup: 'Create account', 'govt-jobs': 'Government jobs', 'job-search':'Job search', smartmatch: 'SmartMatch CV analysis', jobs:'Job details', 'mock-tests':'Mock tests' }
    const route = page.split('/')[0]
    document.title = (names[route] || route.replaceAll('-', ' ').replace(/^./, c => c.toUpperCase())) + ' · NewVacancy'
    const frame = requestAnimationFrame(() => document.getElementById('main-content')?.focus({preventScroll:true}))
    return () => cancelAnimationFrame(frame)
  }, [page])
  const { initialized, loading, isRecoverySession, user } = useAuth()

  // Top-level recovery guard: whenever Supabase fires a PASSWORD_RECOVERY event,
  // AuthContext sets isRecoverySession=true. Immediately navigate to the
  // Set New Password screen regardless of what page the user landed on.
  // Guard: if already on the reset-password page, don't push another history entry.
  useEffect(() => {
    if (isRecoverySession && page !== 'auth/reset-password' && page !== 'reset-password') {
      navigate('auth/reset-password', { replace: true })
    }
  }, [isRecoverySession, page, navigate])

  // Detect OAuth / magic-link / password-reset redirect on first load.
  // This runs once on mount to check if the URL contains auth params
  // (e.g. Google OAuth code, email verification hash, or recovery token).
  useEffect(() => {
    const path   = window.location.pathname
    const params = new URLSearchParams(window.location.search)
    const hash   = window.location.hash

    const hasOAuthCode  = params.has('code') && params.has('state')  // PKCE (Google OAuth)
    const hasHashToken  = hash.includes('access_token=')
    // Password recovery links include type=recovery in the hash or search params
    const isRecovery    = hash.includes('type=recovery') || params.get('type') === 'recovery'

    // Direct reset-password landing (new flow: Supabase redirects to /auth/reset-password)
    if (page === 'auth/reset-password') {
      // RouterContext already resolved this from the URL — no action needed.
      // The page state is already 'auth/reset-password'. Just return.
      return
    }

    if (isRecovery) {
      // Legacy recovery via /auth/callback — still handled for compatibility
      navigate('auth/callback')
      return
    }

    if (path === '/auth/callback' || hasOAuthCode || hasHashToken) {
      navigate('auth/callback')
    }
  }, [navigate, page])

  // Show loading screen until auth is initialized
  if (!initialized || loading) {
    return (
      <div
        style={{
          minHeight:       '100vh',
          display:         'flex',
          alignItems:      'center',
          justifyContent:  'center',
          flexDirection:   'column',
          gap:             '0.75rem',
          background:      'var(--bg-base)',
        }}
      >
        <div
          style={{
            width:           44,
            height:          44,
            border:          '3px solid var(--brand)',
            borderTopColor:  'transparent',
            borderRadius:    '50%',
            animation:       'spin 0.8s linear infinite',
          }}
        />
        <div style={{ color: 'var(--text-muted)', fontSize: '.85rem' }}>
          Loading secure session...
        </div>
      </div>
    )
  }

  const renderPage = () => {
    switch (page) {
      case 'us-2027': return (
        <Suspense fallback={<div role="status">Opening student workspace…</div>}>
          <CareerPage />
        </Suspense>
      )
      case 'home':          return <HomePage />
      case 'job-search':    return <JobsPage />
      case 'govt-jobs':     return <JobsPage category="govt" />
      case 'private-jobs':  return <JobsPage category="private" />
      case 'internships':   return <InternshipsPage />
      case 'walk-ins':      return <WalkinsPage />
      case 'assistant':     return <AssistantPage />
      case 'news':          return <NewsPage />
      case 'offers':
      case 'affiliates':    return <ProtectedRoute><AffiliatesPage /></ProtectedRoute>
      case 'login':         return <LoginPage />
      case 'signup':        return <SignupPage />
      case 'saved-jobs':    return <SavedJobsPage />
      case 'cv': return <CVBuilder standalone key={user?.id || 'guest'} />
      case 'smartmatch':    return <ProtectedRoute><SmartMatchPage key={user?.id} /></ProtectedRoute>
      case 'admin':         return <ProtectedAdminRoute><AdminPanel /></ProtectedAdminRoute>
      case 'auth/callback': return <AuthCallbackPage />
      case 'reset-password':      return <ResetPasswordPage />
      case 'auth/reset-password': return <ResetPasswordPage />  // direct Supabase redirect target
      case 'exams':          return <ExamDirectory />
      case 'mock-tests':     return <ProtectedRoute><MockTestList /></ProtectedRoute>
      default: 
        if (page.startsWith('jobs/')) return <JobDetailPage />
        if (page.startsWith('exams/')) return <ExamLandingPage />
        if (page.startsWith('mock-tests/take/')) return <ProtectedRoute><MockTestPlayer /></ProtectedRoute>
        if (page.startsWith('mock-tests/result/')) return <ProtectedRoute><MockTestResult /></ProtectedRoute>
        return <HomePage />
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <a className="nv-skip" href="#main-content">Skip to content</a>
      {!NO_FOOTER_PAGES.has(page) && <Navbar />}

      <main tabIndex={-1} id="main-content" data-route={page.split('/')[0]} style={{ flex: 1 }}>{renderPage()}</main>
      {!NO_FOOTER_PAGES.has(page) && <Footer />}
      {page !== 'us-2027' && <ProfileCompletionModal />}
    </div>
  )
}
