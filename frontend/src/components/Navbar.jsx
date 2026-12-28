import { useState, useRef, useEffect, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Menu, X, ChevronDown } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useRouter } from '../context/RouterContext'
import { useToast } from '../context/ToastContext'
import { fetchAffiliates } from '../services/api'
import './Navbar.css'

const SERVICES_ROUTES = new Set(['assistant', 'smartmatch', 'cv', 'offers', 'affiliates', 'exams', 'mock-tests'])

const AI_CAREER_TOOLS = [
  { label: 'CV Builder', route: 'cv', live: true },
  { label: 'SmartMatch', route: 'smartmatch', live: true },
  { label: 'AI job agent', route: 'assistant', live: true },
  { label: 'Resume score checker', route: 'smartmatch', live: true },
  { label: 'AI resume maker', route: 'cv', live: true },
  { label: 'Interview Q&A', live: false },
  { label: 'AI mock interview', live: false },
  { label: 'Live AI interview', live: false },
]

const PREMIUM_SERVICES = [
  { label: 'newVacancy Pro', badge: 'Most popular', badgeClass: 'nv-pill-popular', live: false },
  { label: 'Expert resume writing', live: false },
  { label: 'Profile review', live: false },
  { label: 'AI Bootcamps', badge: 'New', badgeClass: 'nv-pill-new', live: false },
]

const EXAM_PREP = [
  { label: 'Exams', route: 'exams', live: true },
  { label: 'Mock Tests', route: 'mock-tests', live: true },
]

const FREE_RESOURCES = [
  { label: 'Resume samples', route: 'cv', live: true },
  { label: 'Job letter samples', live: false },
  { label: 'Offers', route: 'offers', live: true },
]

function isModifiedClick(e) {
  return e.metaKey || e.ctrlKey || e.altKey || e.shiftKey
}

