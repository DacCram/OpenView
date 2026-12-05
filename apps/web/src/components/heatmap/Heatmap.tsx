import { useEffect, useMemo, useRef, useState } from 'react'
import { P, type HeatPeriod, type HeatmapResponse, type IndexTag } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { fmtCompact, fmtPct, symLabel } from '../../lib/format'
import { HEAT_SCALE, heatFill, layoutSectors, type Placed } from '../../lib/treemap'
import { Freshness } from '../Freshness'
import { TickerLink } from '../TickerLink'
import { TickerLogo } from '../TickerLogo'
import { Empty, SectionError, Skel } from '../macro/Panel'

type Tile = HeatmapResponse['tiles'][number]
const HEADER = 15
export const PERIOD_LABEL: Record<HeatPeriod, string> = { '1d': 'today', '1w': 'over 1 week', '1m': 'over 1 month', ytd: 'year to date' }

/**
 * Squarified treemap from GET /api/heatmap: tile area = market cap, grouped by sector, fill = % change over the chosen period
 * on a diverging gain/loss ramp (scaled per period so a month does not saturate). Tiles are links to /c/:symbol.
 */
export function Heatmap({ index, period }: { index: IndexTag | 'tracked'; period: HeatPeriod }) {
  const r = useApi<HeatmapResponse>(P.heatmap(index, period), 300000)
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [tip, setTip] = useState<{ t: Tile; x: number; y: number } | null>(null)
  const scale = HEAT_SCALE[period]

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) }))
    ro.observe(el)
    setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) })
    return () => ro.disconnect()
  }, [])

  const tiles = useMemo(() => (r.data?.tiles ?? []).filter((t) => t.marketCap != null && t.marketCap > 0), [r.data])
  const sectors = useMemo(
    () => (size.w > 40 && size.h > 40 ? layoutSectors(tiles.map((t) => ({ id: t.symbol, sector: t.sector, value: t.marketCap, data: t })), { x: 0, y: 0, w: size.w, h: size.h }, { header: HEADER, gap: 3 }) : []),
    [tiles, size],
  )
  const show = (t: Tile, el: HTMLElement) => {
    const b = box.current?.getBoundingClientRect(), e = el.getBoundingClientRect()
    if (b) setTip({ t, x: e.left - b.left + e.width / 2, y: e.top - b.top })
  }
  const legend = [-3.5, -2, -1, -0.5, 0, 0.5, 1, 2, 3.5].map((v) => v * scale)
  const failed = !r.data && !!r.error
  const isEmpty = !!r.data && tiles.length === 0

  return (
    <div className="min-w-0">
      <div ref={box} className="relative w-full overflow-hidden rounded-dense" style={{ height: 'clamp(360px, 64vh, 760px)' }} onMouseLeave={() => setTip(null)}>
        {r.loading && !r.data ? <Skel className="absolute inset-0" />
          : failed ? <div className="absolute inset-0 flex items-center"><SectionError msg="Heatmap could not load." onRetry={r.reload} /></div>
          : isEmpty ? <div className="absolute inset-0 flex items-center"><Empty>No market-cap data for this index yet. {r.data?.coverage.note}</Empty></div>
          : sectors.map((s) => (
            <div key={s.name}>
              {s.inner.y - s.rect.y > HEADER - 1 && <div className="hm-sector" style={{ left: s.rect.x + 1, top: s.rect.y, width: Math.max(0, s.rect.w - 2), height: 14 }}>{s.name}</div>}
              {s.tiles.map((p) => <HeatTile key={p.id} p={p as Placed<Tile>} scale={scale} show={show} hide={() => setTip(null)} />)}
            </div>
          ))}
        {tip && (
          <div className="mv-pop absolute pointer-events-none z-20 px-2.5 py-2 text-[12px] whitespace-nowrap"
            style={{ left: Math.min(Math.max(tip.x, 100), Math.max(100, size.w - 100)), top: Math.max(4, tip.y - 6), transform: 'translate(-50%, -100%)' }}>
            <div className="font-semibold text-ink">{tip.t.name} <span className="text-ink-3 font-normal num">{tip.t.symbol}</span></div>
            <div className="num mt-0.5 flex gap-3">
              <span className={(tip.t.changePct ?? 0) > 0 ? 'text-gain' : (tip.t.changePct ?? 0) < 0 ? 'text-loss' : 'text-ink-2'}>{fmtPct(tip.t.changePct)}</span>
              <span className="text-ink-2">Market cap {fmtCompact(tip.t.marketCap)}</span>
            </div>
            {tip.t.sector && <div className="text-ink-3 mt-0.5">{tip.t.sector}</div>}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-2.5 text-2xs text-ink-3">
        <span className="min-w-0">{r.data ? `${r.data.coverage.note} Tile area is market cap; colour is the change ${PERIOD_LABEL[period]}.` : ''}</span>
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1 num" aria-hidden>
            {legend[0]}%{legend.map((v) => <i key={v} style={{ width: 14, height: 8, background: heatFill(v, scale).background, display: 'inline-block', borderRadius: 1 }} />)}+{legend[8]}%
          </span>
          <Freshness meta={r.data ?? (r.error ? { error: r.error, stale: true } : null)} onRetry={r.reload} />
        </span>
      </div>
    </div>
  )
}

function HeatTile({ p, scale, show, hide }: { p: Placed<Tile>; scale: number; show: (t: Tile, el: HTMLElement) => void; hide: () => void }) {
  const t = p.data as Tile
  const f = heatFill(t.changePct, scale)
  const big = p.w >= 78 && p.h >= 66
  const mid = p.w >= 40 && p.h >= 28
  const fs = Math.max(10, Math.min(22, Math.sqrt(p.w * p.h) / 5.2))
  return (
    <div className={`hm-tile ${f.strong ? 'hm-strong' : ''}`}
      style={{ left: p.x + 1, top: p.y + 1, width: Math.max(0, p.w - 2), height: Math.max(0, p.h - 2), background: f.background }}
      onMouseEnter={(e) => show(t, e.currentTarget)} onFocus={(e) => show(t, e.currentTarget.parentElement ?? e.currentTarget)} onBlur={hide}>
      <TickerLink symbol={t.symbol} title={`${t.name}, ${fmtPct(t.changePct)}`} className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight px-0.5 !no-underline">
        {mid && (
          <>
            {big && <TickerLogo symbol={t.symbol} name={t.name} size={Math.min(28, Math.max(16, fs * 1.3))} className="mb-1" />}
            <span className="font-semibold" style={{ fontSize: fs }}>{symLabel(t.symbol)}</span>
            <span className="num opacity-90" style={{ fontSize: Math.max(9.5, fs * 0.72) }}>{fmtPct(t.changePct)}</span>
          </>
        )}
      </TickerLink>
    </div>
  )
}
