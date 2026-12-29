import React from 'react'
import { useRouter } from '../context/RouterContext'

const GOVT_LINKS = [
  { label: 'SSC Jobs',      page: 'govt-jobs', query: 'tag=ssc' },
  { label: 'UPSC Jobs',     page: 'govt-jobs', query: 'tag=upsc' },
  { label: 'Railway Jobs',  page: 'govt-jobs', query: 'tag=railway' },
  { label: 'Banking Jobs',  page: 'govt-jobs', query: 'tag=banking' },
  { label: 'Police Jobs',   page: 'govt-jobs', query: 'tag=police' },
  { label: 'Teaching Jobs', page: 'govt-jobs', query: 'tag=teaching' },
]

const PRIVATE_LINKS = [
  { label: 'IT Jobs',        page: 'private-jobs', query: 'tag=it' },
  { label: 'Software Jobs',  page: 'private-jobs', query: 'tag=software' },
  { label: 'Finance Jobs',   page: 'private-jobs', query: 'tag=finance' },
  { label: 'HR Jobs',        page: 'private-jobs', query: 'tag=hr' },
  { label: 'Marketing Jobs', page: 'private-jobs', query: 'tag=marketing' },
  { label: 'Remote Jobs',    page: 'private-jobs', query: 'q=remote' },
]

const RESOURCE_LINKS = [
  { label: 'Internships', page: 'internships' },
  { label: 'Walk-in drives', page: 'walk-ins' },
  { label: 'Latest News',     page: 'news' },
  { label: 'Offers & Deals',  page: 'offers' },
  { label: 'Exam Prep',       page: 'exams' },
  { label: 'Resume Tips',     page: 'smartmatch' },
  { label: 'Interview Guide', page: 'assistant' },
  { label: 'CV builder',      page: 'cv' },
]

function buildHref(page, query) {
  const path = !page || page === 'home' ? '/' : `/${page}`
  return query ? `${path}?${query}` : path
}

export default function Footer() {
  const { navigate } = useRouter()

  const handleNavClick = (e, page, query) => {
    // Allow Cmd/Ctrl/Middle-click to open in a new tab natively
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    navigate(page, query ? { query } : undefined)
  }

  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <a
              href="/"
              className="footer-logo"
              onClick={(e) => handleNavClick(e, 'home')}
              style={{ textDecoration: 'none', width: 'fit-content' }}
            >
              <div className="logo-box">NV</div>
              <div className="logo-text"><span>New</span><span>Vacancy</span></div>
            </a>
            <div className="footer-desc">Find jobs across India, prepare for exams and build a CV for your next application.</div>
          </div>
          <div>
            <div className="footer-col-title">Govt Jobs</div>
            <nav className="footer-links" aria-label="Government Jobs">
              {GOVT_LINKS.map((item) => (
                <a
                  key={item.label}
                  href={buildHref(item.page, item.query)}
                  className="footer-link"
                  onClick={(e) => handleNavClick(e, item.page, item.query)}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
          <div>
            <div className="footer-col-title">Private Jobs</div>
            <nav className="footer-links" aria-label="Private Jobs">
              {PRIVATE_LINKS.map((item) => (
                <a
                  key={item.label}
                  href={buildHref(item.page, item.query)}
                  className="footer-link"
                  onClick={(e) => handleNavClick(e, item.page, item.query)}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
          <div>
            <div className="footer-col-title">Resources</div>
            <nav className="footer-links" aria-label="Resources">
              {RESOURCE_LINKS.map((item) => (
                <a
                  key={item.label}
                  href={buildHref(item.page, item.query)}
                  className="footer-link"
                  onClick={(e) => handleNavClick(e, item.page, item.query)}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
        </div>
        <div className="footer-bottom">
          <div className="footer-copy">© {new Date().getFullYear()} New Vacancy · Made in India</div>
          <div className="footer-badge">Founder Nilesh Singh</div>
        </div>
      </div>
    </footer>
  )
}