export default function Navbar() {
  const { user, isAdmin, displayName, avatarLetter, signOut, setIsEditingProfile } = useAuth()
  const { page, navigate } = useRouter()
  const toast = useToast()

  const [servicesOpen, setServicesOpen] = useState(false)
  const [employersOpen, setEmployersOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [mobServicesOpen, setMobServicesOpen] = useState(true)
  const [mobEmployersOpen, setMobEmployersOpen] = useState(false)
  const [mobSections, setMobSections] = useState({ ai: true, premium: false, exams: false, resources: false })

  const headerRef = useRef(null)
  const servicesBtnRef = useRef(null)
  const employersBtnRef = useRef(null)
  const accountBtnRef = useRef(null)
  const burgerBtnRef = useRef(null)
  const closeTimerRef = useRef(null)
  const pointerDownRef = useRef(false)
  const hoverOpenedAtRef = useRef(0)

  const { data: offers = [], isLoading: offersLoading } = useQuery({
    queryKey: ['affiliates'],
    queryFn: fetchAffiliates,
    staleTime: 60_000,
    retry: 1,
  })

  const latestOffer = offers[0] || null
  const offerCountLabel = offers.length > 9 ? '9+' : offers.length > 0 ? String(offers.length) : ''

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const closeAll = useCallback(() => {
    clearCloseTimer()
    setServicesOpen(false)
    setEmployersOpen(false)
    setAccountOpen(false)
    setMobileOpen(false)
  }, [clearCloseTimer])

  const openServices = useCallback(() => {
    clearCloseTimer()
    setEmployersOpen(false)
    setAccountOpen(false)
    setServicesOpen(true)
  }, [clearCloseTimer])

  const scheduleCloseServices = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      setServicesOpen(false)
    }, 150)
  }, [clearCloseTimer])

  useEffect(() => {
    closeAll()
  }, [page, closeAll])

  useEffect(() => {
    return () => clearCloseTimer()
  }, [clearCloseTimer])

  useEffect(() => {
    if (!servicesOpen && !employersOpen && !accountOpen && !mobileOpen) return

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        const focusTarget = servicesOpen
          ? servicesBtnRef.current
          : employersOpen
            ? employersBtnRef.current
            : accountOpen
              ? accountBtnRef.current
              : burgerBtnRef.current
        closeAll()
        focusTarget?.focus()
      }
    }

    function handlePointerDown(e) {
      if (!headerRef.current?.contains(e.target)) {
        closeAll()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [servicesOpen, employersOpen, accountOpen, mobileOpen, closeAll])

  const go = useCallback((route, e) => {
    if (e && isModifiedClick(e)) return
    e?.preventDefault()
    closeAll()
    navigate(route)
  }, [closeAll, navigate])

  const handleServicesBlur = (e) => {
    const next = e.relatedTarget
    if (next && headerRef.current?.querySelector('.nv-services-scope')?.contains(next)) return
    if (next && headerRef.current?.querySelector('#nv-services-mega')?.contains(next)) return
    setServicesOpen(false)
  }

  const routeHead = page.split('/')[0]
  const isGovtActive = !servicesOpen && routeHead === 'govt-jobs'
  const isPrivateActive = !servicesOpen && routeHead === 'private-jobs'
  const isCompaniesActive = !servicesOpen && routeHead === 'companies'
  const isNewsActive = !servicesOpen && routeHead === 'news'
  const isServicesActive = servicesOpen || SERVICES_ROUTES.has(routeHead)

  const handleSignOut = async () => {
    try {
      await signOut()
      closeAll()
      navigate('home')
      toast('Signed out', 'success')
    } catch {
      toast('Could not sign out. Try again.', 'error')
    }
  }

  const renderDesktopItem = (item, compactSoon = false) => {
    if (item.live && item.route) {
      return (
        <li key={item.label} className="nv-mega-row">
          <a href={'/' + item.route} className="nv-mega-link" onClick={(e) => go(item.route, e)}>
            <span>{item.label}</span>
            {item.badge && <span className={`nv-pill ${item.badgeClass}`}>{item.badge}</span>}
          </a>
        </li>
      )
    }
    return (
      <li key={item.label} className="nv-mega-row">
        <span
          className="nv-mega-soon-row"
          aria-disabled="true"
          title={`${item.label} — Coming soon`}
        >
          <span className="nv-mega-soon-text">{item.label}</span>
          {item.badge && <span className={`nv-pill ${item.badgeClass}`}>{item.badge}</span>}
          <span className="nv-pill nv-pill-soon">{compactSoon && item.badge ? 'Soon' : 'Coming soon'}</span>
        </span>
      </li>
    )
  }

  const renderMobileItem = (item) => {
    if (item.live && item.route) {
      return (
        <li key={item.label} className="nv-mob-sub-item">
          <a href={'/' + item.route} onClick={(e) => go(item.route, e)}>{item.label}</a>
          {item.badge && <span className={`nv-pill ${item.badgeClass}`}>{item.badge}</span>}
        </li>
      )
    }
    return (
      <li key={item.label} className="nv-mob-sub-item">
        <span className="nv-mob-soon" aria-disabled="true">
          <span>{item.label}</span>
          {item.badge && <span className={`nv-pill ${item.badgeClass}`}>{item.badge}</span>}
          <span className="nv-pill nv-pill-soon">Coming soon</span>
        </span>
      </li>
    )
  }

  const offersCopy = offersLoading
    ? 'Loading latest offers…'
    : latestOffer
      ? `${latestOffer.name}${latestOffer.description ? ' — ' + latestOffer.description : ''}`
      : 'No active offers right now'

  const toggleMobSection = (key) => {
    setMobSections((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <header className="nv-nav-header" ref={headerRef}>
      <div className="nv-nav-bar">
        <a
          className="nv-nav-logo"
          href="/"
          aria-label="newVacancy home"
          onClick={(e) => go('home', e)}
        >
          <span className="nv-nav-logo-mark" aria-hidden="true">NV</span>
          <b className="nv-nav-logo-word">new<span>Vacancy</span></b>
        </a>

        <nav className="nv-nav-links" aria-label="Primary">
          <div className="nv-nav-item">
            <a
              href="/govt-jobs"
              className="nv-nav-link"
              data-active={isGovtActive ? 'true' : 'false'}
              aria-current={isGovtActive ? 'page' : undefined}
              onClick={(e) => go('govt-jobs', e)}
            >
              Govt Jobs
            </a>
          </div>

          <div className="nv-nav-item">
            <a
              href="/private-jobs"
              className="nv-nav-link"
              data-active={isPrivateActive ? 'true' : 'false'}
              aria-current={isPrivateActive ? 'page' : undefined}
              onClick={(e) => go('private-jobs', e)}
            >
              Private Jobs
            </a>
          </div>

          <div className="nv-nav-item">
            <a
              href="/companies"
              className="nv-nav-link"
              data-active={isCompaniesActive ? 'true' : 'false'}
              aria-current={isCompaniesActive ? 'page' : undefined}
              onClick={(e) => go('companies', e)}
            >
              Companies
            </a>
          </div>

          <div className="nv-nav-item">
            <a
              href="/news"
              className="nv-nav-link"
              data-active={isNewsActive ? 'true' : 'false'}
              aria-current={isNewsActive ? 'page' : undefined}
              onClick={(e) => go('news', e)}
            >
              News
            </a>
          </div>

          <div
            className="nv-nav-item nv-services-scope"
            onMouseEnter={() => {
              if (!servicesOpen) hoverOpenedAtRef.current = Date.now()
              openServices()
            }}
            onMouseLeave={scheduleCloseServices}
            onBlur={handleServicesBlur}
          >
            <button
              ref={servicesBtnRef}
              type="button"
              className="nv-nav-link"
              data-active={isServicesActive ? 'true' : 'false'}
              aria-expanded={servicesOpen}
              aria-haspopup="true"
              aria-controls="nv-services-mega"
              onPointerDown={() => {
                pointerDownRef.current = true
              }}
              onFocus={() => {
                if (!pointerDownRef.current) openServices()
                pointerDownRef.current = false
              }}
              onClick={() => {
                pointerDownRef.current = false
                if (servicesOpen) {
                  if (Date.now() - hoverOpenedAtRef.current < 450) return
                  setServicesOpen(false)
                } else {
                  openServices()
                }
              }}
            >
              <span className="nv-nav-label">
                Services
                <span
                  className="nv-nav-badge"
                  aria-label={offers.length > 0 ? `${offers.length} active offers` : 'Latest offers'}
                >
                  {offerCountLabel || <span className="nv-nav-badge-dot" aria-hidden="true" />}
                </span>
              </span>
            </button>
          </div>
        </nav>

        <div className="nv-nav-right">
          {user ? (
            <div className="nv-nav-account-wrap">
              <button
                ref={accountBtnRef}
                type="button"
                className="nv-nav-account-btn"
                aria-label="Account menu"
                aria-expanded={accountOpen}
                onClick={() => {
                  setServicesOpen(false)
                  setEmployersOpen(false)
                  setAccountOpen((v) => !v)
                }}
              >
                <span className="nv-nav-avatar">{avatarLetter}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              {accountOpen && (
                <div className="nv-nav-popover" role="menu" aria-label="Account">
                  <div className="nv-nav-popover-head">
                    <strong>{displayName}</strong>
                    <span>{user.email}</span>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeAll()
                      accountBtnRef.current?.focus()
                      setIsEditingProfile(true)
                    }}
                  >
                    Edit profile
                  </button>
                  <a href="/saved-jobs" role="menuitem" onClick={(e) => go('saved-jobs', e)}>Saved jobs</a>
                  {isAdmin && (
                    <a href="/admin" role="menuitem" onClick={(e) => go('admin', e)}>Admin panel</a>
                  )}
                  <button type="button" role="menuitem" onClick={handleSignOut}>Sign out</button>
                </div>
              )}
            </div>
          ) : (
            <div className="nv-nav-auth">
              <a href="/login" className="nv-nav-login" onClick={(e) => go('login', e)}>Login</a>
              <a href="/signup" className="nv-nav-register" onClick={(e) => go('signup', e)}>Register</a>
            </div>
          )}

          <span className="nv-nav-divider" aria-hidden="true" />

          <div className="nv-nav-emp-wrap">
            <button
              ref={employersBtnRef}
              type="button"
              className="nv-nav-employers"
              aria-expanded={employersOpen}
              aria-haspopup="menu"
              onClick={() => {
                setServicesOpen(false)
                setAccountOpen(false)
                setEmployersOpen((v) => !v)
              }}
            >
              <span>For employers</span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            {employersOpen && (
              <div className="nv-nav-popover" role="menu" aria-label="For employers">
                <a
                  href={isAdmin ? '/admin' : '/login'}
                  role="menuitem"
                  onClick={(e) => go(isAdmin ? 'admin' : 'login', e)}
                >
                  Post a vacancy
                </a>
                <a href="/companies" role="menuitem" onClick={(e) => go('companies', e)}>
                  Browse companies
                </a>
                <a href="/login" role="menuitem" onClick={(e) => go('login', e)}>
                  Employer login
                </a>
              </div>
            )}
          </div>
        </div>

        <button
          ref={burgerBtnRef}
          type="button"
          className="nv-nav-burger"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          aria-controls="nv-mobile-drawer"
          onClick={() => setMobileOpen((v) => !v)}
        >
          {mobileOpen ? <X size={22} /> : <Menu size={22} />}
        </button>

        {servicesOpen && (
          <div
            id="nv-services-mega"
            className="nv-mega-menu"
            role="region"
            aria-label="Services menu"
            onMouseEnter={openServices}
            onMouseLeave={scheduleCloseServices}
            onBlur={handleServicesBlur}
          >
            <div className="nv-mega-col">
              <h2 className="nv-mega-heading">AI career tools</h2>
              <ul className="nv-mega-list">
                {AI_CAREER_TOOLS.map((item) => renderDesktopItem(item))}
              </ul>
            </div>

            <div className="nv-mega-col">
              <h2 className="nv-mega-heading">Premium services</h2>
              <ul className="nv-mega-list">
                {PREMIUM_SERVICES.map((item) => renderDesktopItem(item, true))}
              </ul>

              <div className="nv-mega-subsection">
                <h3 className="nv-mega-subheading">Exam prep</h3>
                <ul className="nv-mega-list">
                  {EXAM_PREP.map((item) => renderDesktopItem(item))}
                </ul>
              </div>
            </div>

            <div className="nv-mega-col">
              <h2 className="nv-mega-heading">Free resources</h2>
              <ul className="nv-mega-list">
                {FREE_RESOURCES.map((item) => renderDesktopItem(item))}
              </ul>

              <div className="nv-mega-offers">
                <div className="nv-mega-offers-title">
                  <span className="nv-offer-dot" aria-hidden="true" />
                  <span>Latest offers</span>
                </div>
                <a href="/offers" className="nv-mega-offers-link" onClick={(e) => go('offers', e)}>
                  {offersCopy}
                </a>
              </div>
            </div>
          </div>
        )}
      </div>

      {mobileOpen && (
        <nav id="nv-mobile-drawer" className="nv-mobile-drawer" aria-label="Mobile navigation">
          <a
            href="/govt-jobs"
            className="nv-mob-link"
            data-active={isGovtActive ? 'true' : 'false'}
            onClick={(e) => go('govt-jobs', e)}
          >
            Govt Jobs
          </a>
          <a
            href="/private-jobs"
            className="nv-mob-link"
            data-active={isPrivateActive ? 'true' : 'false'}
            onClick={(e) => go('private-jobs', e)}
          >
            Private Jobs
          </a>
          <a
            href="/companies"
            className="nv-mob-link"
            data-active={isCompaniesActive ? 'true' : 'false'}
            onClick={(e) => go('companies', e)}
          >
            Companies
          </a>
          <a
            href="/news"
            className="nv-mob-link"
            data-active={isNewsActive ? 'true' : 'false'}
            onClick={(e) => go('news', e)}
          >
            News
          </a>

          <button
            type="button"
            className="nv-mob-toggle"
            aria-expanded={mobServicesOpen}
            onClick={() => setMobServicesOpen((v) => !v)}
          >
            <span className="nv-mob-toggle-left">
              <span>Services</span>
              <span className="nv-nav-badge nv-mob-badge-inline" aria-hidden="true">
                {offerCountLabel || <span className="nv-nav-badge-dot" />}
              </span>
            </span>
            <ChevronDown size={18} className="nv-mob-chevron" data-open={mobServicesOpen ? 'true' : 'false'} />
          </button>

          {mobServicesOpen && (
            <div className="nv-mob-panel">
              <button
                type="button"
                className="nv-mob-sub-toggle"
                aria-expanded={mobSections.ai}
                onClick={() => toggleMobSection('ai')}
              >
                <span>AI career tools</span>
                <ChevronDown size={16} className="nv-mob-chevron" data-open={mobSections.ai ? 'true' : 'false'} />
              </button>
              {mobSections.ai && <ul className="nv-mob-sub-list">{AI_CAREER_TOOLS.map(renderMobileItem)}</ul>}

              <button
                type="button"
                className="nv-mob-sub-toggle"
                aria-expanded={mobSections.premium}
                onClick={() => toggleMobSection('premium')}
              >
                <span>Premium services</span>
                <ChevronDown size={16} className="nv-mob-chevron" data-open={mobSections.premium ? 'true' : 'false'} />
              </button>
              {mobSections.premium && <ul className="nv-mob-sub-list">{PREMIUM_SERVICES.map(renderMobileItem)}</ul>}

              <button
                type="button"
                className="nv-mob-sub-toggle"
                aria-expanded={mobSections.exams}
                onClick={() => toggleMobSection('exams')}
              >
                <span>Exam prep</span>
                <ChevronDown size={16} className="nv-mob-chevron" data-open={mobSections.exams ? 'true' : 'false'} />
              </button>
              {mobSections.exams && <ul className="nv-mob-sub-list">{EXAM_PREP.map(renderMobileItem)}</ul>}

              <button
                type="button"
                className="nv-mob-sub-toggle"
                aria-expanded={mobSections.resources}
                onClick={() => toggleMobSection('resources')}
              >
                <span>Free resources</span>
                <ChevronDown size={16} className="nv-mob-chevron" data-open={mobSections.resources ? 'true' : 'false'} />
              </button>
              {mobSections.resources && (
                <>
                  <ul className="nv-mob-sub-list">{FREE_RESOURCES.map(renderMobileItem)}</ul>
                  <div className="nv-mob-offers">
                    <div className="nv-mega-offers-title">
                      <span className="nv-offer-dot" aria-hidden="true" />
                      <span>Latest offers</span>
                    </div>
                    <a href="/offers" className="nv-mega-offers-link" onClick={(e) => go('offers', e)}>
                      {offersCopy}
                    </a>
                  </div>
                </>
              )}
            </div>
          )}

          <button
            type="button"
            className="nv-mob-toggle"
            aria-expanded={mobEmployersOpen}
            onClick={() => setMobEmployersOpen((v) => !v)}
          >
            <span>For employers</span>
            <ChevronDown size={18} className="nv-mob-chevron" data-open={mobEmployersOpen ? 'true' : 'false'} />
          </button>

          {mobEmployersOpen && (
            <div className="nv-mob-panel">
              <ul className="nv-mob-sub-list">
                <li className="nv-mob-sub-item">
                  <a href={isAdmin ? '/admin' : '/login'} onClick={(e) => go(isAdmin ? 'admin' : 'login', e)}>
                    Post a vacancy
                  </a>
                </li>
                <li className="nv-mob-sub-item">
                  <a href="/companies" onClick={(e) => go('companies', e)}>Browse companies</a>
                </li>
                <li className="nv-mob-sub-item">
                  <a href="/login" onClick={(e) => go('login', e)}>Employer login</a>
                </li>
              </ul>
            </div>
          )}

          {user ? (
            <div className="nv-mob-account">
              <div className="nv-mob-account-head">
                <strong>{displayName}</strong>
                <span>{user.email}</span>
              </div>
              <button
                type="button"
                className="nv-mob-link"
                onClick={() => {
                  closeAll()
                  setIsEditingProfile(true)
                }}
              >
                Edit profile
              </button>
              <a href="/saved-jobs" className="nv-mob-link" onClick={(e) => go('saved-jobs', e)}>Saved jobs</a>
              {isAdmin && (
                <a href="/admin" className="nv-mob-link" onClick={(e) => go('admin', e)}>Admin panel</a>
              )}
              <button type="button" className="nv-mob-link" onClick={handleSignOut}>Sign out</button>
            </div>
          ) : (
            <div className="nv-mob-auth">
              <a href="/login" className="nv-nav-login" onClick={(e) => go('login', e)}>Login</a>
              <a href="/signup" className="nv-nav-register" onClick={(e) => go('signup', e)}>Register</a>
            </div>
          )}
        </nav>
      )}
    </header>
  )
}
