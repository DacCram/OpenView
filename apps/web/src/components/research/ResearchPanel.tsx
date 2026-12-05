import { useEffect, useState } from 'react'
import { P, type ResearchResponse } from '../../lib/apiV4'
import { useLiveQuote } from '../../lib/chart/useLiveQuote'
import { useApi, useLocalStorage } from '../../lib/hooks'
import { Freshness } from '../Freshness'
import { Tabs } from '../ui'
import '../../styles/research.css'
import { CalendarTab } from './CalendarTab'
import { EstimatesTab } from './EstimatesTab'
import { FinancialsTab } from './FinancialsTab'
import { GradesTab } from './GradesTab'
import { SkeletonRows, Unavailable } from './parts'
import { TargetsTab } from './TargetsTab'

type TabId = 'estimates' | 'targets' | 'financials' | 'calendar' | 'grades'
const TABS: { id: TabId; label: string }[] = [
  { id: 'estimates', label: 'Estimates' },
  { id: 'targets', label: 'Price targets' },
  { id: 'financials', label: 'Financials' },
  { id: 'calendar', label: 'Calendar and ownership' },
  { id: 'grades', label: 'Grades and signals' },
]
const TAB_KEY = 'ov.research.tab'
const isTab = (v: unknown): v is TabId => TABS.some((t) => t.id === v)

/**
 * v4 research desk: estimates, analyst price-target spectrum, financial statements, calendar + ownership, factor grades + snapshot.
 * Fills its parent (`h-full`, scrolls internally); the header and tab bar stay pinned. Needs a parent with a definite height
 * (the chart's bottom pane or a full-screen mobile view) - otherwise it simply grows and the page scrolls.
 */
export function ResearchPanel({ symbol }: { symbol: string }) {
  const sym = symbol.toUpperCase()
  const research = useApi<ResearchResponse>(P.research(sym))
  const live = useLiveQuote(sym)
  const [stored, setStored] = useLocalStorage<string>(TAB_KEY, 'estimates')
  const tab: TabId = isTab(stored) ? stored : 'estimates'
  const [visited, setVisited] = useState<Set<TabId>>(() => new Set([tab]))
  useEffect(() => { setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))) }, [tab])
  // a different symbol resets lazy tabs so financials / ownership refetch for it
  useEffect(() => { setVisited(new Set([tab])) }, [sym]) // eslint-disable-line react-hooks/exhaustive-deps

  const data = research.data && research.data.symbol?.toUpperCase() === sym ? research.data : null
  const price = live.price ?? data?.price ?? null

  return (
    <div className="rp h-full overflow-y-auto overflow-x-hidden text-ink" data-symbol={sym}>
      <header className="sticky top-0 z-10 bg-panel border-b border-line">
        <div className="flex items-baseline justify-between gap-x-4 gap-y-1 flex-wrap px-[var(--rp-pad)] pt-3">
          <div className="min-w-0 flex items-baseline gap-2.5">
            <h2 className="text-[15px] font-semibold text-ink m-0">Research</h2>
            <span className="text-[13px] text-ink-2 truncate">{data?.name ?? sym}</span>
          </div>
          <Freshness meta={data} onRetry={research.reload} />
        </div>
        <div className="overflow-x-auto no-scrollbar px-[calc(var(--rp-pad)-12px)]">
          <div className="h-9 min-w-max"><Tabs items={TABS} value={tab} onChange={setStored} /></div>
        </div>
      </header>

      <div className="rp-pad" key={sym}>
        {research.loading && !data && <SkeletonRows rows={8} />}
        {!data && !research.loading && <Unavailable what="Research" meta={null} detail={research.error} onRetry={research.reload} />}
        {data && (
          <>
            <Pane id="estimates" tab={tab} visited={visited}><EstimatesTab data={data} price={price} onRetry={research.reload} /></Pane>
            <Pane id="targets" tab={tab} visited={visited}><TargetsTab data={data} price={price} onRetry={research.reload} /></Pane>
            <Pane id="calendar" tab={tab} visited={visited}><CalendarTab data={data} symbol={sym} active onRetry={research.reload} /></Pane>
            <Pane id="grades" tab={tab} visited={visited}><GradesTab data={data} onRetry={research.reload} /></Pane>
          </>
        )}
        {/* financials needs no research payload: it loads on its own the first time the tab opens */}
        <Pane id="financials" tab={tab} visited={visited}><FinancialsTab symbol={sym} active /></Pane>
      </div>
    </div>
  )
}

/** Mounts a tab the first time it is opened, then keeps it mounted (hidden) so switching back is instant and keeps its state. */
function Pane({ id, tab, visited, children }: { id: TabId; tab: TabId; visited: Set<TabId>; children: React.ReactNode }) {
  if (!visited.has(id) && tab !== id) return null
  return <div role="tabpanel" hidden={tab !== id} aria-label={TABS.find((t) => t.id === id)?.label}>{children}</div>
}
