import { useEffect, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useApp, LAST_SYMBOL_KEY } from '../lib/AppContext'
import { toggleDensity, useDensity } from '../lib/density'
import { startStatusMonitor, triggerRefresh, useSyncStatus } from '../lib/status'
import { IconBell, IconChart, IconComps, IconMacro, IconRefresh, IconScreener, IconSearch } from './icons'
import { IconDensity, IconDensityCompact, IconHome, IconPortfolio, IconSidebar, IconWatch } from './shellIcons'
import { setSheetOpen, toggleSidebar, useSheetOpen, useSidebarOpen } from './sidebar/sidebarState'
import { useSlider } from './ui'
import { DualClock } from './topbar/DualClock'
import { StatusPopover } from './topbar/StatusPopover'
import { ThemeSwitcher } from './topbar/ThemeSwitcher'

export type NavKey = 'home' | 'chart' | 'screener' | 'portfolio' | 'macro' | 'alerts'
export interface NavItem { key: NavKey; label: string; icon: ReactNode }
export const NAV: NavItem[] = [
  { key: 'home', label: 'Home', icon: <IconHome /> },
  { key: 'chart', label: 'Chart', icon: <IconChart /> },
  { key: 'screener', label: 'Screener', icon: <IconScreener /> },
  { key: 'portfolio', label: 'Portfolio', icon: <IconPortfolio /> },
  { key: 'macro', label: 'Macro', icon: <IconMacro /> },
  { key: 'alerts', label: 'Alerts', icon: <IconBell /> },
]
export function navPath(k: NavKey): string {
  switch (k) {
    case 'home': return '/'
    case 'chart': {
      let s = 'AAPL'
      try { s = localStorage.getItem(LAST_SYMBOL_KEY) || 'AAPL' } catch { /* ignore */ }
      return `/c/${encodeURIComponent(s)}`
    }
    case 'screener': return '/s'
    case 'portfolio': return '/p'
    case 'macro': return '/m'
    case 'alerts': return '/a'
  }
}
export function activeNav(pathname: string): NavKey | null {
  if (pathname === '/') return 'home'
  if (pathname === '/c' || pathname.startsWith('/c/')) return 'chart'
  if (pathname === '/s' || pathname.startsWith('/s/')) return 'screener'
  if (pathname === '/p' || pathname.startsWith('/p/')) return 'portfolio'
  if (pathname === '/m' || pathname.startsWith('/m/')) return 'macro'
  if (pathname === '/a' || pathname.startsWith('/a/')) return 'alerts'
  return null
}

/** Wordmark: a ring with a rising line. No gradient, no glow. */
function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.6" className="text-ink" />
      <path d="M6.5 14.5l3.5-3.5 2.6 2.4 4.9-5.4" stroke="rgb(var(--accent))" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function NavTabs({ active }: { active: NavKey | null }) {
  const { wrap, box, ready } = useSlider(active ?? '')
  return (
    <nav ref={wrap} className="tabs h-full" aria-label="Primary">
      {NAV.map((n) => (
        <Link key={n.key} to={navPath(n.key)} data-id={n.key} aria-current={active === n.key ? 'page' : undefined} className="tab">{n.label}</Link>
      ))}
      <span aria-hidden className="tabs-ind" style={{ width: box?.w ?? 0, opacity: box ? 1 : 0, transform: `translateX(${box?.x ?? 0}px)`, transition: ready ? undefined : 'none' }} />
    </nav>
  )
}

export function TopBar() {
  const { setSearchOpen } = useApp()
  const { pathname } = useLocation()
  const s = useSyncStatus()
  const density = useDensity()
  const sidebarOpen = useSidebarOpen()
  const sheetOpen = useSheetOpen()
  useEffect(() => startStatusMonitor(), [])
  useEffect(() => {
    const f = () => { if (!document.hidden) triggerRefresh() }
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
  const ib = 'lift w-7 h-7 shrink-0 rounded-ctl inline-flex items-center justify-center text-ink-2 hover:text-ink'

  return (
    <header className="relative z-30 h-bar shrink-0 flex items-center gap-2 lg:gap-3 pl-3 pr-2 border-b border-line bg-panel/[.92]"
      style={{ backdropFilter: 'blur(var(--glass-blur))', WebkitBackdropFilter: 'blur(var(--glass-blur))' }}>
      <Link to="/" className="flex items-center gap-2 shrink-0" aria-label="OpenView home">
        <Mark /><span className="hidden lg:inline font-semibold tracking-tight text-t15">OpenView</span>
      </Link>
      <div className="hidden md:block h-full pl-1"><NavTabs active={activeNav(pathname)} /></div>
      <div className="flex-1 min-w-0" />
      <button type="button" onClick={() => setSearchOpen(true)} aria-label="Search symbols"
        className="hidden xl:flex items-center gap-2 h-7 w-52 rounded-ctl pl-2.5 pr-1.5 text-left text-t12 text-ink-3 border border-line-strong bg-canvas/50 hover:text-ink-2 hover:border-ink-3/60 transition-colors duration-120">
        <IconSearch size={13} /><span className="flex-1 truncate">Search</span><kbd className="kbd">{isMac ? '⌘' : 'Ctrl'} K</kbd>
      </button>
      <button type="button" className={`${ib} xl:hidden`} onClick={() => setSearchOpen(true)} aria-label="Search" title="Search (/)"><IconSearch size={15} /></button>
      <button type="button" className={`${ib} hidden lg:inline-flex`} onClick={() => window.dispatchEvent(new CustomEvent('ov:comps'))} aria-label="Compare tickers" title="Compare tickers"><IconComps size={15} /></button>
      <DualClock />
      <StatusPopover />
      <button type="button" className={`${ib} hidden lg:inline-flex`} onClick={toggleDensity} aria-label={`Density: ${density}. Switch`} title={`Density: ${density} (Shift D)`}>
        {density === 'compact' ? <IconDensityCompact /> : <IconDensity />}
      </button>
      <ThemeSwitcher />
      <button type="button" className={`${ib} hidden lg:inline-flex ${s.refreshing ? 'animate-spin' : ''}`} onClick={() => triggerRefresh()} aria-label="Refresh" title="Refresh all data"><IconRefresh size={14} /></button>
      <button type="button" className={`${ib} hidden md:inline-flex ${sidebarOpen ? 'text-ink' : ''}`} onClick={toggleSidebar} aria-label="Toggle sidebar" aria-pressed={sidebarOpen} title="Sidebar (])"><IconSidebar /></button>
      <button type="button" className={`${ib} md:hidden`} onClick={() => setSheetOpen(!sheetOpen)} aria-label="Watchlists" aria-expanded={sheetOpen}><IconWatch size={17} /></button>
    </header>
  )
}
