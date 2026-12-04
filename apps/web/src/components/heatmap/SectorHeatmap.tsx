import { useEffect, useMemo, useRef, useState } from 'react'
import type { ScreenerRow } from '../../lib/api'
import { useApi } from '../../lib/hooks'
import { fmtCompact, fmtPct, fmtPrice, symLabel } from '../../lib/format'
import { heatFill, layoutSectors, type Placed } from '../../lib/treemap'
import { TickerLogo } from '../TickerLogo'
import { Empty, SectionError, Skel } from '../macro/Panel'

const MAX_TILES = 140
const HEADER = 15

/** Squarified sector treemap of the tracked universe (GET /api/screener): tile area = market cap, fill = daily % change. */
export function SectorHeatmap({ onSelect, height = 380 }: { onSelect?: (symbol: string) => void; height?: number }) {
  const r = useApi<{ rows: ScreenerRow[]; updatedAt?: number }>('/api/screener', 300000)
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: height })
  const [tip, setTip] = useState<{ row: ScreenerRow; x: number; y: number } | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) }))
    ro.observe(el)
    setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) })
    return () => ro.disconnect()
  }, [])

  const rows = useMemo(() => (r.data?.rows ?? []).filter((x) => x.marketCap != null && x.marketCap > 0).sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0)).slice(0, MAX_TILES), [r.data])
  const sectors = useMemo(() => (size.w > 40 && size.h > 40 ? layoutSectors(rows.map((x) => ({ id: x.symbol, sector: x.sector, value: x.marketCap, data: x })), { x: 0, y: 0, w: size.w, h: size.h }, { header: HEADER, gap: 3 }) : []), [rows, size])

  const showTip = (row: ScreenerRow, el: HTMLElement) => {
    const b = box.current?.getBoundingClientRect(), t = el.getBoundingClientRect()
    if (b) setTip({ row, x: t.left - b.left + t.width / 2, y: t.top - b.top })
  }

  return (
    <div className="min-w-0">
      <div ref={box} className="relative w-full overflow-hidden" style={{ height }} onMouseLeave={() => setTip(null)}>
        {r.loading && !r.data ? <Skel className="absolute inset-0" />
          : !r.data ? <div className="absolute inset-0 flex items-center"><SectionError msg="Heatmap data unavailable" onRetry={r.reload} /></div>
          : rows.length === 0 ? <div className="absolute inset-0 flex items-center"><Empty>The screener universe has no market-cap data yet. Refresh the screener to build it.</Empty></div>
          : sectors.map((s) => (
            <div key={s.name}>
              {s.inner.y - s.rect.y > HEADER - 1 && <div className="hm-sector" style={{ left: s.rect.x + 1, top: s.rect.y, width: Math.max(0, s.rect.w - 2), height: 14 }}>{s.name}</div>}
              {s.tiles.map((t) => <Tile key={t.id} t={t as Placed<ScreenerRow>} onSelect={onSelect} showTip={showTip} hideTip={() => setTip(null)} />)}
            </div>
          ))}
        {tip && (
          <div className="mv-pop absolute pointer-events-none z-20 px-2.5 py-2 text-[11.5px] whitespace-nowrap" style={{ left: Math.min(Math.max(tip.x, 90), Math.max(90, size.w - 90)), top: Math.max(4, tip.y - 6), transform: 'translate(-50%, -100%)' }}>
            <div className="font-semibold text-ink">{tip.row.name} <span className="text-ink-3 font-normal mv-num">{tip.row.symbol}</span></div>
            <div className="mv-num text-ink-2 mt-0.5">{fmtPrice(tip.row.price)} · <span className={tip.row.changePct > 0 ? 'text-gain' : tip.row.changePct < 0 ? 'text-loss' : ''}>{fmtPct(tip.row.changePct)}</span> · Mkt cap {fmtCompact(tip.row.marketCap)}</div>
            {tip.row.sector && <div className="text-ink-3 mt-0.5">{tip.row.sector}</div>}
          </div>
        )}
      </div>
      {r.data && rows.length > 0 && (
        <div className="flex items-center justify-between gap-3 pt-2 text-[10.5px] text-ink-3">
          <span>Tile area = market cap · colour = day change</span>
          <span className="flex items-center gap-1 mv-num" aria-hidden>
            −4%{[-5, -2.5, -1.2, -0.7, 0, 0.7, 1.2, 2.5, 5].map((v) => <i key={v} style={{ width: 14, height: 8, background: heatFill(v).background, display: 'inline-block', borderRadius: 1 }} />)}+4%
          </span>
        </div>
      )}
    </div>
  )
}

function Tile({ t, onSelect, showTip, hideTip }: { t: Placed<ScreenerRow>; onSelect?: (s: string) => void; showTip: (r: ScreenerRow, el: HTMLElement) => void; hideTip: () => void }) {
  const row = t.data as ScreenerRow
  const f = heatFill(row.changePct)
  const big = t.w >= 70 && t.h >= 64
  const mid = t.w >= 38 && t.h >= 26
  const fs = Math.max(10, Math.min(22, Math.sqrt(t.w * t.h) / 5.2))
  const label = `${row.name} (${row.symbol}), ${fmtPct(row.changePct)}, market cap ${fmtCompact(row.marketCap)}`
  return (
    <button type="button" aria-label={label} className={`hm-tile ${f.strong ? 'hm-strong' : ''}`}
      style={{ left: t.x + 1, top: t.y + 1, width: Math.max(0, t.w - 2), height: Math.max(0, t.h - 2), background: f.background }}
      onClick={() => onSelect?.(row.symbol)} onMouseEnter={(e) => showTip(row, e.currentTarget)} onFocus={(e) => showTip(row, e.currentTarget)} onBlur={hideTip}>
      {mid && (
        <span className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight px-0.5">
          {big && <TickerLogo symbol={row.symbol} name={row.name} size={Math.min(28, Math.max(16, fs * 1.3))} className="mb-1" />}
          <span className="font-semibold" style={{ fontSize: fs }}>{symLabel(row.symbol)}</span>
          <span className="mv-num opacity-90" style={{ fontSize: Math.max(9.5, fs * 0.72) }}>{fmtPct(row.changePct)}</span>
        </span>
      )}
    </button>
  )
}
