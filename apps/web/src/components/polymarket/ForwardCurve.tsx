import { useState } from 'react'
import type { ComputeResponse } from '../../lib/apiV4'
import { linePath } from '../../lib/svg'
import { axisLabelIndexes, curveGeometry, fmtUsd, monthLabel, monthShort } from './computeLogic'
import { useElementWidth } from './parts'

const H = 150

/** Compute forward curve: months on x, implied $/GPU-hour on y, the viewed month highlighted. Click a point to view that month. */
export function ForwardCurve({ curve, month, onPick }: { curve: ComputeResponse['curve']; month: string; onPick: (m: string) => void }) {
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const [hot, setHot] = useState<number | null>(null)
  const geo = w > 0 ? curveGeometry(curve, month, w, H) : null
  const cur = geo?.points.find((p) => p.current)
  const hp = geo && hot != null ? geo.points[hot] : null
  const labels = geo ? axisLabelIndexes(geo.points, Math.max(2, Math.floor(w / 64))) : new Set<number>()
  const focus = hp ?? cur ?? null
  return (
    <div ref={ref} className="w-full">
      {w > 0 && !geo && <div className="py-6 text-t13 text-ink-3">The forward curve needs at least two months with published prices.</div>}
      {geo && (
        <svg width={w} height={H} role="img" aria-label="Forward curve of implied price per GPU-hour by month" onPointerLeave={() => setHot(null)}>
          {geo.yTicks.map((t) => (
            <g key={t.v}>
              <line x1="40" x2={w - 12} y1={t.y} y2={t.y} stroke="var(--line)" />
              <text x="34" y={t.y + 4} fontSize="11" textAnchor="end" fill="rgb(var(--ink-3))" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtUsd(t.v, t.v % 1 === 0 ? 0 : 2)}</text>
            </g>
          ))}
          <path d={linePath(geo.points.map((p) => (p.y == null ? null : { x: p.x, y: p.y })))} fill="none" stroke="rgb(var(--ink-2))" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
          {geo.points.map((p, i) => (labels.has(i) ? <text key={p.month} x={p.x} y={H - 5} fontSize="11" textAnchor={i === 0 ? 'start' : i === geo.points.length - 1 ? 'end' : 'middle'} fill={p.current ? 'rgb(var(--ink))' : 'rgb(var(--ink-3))'} fontWeight={p.current ? 600 : 400}>{monthShort(p.month)}</text> : null))}
          {geo.points.map((p, i) => p.y == null ? null : (
            <g key={p.month} style={{ cursor: 'pointer' }} onPointerEnter={() => setHot(i)} onClick={() => onPick(p.month)}>
              <circle cx={p.x} cy={p.y} r="12" fill="transparent" />
              {p.current ? <><circle cx={p.x} cy={p.y} r="6" fill="none" stroke="rgb(var(--accent))" strokeWidth="1.5" /><circle cx={p.x} cy={p.y} r="3" fill="rgb(var(--accent))" /></>
                : <circle cx={p.x} cy={p.y} r={hot === i ? 3.5 : 2} fill="rgb(var(--ink-2))" />}
            </g>
          ))}
        </svg>
      )}
      <div className="mt-1 h-4 text-t12 text-ink-3 num">{focus && focus.value != null ? `${monthLabel(focus.month)}: ${fmtUsd(focus.value)} per GPU-hour` : ''}</div>
    </div>
  )
}
