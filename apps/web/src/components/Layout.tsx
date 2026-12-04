import { useEffect } from 'react'
import { Link, Outlet, useLocation, useMatch } from 'react-router-dom'
import { LAST_SYMBOL_KEY, useApp } from '../lib/AppContext'
import { RightPanel } from './RightPanel'
import { Spotlight } from './Spotlight'
import { Toasts } from './Toasts'
import { NAV, TopBar, activeNav, navPath } from './TopBar'

function MobileTabs() {
  const { pathname } = useLocation()
  const active = activeNav(pathname)
  return (
    <nav className="md:hidden shrink-0 relative z-30 flex items-stretch border-t border-white/[.08] bg-panel/95 backdrop-blur-xl" style={{ height: 'calc(52px + env(safe-area-inset-bottom))', paddingBottom: 'env(safe-area-inset-bottom)' }} aria-label="Primary">
      {NAV.map((n) => (
        <Link key={n.key} to={navPath(n.key)} aria-current={active === n.key ? 'page' : undefined}
          className={`relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${active === n.key ? 'text-accent' : 'text-white/50'}`}>
          <span className="absolute top-0 h-[2px] rounded-full bg-accent transition-all duration-300" style={{ width: active === n.key ? 28 : 0, boxShadow: '0 0 10px #38E1FF' }} />
          {n.icon}<span>{n.label}</span>
        </Link>
      ))}
    </nav>
  )
}

export function Layout() {
  const { direction } = useApp()
  const chart = useMatch('/c/:symbol')
  const { pathname } = useLocation()

  // remember last viewed symbol for /c
  const sym = chart?.params.symbol
  useEffect(() => {
    if (!sym) return
    try { localStorage.setItem(LAST_SYMBOL_KEY, decodeURIComponent(sym).toUpperCase()) } catch { /* ignore */ }
  }, [sym])

  return (
    <div className="relative h-[100dvh] w-screen max-w-full overflow-hidden flex flex-col bg-canvas">
      <div className={`ambient ${direction === 'up' ? 'ambient-up' : 'ambient-down'}`} aria-hidden />
      <TopBar />
      <div className="relative z-10 flex-1 min-h-0 flex">
        {chart ? (
          <main className="relative flex-1 min-w-0 min-h-0 overflow-hidden"><div className="absolute inset-0"><Outlet /></div></main>
        ) : (
          <main key={pathname} className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden p-3 md:p-4 fade-in"><Outlet /></main>
        )}
        <RightPanel />
      </div>
      <MobileTabs />
      <Spotlight />
      <Toasts />
    </div>
  )
}
