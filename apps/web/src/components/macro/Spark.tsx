import { useId } from 'react'
import { areaPath, cv, linePath, scaleLinear, seriesPoints } from '../../lib/svg'

/** Self-contained sparkline; colour = theme gain/loss by `changePct` sign (>=0 gain) when given, else first-vs-last. Flat tone when `tone="neutral"`. */
export function Spark({ data, changePct, width = 80, height = 28, area = true, tone }: { data?: number[] | null; changePct?: number | null; width?: number; height?: number; area?: boolean; tone?: 'neutral' }) {
  const uid = useId().replace(/:/g, '')
  const d = (data ?? []).filter((v) => isFinite(v))
  if (d.length < 2) return <div className="shrink-0" style={{ width, height }} />
  const up = changePct != null ? changePct >= 0 : d[d.length - 1] >= d[0]
  const c = tone === 'neutral' ? cv('ink-2') : up ? cv('gain') : cv('loss')
  const y = scaleLinear(Math.max(...d), Math.min(...d), 2, height - 2)
  const pts = seriesPoints(d, 0, width, y)
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0" aria-hidden>
      {area && <defs><linearGradient id={`sp${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: c, stopOpacity: 0.16 }} /><stop offset="1" style={{ stopColor: c, stopOpacity: 0 }} /></linearGradient></defs>}
      {area && <path d={areaPath(pts, height)} fill={`url(#sp${uid})`} />}
      <path d={linePath(pts)} fill="none" style={{ stroke: c }} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

/** Signed percent, tabular mono. gain/loss only for performance data. */
export function Chg({ v, className = '', digits = 2 }: { v: number | null | undefined; className?: string; digits?: number }) {
  const ok = v != null && isFinite(v)
  return <span className={`mv-num ${!ok || v === 0 ? 'text-ink-3' : v! > 0 ? 'text-gain' : 'text-loss'} ${className}`}>{ok ? `${v! > 0 ? '+' : ''}${v!.toFixed(digits)}%` : '—'}</span>
}
