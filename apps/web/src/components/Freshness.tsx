import type { Meta, Source } from '../lib/apiV4'

/** v4 quiet freshness line: "Finnhub 14:02:31" (+ "delayed" when stale); on error shows what failed + Retry. */
const SOURCE_LABEL: Record<Source, string> = {
  finnhub: 'Finnhub', yahoo: 'Yahoo', stooq: 'Stooq', fred: 'FRED', polymarket: 'Polymarket', binance: 'Binance', sec: 'SEC', mixed: 'Multiple sources',
}
export const sourceLabel = (s: Source | string | undefined): string => (s && (SOURCE_LABEL as Record<string, string>)[s]) || (s ?? '')

export function asOfTime(iso: string | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function Freshness({ meta, onRetry, className = '' }: { meta: Partial<Meta> | null | undefined; onRetry?: () => void; className?: string }) {
  if (!meta) return null
  if (meta.error && meta.stale !== false) {
    return (
      <span className={`inline-flex items-center gap-2 text-2xs text-ink-3 ${className}`} role="status">
        <span>{meta.error}</span>
        {onRetry && <button type="button" onClick={onRetry} className="text-ink-2 hover:text-ink underline underline-offset-2">Retry</button>}
      </span>
    )
  }
  const t = asOfTime(meta.asOf)
  return (
    <span className={`inline-flex items-center gap-1.5 text-2xs text-ink-3 num ${className}`} title={meta.asOf ? `Data as of ${meta.asOf}` : undefined}>
      <span>{sourceLabel(meta.source)}</span>
      {t && <span>{t}</span>}
      {meta.stale && <span className="text-amber">delayed</span>}
    </span>
  )
}
