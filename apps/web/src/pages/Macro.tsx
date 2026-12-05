import { useEffect, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { BONDS_PATH, type BondsResponse } from '../lib/apiV2'
import { P, type MacroResponse, type PortfolioResponse } from '../lib/apiV4'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { CorporateBonds } from '../components/bonds/CorporateBonds'
import { CurvePanel } from '../components/bonds/CurvePanel'
import { EventCalendar } from '../components/events/EventCalendar'
import { calendarSymbols } from '../components/events/calendarUtil'
import { Indicators } from '../components/macro/Indicators'
import { SpreadsPanel } from '../components/macro/SpreadsPanel'

/** Macro and bonds: curve, credit spreads, investment-grade tiers, economic indicators, then the calendar. Each section loads and fails on its own. */
export function Macro() {
  const bonds = useApi<BondsResponse>(BONDS_PATH, 300000)
  const macro = useApi<MacroResponse>(P.macro, 1800000)
  const pf = useApi<PortfolioResponse>(P.portfolio('USD'))
  const { watchlists } = useApp()
  const { hash } = useLocation()

  const symbols = useMemo(
    () => calendarSymbols(watchlists.map((w) => w.symbols), (pf.data?.holdings ?? []).map((h) => h.symbol)),
    [watchlists, pf.data],
  )

  // honour #credit / #events / #spreads / #indicators deep links once sections have mounted
  useEffect(() => {
    if (!hash) return
    const id = hash.slice(1)
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 350)
    return () => clearTimeout(t)
  }, [hash])

  return (
    <div className="ed-page flex flex-col pb-12" style={{ gap: 'var(--gap)' }}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h1 className="m-0 text-t20 font-semibold tracking-[-.01em]">Macro and bonds</h1>
        <p className="m-0 text-t12 text-ink-3">Rates, credit, the economy and what is scheduled next.</p>
      </header>
      <CurvePanel b={bonds} />
      <SpreadsPanel fallback={macro.data?.spreads ?? null} />
      <CorporateBonds variant="full" id="credit" />
      <Indicators macro={macro} />
      <EventCalendar symbols={symbols} />
    </div>
  )
}
