import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useApp, LAST_SYMBOL_KEY } from '../lib/AppContext'
import { triggerRefresh, useSyncStatus } from '../lib/status'
import { IconBell, IconChart, IconDashboard, IconMacro, IconRefresh, IconScreener, IconSearch } from './icons'

export type NavKey = 'dashboard' | 'charts' | 'screener' | 'macro' | 'alerts'
export interface NavItem { key: NavKey; label: string; icon: ReactNode }
export const NAV: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', icon: <IconDashboard /> },
  { key: 'charts', label: 'Charts', icon: <IconChart /> },
  { key: 'screener', label: 'Screener', icon: <IconScreener /> },
  { key: 'macro', label: 'Macro', icon: <IconMacro /> },
  { key: 'alerts', label: 'Alerts', icon: <IconBell /> },
]
export function navPath(k: NavKey): string {
  switch (k) {
    case 'dashboard': return '/'
    case 'charts': {
      let s = 'AAPL'
      try { s = localStorage.getItem(LAST_SYMBOL_KEY) || 'AAPL' } catch { /* ignore */ }
      return `/c/${encodeURIComponent(s)}`
    }
    case 'screener': return '/s'
    case 'macro': return '/m'
    case 'alerts': return '/a'
  }
}
export function activeNav(pathname: string): NavKey | null {
  if (pathname === '/') return 'dashboard'
  if (pathname === '/c' || pathname.startsWith('/c/')) return 'charts'
  if (pathname === '/s' || pathname.startsWith('/s/')) return 'screener'
  if (pathname === '/m' || pathname.startsWith('/m/')) return 'macro'
  if (pathname === '/a' || pathname.startsWith('/a/')) return 'alerts'
  return null
}

function NavPills({ active }: { active: NavKey | null }) {
  const wrap = useRef<HTMLElement>(null)
  const refs = useRef<Partial<Record<NavKey, HTMLAnchorElement | null>>>({})
  const [box, setBox] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false)
  const measure = () => {
    const el = active ? refs.current[active] : null
    if (!el) { setBox(null); return }
    const x = el.offsetLeft, w = el.offsetWidth
    setBox((b) => (b && b.x === x && b.w === w ? b : { x, w }))
  }
  useLayoutEffect(measure, [active]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const ro = new ResizeObserver(measure)
    if (wrap.current) ro.observe(wrap.current)
    void document.fonts?.ready.then(measure)
    const id = requestAnimationFrame(() => setReady(true)) // skip the first-paint slide
    return () => { ro.disconnect(); cancelAnimationFrame(id) }
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <nav ref={wrap} className="relative flex items-center h-[28px]" aria-label="Primary">
      <span aria-hidden className="absolute top-0 left-0 h-full rounded-full bg-white/10 pointer-events-none"
        style={{ width: box?.w ?? 0, opacity: box ? 1 : 0, transform: `translateX(${box?.x ?? 0}px)`, boxShadow: 'inset 0 1px 0 rgba(255,255,255,.10), 0 0 14px rgba(56,225,255,.10)', transition: ready ? 'transform .32s cubic-bezier(.3,.9,.3,1), width .32s cubic-bezier(.3,.9,.3,1), opacity .2s' : 'none' }} />
      {NAV.map((n) => (
        <Link key={n.key} to={navPath(n.key)} ref={(el) => { refs.current[n.key] = el }} aria-current={active === n.key ? 'page' : undefined}
          className={`relative z-[1] rounded-full px-3 h-full flex items-center text-[12.5px] font-medium transition-colors select-none ${active === n.key ? 'text-white' : 'text-white/55 hover:text-white/90'}`}>
          {n.label}
        </Link>
      ))}
    </nav>
  )
}

export function TopBar() {
  const { setSearchOpen } = useApp()
  const { pathname } = useLocation()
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
    <header className="relative z-30 h-bar shrink-0 flex items-center gap-2 md:gap-4 px-2.5 md:px-3 border-b border-white/[.07] bg-panel/80 backdrop-blur-xl" style={{ boxShadow: 'inset 0 -1px 0 rgba(255,255,255,.02)' }}>
      <Link to="/" className="flex items-center gap-2 shrink-0" aria-label="OpenView home">
        <span className="w-6 h-6 rounded-full flex items-center justify-center text-ink font-extrabold text-[12px]" style={{ background: 'linear-gradient(135deg,#38E1FF,#00E676)', boxShadow: '0 0 12px rgba(56,225,255,.35)' }}>O</span>
        <span className="font-semibold tracking-tight text-[13.5px]">OpenView</span>
      </Link>
      <div className="hidden md:block"><NavPills active={activeNav(pathname)} /></div>
      <div className="flex-1" />
      <button className="tip tip-b hidden sm:flex items-center gap-2 h-[26px] w-44 lg:w-56 rounded-full pl-3 pr-1.5 text-left text-[12px] text-white/45 cursor-pointer transition-colors hover:text-white/70 hover:bg-white/[.08]"
        style={{ background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.08)' }} onClick={() => setSearchOpen(true)} aria-label="Search symbols">
        <IconSearch size={13} /><span className="flex-1 truncate">Search symbols…</span>
        <kbd className="kbd">{isMac ? '⌘' : 'Ctrl'} K</kbd>
      </button>
      <button className="sm:hidden w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:bg-white/10 lift" onClick={() => setSearchOpen(true)} aria-label="Search"><IconSearch size={15} /></button>
      <div className={`flex items-center gap-1.5 text-[11.5px] ${tone}`} title={`Data sync status: ${text}`}>
        <span className="pulse-dot" /><span className="hidden lg:inline text-white/60 whitespace-nowrap">{text}</span>
      </div>
      <button className={`w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 lift ${s.refreshing ? 'animate-spin' : ''}`} onClick={() => triggerRefresh()} aria-label="Refresh" title="Refresh all data"><IconRefresh size={15} /></button>
    </header>
  )
}
