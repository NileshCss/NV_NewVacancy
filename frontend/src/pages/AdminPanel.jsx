import useDialogFocus from '../hooks/useDialogFocus'
import React, { useState, useEffect } from 'react'
import { Briefcase, Newspaper, Gift, Users, TrendingUp, LayoutDashboard } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useRouter } from '../context/RouterContext'
import { useToast } from '../context/ToastContext'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  fetchAllJobs, updateJob, deactivateJob,
  fetchAllNews as fetchNews, addNews, updateNews, deleteNews,
  fetchAllAffiliates as fetchAffiliates, addAffiliate, updateAffiliate, deleteAffiliate,
  fetchUsers, updateRole, blockUser, deleteUser, SUPER_ADMIN_EMAIL,
  triggerExpiryCheck,
} from '../services/api'
import { getDashboardStats } from '../services/newsAffiliateService'
import { timeAgo } from '../utils/helpers'
import AdminLayout from '../components/admin/layout/AdminLayout'
import NewsManager      from '../components/admin/NewsManager'
import AffiliatesManager from '../components/admin/AffiliatesManager'
import AdminAIAssistant  from '../components/admin/AdminAIAssistant'
import LiveUpdatesManager from './admin/LiveUpdatesManager'
import JobVacancyForm from '../components/admin/JobVacancyForm'
import AutomationPanel from './admin/AutomationPanel'
import NvieMonitorPanel from './admin/NvieMonitorPanel'
import WhatsAppManager from '../components/admin/WhatsAppManager'
import ExamCategoriesManager from './admin/exam/ExamCategoriesManager'
import ExamsManager from './admin/exam/ExamsManager'
import SubjectsManager from './admin/exam/SubjectsManager'
import ChaptersManager from './admin/exam/ChaptersManager'
import TopicsManager from './admin/exam/TopicsManager'
import QuestionBankManager from './admin/exam/QuestionBankManager'
import MockTestsManager from './admin/exam/MockTestsManager'
import UserSubscriptionPanel from './admin/UserSubscriptionPanel'

// ── Defaults (news + affiliates) ──────────────────────────────────
const NEWS_DEFAULTS = { title: '', summary: '', source_name: '', source_url: '', category: 'govt', is_featured: false, is_active: true }
const AFF_DEFAULTS  = { name: '', description: '', redirect_url: '', category: 'exam-prep', emoji: '📚', placement: 'sidebar', is_active: true }

const INPUT   = { background: 'var(--bg-input)', color: 'var(--text-primary)', border: '1px solid var(--border)' }
const Spinner = () => (
  <span style={{ width: 14, height: 14, border: '2px solid rgba(255,255,255,.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin .7s linear infinite', display: 'inline-block' }} />
)

