import React, { useState } from 'react'
import { useToast } from '../context/ToastContext'
import { useQuery } from '@tanstack/react-query'
import { fetchAffiliates, trackClick } from '../services/api'
import SkeletonCard from '../components/SkeletonCard'

const displayDate = value => new Date(value).toLocaleDateString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata'
})

export default function AffiliatesPage() {
  const [filter, setFilter] = useState('')
  const toast = useToast()

  const { data: affiliates = [], isLoading, isError } = useQuery({
    queryKey: ['affiliates'],
    queryFn: fetchAffiliates
  })

  const items = affiliates.filter(a => filter === 'free' ? a.is_free_tool : !filter || a.category === filter)

  const CATS = [{ v: '', l: 'All' }, { v: 'exam-prep', l: 'Exam Prep' }, { v: 'courses', l: 'Courses' }, { v: 'books', l: 'Books' }, { v: 'tools', l: 'Tools' }]

  const handleClick = (aff) => {
    trackClick(aff.id)
    toast(`Redirecting to ${aff.name}... `, 'info')
    window.open(aff.redirect_url, '_blank', 'noopener,noreferrer')
  }

  return (
    <div>
      <div className="page-header" style={{ background: 'linear-gradient(135deg,rgba(249,115,22,.08) 0%,var(--bg-base) 100%)' }}>
        <div className="container">
          <h1 style={{ color: 'var(--text-primary)' }}>Free AI tools and offers</h1>
          <div className="page-header p" style={{ color: 'var(--text-secondary)' }}>Handpicked deals on exam prep, courses, and job tools</div>
        </div>
      </div>
      <div className="container section">
        <div className="cat-tabs" style={{ marginBottom: '1.75rem' }}>
          {[...CATS, { v: 'free', l: 'Free AI tools' }].map(c => (
            <button key={c.v} aria-pressed={filter === c.v} style={{ background: filter === c.v ? 'var(--bg-input)' : 'var(--bg-card)', color: filter === c.v ? 'var(--brand)' : 'var(--text-secondary)' }} className={`cat-tab ${filter === c.v ? 'active' : ''}`} onClick={() => setFilter(c.v)}>{c.l}</button>
          ))}
        </div>

        {isError && (
          <div className="empty-state">

            <div className="empty-title" style={{ color: 'var(--text-primary)' }}>Failed to load offers</div>
          </div>
        )}

        {isLoading ? (
          <div className="aff-grid">{[1, 2, 3, 4, 5, 6].map(i => <SkeletonCard key={i} />)}</div>
        ) : items.length === 0 && !isError ? (
           <div className="empty-state">

             <div className="empty-title" style={{ color: 'var(--text-primary)' }}>No offers found</div>
             <div className="empty-text" style={{ color: 'var(--text-secondary)' }}>Check back later!</div>
          </div>
        ) : (
          <div className="aff-grid">
            {items.map(aff => (
              <div key={aff.id} className="aff-card" style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}>
                <div className="aff-card-banner-placeholder" style={{ background: `linear-gradient(135deg,var(--bg-surface),var(--bg-base))` }}>

                </div>
                <div className="aff-card-body">
                  <div className="aff-card-cat" style={{ color: 'var(--brand)' }}>{aff.category?.toUpperCase()}</div>
                  <div className="aff-card-name" style={{ color: 'var(--text-primary)' }}>{aff.name}</div>
                  <div className="aff-card-desc" style={{ color: 'var(--text-muted)' }}>{aff.description}</div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '.85rem', marginBottom: '1rem', lineHeight: 1.65 }}>
                    <a href={/^https:\/\//i.test(aff.source_url) ? aff.source_url : aff.redirect_url}
                      target="_blank" rel="noopener noreferrer" style={{ color: 'var(--link)' }}>View source ↗</a>
                    <div>Checked {aff.checked_at ? displayDate(aff.checked_at) : '— unknown'}</div>
                    <div>Expires {aff.expires_at ? displayDate(aff.expires_at) : '— not specified'}</div>
                  </div>
                  <button className="aff-card-btn" style={{ background: 'var(--brand)', color: 'var(--text-primary)' }} onClick={() => handleClick(aff)}>
                    Visit Now ↗
                  </button>
                </div>
                <div style={{ position: 'absolute', top: '.5rem', right: '.5rem', color: 'var(--text-secondary)', fontSize: '.8rem' }}>{aff.is_free_tool ? 'Free AI tool' : aff.checked_at ? 'Offer' : 'Ad'}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
