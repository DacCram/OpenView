import { useEffect, useState } from 'react'
import type { NewsItem } from '../../lib/api'
import { useApi, useTicker } from '../../lib/hooks'
import { useDossier } from '../../lib/dossierData'
import { timeAgo } from '../../lib/format'
import { Skeleton, Tabs } from '../ui'
import { Empty, usePanelSymbol } from './shared'

interface Item { id: string; title: string; url: string; source: string; publishedAt: number; symbols?: string[] }

function List({ items }: { items: Item[] }) {
  return (
    <ul>
      {items.map((it) => (
        <li key={it.id} className="border-b border-line">
          <a href={it.url} target="_blank" rel="noopener noreferrer" className="block px-4 py-3 transition-colors hover:bg-hover/[.05] group">
            <div className="flex items-center gap-1.5 text-[11px] text-ink-3 mb-1">
              <span className="truncate">{it.source}</span><span>·</span><span className="num shrink-0">{timeAgo(it.publishedAt)}</span>
              {it.symbols?.slice(0, 2).map((s) => <span key={s} className="num ml-1 text-ink-2">{s}</span>)}
            </div>
            <div className="text-[13px] leading-snug text-ink line-clamp-3">{it.title}</div>
          </a>
        </li>
      ))}
    </ul>
  )
}

export function NewsPanel() {
  const { routeSymbol, symbol } = usePanelSymbol()
  const [tab, setTab] = useState<'ticker' | 'market'>(routeSymbol ? 'ticker' : 'market')
  useEffect(() => { setTab(routeSymbol ? 'ticker' : 'market') }, [routeSymbol])
  const market = useApi<{ items: NewsItem[]; stale?: boolean }>(tab === 'market' ? '/api/news?scope=market' : null, 300000)
  const dossier = useDossier(tab === 'ticker' ? symbol : null)
  useTicker(30000)

  const label = symbol.replace('-USD', '')
  const ticker = tab === 'ticker'
  const items: Item[] = ticker ? (dossier.data?.symbol.toUpperCase() === symbol ? dossier.data.news : []) : market.data?.items ?? []
  const loading = ticker ? dossier.loading && !dossier.data : market.loading && !market.data
  const err = ticker ? (!dossier.data && dossier.error) : (!market.data && market.error)
  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="h-10 shrink-0 border-b border-line flex items-stretch pl-2">
        <Tabs items={[{ id: 'ticker' as const, label: label.length > 8 ? 'Ticker' : label }, { id: 'market' as const, label: 'Market' }]} value={tab} onChange={setTab} />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {loading && <div className="px-4 py-3 space-y-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[58px]" />)}</div>}
        {err && <Empty>News unavailable right now.<br /><button className="mt-2 text-ink-2 underline underline-offset-2 hover:text-ink" onClick={ticker ? dossier.reload : market.reload}>Retry</button></Empty>}
        {!loading && !err && items.length === 0 && <Empty>No headlines for {ticker ? label : 'the market'} yet.</Empty>}
        <List items={items} />
      </div>
    </div>
  )
}
