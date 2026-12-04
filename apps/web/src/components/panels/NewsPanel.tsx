import { useEffect, useState } from 'react'
import type { NewsItem } from '../../lib/api'
import { useApi, useTicker } from '../../lib/hooks'
import { timeAgo } from '../../lib/format'
import { Badge, Skeleton } from '../ui'
import { IconExternal } from '../icons'
import { Empty, PanelHeader, Tabs, usePanelSymbol } from './shared'

export function NewsPanel() {
  const { routeSymbol } = usePanelSymbol()
  const [tab, setTab] = useState<'ticker' | 'market'>(routeSymbol ? 'ticker' : 'market')
  useEffect(() => { setTab(routeSymbol ? 'ticker' : 'market') }, [routeSymbol])
  const scope = tab === 'ticker' && routeSymbol ? `/api/news?scope=market&symbol=${encodeURIComponent(routeSymbol)}` : '/api/news?scope=market'
  const n = useApi<{ items: NewsItem[]; stale?: boolean }>(scope, 300000)
  useTicker(30000)
  const items = n.data?.items ?? []
  return (
    <div className="flex flex-col h-full min-h-0">
      <PanelHeader title="News" sub={tab === 'ticker' ? routeSymbol ?? undefined : 'Market'}
        right={routeSymbol ? <Tabs items={[{ id: 'ticker', label: routeSymbol.length > 6 ? 'Ticker' : routeSymbol }, { id: 'market', label: 'Market' }]} value={tab} onChange={setTab} /> : undefined} />
      <div className="flex-1 min-h-0 overflow-y-auto scroll-fade px-2 py-2 flex flex-col gap-1">
        {n.loading && !n.data && Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[62px] !rounded-[14px]" />)}
        {n.error && !n.data && <Empty>News unavailable right now.<br /><button className="btn mt-2" onClick={n.reload}>Retry</button></Empty>}
        {!n.loading && items.length === 0 && !n.error && <Empty>No headlines for {tab === 'ticker' ? routeSymbol : 'the market'} yet.</Empty>}
        {items.map((it) => (
          <a key={it.id} href={it.url} target="_blank" rel="noopener noreferrer" className="group block rounded-[14px] px-2.5 py-2 row-hover">
            <div className="flex items-center gap-1.5 mb-1">
              <Badge tone="accent">{it.source}</Badge>
              <span className="text-[10.5px] text-white/40">{timeAgo(it.publishedAt)}</span>
              {it.symbols.slice(0, 2).map((s) => <span key={s} className="num text-[10px] text-white/40">{s}</span>)}
              <span className="flex-1" /><IconExternal className="opacity-0 group-hover:opacity-60 transition-opacity" />
            </div>
            <div className="text-[12.5px] leading-snug text-white/85 line-clamp-3">{it.title}</div>
          </a>
        ))}
      </div>
    </div>
  )
}
