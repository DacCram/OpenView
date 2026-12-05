import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { P, type CandlesResponse, type QuoteV4 } from '../lib/apiV4'
import { useApi } from '../lib/hooks'
import { dirClass, fmtCompact, fmtPct, fmtPrice, fmtSigned } from '../lib/format'
import { areaPath, linePath, scaleLinear, seriesPoints } from '../lib/svg'
import { chartPath, type PeekDetail } from './TickerLink'
import { TickerLogo } from './TickerLogo'
import { Segmented } from './ui'
import { Freshness } from './Freshness'

type Range = '1D' | '5D'
const RANGE: Record<Range, { interval: string; range: string; prepost: boolean }> = { '1D': { interval: '5m', range: '1d', prepost: false }, '5D': { interval: '15m', range: '5d', prepost: false } }
const W = 296, H = 88

function MiniChart({ candles, base }: { candles: { t: number; c: number }[]; base: number | null }) {
  const [hover, setHover] = useState<number | null>(null)
  const geo = useMemo(() => {
    const vals = candles.map((c) => c.c)
    if (vals.length < 2) return null
    const lo = Math.min(...vals, base ?? Infinity), hi = Math.max(...vals, base ?? -Infinity)
    const y = scaleLinear(hi, lo, 4, H - 4)
    const pts = seriesPoints(vals, 0, W, y)
    return { pts, y, up: vals[vals.length - 1] >= (base ?? vals[0]) }
  }, [candles, base])
  if (!geo) return <div className="h-[88px] flex items-center text-t12 text-ink-3">No chart data for this range.</div>
  const col = geo.up ? 'rgb(var(--gain))' : 'rgb(var(--loss))'
  const hp = hover != null ? geo.pts[hover] : null
  const hc = hover != null ? candles[hover] : null
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" className="block touch-none" role="img" aria-label="Price chart"
        onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(candles.length - 1, Math.round(((e.clientX - r.left) / r.width) * (candles.length - 1))))) }}
        onPointerLeave={() => setHover(null)}>
        {base != null && <line x1="0" x2={W} y1={geo.y(base)} y2={geo.y(base)} stroke="rgb(var(--ink-3))" strokeWidth="1" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" opacity=".6" />}
        <path d={areaPath(geo.pts, H)} fill={col} opacity=".1" />
        <path d={linePath(geo.pts)} fill="none" stroke={col} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {hp && <line x1={hp.x} x2={hp.x} y1="0" y2={H} stroke="rgb(var(--ink-3))" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {hc && <div className="absolute top-0 left-0 num text-t11 text-ink-2 bg-pop/90 rounded px-1.5">{fmtPrice(hc.c)} <span className="text-ink-3">{new Date(hc.t * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div>}
    </div>
  )
}

function Stat({ k, v }: { k: string; v: string }) {
  return <div className="flex items-baseline justify-between gap-2 py-1"><dt className="text-t12 text-ink-3">{k}</dt><dd className="num text-t12 text-ink">{v}</dd></div>
}

/** Quick-look popover for any ticker. Opened by `ov:peek` (TickerLink `peek`). Esc or an outside click closes it. */
export function Peek() {
  const [d, setD] = useState<PeekDetail | null>(null)
  const [range, setRange] = useState<Range>('1D')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const f = (e: Event) => { setD((e as CustomEvent<PeekDetail>).detail); setRange('1D') }
    window.addEventListener('ov:peek', f)
    return () => window.removeEventListener('ov:peek', f)
  }, [])
  useEffect(() => {
    if (!d) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setD(null) } }
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setD(null) }
    window.addEventListener('keydown', key, true)
    const id = setTimeout(() => window.addEventListener('mousedown', down), 0) // don't catch the click that opened us
    return () => { window.removeEventListener('keydown', key, true); clearTimeout(id); window.removeEventListener('mousedown', down) }
  }, [d])
  useEffect(() => { if (d) box.current?.focus() }, [d])

  const sym = d?.symbol ?? null
  const quote = useApi<{ quotes: QuoteV4[] }>(sym ? `/api/quotes?symbols=${encodeURIComponent(sym)}` : null, 15000)
  const cfg = RANGE[range]
  const candles = useApi<CandlesResponse>(sym ? P.candles(sym, cfg.interval, cfg.range, cfg.prepost) : null, 60000)
  if (!d || !sym) return null

  const q = quote.data?.quotes?.find((x) => x.symbol.toUpperCase() === sym) ?? quote.data?.quotes?.[0] ?? null
  const cs = (candles.data?.symbol?.toUpperCase() === sym ? candles.data.candles : []) ?? []
  const base = range === '1D' ? q?.prevClose ?? null : cs[0]?.c ?? null
  const mobile = typeof window !== 'undefined' && window.innerWidth < 640
  const left = mobile ? 8 : Math.max(8, Math.min(d.x - 340, window.innerWidth - 348))
  const top = mobile ? undefined : Math.max(8, Math.min(d.y + 8, window.innerHeight - 470))
  const pct = q ? (range === '1D' ? q.changePct : base ? ((q.price - base) / base) * 100 : null) : null
  const abs = q ? (range === '1D' ? q.change : base ? q.price - base : null) : null
  const metaBits = q ? { asOf: q.asOf, source: q.source, stale: false } : null

  return createPortal(
    <div ref={box} tabIndex={-1} role="dialog" aria-label={`${sym} quick look`}
      className="popover pop-in fixed z-[70] outline-none p-4"
      style={mobile ? { left: 8, right: 8, bottom: 'calc(58px + env(safe-area-inset-bottom))' } : { left, top, width: 340 }}>
      <div className="flex items-center gap-3">
        <TickerLogo symbol={sym} name={q?.name} size={32} />
        <div className="min-w-0 flex-1">
          <div className="text-t15 font-semibold leading-tight truncate">{sym.replace(/^\^/, '')}</div>
          <div className="text-t12 text-ink-3 truncate">{q?.name ?? ' '}</div>
        </div>
        <button type="button" onClick={() => setD(null)} aria-label="Close quick look" className="lift w-7 h-7 rounded-ctl text-ink-3 hover:text-ink inline-flex items-center justify-center">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div className="flex items-baseline gap-3 mt-3">
        <span className="num text-t28 font-semibold tracking-tight">{q ? fmtPrice(q.price) : '—'}</span>
        <span className={`num text-t13 ${dirClass(pct)}`}>{abs != null ? fmtSigned(abs) : ''} {fmtPct(pct)}</span>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <Segmented items={['1D', '5D'] as const} value={range} onChange={setRange} />
      </div>
      <div className="mt-2"><MiniChart candles={cs} base={base} /></div>
      <dl className="mt-2 grid grid-cols-2 gap-x-6 border-t border-line pt-2">
        <Stat k="Open" v={q ? fmtPrice(q.open) : '—'} /><Stat k="Prev close" v={q ? fmtPrice(q.prevClose) : '—'} />
        <Stat k="High" v={q ? fmtPrice(q.high) : '—'} /><Stat k="Low" v={q ? fmtPrice(q.low) : '—'} />
        <Stat k="Volume" v={q ? fmtCompact(q.volume) : '—'} /><Stat k="Market cap" v={q ? fmtCompact(q.marketCap) : '—'} />
        <Stat k="52w high" v={q ? fmtPrice(q.high52w) : '—'} /><Stat k="52w low" v={q ? fmtPrice(q.low52w) : '—'} />
      </dl>
      <div className="mt-3 flex items-center justify-between">
        <Freshness meta={quote.error && !q ? { error: 'Quote unavailable', stale: true } : metaBits} onRetry={quote.reload} />
        <Link to={chartPath(sym)} onClick={() => setD(null)} className="btn btn-accent">Open chart</Link>
      </div>
    </div>, document.body)
}
