import { useMemo, useState } from 'react'
import { predictionHistoryPath, type PredictionHistory } from '../../lib/apiV2'
import { useApi } from '../../lib/hooks'
import { cv, linePath, scaleLinear } from '../../lib/svg'
import { Segmented, Skel, useElementWidth } from '../macro/Panel'
import { fmtProb } from './oddsUtil'

type Win = '1d' | '1w' | '1m'
const WINS = [{ id: '1d', label: '1D' }, { id: '1w', label: '1W' }, { id: '1m', label: '1M' }] as const

const fmtT = (t: number, win: Win) => {
  const d = new Date(t * 1000)
  return win === '1d'
    ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** Mini probability chart. Mount it lazily (on expand/click): it fetches history for the selected window on mount. */
export function ProbabilityHistory({ id, height = 84, defaultWindow = '1w' }: { id: string; height?: number; defaultWindow?: Win }) {
  const [win, setWin] = useState<Win>(defaultWindow)
  const h = useApi<PredictionHistory>(predictionHistoryPath(id, win))
  const [ref, width] = useElementWidth<HTMLDivElement>(280)
  const [hover, setHover] = useState<number | null>(null)

  const pts = useMemo(() => (h.data?.points ?? []).filter((p) => isFinite(p.t) && isFinite(p.p)).sort((a, b) => a.t - b.t), [h.data])
  const padT = 8, padB = 14, padX = 2
  const geo = useMemo(() => {
    if (pts.length < 2) return null
    const lo = Math.min(...pts.map((p) => p.p)), hi = Math.max(...pts.map((p) => p.p))
    const m = Math.max(0.02, (hi - lo) * 0.15)
    const y = scaleLinear(Math.min(1, hi + m), Math.max(0, lo - m), padT, height - padB)
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t
    const x = scaleLinear(t0, t1 || t0 + 1, padX, width - padX)
    const xy = pts.map((p) => ({ x: x(p.t), y: y(p.p) }))
    return { xy, line: linePath(xy) }
  }, [pts, width, height])

  const col = cv('blue')
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!geo) return
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left
    let best = 0, bd = Infinity
    geo.xy.forEach((p, i) => { const d = Math.abs(p.x - px); if (d < bd) { bd = d; best = i } })
    setHover(best)
  }
  const hp = hover != null && geo ? { pt: pts[hover], xy: geo.xy[hover] } : null
  const last = pts[pts.length - 1], first = pts[0]
  const delta = last && first ? (last.p - first.p) * 100 : null

  return (
    <div className="min-w-0" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="mv-label">Probability</span>
        <div className="flex items-center gap-2">
          {delta != null && <span className="mv-num text-[11px] text-ink-2">{delta >= 0 ? '+' : ''}{delta.toFixed(1)} pts</span>}
          <Segmented items={WINS} value={win} onChange={(v) => { setWin(v); setHover(null) }} />
        </div>
      </div>
      <div ref={ref} className="relative w-full" style={{ height }}>
        {h.loading && !h.data ? <Skel className="absolute inset-0" /> : !geo ? (
          <div className="absolute inset-0 flex items-center justify-center text-[11.5px] text-ink-3">
            {h.error && !h.data ? 'History unavailable' : 'No history for this window'}
          </div>
        ) : (
          <>
            <svg width={width} height={height} className="block" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Probability history">
              <path d={geo.line} fill="none" style={{ stroke: col }} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="mv-draw" key={`${win}-${pts.length}`} />
              <text x={padX} y={height - 2} fontSize="9.5" style={{ fill: cv('ink-3') }}>{fmtT(first.t, win)}</text>
              <text x={width - padX} y={height - 2} fontSize="9.5" style={{ fill: cv('ink-3') }} textAnchor="end">{fmtT(last.t, win)}</text>
              {hp && (
                <g>
                  <line x1={hp.xy.x} x2={hp.xy.x} y1={padT} y2={height - padB} style={{ stroke: cv('ink', 0.25) }} strokeDasharray="2 3" />
                  <circle cx={hp.xy.x} cy={hp.xy.y} r="3.2" style={{ fill: cv('canvas'), stroke: col }} strokeWidth="1.6" />
                </g>
              )}
            </svg>
            {hp && (
              <div className="mv-pop absolute pointer-events-none px-2 py-1 text-[11px] mv-num whitespace-nowrap" style={{ top: 0, left: Math.min(Math.max(hp.xy.x - 40, 0), width - 100) }}>
                <span className="text-ink">{fmtProb(hp.pt.p)}</span> <span className="text-ink-3">{fmtT(hp.pt.t, win)}</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
