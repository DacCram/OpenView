import { useState } from 'react'
import { buildHistogram, fmtProb, fmtUsd, modeBinIndex, xFraction } from './computeLogic'
import { useElementWidth } from './parts'
import type { ComputeResponse } from '../../lib/apiV4'

const H = 148, PAD = { l: 2, r: 2, t: 22, b: 20 }

/** Probability that the index lands between strikes, as a crisp histogram with the implied price marked. */
export function Histogram({ distribution, implied }: { distribution: ComputeResponse['distribution']; implied: number | null }) {
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const [hot, setHot] = useState<number | null>(null)
  const h = buildHistogram(distribution)
  if (!h) return <div className="py-6 text-t13 text-ink-3">No distribution is published for this month yet.</div>
  const maxP = Math.max(...h.bins.map((b) => b.prob), 0.0001)
  const iw = Math.max(0, w - PAD.l - PAD.r), ih = H - PAD.t - PAD.b
  const sx = (v: number) => PAD.l + xFraction(v, h) * iw
  const mode = modeBinIndex(h)
  const mx = implied != null ? sx(implied) : null
  const labelEvery = Math.max(1, Math.ceil(h.bins.length / Math.max(2, Math.floor(w / 64))))
  const active = hot ?? mode
  const ab = h.bins[active]
  return (
    <div ref={ref} className="w-full">
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label={`Distribution of outcomes. Implied ${fmtUsd(implied)} per GPU-hour`} onPointerLeave={() => setHot(null)}>
          {h.bins.map((b, i) => {
            const x0 = sx(b.x0), x1 = sx(b.x1), bh = (b.prob / maxP) * ih
            return (
              <g key={i} onPointerEnter={() => setHot(i)}>
                <rect x={x0} y={PAD.t} width={Math.max(0, x1 - x0)} height={ih} fill="transparent" />
                <rect x={x0 + 1} y={PAD.t + ih - bh} width={Math.max(1, x1 - x0 - 2)} height={Math.max(bh, b.prob > 0 ? 1 : 0)} rx="1.5"
                  fill={i === active ? 'rgb(var(--ink-2))' : 'rgb(var(--ink-3))'} opacity={i === active ? 1 : 0.55} style={{ transition: 'opacity .12s, y .2s, height .2s' }} />
              </g>
            )
          })}
          <line x1={PAD.l} x2={w - PAD.r} y1={PAD.t + ih + 0.5} y2={PAD.t + ih + 0.5} stroke="var(--line-strong)" />
          {h.bins.map((b, i) => (i % labelEvery === 0 ? <text key={i} x={sx(b.x0)} y={H - 5} fontSize="11" fill="rgb(var(--ink-3))" textAnchor={i === 0 ? 'start' : 'middle'} style={{ fontVariantNumeric: 'tabular-nums' }}>{b.tail === 'low' ? '' : `$${b.x0 % 1 === 0 ? b.x0 : b.x0.toFixed(2)}`}</text> : null))}
          {mx != null && (
            <g>
              <line x1={mx} x2={mx} y1={PAD.t - 6} y2={PAD.t + ih} stroke="rgb(var(--accent))" strokeWidth="1.5" />
              <circle cx={mx} cy={PAD.t - 6} r="2.5" fill="rgb(var(--accent))" />
              <text x={mx} y={PAD.t - 11} fontSize="11" fontWeight="600" fill="rgb(var(--ink))" textAnchor={mx < 60 ? 'start' : mx > w - 60 ? 'end' : 'middle'} style={{ fontVariantNumeric: 'tabular-nums' }}>Implied {fmtUsd(implied)}</text>
            </g>
          )}
        </svg>
      )}
      <div className="mt-1 h-4 text-t12 text-ink-3 num">{ab ? `${ab.label}: ${fmtProb(ab.prob, 1)} chance` : ''}</div>
    </div>
  )
}