export default function AdminPanel() {
  const { isAdmin, isSuperAdmin, effectiveRole, profile, loading, user } = useAuth()
  const { navigate } = useRouter()
  const toast        = useToast()
  const queryClient  = useQueryClient()

  // ── Section nav ────────────────────────────────────────────────
  const [section, setSection] = useState('dashboard')

  // ── Inline confirm modal (replaces window.confirm) ────────────
  const [confirmModal, setConfirmModal] = useState(null) // { msg, onOk }
  const confirmRef = useDialogFocus(!!confirmModal)

  // ── Job modal: null=closed | {}=Add mode | job object=Edit mode
  const [selectedJob, setSelectedJob] = useState(null)

  // ── Expiry check state (super admin only) ──────────────────────────
  const [checkingExpiry, setCheckingExpiry] = useState(false)
  const [expiryResult,   setExpiryResult]   = useState(null)   // last check summary

  // ── Subscription panel ────────────────────────────────────────────
  const [subscriptionUserId, setSubscriptionUserId] = useState(null)

  // ── News / Affiliates modal state ──────────────────────────────
  const [showNewsModal, setShowNewsModal] = useState(false)
  const [showAffModal,  setShowAffModal]  = useState(false)
  const [editNewsId,    setEditNewsId]    = useState(null)
  const [editAffId,     setEditAffId]     = useState(null)
  const [newsForm,      setNewsForm]      = useState(NEWS_DEFAULTS)
  const [affForm,       setAffForm]       = useState(AFF_DEFAULTS)

  // ── Dashboard stats ────────────────────────────────────────────
  const [dashStats, setDashStats] = useState({ totalJobs: 0, totalNews: 0, totalAffiliates: 0, totalUsers: 0 })

  // ── Data queries ───────────────────────────────────────────────
  const { data: jobs  = [] } = useQuery({ queryKey: ['admin_jobs'],  queryFn: () => fetchAllJobs(),  enabled: isAdmin })
  const { data: news  = [] } = useQuery({ queryKey: ['admin_news'],  queryFn: fetchNews,       enabled: isAdmin })
  const { data: affs  = [] } = useQuery({ queryKey: ['admin_affs'],  queryFn: fetchAffiliates, enabled: isAdmin })
  const { data: users = [] } = useQuery({ queryKey: ['admin_users'], queryFn: fetchUsers,      enabled: isAdmin })

  useEffect(() => {
    if (!isAdmin) return
    getDashboardStats()
      .then(stats => setDashStats(stats))
      .catch(err  => console.error('Stats error:', err.message))
  }, [isAdmin, jobs.length, news.length, affs.length, users.length])

  // ─────────────────────────────────────────────────────
  // All hooks above – early returns are safe from here
  // ─────────────────────────────────────────────────────

  if (loading) {
    return (
      <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ width: 32, height: 32, border: '3px solid rgba(249,115,22,0.2)', borderTopColor: '#f97316', borderRadius: '50%', animation: 'nv-spin 0.6s linear infinite' }}/>
        <style>{`@keyframes nv-spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="empty-state" style={{ marginTop: '5rem' }}>

        <div className="empty-title">Sign In Required</div>
        <div className="empty-text">Please sign in to access the admin panel</div>
        <button className="btn btn-primary" style={{ marginTop: '1.25rem' }} onClick={() => navigate('login')}>Sign In</button>
      </div>
    )
  }

  if (!isAdmin) {
    return (
      <div className="empty-state" style={{ marginTop: '5rem' }}>

        <div className="empty-title">Admin Access Required</div>
        <div className="empty-text">Your account doesn't have admin privileges.</div>
        <button className="btn btn-primary" style={{ marginTop: '1.25rem' }} onClick={() => navigate('home')}>Go to Home</button>
      </div>
    )
  }

  // ── Job modal helpers ──────────────────────────────────────────
  const openAddJob    = () => setSelectedJob({})   // empty object = Add mode
  const openEditJob   = (j) => setSelectedJob(j)   // job object   = Edit mode
  const handleJobSaved = () => {
    // Refresh both admin list and public jobs page
    queryClient.invalidateQueries({ queryKey: ['admin_jobs'] })
    queryClient.invalidateQueries({ queryKey: ['jobs'] })
  }

  // ── Manual expiry check (admin & super_admin) ────────────────────
  const handleExpiryCheck = async () => {
    if (checkingExpiry) return
    setCheckingExpiry(true)
    setExpiryResult(null)
    try {
      const res = await triggerExpiryCheck()
      if (res?.queued) {
        toast('Expiry check queued. See AI Automation for results.', 'info')
        return
      }
      if (res && res.success) {
        const r       = res.result || res.results || {}
        const checked = typeof r.checked === 'number' ? r.checked : null
        const updated = r.updated ?? r.expired ?? 0
        const errors  = r.errors ?? 0

        const summary = updated > 0
          ? `Marked ${updated} ${updated === 1 ? 'job' : 'jobs'} as expired${checked !== null ? ` (checked ${checked})` : ''}`
          : `0 expired jobs found${checked !== null ? ` (checked ${checked})` : ''}`

        toast(summary, 'success')
        setExpiryResult({ checked: checked ?? 0, expired: updated, errors, ts: new Date().toLocaleTimeString() })
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['admin_jobs'] }),
          queryClient.invalidateQueries({ queryKey: ['jobs'] }),
        ])
      } else {
        toast((res && res.error) || 'Expiry check failed. No jobs were changed.', 'error')
      }
    } catch (err) {
      toast(`No ${err.message || 'Expiry check failed'}`, 'error')
    } finally {
      setCheckingExpiry(false)
    }
  }

  // ── News / Aff helpers ─────────────────────────────────────────
  const openAddNews  = () => { setEditNewsId(null); setNewsForm(NEWS_DEFAULTS); setShowNewsModal(true) }
  const openAddAff   = () => { setEditAffId(null);  setAffForm(AFF_DEFAULTS);   setShowAffModal(true)  }
  const openEditNews = (n) => { setEditNewsId(n.id); setNewsForm({ title: n.title, summary: n.summary || '', source_name: n.source_name || '', source_url: n.source_url || '', category: n.category, is_featured: n.is_featured ?? false, is_active: n.is_active ?? true }); setShowNewsModal(true) }
  const openEditAff  = (a) => { setEditAffId(a.id);  setAffForm({ name: a.name, description: a.description || '', redirect_url: a.redirect_url, category: a.category, emoji: a.emoji || '📚', placement: a.placement || 'sidebar', is_active: a.is_active ?? true }); setShowAffModal(true)  }
  const closeNewsModal = () => { setShowNewsModal(false); setEditNewsId(null); setNewsForm(NEWS_DEFAULTS); newsMut.reset() }
  const closeAffModal  = () => { setShowAffModal(false);  setEditAffId(null);  setAffForm(AFF_DEFAULTS);   affMut.reset()  }

  // ── Mutations (news + affiliates) ──────────────────────────────
  const newsMut = useMutation({
    mutationFn: (payload) => editNewsId ? updateNews(editNewsId, payload) : addNews(payload),
    onSuccess:  () => { queryClient.invalidateQueries({ queryKey: ['admin_news'] }); toast(editNewsId ? 'Article updated! ' : 'Article added! ', 'success'); closeNewsModal() },
    onError:    (err) => toast(err.message || 'Failed to save article', 'error'),
  })

  const affMut = useMutation({
    mutationFn: (payload) => editAffId ? updateAffiliate(editAffId, payload) : addAffiliate(payload),
    onSuccess:  () => { queryClient.invalidateQueries({ queryKey: ['admin_affs'] }); toast(editAffId ? 'Affiliate updated! ' : 'Affiliate added! ', 'success'); closeAffModal() },
    onError:    (err) => toast(err.message || 'Failed to save affiliate', 'error'),
  })

  // ── Delete mutations ───────────────────────────────────────────
  const delJob     = useMutation({ mutationFn: deactivateJob, onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['admin_jobs'] }); queryClient.invalidateQueries({ queryKey: ['jobs'] }); toast('Job deactivated', 'success') }, onError: (e) => toast(e.message, 'error') })
  const delNews    = useMutation({ mutationFn: deleteNews,      onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['admin_news']  }); toast('News deleted', 'success') },      onError: (e) => toast(e.message, 'error') })
  const delAff     = useMutation({ mutationFn: deleteAffiliate, onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['admin_affs']  }); toast('Affiliate deleted', 'success') }, onError: (e) => toast(e.message, 'error') })

  // Role mutation — after promote/demote the promoted user must re-login
  // to get a fresh JWT with their new role. We show a clear notice.
  const roleMut = useMutation({
    mutationFn: ({ id, role }) => updateRole(id, role),
    onSuccess: (_, { role }) => {
      queryClient.invalidateQueries({ queryKey: ['admin_users'] })
      const action = role === 'admin' ? 'promoted to Admin ' : 'demoted to User'
      toast(
        `User ${action}. They must sign out & back in to activate new access.`,
        'success',
      )
    },
    onError: (e) => toast(e.message || 'Role update failed', 'error'),
  })

  const blockMut   = useMutation({ mutationFn: ({ id, isBlocked }) => blockUser(id, isBlocked), onSuccess: (_, v) => { queryClient.invalidateQueries({ queryKey: ['admin_users'] }); toast(v.isBlocked ? 'User blocked ' : 'User unblocked ', 'success') }, onError: (e) => toast(e.message, 'error') })
  const delUserMut = useMutation({ mutationFn: (id) => deleteUser(id), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['admin_users'] }); toast('User deleted ', 'success') }, onError: (e) => toast(e.message, 'error') })

  // ── Quick toggles ──────────────────────────────────────────────
  const inv = (keys) => keys.forEach(k => queryClient.invalidateQueries({ queryKey: [k] }))
  const toggleJobActive = (j) => {
    if (j.status === 'expired' && !j.is_active && ((j.last_date && j.last_date < new Date(Date.now() + 19800000).toISOString().slice(0,10)) || Date.parse(j.apply_deadline) < Date.now())) {
      toast('Update the expired deadline before publishing.', 'error')
      return
    }
    updateJob(j.id, { is_active: !j.is_active, ...(!j.is_active && j.status === 'expired' ? { status: 'published' } : {}) })
      .then(() => { inv(['admin_jobs', 'jobs']); toast('Updated', 'success') }).catch(e => toast(e.message, 'error'))
  }
  const toggleJobFeat    = (j) => updateJob(j.id, { is_featured: !j.is_featured }).then(() => { inv(['admin_jobs', 'jobs']); toast('Updated', 'success') }).catch(e => toast(e.message, 'error'))
  const toggleNewsActive = (n) => updateNews(n.id, { is_active:   !n.is_active   }).then(() => { inv(['admin_news']); toast('Updated', 'success') }).catch(e => toast(e.message, 'error'))
  const toggleNewsFeat   = (n) => updateNews(n.id, { is_featured: !n.is_featured }).then(() => { inv(['admin_news']); toast('Updated', 'success') }).catch(e => toast(e.message, 'error'))
  const toggleAffActive  = (a) => updateAffiliate(a.id, { is_active: !a.is_active }).then(() => { inv(['admin_affs']); toast('Updated', 'success') }).catch(e => toast(e.message, 'error'))

  const confirmDel = (msg, fn) => setConfirmModal({ msg, onOk: fn })

  // ── News / Aff submit handlers ─────────────────────────────────
  const saveNews = (e) => {
    e.preventDefault()
    if (!newsForm.title.trim())       { toast('Title is required', 'error'); return }
    if (!newsForm.source_name.trim()) { toast('Source Name is required', 'error'); return }
    if (newsForm.source_url.trim()) {
      try { new URL(newsForm.source_url.trim()) }
      catch { toast('Source URL must be a valid URL', 'error'); return }
    }
    newsMut.mutate({
      title: newsForm.title.trim(), summary: newsForm.summary || null,
      source_name: newsForm.source_name.trim(), source_url: newsForm.source_url || null,
      category: newsForm.category, is_featured: newsForm.is_featured, is_active: newsForm.is_active,
    })
  }

  const saveAff = (e) => {
    e.preventDefault()
    if (!affForm.name.trim())         { toast('Name is required', 'error'); return }
    if (!affForm.redirect_url.trim()) { toast('Redirect URL is required', 'error'); return }
    try {
      const u = new URL(affForm.redirect_url.trim())
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error()
    } catch { toast('Redirect URL must start with https://', 'error'); return }
    affMut.mutate({
      name: affForm.name.trim(), description: affForm.description || null,
      redirect_url: affForm.redirect_url.trim(), category: affForm.category,
      placement: affForm.placement, emoji: affForm.emoji || '📦', is_active: affForm.is_active,
      ...(editAffId ? {} : { click_count: 0 }),
    })
  }

  // ── Nav + Stats ────────────────────────────────────────────────
  const NAV = [
    { id: 'dashboard',       label: 'Dashboard' },
    { id: 'jobs',            label: 'Jobs' },
    { id: 'news',            label: 'News' },
    { id: 'affiliates',      label: 'Affiliates' },
    { id: 'exam_categories', label: 'Exam Categories' },
    { id: 'exams',           label: 'Exams' },
    { id: 'subjects',        label: 'Subjects' },
    { id: 'chapters',        label: 'Chapters' },
    { id: 'topics',          label: 'Topics' },
    { id: 'questions',       label: 'Questions' },
    { id: 'mock_tests',      label: 'Mock Tests' },
    { id: 'live-updates',    label: 'Live Updates' },
    { id: 'users',           label: 'Users' },
    { id: 'ai',              label: 'AI Assistant' },
    { id: 'scraper',         label: 'AI Automation' },
    { id: 'whatsapp',        label: 'WhatsApp' },
  ]
  const activeJobsCount = jobs.filter(j => j.is_active !== false).length
  const STATS = [
    { icon: Briefcase, val: jobs.length || dashStats.totalJobs,       label: 'Total Jobs',    badge: activeJobsCount > 0 ? `${activeJobsCount} Active` : 'Jobs' },
    { icon: Newspaper, val: news.length || dashStats.totalNews,       label: 'News Articles', badge: 'Published' },
    { icon: Gift,      val: affs.length || dashStats.totalAffiliates, label: 'Affiliates',    badge: 'Partners' },
    { icon: Users,     val: users.length || dashStats.totalUsers,     label: 'Total Users',   badge: 'Registered' },
  ]

  // ── Sub-components ────────────────────────────────────────────
  const ErrBanner = ({ mut }) => mut.isError ? (
    <div style={{ background: 'rgba(239,68,68,.15)', border: '1px solid var(--red)', borderRadius: 8, padding: '.65rem 1rem', marginBottom: '.75rem', color: 'var(--red)', fontSize: '.85rem', fontWeight: 500 }}>
      Error — {mut.error?.message || 'An error occurred. Please try again.'}
    </div>
  ) : null

  // ── Inline Confirm Modal ───────────────────────────────────────
  const confirmOverlay = !confirmModal ? null : (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem',
    }} onClick={() => setConfirmModal(null)}>
      <div ref={confirmRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={confirmModal.msg} onKeyDown={e=>{if(e.key==="Escape")setConfirmModal(null)}} style={{
        background: 'var(--bg-surface, #1e293b)',
        border: '1px solid rgba(239,68,68,0.3)',
        borderRadius: 16, padding: '1.75rem', maxWidth: 380, width: '100%',
        boxShadow: '0 24px 64px rgba(0,0,0,0.6)',
      }} onClick={e => e.stopPropagation()}>

        <p style={{ color: 'var(--text-primary, #f1f5f9)', fontSize: '0.95rem', fontWeight: 600, textAlign: 'center', marginBottom: '0.5rem' }}>
          Are you sure?
        </p>
        <p style={{ color: 'var(--text-muted, #94a3b8)', fontSize: '0.82rem', textAlign: 'center', marginBottom: '1.5rem', lineHeight: 1.5 }}>
          {confirmModal.msg}
        </p>
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            onClick={() => setConfirmModal(null)}
            style={{ flex: 1, padding: '0.6rem', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
          >Cancel</button>
          <button
            onClick={() => { confirmModal.onOk(); setConfirmModal(null) }}
            style={{ flex: 1, padding: '0.6rem', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#ef4444,#dc2626)', color: '#fff', cursor: 'pointer', fontWeight: 700, fontSize: '0.85rem', boxShadow: '0 4px 12px rgba(239,68,68,0.35)' }}
          >Yes, Confirm</button>
        </div>
      </div>
    </div>
  )

  const Toggle = ({ active, onToggle, label }) => (
    <button
      type="button"
      aria-label={label} onClick={onToggle}
      aria-pressed={active}
      title={active ? 'Click to disable' : 'Click to enable'}
      style={{
        position:   'relative',
        width:      46,
        height:     26,
        borderRadius: 999,
        border:     'none',
        cursor:     'pointer',
        flexShrink: 0,
        padding:    0,
        overflow:   'hidden',
        background: active
          ? 'linear-gradient(135deg,#22c55e 0%,#16a34a 100%)'
          : 'rgba(100,116,139,0.3)',
        boxShadow:  active
          ? '0 0 0 1px rgba(34,197,94,.45), 0 2px 8px rgba(34,197,94,.3)'
          : '0 0 0 1px rgba(100,116,139,.35)',
        transition: 'background .25s, box-shadow .25s',
      }}
    >
      {/* Label */}
      <span style={{
        position:      'absolute',
        fontSize:      '9px',
        fontWeight:    700,
        letterSpacing: '0.04em',
        color:         active ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.45)',
        left:          active ? 6 : 'auto',
        right:         active ? 'auto' : 5,
        top:           '50%',
        transform:     'translateY(-50%)',
        userSelect:    'none',
        lineHeight:    1,
        pointerEvents: 'none',
      }}>
        {active ? 'ON' : 'OFF'}
      </span>
      {/* Thumb */}
      <span style={{
        position:     'absolute',
        width:        20,
        height:       20,
        borderRadius: '50%',
        background:   '#ffffff',
        boxShadow:    '0 1px 4px rgba(0,0,0,.3)',
        top:          3,
        left:         active ? 23 : 3,
        transition:   'left .25s cubic-bezier(.4,0,.2,1)',
        pointerEvents: 'none',
      }} />
    </button>
  )


  const ActBtns = ({ onEdit, onDel, delPending }) => (
    <div style={{ display: 'flex', gap: '.3rem', alignItems: 'center' }}>
      <button className="action-btn action-edit" onClick={onEdit}>Edit</button>
      <button className="action-btn action-del" disabled={delPending} onClick={onDel}>
        {delPending ? '...' : 'Deactivate'}
      </button>
    </div>
  )

  const currentLabel = NAV.find(n => n.id === section)?.label || 'Dashboard'

  return (
    <AdminLayout currentSection={section} onSelectSection={setSection} sectionTitle={currentLabel}>
      {/* ── Section Content ───────────────────────────────── */}
      <div className="space-y-6">

        {/* DASHBOARD */}
        {section === 'dashboard' && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
              <h1 className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)] tracking-tight flex items-center gap-2.5">
                <LayoutDashboard size={22} className="text-[var(--brand)] shrink-0" aria-hidden="true" />
                <span>Dashboard</span>
              </h1>
              <div className="text-xs sm:text-sm font-semibold text-[var(--text-muted)]">Welcome, {profile?.full_name || 'Admin'} ⚡</div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
              {STATS.map(s => {
                const StatIcon = s.icon
                return (
                  <div key={s.label} className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border)] shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between mb-3">
                      <span className="w-10 h-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-center text-[var(--text-secondary)]">
                        <StatIcon size={20} strokeWidth={1.9} aria-hidden="true" />
                      </span>
                      <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-500 border border-orange-500/20">
                        {s.badge}
                      </span>
                    </div>
                    <div>
                      <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
                        {s.val}
                      </div>
                      <div className="text-xs font-semibold text-[var(--text-muted)] mt-1">
                        {s.label}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
              {/* Top Affiliates */}
              <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border)] shadow-xs flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between font-bold text-sm text-[var(--text-primary)] mb-4 pb-2 border-b border-[var(--border)]">
                    <span className="flex items-center gap-2">
                      <Gift size={16} strokeWidth={2} className="text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                      <span>Top Affiliates</span>
                    </span>
                    <span className="text-xs text-[var(--text-muted)] font-normal">By Clicks</span>
                  </div>
                  <div className="space-y-3">
                    {[...affs].sort((a,b) => (b.click_count||0)-(a.click_count||0)).slice(0,4).map((a,i) => {
                      const clickCount = Number(a.click_count || 0)
                      return (
                        <div key={a.id || i} className="flex items-center justify-between py-1.5 border-b border-[var(--border)] last:border-0 gap-2">
                          <span className="text-xs font-semibold text-[var(--text-secondary)] truncate flex items-center gap-2">
                            <Gift size={14} strokeWidth={1.9} className="text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                            <span className="truncate">{a.name}</span>
                          </span>
                          <span className="text-xs font-bold text-orange-500 bg-orange-500/10 px-2.5 py-0.5 rounded-full border border-orange-500/20 shrink-0">
                            {clickCount.toLocaleString()} {clickCount === 1 ? 'click' : 'clicks'}
                          </span>
                        </div>
                      )
                    })}
                    {affs.length === 0 && (
                      <div className="text-xs text-[var(--text-muted)] py-4 text-center">No affiliates created yet</div>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border)] shadow-xs flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between font-bold text-sm text-[var(--text-primary)] mb-4 pb-2 border-b border-[var(--border)]">
                    <span className="flex items-center gap-2">
                      <TrendingUp size={16} strokeWidth={2} className="text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                      <span>Quick Actions</span>
                    </span>
                    <span className="text-xs text-[var(--text-muted)] font-normal">Shortcuts</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <button
                      type="button"
                      onClick={() => { setSection('jobs'); openAddJob() }}
                      className="p-3.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs flex flex-col items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
                    >
                      <Briefcase size={18} strokeWidth={2} aria-hidden="true" />
                      <span>+ Add Job</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSection('news'); openAddNews() }}
                      className="p-3.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--border)] text-[var(--text-primary)] border border-[var(--border)] font-bold text-xs flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Newspaper size={18} strokeWidth={2} className="text-[var(--text-secondary)]" aria-hidden="true" />
                      <span>+ Add News</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSection('affiliates'); openAddAff() }}
                      className="p-3.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--border)] text-[var(--text-primary)] border border-[var(--border)] font-bold text-xs flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Gift size={18} strokeWidth={2} className="text-[var(--text-secondary)]" aria-hidden="true" />
                      <span>+ Add Affiliate</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* EXAM MODULE */}
        {section === 'exam_categories' && <ExamCategoriesManager />}
        {section === 'exams' && <ExamsManager />}
        {section === 'subjects' && <SubjectsManager />}
        {section === 'chapters' && <ChaptersManager />}
        {section === 'topics' && <TopicsManager />}
        {section === 'questions' && <QuestionBankManager />}
        {section === 'mock_tests' && <MockTestsManager />}

        {/* JOBS */}
        {section === 'jobs' && (
          <>
            <div className="admin-header">
              <div className="admin-title" style={{ color: 'var(--text-primary)' }}>Manage Jobs</div>
              <div style={{ display: 'flex', gap: '.75rem', alignItems: 'center' }}>
                {isAdmin && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '.2rem' }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={handleExpiryCheck}
                      disabled={checkingExpiry}
                      aria-busy={checkingExpiry}
                      title="Check all jobs past their last date (IST) and mark them expired"
                      style={{ display: 'flex', alignItems: 'center', gap: '.4rem', border: '1px solid var(--border)' }}
                    >
                      {checkingExpiry
                        ? <><Spinner /> Checking…</>
                        : 'Check Expired'}
                    </button>
                    {expiryResult && !checkingExpiry && (
                      <div style={{ fontSize: '.72rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        Last run {expiryResult.ts}: {expiryResult.expired} expired ({expiryResult.checked} checked)
                      </div>
                    )}
                  </div>
                )}
                <button className="btn btn-primary btn-sm" onClick={openAddJob}>+ Add Job</button>
              </div>
            </div>
            <div className="admin-table-wrap overflow-x-auto" style={{ background: 'var(--bg-card)' }}>
              <table className="admin-table">
                <thead><tr>
                  <th>Title</th><th>Org</th><th>Cat</th>
                  <th className="admin-col-hide-xs">Featured</th><th className="admin-col-hide-xs">Active</th><th>Actions</th>
                </tr></thead>
                <tbody>
                  {jobs.map(j => (
                    <tr key={j.id}>
                      <td style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{j.title}</td>
                      <td style={{ maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{j.organization?.split(' ').slice(0,2).join(' ')}</td>
                      <td><span className={`badge badge-${j.category === 'govt' ? 'green' : 'blue'}`} style={{ whiteSpace: 'nowrap' }}>{j.category}</span></td>
                      <td className="admin-col-hide-xs"><Toggle label={"Feature " + j.title} active={j.is_featured} onToggle={() => toggleJobFeat(j)} /></td>
                      <td className="admin-col-hide-xs"><Toggle label={"Publish " + j.title} active={j.is_active !== false} onToggle={() => toggleJobActive(j)} /></td>
                      <td>
                        <ActBtns
                          onEdit={() => openEditJob(j)}
                          onDel={() => confirmDel('Deactivate this job and keep its record?', () => delJob.mutate(j.id))}
                          delPending={delJob.isPending}
                        />
                      </td>
                    </tr>
                  ))}
                  {jobs.length === 0 && <tr><td colSpan="6" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>No jobs yet. Click "+ Add Job"</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* NEWS */}
        {section === 'news' && <NewsManager />}

        {/* AFFILIATES */}
        {section === 'affiliates' && <AffiliatesManager />}

        {/* USERS */}
        {section === 'users' && (
          <>
            <div className="admin-header">
              <div className="admin-title" style={{ color: 'var(--text-primary)' }}>Manage Users</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '.75rem' }}>
                <div style={{ fontSize: '.82rem', color: 'var(--text-muted)' }}>{users.length} total users</div>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => queryClient.invalidateQueries({ queryKey: ['admin_users'] })}
                  title="Refresh user list"
                >
                  Refresh
                </button>
              </div>
            </div>
            {!isSuperAdmin && (
              <div style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.25)', borderRadius: 8, padding: '.6rem 1rem', marginBottom: '.75rem', fontSize: '.82rem', color: 'var(--brand)' }}>
                ℹ️ Only the Super Admin can promote or demote users. You can block/unblock and delete regular users.
              </div>
            )}
            {isSuperAdmin && (
              <div style={{ background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.25)', borderRadius: 8, padding: '.6rem 1rem', marginBottom: '.75rem', fontSize: '.82rem', color: '#60a5fa' }}>
                After promoting a user to Admin, they must <strong>sign out and sign back in</strong> to activate dashboard access.
              </div>
            )}
            <div className="admin-table-wrap overflow-x-auto" style={{ background: 'var(--bg-card)' }}>
              <table className="admin-table">
                <thead><tr><th>Name</th><th>Email</th><th>Role</th><th className="admin-col-hide-xs">Provider</th><th className="admin-col-hide-xs">Profile</th><th>Status</th><th className="admin-col-hide-xs">Joined</th><th>Actions</th></tr></thead>
                <tbody>
                  {users.map(u => {
                    const isSelf        = u.id === user?.id
                    const isTargetSuper = u.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()
                    const targetRole    = isTargetSuper ? 'super_admin' : (u.role || 'user')
                    return (
                      <tr key={u.id} style={{ opacity: u.is_blocked ? 0.6 : 1 }}>
                        <td style={{ color: 'var(--text-secondary)', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {u.full_name || 'Anonymous'}
                          {isSelf && <span style={{ fontSize: '.7rem', color: 'var(--brand)', marginLeft: '.4rem', fontWeight: 600 }}>(You)</span>}
                          {isTargetSuper && <span style={{ fontSize: '.7rem', color: '#f59e0b', marginLeft: '.4rem', fontWeight: 700 }}>Super admin</span>}
                        </td>
                        <td style={{ color: 'var(--text-secondary)', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.email || u.id}</td>
                        <td style={{ whiteSpace: 'nowrap', wordBreak: 'keep-all' }}>
                          <span className={`badge ${
                            targetRole === 'super_admin' ? '' :
                            targetRole === 'admin'       ? 'badge-blue' : 'badge-green'
                          }`} style={{
                            whiteSpace: 'nowrap',
                            wordBreak: 'keep-all',
                            ...(targetRole === 'super_admin' ? { background: 'rgba(245,158,11,.15)', color: '#d97706', border: '1px solid rgba(245,158,11,.35)' } : {}),
                          }}>
                            {targetRole === 'super_admin' ? 'Super Admin' : targetRole}
                          </span>
                        </td>
                        <td className="admin-col-hide-xs">
                          <span style={{
                            fontSize: '11px', padding: '2px 8px', borderRadius: '20px',
                            background: u.provider === 'google' ? '#FEF3C7' : '#EFF6FF',
                            color: u.provider === 'google' ? '#92400E' : '#1E40AF',
                            border: `1px solid ${u.provider === 'google' ? '#FDE68A' : '#BFDBFE'}`,
                            fontWeight: '500',
                            whiteSpace: 'nowrap'
                          }}>
                            {u.provider === 'google' ? 'Google' : 'Email'}
                          </span>
                        </td>
                        <td className="admin-col-hide-xs">
                          <span style={{
                            fontSize: '11px', padding: '2px 8px', borderRadius: '20px',
                            background: u.profile_completed ? '#D1FAE5' : '#FEE2E2',
                            color: u.profile_completed ? '#065F46' : '#991B1B',
                            whiteSpace: 'nowrap'
                          }}>
                            {u.profile_completed ? '✓ Complete' : 'Incomplete'}
                          </span>
                        </td>
                        <td>
                          {u.is_blocked
                            ? <span className="badge badge-red" style={{ background: 'rgba(239,68,68,.15)', color: '#ef4444', border: '1px solid rgba(239,68,68,.3)' }}>Blocked</span>
                            : <span className="badge badge-green" style={{ background: 'rgba(34,197,94,.12)', color: '#22c55e', border: '1px solid rgba(34,197,94,.3)' }}>✓ Active</span>
                          }
                        </td>
                        <td className="admin-col-hide-xs" style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{new Date(u.created_at).toLocaleDateString()}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {isTargetSuper ? (
                            // Super admin row — no actions allowed, ever
                            <span style={{ fontSize: '.75rem', color: 'var(--text-muted)' }}>—</span>
                          ) : (
                            <div style={{ display: 'flex', gap: '.4rem', flexWrap: 'wrap', alignItems: 'center', minWidth: 'max-content' }}>

                              {/* Promote/Demote — SUPER ADMIN ONLY */}
                              {isSuperAdmin && !isSelf && (
                                targetRole !== 'admin'
                                  ? <button type="button" className="action-btn action-edit" onClick={() => confirmDel('Promote this user to admin?', () => roleMut.mutate({ id: u.id, role: 'admin' }))}>Promote</button>
                                  : <button type="button" className="action-btn" style={{ background: 'rgba(249,115,22,.12)', color: '#ea580c', border: '1px solid rgba(249,115,22,.3)' }} onClick={() => confirmDel('Remove admin rights?', () => roleMut.mutate({ id: u.id, role: 'user' }))}>↓ Demote</button>
                              )}

                              {/* Block/Unblock — strictly super_admin only */}
                              {!isSelf && isSuperAdmin && (
                                u.is_blocked
                                  ? <button type="button" className="action-btn action-edit" disabled={blockMut.isPending} onClick={() => confirmDel('Unblock this user?', () => blockMut.mutate({ id: u.id, isBlocked: false }))}>Unblock</button>
                                  : <button type="button" className="action-btn" style={{ background: 'rgba(234,179,8,.14)', color: '#b45309', border: '1px solid rgba(234,179,8,.35)' }} disabled={blockMut.isPending} onClick={() => confirmDel('Block this user?', () => blockMut.mutate({ id: u.id, isBlocked: true }))}>Block</button>
                              )}

                              {/* Subscription panel — admin and super_admin */}
                              {!isTargetSuper && (
                                <button
                                  type="button"
                                  className="action-btn"
                                  style={{ background: 'rgba(168,85,247,.12)', color: '#9333ea', border: '1px solid rgba(168,85,247,.3)', whiteSpace: 'nowrap' }}
                                  onClick={() => setSubscriptionUserId(u.id)}
                                  title="Manage subscription"
                                >
                                  Sub
                                </button>
                              )}

                              {/* Delete — strictly super_admin only */}
                              {!isSelf && isSuperAdmin && (
                                <button type="button" className="action-btn action-del" disabled={delUserMut.isPending} onClick={() => confirmDel('Permanently delete this user?', () => delUserMut.mutate(u.id))}>
                                  {delUserMut.isPending ? '...' : 'Delete'}
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {users.length === 0 && <tr><td colSpan="8" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>No users found.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}

        {section === 'live-updates' && <LiveUpdatesManager />}
        {section === 'ai'           && <AdminAIAssistant />}
        {section === 'scraper'      && <AutomationPanel isSuperAdmin={isSuperAdmin} />}
        {section === 'nvie'         && <NvieMonitorPanel isSuperAdmin={isSuperAdmin} />}
        {section === 'whatsapp'     && <WhatsAppManager />}

        {/* ── SUBSCRIPTION PANEL slide-over ────────────────────── */}
        {subscriptionUserId && (
          <UserSubscriptionPanel
            userId={subscriptionUserId}
            onClose={() => setSubscriptionUserId(null)}
          />
        )}
      </div>

      {/* ── JOB FORM (Modern Upgrade) ── */}
      {selectedJob !== null && (
        <JobVacancyForm
          job={selectedJob?.id ? selectedJob : null}
          onClose={() => setSelectedJob(null)}
          onSaved={handleJobSaved}
        />
      )}

      {/* ── NEWS MODAL ────────────────────────────────────────── */}
      {showNewsModal && (
        <div className="modal-overlay">
          <div className="modal" style={{ background: 'var(--bg-surface)' }}>
            <div className="modal-header">
              <div className="modal-title" style={{ color: 'var(--text-primary)' }}>{editNewsId ? 'Edit Article' : 'Add Article'}</div>
              <button type="button" className="modal-close" aria-label="Close modal" onClick={closeNewsModal}>✕</button>
            </div>
            <ErrBanner mut={newsMut} />
            <form onSubmit={saveNews}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {[
                  { k: 'title',       l: 'Title *',       ph: 'Article title' },
                  { k: 'source_name', l: 'Source Name *', ph: 'e.g. The Hindu' },
                  { k: 'source_url',  l: 'Source URL',    ph: 'https://...' },
                ].map(f => (
                  <div key={f.k} className="form-group">
                    <label className="form-label">{f.l}</label>
                    <input className="form-input" style={INPUT} type="text" placeholder={f.ph}
                      value={newsForm[f.k]} onChange={e => setNewsForm(p => ({ ...p, [f.k]: e.target.value }))} />
                  </div>
                ))}
                <div className="form-group">
                  <label className="form-label">Summary</label>
                  <textarea className="form-input" style={{ ...INPUT, resize: 'vertical', minHeight: 80 }} rows={3}
                    value={newsForm.summary} onChange={e => setNewsForm(p => ({ ...p, summary: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label className="form-label">Category</label>
                  <select className="form-input" style={INPUT} value={newsForm.category} onChange={e => setNewsForm(p => ({ ...p, category: e.target.value }))}>
                    <option value="govt">Government</option>
                    <option value="private">Private</option>
                    <option value="exam">Exam</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '.75rem', marginTop: '1rem' }}>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={newsMut.isPending}>
                  {newsMut.isPending ? <span style={{ display:'flex',alignItems:'center',gap:'.4rem' }}><Spinner/>Saving...</span> : editNewsId ? 'Update' : 'Save'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={closeNewsModal}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── CONFIRM MODAL ─────────────────────────────────────── */}
      {confirmOverlay}
    </AdminLayout>
  )
}
