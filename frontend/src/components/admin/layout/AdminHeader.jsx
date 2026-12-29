import React, { useState, useRef, useEffect } from 'react'
import { useAuth } from '../../../context/AuthContext'
import { useRouter } from '../../../context/RouterContext'
import ThemeToggle from '../../ThemeToggle'
import { Menu, LogOut, ExternalLink, Shield, User, ChevronDown } from 'lucide-react'

export default function AdminHeader({ sectionTitle, onToggleMobileSidebar }) {
  const { user, isAdmin, displayName, avatarLetter, signOut } = useAuth()
  const { navigate } = useRouter()
  const [userDropOpen, setUserDropOpen] = useState(false)
  const dropRef = useRef(null)

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropRef.current && !dropRef.current.contains(e.target)) {
        setUserDropOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleSignOut = async () => {
    setUserDropOpen(false)
    try {
      await signOut()
      navigate('home')
    } catch {}
  }

  return (
    <header className="sticky top-0 z-40 bg-[var(--bg-surface)]/95 backdrop-blur-md border-b border-[var(--border)] px-3 sm:px-6 py-2.5 h-16 flex items-center shadow-sm w-full min-w-0 select-none">
      <div className="flex items-center justify-between gap-2 sm:gap-4 w-full min-w-0">
        {/* Left: Mobile Toggle + Logo + Page Title */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
          <button
            type="button"
            onClick={onToggleMobileSidebar}
            className="lg:hidden p-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--border)] transition shrink-0 cursor-pointer flex items-center justify-center"
            aria-label="Toggle Navigation"
          >
            <Menu size={18} />
          </button>

          {/* Clean Admin Brand Logo */}
          <a href="/admin"
            className="flex items-center gap-2 cursor-pointer select-none shrink-0"
          >
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-orange-600 to-amber-500 flex items-center justify-center text-white font-extrabold text-xs shadow-sm shrink-0">
              NV
            </div>
            <div className="flex items-baseline gap-1 font-bold text-sm text-[var(--text-primary)] tracking-tight whitespace-nowrap">
              <span>NewVacancy</span>
              <span className="text-sm px-1.5 py-0.5 rounded font-black uppercase bg-orange-500/10 text-orange-500 border border-orange-500/20 shrink-0">
                Admin
              </span>
            </div>
          </a>

          <div className="hidden sm:block h-4 w-px bg-[var(--border)] mx-1 shrink-0" />

          {/* Section Breadcrumb */}
          <div className="hidden sm:block text-xs font-semibold text-[var(--text-secondary)] truncate">
            {sectionTitle || 'Dashboard'}
          </div>
        </div>

        {/* Right: Theme Toggle + User Menu */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <ThemeToggle />

          {/* Account Menu */}
          <div ref={dropRef} className="relative shrink-0" onKeyDown={event=>{if(event.key==="Escape"){setUserDropOpen(false);dropRef.current.querySelector("button")?.focus()}}}>
            <button
              type="button"
              aria-label="Admin account" aria-expanded={userDropOpen} onClick={() => setUserDropOpen(!userDropOpen)}
              className="flex items-center gap-2 p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl hover:bg-[var(--bg-surface)] border border-transparent hover:border-[var(--border)] transition cursor-pointer"
            >
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-500 to-amber-600 text-white font-bold flex items-center justify-center text-xs shadow-xs shrink-0">
                {avatarLetter}
              </div>
              <div className="hidden md:flex flex-col text-left">
                <span className="text-xs font-bold text-[var(--text-primary)] max-w-[120px] truncate leading-tight">
                  {displayName}
                </span>
                <span className="text-[10px] font-extrabold text-orange-500 uppercase tracking-wider">
                  Admin
                </span>
              </div>
              <ChevronDown size={14} className="text-[var(--text-muted)] hidden md:block shrink-0" />
            </button>

            {userDropOpen && (
              <div className="absolute right-0 top-full mt-2 w-48 bg-[var(--bg-surface)] border border-[var(--border)] rounded-2xl shadow-xl z-50 py-1 text-xs">
                <div className="px-3.5 py-2.5 border-b border-[var(--border)]">
                  <div className="font-bold text-[var(--text-primary)] truncate">{displayName}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">{user?.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => { setUserDropOpen(false); navigate('home') }}
                  className="w-full px-3.5 py-2 text-left hover:bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-semibold flex items-center gap-2 transition cursor-pointer"
                >
                  <ExternalLink size={14} /> Back to Site
                </button>
                <div className="my-1 border-t border-[var(--border)]" />
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full px-3.5 py-2 text-left hover:bg-red-500/10 text-red-500 font-bold flex items-center gap-2 transition cursor-pointer"
                >
                  <LogOut size={14} /> Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
