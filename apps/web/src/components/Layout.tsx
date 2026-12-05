import { useEffect } from 'react'
import { Link, Outlet, useLocation, useMatch } from 'react-router-dom'
import { LAST_SYMBOL_KEY, useApp } from '../lib/AppContext'
import { useGlobalShortcuts } from '../lib/shortcuts'
import { useTheme } from '../lib/theme'
import { Cheatsheet } from './Cheatsheet'
import { CompsModal } from './compare/CompsModal'
import { Peek } from './Peek'
import { Sidebar } from './sidebar/Sidebar'
import { setSheetOpen } from './sidebar/sidebarState'
import { Spotlight } from './Spotlight'
import { Toasts } from './Toasts'
import { NAV, TopBar, activeNav, navPath } from './TopBar'

function MobileTabs() {
  const { pathname } = useLocation()
  const active = activeNav(pathname)
  const idx = NAV.findIndex((n) => n.key === active)
  return (
    <nav className="md:hidden shrink-0 relative z-30 flex items-stretch border-t border-line bg-panel" style={{ height: 'calc(50px + env(safe-area-inset-bottom))', paddingBottom: 'env(safe-area-inset-bottom)' }} aria-label="Primary">
      <span aria-hidden className="absolute top-[-1px] left-0 h-[2px] bg-accent transition-transform duration-200" style={{ width: `${100 / NAV.length}%`, transform: `translateX(${Math.max(idx, 0) * 100}%)`, opacity: idx < 0 ? 0 : 1 }} />
      {NAV.map((n) => (
        <Link key={n.key} to={navPath(n.key)} aria-current={active === n.key ? 'page' : undefined}
          className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 text-t11 font-medium transition-colors duration-120 ${active === n.key ? 'text-ink' : 'text-ink-3'}`}>
          {n.icon}<span className="truncate max-w-full px-0.5">{n.label}</span>
        </Link>
      ))}
    </nav>
  )
}

export function Layout() {
  const { direction } = useApp()
  const { theme } = useTheme()
  const chart = useMatch('/c/:symbol')
  const { pathname } = useLocation()
  useGlobalShortcuts()

  // remember last viewed symbol for /c
  const sym = chart?.params.symbol
  useEffect(() => {
    if (!sym) return
    try { localStorage.setItem(LAST_SYMBOL_KEY, decodeURIComponent(sym).toUpperCase()) } catch { /* ignore */ }
  }, [sym])
  // the mobile watchlist sheet never survives a navigation
  useEffect(() => { setSheetOpen(false) }, [pathname])

  return (
    <div className="relative h-[100dvh] w-screen max-w-full overflow-hidden flex flex-col bg-canvas">
      {theme === 'frost' && <div className={`ambient ${direction === 'down' ? 'ambient-down' : ''}`} aria-hidden />}
      <TopBar />
      <div className="relative z-10 flex-1 min-h-0 flex">
        {chart ? (
          <main className="relative flex-1 min-w-0 min-h-0 overflow-hidden"><div className="absolute inset-0"><Outlet /></div></main>
        ) : (
          <main key={pathname} className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden px-gutter pt-gutter pb-section fade-in"><Outlet /></main>
        )}
        <Sidebar />
      </div>
      <MobileTabs />
      <Spotlight />
      <Cheatsheet />
      <Peek />
      <CompsModal />
      <Toasts />
    </div>
  )
}
