import React from 'react'
import { Bookmark, Building2, MapPin, Users, CalendarDays, GraduationCap, FileText } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { daysLeft, fmtDate, timeAgo } from '../utils/helpers'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchSavedJobs, toggleSavedJob } from '../services/api'

export default function JobCard({ job, onApplyClick }) {
  const { user } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()

  const { data: saved = [] } = useQuery({
    queryKey: ['saved_jobs', user?.id],
    queryFn: () => fetchSavedJobs(user?.id),
    enabled: !!user,
    staleTime: 10 * 60 * 1000,
  })

  const isSaved = !!saved?.find(s => s.id === job.id)
  const dl = daysLeft(job.last_date)

  const mutation = useMutation({
    mutationFn: () => toggleSavedJob(user?.id, job.id),
    onSuccess: (isNowSaved) => {
      queryClient.invalidateQueries({ queryKey: ['saved_jobs', user?.id] })
      toast(isNowSaved ? 'Job saved' : 'Removed from saved', 'success')
    },
    onError: () => toast('Failed to save job', 'error'),
  })

  const handleSave = (e) => {
    e.stopPropagation()
    if (!user) { toast('Please sign in to save jobs', 'error'); return }
    mutation.mutate()
  }

  return (
    <div className="job-card anim-up" 
         style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
    >

      {/* ── HEADER: category, featured badge, deadline + save ── */}
      <div className="job-card-header">
        <div className="job-card-badges">
          <span className={`job-cat-tag ${job.category}`}>
            <span className="job-cat-dot" />
            {job.category === 'govt' ? 'Govt Job' : 'Private Job'}
          </span>
          {job.is_featured && (
            <span className="job-featured-badge">Featured</span>
          )}
          {dl !== null && dl <= 7 && dl > 0 && (
            <span className="deadline-warn" style={{ color: 'var(--red)' }}>{dl} days left</span>
          )}
          {dl === 0 && <span>Closes today</span>}
          {dl !== null && dl < 0 && (
            <span style={{ fontSize: '.875rem', color: 'var(--text-muted)', fontWeight: 700 }}>Expired</span>
          )}
        </div>
        <button
          type="button"
          className={`job-save-btn ${isSaved ? 'saved' : ''}`}
          disabled={mutation.isPending} onClick={handleSave}
          title={isSaved ? 'Remove from saved jobs' : 'Save job'}
          aria-label={isSaved ? 'Remove from saved jobs' : 'Save job'}
          aria-pressed={isSaved}
        >
          <Bookmark size={17} strokeWidth={2} fill={isSaved ? 'currentColor' : 'none'} />
        </button>
      </div>

      {/* ── BODY: grows to push footer down ── */}
      <div className="job-card-body">

        {/* Title — always 2-line clamped, min-height reserved */}
        <div className="job-title" style={{ color: 'var(--text-primary)' }} title={job.title}>{job.title}</div>

        {/* Organisation */}
        <div className="job-org" style={{ color: 'var(--text-secondary)' }} title={[job.organization, job.department].filter(Boolean).join(' • ')}>
          <Building2 size={17} aria-hidden="true"/>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{job.organization}</span>
          {job.department && (
            <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>• {job.department}</span>
          )}
        </div>

        {/* Meta grid — location, posts, date, qualification */}
        <div className="job-meta">
          {(job.state || job.location) && (
            <div className="job-meta-item" style={{ color: 'var(--text-muted)' }} title={job.state || job.location}>
              <MapPin size={16} aria-hidden="true"/><span>{job.state || job.location}</span>
            </div>
          )}
          {job.vacancies && (
            <div className="job-meta-item" style={{ color: 'var(--text-muted)' }} title={`${job.vacancies.toLocaleString()} ${Number(job.vacancies) === 1 ? 'post' : 'posts'}`}>
              <Users size={16} aria-hidden="true"/><span>{job.vacancies.toLocaleString()} {Number(job.vacancies) === 1 ? 'post' : 'posts'}</span>
            </div>
          )}
          {job.last_date && (
            <div className="job-meta-item" style={{ color: 'var(--text-muted)' }} title={`Last date: ${fmtDate(job.last_date)}`}>
              <CalendarDays size={16} aria-hidden="true"/><span>Last: {fmtDate(job.last_date)}</span>
            </div>
          )}
          {job.qualification && (
            <div className="job-meta-item job-meta-qual" style={{ color: 'var(--text-muted)' }} title={job.qualification}>
              <GraduationCap size={16} aria-hidden="true"/><span>{job.qualification}</span>
            </div>
          )}
        </div>

        {/* Salary */}
        {job.salary_range && (
          <div className="job-salary" style={{ color: 'var(--green)' }}>{job.salary_range}</div>
        )}

        {/* Tags */}
        {job.tags?.length > 0 && (
          <div className="job-tags">
            {job.tags.slice(0, 3).map(t => (
              <span key={t} className="job-tag" style={{ background: 'var(--bg-input)', color: 'var(--text-secondary)', borderColor: 'var(--border)' }}>
                {t}
              </span>
            ))}
          </div>
        )}

        {/* Spacer — pushes Apply button to bottom regardless of content length */}
        <div className="job-spacer" />

        {/* ── FOOTER: always at bottom ── */}
        <div className="job-actions">
          <button
            className="job-apply-btn"
            onClick={(e) => {
              e.stopPropagation()
              onApplyClick?.(job, isSaved)
            }}
            style={{ background: 'var(--brand)', color: '#fff' }}
          >
            View details
          </button>
          {job.notification_url && (
            <button
              className="job-notif-btn"
              aria-label="Open notification in a new tab" title="View notification"
              onClick={(e) => {
                e.stopPropagation()
                window.open(job.notification_url, '_blank')
              }}
              style={{ background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            >
              <FileText size={18} aria-hidden="true"/>
            </button>
          )}
        </div>

        <div className="job-time" style={{ color: 'var(--text-muted)' }}>{timeAgo(job.posted_at)}</div>
      </div>
    </div>
  )
}
