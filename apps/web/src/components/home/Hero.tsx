import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { P, type CandlesResponse, type QuoteV4 } from '../../lib/apiV4'
import { dirClass, fmtPct, fmtPrice, fmtSigned, symLabel } from '../../lib/format'
import { useApi, useLocalStorage } from '../../lib/hooks'
import { subscribeTicks } from '../../lib/ws'
import { Freshness } from '../Freshness'
import { HeroChart, type HeroHover } from '../HeroChart'
import { chartPath } from '../TickerLink'
import { Segmented, Skeleton } from '../ui'
import { HERO_RANGES, baselineFor, changeVs, hoverLabel, rangeCfg, rangeExtremes, type HeroRange } from './heroLogic'

const SESSION_LINE: Record<string, string> = { pre: 'Pre-market', regular: 'Market open', after: 'After hours', closed: 'Market closed' }

/** The Home hero: instrument, 44px price, change, freshness and an edge-to-edge area chart, bare on the canvas. */
export function Hero({ symbol, label, seed }: { symbol: string; label: string | null; seed: QuoteV4 | null }) {
  const [range, setRange] = useLocalStorage<HeroRange>('ov.home.range', '1D')
  const cfg = rangeCfg(range)
  const [hover, setHover] = useState<HeroHover | null>(null)
  const [live, setLive] = useState<number | null>(null)

  const quoteApi = useApi<{ quotes: QuoteV4[] }>(`/api/quotes?symbols=${encodeURIComponent(symbol)}`, 15000)
  const candleApi = useApi<CandlesResponse>(P.candles(symbol, cfg.interval, cfg.range, cfg.prepost), cfg.id === '1D' ? 60000 : 300000)
  const fetched = quoteApi.data?.quotes?.find((q) => q.symbol.toUpperCase() === symbol.toUpperCase()) ?? null
  const quote = fetched ?? seed

  useEffect(() => { setLive(null); setHover(null) }, [symbol])
  useEffect(() => subscribeTicks([symbol], (t) => setLive(t.price)), [symbol])

  const cd = candleApi.data && candleApi.data.symbol?.toUpperCase() === symbol.toUpperCase() && candleApi.data.interval === cfg.interval ? candleApi.data : null
  const candles = cd?.candles ?? []
  const price = live ?? quote?.price ?? (candles.length ? candles[candles.length - 1].c : null)
  const base = baselineFor(range, candles, quote?.prevClose)
  const shown = hover ? hover.price : price
  const change = changeVs(shown, base)
  const ext = useMemo(() => rangeExtremes(candles), [candles])
  const name = label ?? quote?.name ?? symLabel(symbol)
  const sessionText = quote?.session ? SESSION_LINE[quote.session] : null
  const chartLoading = !cd && !candleApi.error
  const chartFailed = !cd && !!candleApi.error

  return (
    <section aria-label={`${name} chart`}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div key={symbol} className="hero-fade min-w-0">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="text-t20 font-semibold truncate">{name}</h2>
            <span className="num text-t12 text-ink-3 shrink-0">{symLabel(symbol)}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="num font-semibold tracking-[-0.02em] leading-none" style={{ fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', fontSize: 'var(--fig-hero)', fontVariantNumeric: 'tabular-nums' }}>
              {shown != null ? fmtPrice(shown) : <Skeleton className="inline-block w-44 h-10 align-middle" />}
            </span>
            {change && <span className={`num text-t15 ${dirClass(change.abs)}`}>{fmtSigned(change.abs)} <span className="ml-1">{fmtPct(change.pct)}</span></span>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-t12 text-ink-3 min-h-[16px]">
            {hover ? <span className="num">{hoverLabel(hover.time, cfg.intraday)}</span> : <span>{cfg.since}</span>}
            {!hover && sessionText && <span>{sessionText}</span>}
            {!hover && <Freshness meta={cd ?? (quote ? { asOf: quote.asOf, source: quote.source, stale: false } : null)} onRetry={() => { candleApi.reload(); quoteApi.reload() }} />}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-w-full">
          <Segmented items={HERO_RANGES.map((r) => r.id)} value={range} onChange={setRange} />
          <Link to={chartPath(symbol)} className="text-t13 text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong whitespace-nowrap">Open full chart</Link>
        </div>
      </div>

      <div className="relative -mx-gutter mt-5 h-[260px] md:h-[340px]">
        {candles.length > 0 && <HeroChart candles={candles} intraday={cfg.intraday} baseline={range === '1D' ? quote?.prevClose ?? null : null} onHover={setHover} />}
        {chartLoading && <div className="absolute inset-x-gutter inset-y-0"><Skeleton className="w-full h-full opacity-60" /></div>}
        {chartFailed && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-t13 text-ink-3">
            <span>The chart could not be loaded.</span>
            <button type="button" onClick={candleApi.reload} className="text-ink-2 hover:text-ink underline underline-offset-2">Retry</button>
          </div>
        )}
        {cd && candles.length === 0 && <div className="absolute inset-0 flex items-center justify-center text-t13 text-ink-3">No data for this range.</div>}
      </div>
      {ext && (
        <div className="mt-2 flex gap-6 text-t12 text-ink-3 num">
          <span>Low {fmtPrice(ext.low)}</span><span>High {fmtPrice(ext.high)}</span>
        </div>
      )}
    </section>
  )
}
