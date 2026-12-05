import { useState } from 'react'
import type { NewsItem } from '../../lib/api'
import { symLabel, timeAgo } from '../../lib/format'
import { useApi, useTicker } from '../../lib/hooks'
import { TickerLink } from '../TickerLink'
import { Segmented, Skeleton } from '../ui'

type Scope = 'market' | 'watchlist'

/** Editorial news list: headline, source and relative time, ticker links. Headlines open the article in a new tab. */
export function News() {
  const [scope, setScope] = useState<Scope>('market')
  const n = useApi<{ items: NewsItem[] }>(`/api/news?scope=${scope}`, 300000)
  useTicker(60000)
  const items = (n.data?.items ?? []).slice(0, 12)
  return (
    <section aria-label="News" className="min-w-0">
      <div className="flex items-center justify-between gap-4 mb-3">
        <h2 className="text-t15 font-semibold">News</h2>
        <Segmented items={[{ id: 'market', label: 'Top market' }, { id: 'watchlist', label: 'Watchlist' }] as const} value={scope} onChange={setScope} />
      </div>
      {n.loading && !n.data ? (
        <div className="border-t border-line">{Array.from({ length: 6 }, (_, i) => <div key={i} className="py-4 border-b border-line"><Skeleton className="w-full h-4" /><Skeleton className="w-2/3 h-4 mt-2" /><Skeleton className="w-24 h-3 mt-3" /></div>)}</div>
      ) : n.error && !n.data ? (
        <p className="py-6 text-t13 text-ink-3 border-t border-line">News could not be loaded. <button type="button" onClick={n.reload} className="ml-1 text-ink-2 hover:text-ink underline underline-offset-2">Retry</button></p>
      ) : items.length === 0 ? (
        <p className="py-6 text-t13 text-ink-3 border-t border-line">{scope === 'watchlist' ? 'No headlines for your watchlist yet. Add symbols in the sidebar.' : 'No headlines right now.'}</p>
      ) : (
        <ul className="border-t border-line">
          {items.map((it) => (
            <li key={it.id} className="py-3.5 border-b border-line min-w-0">
              <a href={it.url} target="_blank" rel="noopener noreferrer" className="block text-t15 leading-snug font-medium text-ink hover:text-accent transition-colors line-clamp-3">{it.title}</a>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-t12 text-ink-3">
                <span className="truncate max-w-[14rem]">{it.source}</span>
                <span className="num">{timeAgo(it.publishedAt)}</span>
                {it.symbols.slice(0, 3).map((s) => <TickerLink key={s} symbol={s} className="num font-medium text-ink-2 hover:text-ink">{symLabel(s)}</TickerLink>)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
