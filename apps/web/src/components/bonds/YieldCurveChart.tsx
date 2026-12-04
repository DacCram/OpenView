import { useMemo, useState } from 'react'
import type { YieldPoint } from '../../lib/apiV2'
import { cv, linePath, niceTicks, scaleLinear, seriesPoints } from '../../lib/svg'
import { useElementWidth } from '../macro/Panel'
import { bpsClass, bpsDiff, fmtBps, fmtYield } from './curveUtil'

/** Series colours: blue (now), neutral ink (1M ago), amber (1Y ago). Green/red are reserved for price performance. */
export const CURVE_COLORS = { current: cv('blue'), m1Ago: cv('ink-2'), y1Ago: cv('amber') } as const

interface Props {
  curve: YieldPoint[]
  showM1?: boolean
  showY1?: boolean
  height?: number
  compact?: boolean
  interactive?: boolean
}

/** Hand-drawn SVG yield curve: current vs 1M ago (dashed) vs 1Y ago (dashed), hover tooltip with exact yields. */
export function YieldCurveChart({ curve, showM1 = true, showY1 = false, height = 240, compact = false, interactive = true }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>(compact ? 300 : 640)
  const [hover, setHover] = useState<number | null>(null)
  const L = compact ? 32 : 40, R = compact ? 8 : 12, T = compact ? 10 : 14, B = compact ? 20 : 24

  const g = useMemo(() => {
    const cur = curve.map((c) => c.current), m1 = curve.map((c) => c.m1Ago), y1 = curve.map((c) => c.y1Ago)
    const vals = [...cur, ...(showM1 ? m1 : []), ...(showY1 ? y1 : [])].filter((v): v is number => v != null && isFinite(v))
    if (vals.length < 2) return null
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = Math.max(0.05, (hi - lo) * 0.14)
    const y = scaleLinear(hi + pad, lo - pad, T, height - B)
    const ticks = niceTicks(lo - pad, hi + pad, compact ? 3 : 4)
    const mk = (s: (number | null)[]) => seriesPoints(s, L, width - R, y)
    return { y, ticks, pc: mk(cur), pm: mk(m1), py: mk(y1), x: (i: number) => (curve.length === 1 ? (L + width - R) / 2 : L + (i / (curve.length - 1)) * (width - L - R)) }
  }, [curve, showM1, showY1, width, height, compact, L, R, T, B])

  if (!g) return <div className="text-[12px] text-ink-3 py-6 text-center">Not enough curve data</div>

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left
    let best = 0, bd = Infinity
    curve.forEach((_, i) => { const d = Math.abs(g.x(i) - px); if (d < bd) { bd = d; best = i } })
    setHover(best)
  }
  const hp = hover != null ? curve[hover] : null
  const hx = hover != null ? g.x(hover) : 0
  const tipW = 196
  const dots = g.pc.map((p, i) => (p ? { p, i } : null)).filter(Boolean) as { p: { x: number; y: number }; i: number }[]

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      <svg width={width} height={height} className="block" onPointerMove={interactive ? onMove : undefined} onPointerLeave={() => setHover(null)} role="img" aria-label="US Treasury yield curve">
        {g.ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={width - R} y1={g.y(t)} y2={g.y(t)} style={{ stroke: cv('ink', 0.07) }} />
            <text x={L - 6} y={g.y(t) + 3} textAnchor="end" fontSize="10" style={{ fill: cv('ink-3') }} className="mv-num">{t.toFixed(2)}</text>
          </g>
        ))}
        {curve.map((c, i) => (
          <text key={c.tenor} x={g.x(i)} y={height - 6} textAnchor="middle" fontSize="10" style={{ fill: hover === i ? cv('ink') : cv('ink-3') }} fontWeight={hover === i ? 700 : 500}>{c.tenor}</text>
        ))}
        {showY1 && <path d={linePath(g.py)} fill="none" style={{ stroke: CURVE_COLORS.y1Ago }} strokeWidth="1.4" strokeDasharray="4 4" strokeLinejoin="round" className="mv-fade" />}
        {showM1 && <path d={linePath(g.pm)} fill="none" style={{ stroke: CURVE_COLORS.m1Ago }} strokeWidth="1.4" strokeDasharray="4 4" strokeLinejoin="round" className="mv-fade" />}
        <path d={linePath(g.pc)} fill="none" style={{ stroke: CURVE_COLORS.current }} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="mv-draw" />
        {dots.map(({ p, i }) => <circle key={i} cx={p.x} cy={p.y} r={hover === i ? 4.2 : compact ? 2.4 : 3} style={{ fill: cv('canvas'), stroke: CURVE_COLORS.current }} strokeWidth="1.6" className="mv-fade" />)}
        {hp && <line x1={hx} x2={hx} y1={T} y2={height - B} style={{ stroke: cv('ink', 0.25) }} strokeDasharray="2 3" />}
      </svg>
      {interactive && hp && (
        <div className="mv-pop absolute pointer-events-none px-2.5 py-2 text-[11px] z-10" style={{ top: 4, width: tipW, left: Math.min(Math.max(hx + 12, 0), Math.max(0, width - tipW)), ...(hx + 12 + tipW > width ? { left: Math.max(0, hx - tipW - 12) } : null) }}>
          <div className="flex items-center justify-between mb-1"><span className="font-semibold text-ink">{hp.tenor} Treasury</span><span className={`mv-num ${bpsClass(hp.changeBps)}`}>{fmtBps(hp.changeBps, true)} 1d</span></div>
          <div className="mv-num flex flex-col gap-0.5">
            <Row c={CURVE_COLORS.current} k="Now" v={fmtYield(hp.current)} />
            {showM1 && <Row c={CURVE_COLORS.m1Ago} k="1M ago" v={fmtYield(hp.m1Ago)} d={bpsDiff(hp.current, hp.m1Ago)} />}
            {showY1 && <Row c={CURVE_COLORS.y1Ago} k="1Y ago" v={fmtYield(hp.y1Ago)} d={bpsDiff(hp.current, hp.y1Ago)} />}
          </div>
        </div>
      )}
    </div>
  )
}

function Row({ c, k, v, d }: { c: string; k: string; v: string; d?: number | null }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-2 h-0.5 rounded" style={{ background: c }} /><span className="text-ink-3 flex-1 whitespace-nowrap">{k}</span><span className="text-ink">{v}</span>
      {d !== undefined && <span className={`w-14 text-right ${bpsClass(d)}`}>{fmtBps(d)}</span>}
    </div>
  )
}
