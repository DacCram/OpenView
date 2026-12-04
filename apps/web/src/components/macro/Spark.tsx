import { useId } from 'react'
import { areaPath, linePath, scaleLinear, seriesPoints } from '../../lib/svg'

/** Self-contained sparkline; colour is driven by `changePct` sign (>=0 green) when given, else first-vs-last. */
export function Spark({ data, changePct, width = 80, height = 28 }: { data?: number[] | null; changePct?: number | null; width?: number; height?: number }) {
  const uid = useId().replace(/:/g, '')
  const d = (data ?? []).filter((v) => isFinite(v))
  if (d.length < 2) return <div className="shrink-0" style={{ width, height }} />
  const up = changePct != null ? changePct >= 0 : d[d.length - 1] >= d[0]
  const c = up ? '#00E676' : '#FF4D5E'
  const y = scaleLinear(Math.max(...d), Math.min(...d), 2, height - 2)
  const pts = seriesPoints(d, 0, width, y)
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0" aria-hidden>
      <defs><linearGradient id={`sp${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c} stopOpacity=".26" /><stop offset="1" stopColor={c} stopOpacity="0" /></linearGradient></defs>
      <path d={areaPath(pts, height)} fill={`url(#sp${uid})`} />
      <path d={linePath(pts)} fill="none" stroke={c} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export function Chg({ v, className = '' }: { v: number | null | undefined; className?: string }) {
  const ok = v != null && isFinite(v)
  return <span className={`mv-num ${className}`} style={{ color: !ok || v === 0 ? 'rgba(255,255,255,.55)' : v! > 0 ? '#00E676' : '#FF4D5E' }}>{ok ? `${v! > 0 ? '+' : ''}${v!.toFixed(2)}%` : '—'}</span>
}
