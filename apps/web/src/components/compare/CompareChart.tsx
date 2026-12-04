import { useMemo, useRef, useState, type PointerEvent as RPE } from 'react'
import type { CompareSeries } from '../../lib/apiV2'
import { niceTicks, scaleLinear } from '../../lib/dossierLogic'
import { useChartPalette } from '../../lib/theme'
import { fmtPctSigned } from '../../lib/dossierLogic'
import { useWidth } from '../dossier/parts'
import { normalise, valueAtTime } from './compLogic'

const H = 240, PL = 6, PR = 44, PT = 12, PB = 22

/** Normalised % performance lines (hand-built SVG) with a scrub guide + tooltip listing every series. */
export function CompareChart({ series, colors }: { series: CompareSeries[]; colors?: string[] }) {
  const pal = useChartPalette()
  const cols = colors ?? pal.series
  const [wrap, w] = useWidth<HTMLDivElement>(640)
  const [hover, setHover] = useState<number | null>(null) // timestamp
  const box = useRef<HTMLDivElement>(null)
  const norm = useMemo(() => series.map((s) => ({ symbol: s.symbol, pts: normalise(s.points) })).filter((s) => s.pts.length > 1), [series])
  const dom = useMemo(() => {
    let t0 = Infinity, t1 = -Infinity, mn = 0, mx = 0
    for (const s of norm) {
      t0 = Math.min(t0, s.pts[0].t); t1 = Math.max(t1, s.pts[s.pts.length - 1].t)
      for (const p of s.pts) { if (p.pct < mn) mn = p.pct; if (p.pct > mx) mx = p.pct }
    }
    return { t0, t1, ticks: niceTicks(mn, mx, 5) }
  }, [norm])
  if (!norm.length) return <div className="h-[240px] flex items-center justify-center text-[12.5px] text-ink-3">No price history to chart.</div>

  const sx = scaleLinear(dom.t0, dom.t1, PL, w - PR)
  const sy = scaleLinear(dom.ticks[0], dom.ticks[dom.ticks.length - 1], H - PB, PT)
  const path = (pts: { t: number; pct: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.t).toFixed(1)} ${sy(p.pct).toFixed(1)}`).join('')
  const monthLabels: { t: number; label: string }[] = []
  {
    const d = new Date(dom.t0 * 1000)
    const cur = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    const spanMonths = (dom.t1 - dom.t0) / (30 * 86400)
    const every = spanMonths > 18 ? 4 : spanMonths > 8 ? 2 : 1
    let i = 0
    while (cur.getTime() / 1000 < dom.t1 && monthLabels.length < 24) {
      if (i % every === 0) monthLabels.push({ t: cur.getTime() / 1000, label: cur.toLocaleDateString('en-US', { month: 'short', ...(cur.getUTCMonth() === 0 ? { year: '2-digit' } : {}), timeZone: 'UTC' }) })
      cur.setUTCMonth(cur.getUTCMonth() + 1); i++
    }
  }
  const onMove = (e: RPE<HTMLDivElement>) => {
    const r = box.current?.getBoundingClientRect(); if (!r) return
    const x = Math.max(PL, Math.min(w - PR, e.clientX - r.left))
    setHover(dom.t0 + ((x - PL) / (w - PR - PL)) * (dom.t1 - dom.t0))
  }
  const hx = hover != null ? sx(hover) : null
  const flip = hx != null && hx > w * 0.6
  return (
    <div ref={wrap}>
      <div ref={box} className="relative select-none" style={{ height: H, touchAction: 'pan-y' }} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => { if (e.pointerType !== 'touch') setHover(null) }}>
        <svg width={w} height={H} className="block overflow-visible" role="img" aria-label="Normalised percent performance">
          {dom.ticks.map((t) => (
            <g key={t}>
              <line x1={PL} x2={w - PR} y1={sy(t)} y2={sy(t)} style={{ stroke: t === 0 ? 'var(--line-strong)' : 'var(--line)' }} strokeDasharray={t === 0 ? '3 3' : undefined} />
              <text x={w - PR + 6} y={sy(t)} dy=".32em" fontSize="10" className="num" style={{ fill: pal.textMuted }}>{t > 0 ? '+' : ''}{t}%</text>
            </g>
          ))}
          {monthLabels.map((m) => <text key={m.t} x={sx(m.t)} y={H - 6} textAnchor="middle" fontSize="10" style={{ fill: pal.textMuted }}>{m.label}</text>)}
          {norm.map((s, i) => <path key={s.symbol} d={path(s.pts)} fill="none" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: cols[i % cols.length] }} />)}
          {hx != null && <line x1={hx} x2={hx} y1={PT - 4} y2={H - PB} style={{ stroke: pal.crosshair }} />}
          {hx != null && norm.map((s, i) => { const v = valueAtTime(s.pts, hover!); return v == null ? null : <circle key={s.symbol} cx={hx} cy={sy(v)} r="3.2" style={{ fill: cols[i % cols.length], stroke: pal.bg }} strokeWidth="1.5" /> })}
        </svg>
        {hx != null && (
          <div className="pointer-events-none absolute top-1 z-10 rounded-md border border-line-strong bg-pop px-2.5 py-1.5 shadow-pop text-[11.5px]" style={{ [flip ? 'right' : 'left']: flip ? w - hx + 10 : hx + 10, minWidth: 120 }} role="tooltip">
            <div className="text-ink-2 mb-1">{new Date(hover! * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</div>
            {norm.map((s, i) => {
              const v = valueAtTime(s.pts, hover!)
              return (
                <div key={s.symbol} className="flex items-center gap-2 leading-[1.55]">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cols[i % cols.length] }} />
                  <span className="text-ink-2">{s.symbol}</span>
                  <span className={`num ml-auto ${v == null ? 'text-ink-3' : v >= 0 ? 'text-gain' : 'text-loss'}`}>{v == null ? '—' : fmtPctSigned(v)}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
