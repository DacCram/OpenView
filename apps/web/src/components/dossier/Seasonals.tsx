import { useMemo, useRef, useState, type PointerEvent as RPE } from 'react'
import { doyLabel, fmtPctSigned, linePath, MONTH_NAMES, MONTH_STARTS, niceTicks, scaleLinear, valueAtDoy, type SeasonSeries } from '../../lib/dossierLogic'
import { cv, useWidth } from './parts'

const H = 176, PL = 4, PR = 36, PT = 10, PB = 20

/** Hand-built SVG seasonality chart: cumulative YTD % by day-of-year for the current year and the two before. */
export function Seasonals({ series }: { series: SeasonSeries[] }) {
  const [wrap, w] = useWidth<HTMLDivElement>(328)
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // newest first -> identity colours (blue = current, green = last year, amber = two years ago)
  const sorted = useMemo(() => [...series].filter((s) => s.points.length).sort((a, b) => b.year - a.year).slice(0, 3), [series])
  const COLORS = [cv('blue'), cv('gain'), cv('amber')]
  const WIDTH = [2, 1.4, 1.4]

  const { sx, sy, ticks } = useMemo(() => {
    let mn = 0, mx = 0
    for (const s of sorted) for (const p of s.points) { if (p.pct < mn) mn = p.pct; if (p.pct > mx) mx = p.pct }
    const t = niceTicks(mn, mx, 4)
    return { sx: scaleLinear(1, 365, PL, w - PR), sy: scaleLinear(t[0], t[t.length - 1], H - PB, PT), ticks: t }
  }, [sorted, w])

  if (!sorted.length) return <div className="text-[12px] text-ink-3 py-6 text-center">Not enough price history for seasonals.</div>

  const onMove = (e: RPE<HTMLDivElement>) => {
    const r = box.current?.getBoundingClientRect()
    if (!r) return
    const x = e.clientX - r.left
    const doy = 1 + ((x - PL) / (w - PR - PL)) * 364
    setHover(Math.max(1, Math.min(365, Math.round(doy))))
  }
  const hx = hover != null ? sx(hover) : null
  const flip = hx != null && hx > w * 0.58

  return (
    <div ref={wrap}>
      <div ref={box} className="relative select-none" style={{ height: H, touchAction: 'pan-y' }} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => { if (e.pointerType !== 'touch') setHover(null) }}>
        <svg width={w} height={H} className="block overflow-visible" role="img" aria-label="Seasonality: cumulative year-to-date return by day of year">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PL} x2={w - PR} y1={sy(t)} y2={sy(t)} style={{ stroke: t === 0 ? 'var(--line-strong)' : 'var(--line)' }} strokeDasharray={t === 0 ? '3 3' : undefined} />
              <text x={w - PR + 5} y={sy(t)} dy=".32em" fontSize="9.5" className="num" style={{ fill: cv('ink-3') }}>{t > 0 ? '+' : ''}{t}%</text>
            </g>
          ))}
          {MONTH_STARTS.map((d, i) => (
            <text key={d} x={sx(d + 14)} y={H - 5} textAnchor="middle" fontSize="9.5" style={{ fill: cv('ink-3') }}>{MONTH_NAMES[i]}</text>
          ))}
          {[...sorted].reverse().map((s) => {
            const i = sorted.indexOf(s)
            return <path key={s.year} d={linePath(s.points, sx, sy)} fill="none" strokeWidth={WIDTH[i]} strokeLinejoin="round" strokeLinecap="round" style={{ stroke: COLORS[i] }} opacity={i === 0 ? 1 : 0.85} />
          })}
          {hx != null && <line x1={hx} x2={hx} y1={PT - 4} y2={H - PB} style={{ stroke: cv('ink-2', 0.55) }} strokeWidth="1" />}
          {hx != null && sorted.map((s, i) => { const v = valueAtDoy(s.points, hover!); return v == null ? null : <circle key={s.year} cx={hx} cy={sy(v)} r="3" style={{ fill: COLORS[i], stroke: cv('panel') }} strokeWidth="1.5" /> })}
        </svg>
        {hx != null && (
          <div className="pointer-events-none absolute top-1 z-10 rounded-md border border-line-strong bg-pop px-2.5 py-1.5 shadow-pop text-[11.5px]" style={{ [flip ? 'right' : 'left']: flip ? w - hx + 10 : hx + 10, minWidth: 112 }} role="tooltip">
            <div className="text-ink-2 mb-1">{doyLabel(sorted[0].year, hover!)}</div>
            {sorted.map((s, i) => {
              const v = valueAtDoy(s.points, hover!)
              return (
                <div key={s.year} className="flex items-center gap-2 leading-[1.5]">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: COLORS[i] }} />
                  <span className="text-ink-3">{s.year}</span>
                  <span className="num ml-auto text-ink">{v == null ? '—' : fmtPctSigned(v)}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <div className="flex items-center gap-4 mt-1.5 text-[11.5px] text-ink-2">
        {sorted.map((s, i) => (
          <span key={s.year} className="inline-flex items-center gap-1.5"><span className="inline-block w-3 h-[3px] rounded-full" style={{ background: COLORS[i] }} /><span className="num">{s.year}</span></span>
        ))}
      </div>
    </div>
  )
}
