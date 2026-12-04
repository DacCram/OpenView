import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { useApp } from '../lib/AppContext'
import { triggerRefresh, useSyncStatus } from '../lib/status'

const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/charts', label: 'Charts' },
  { to: '/screener', label: 'Screener' },
  { to: '/alerts', label: 'Alerts' },
]

export function TopBar() {
  const { setSearchOpen, setRailOpen, railOpen } = useApp()
  const s = useSyncStatus()
  const [, force] = useState(0)
  useEffect(() => { const id = setInterval(() => force((n) => n + 1), 5000); return () => clearInterval(id) }, [])
  useEffect(() => {
    const f = () => { if (!document.hidden) triggerRefresh() }
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])

  const secs = s.lastOk ? Math.round((Date.now() - s.lastOk) / 1000) : null
  const tone = s.failing ? 'text-loss' : s.stale ? 'text-amber-400' : 'text-gain'
  const text = s.failing ? (s.lastOk ? 'Offline · cached' : 'API offline') : s.stale ? 'Stale data' : secs == null ? 'Connecting' : secs < 10 ? 'Live' : `Synced ${secs < 60 ? secs + 's' : Math.floor(secs / 60) + 'm'} ago`
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

  return (
    <header className="fixed top-3 left-0 right-0 z-40 px-3 md:px-5 pointer-events-none">
      <div className="glass-pill pointer-events-auto mx-auto max-w-[1700px] flex flex-wrap md:flex-nowrap items-center gap-2 md:gap-4 pl-2 pr-2 py-1.5 md:rounded-full rounded-[28px]">
        <div className="flex items-center gap-2 pl-1">
          <div className="w-8 h-8 rounded-full flex items-center justify-center text-ink font-bold text-sm" style={{ background: 'linear-gradient(135deg,#38E1FF,#00E676)' }}>O</div>
          <span className="hidden sm:block font-semibold tracking-tight">OpenView</span>
        </div>
        <nav className="flex items-center gap-0.5 order-last md:order-none w-full md:w-auto justify-between md:justify-start overflow-x-auto scroll-thin">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `pill ${isActive ? 'pill-active' : ''}`}>{n.label}</NavLink>
          ))}
        </nav>
        <div className="flex-1" />
        <button className="input hidden sm:flex items-center gap-3 w-56 text-left text-white/45 cursor-pointer" onClick={() => setSearchOpen(true)} aria-label="Search">
          <span className="flex-1">Search symbols…</span>
          <kbd className="num text-[11px] text-white/40 border border-white/15 rounded-full px-2">{isMac ? '⌘' : 'Ctrl'} K</kbd>
        </button>
        <button className="btn sm:hidden !px-3" onClick={() => setSearchOpen(true)} aria-label="Search">⌕</button>
        <div className={`glass-pill hidden md:flex items-center gap-2 px-3 py-1.5 text-[12px] ${tone}`} title="Data sync status">
          <span className="pulse-dot" /><span className="text-white/70">{text}</span>
        </div>
        <button className={`btn !px-3 ${s.refreshing ? 'animate-pulse' : ''}`} onClick={() => triggerRefresh()} aria-label="Refresh" title="Refresh all data">↻</button>
        <button className={`btn lg:hidden !px-3 ${railOpen ? 'btn-accent' : ''}`} onClick={() => setRailOpen(!railOpen)} aria-label="Watchlist">★</button>
      </div>
    </header>
  )
}
