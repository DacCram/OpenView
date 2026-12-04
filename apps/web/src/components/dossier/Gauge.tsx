import { useEffect, useState } from 'react'
import { arcPath, needleAngle, needleSegment } from '../../lib/dossierLogic'
import { cv } from './parts'

export type GaugeTone = 'gain' | 'loss' | 'neutral'
const SEG_COLOR = [cv('loss'), cv('loss', 0.6), 'var(--line-strong)', cv('gain', 0.6), cv('gain')]
const toneColor = (t: GaugeTone) => (t === 'gain' ? cv('gain') : t === 'loss' ? cv('loss') : cv('ink-2'))

/**
 * Semicircular 5-segment gauge (Strong Sell, Sell, Neutral, Buy, Strong Buy).
 * `value` is the needle position -1 (hard left) .. +1 (hard right) over five equal segments; null = no needle.
 */
export function Gauge({ value, label, tone = 'neutral', sub, leftLabel = 'Sell', rightLabel = 'Buy', width = 200, className = '' }: {
  value: number | null; label?: string | null; tone?: GaugeTone; sub?: string | null; leftLabel?: string; rightLabel?: string; width?: number; className?: string
}) {
  // start from the left stop and animate to the target (also re-animates between symbols)
  const [shown, setShown] = useState<number>(-1)
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(value ?? 0))
    return () => cancelAnimationFrame(id)
  }, [value])
  const active = value == null ? -1 : needleSegment(value)
  const cx = 100, cy = 98, r = 80, gap = 2.6
  return (
    <div className={`flex flex-col items-center ${className}`} role="img" aria-label={`${label ?? 'No rating'}${sub ? `, ${sub}` : ''}`}>
      <svg viewBox="0 0 200 112" width={width} height={(width * 112) / 200} style={{ overflow: 'visible' }}>
        {SEG_COLOR.map((c, i) => (
          <path key={i} d={arcPath(cx, cy, r, -90 + i * 36 + gap / 2, -90 + (i + 1) * 36 - gap / 2)} fill="none" stroke={c} strokeWidth={i === active ? 12 : 9}
            strokeLinecap="butt" style={{ opacity: value == null ? 0.35 : i === active ? 1 : 0.5, transition: 'opacity .4s, stroke-width .4s' }} />
        ))}
        <text x={cx - r} y={cy + 14} textAnchor="middle" fontSize="9.5" style={{ fill: cv('ink-3') }}>{leftLabel}</text>
        <text x={cx + r} y={cy + 14} textAnchor="middle" fontSize="9.5" style={{ fill: cv('ink-3') }}>{rightLabel}</text>
        {value != null && (
          <g style={{ transform: `rotate(${needleAngle(shown)}deg)`, transformOrigin: `${cx}px ${cy}px`, transition: 'transform .9s cubic-bezier(.2,.9,.25,1)' }}>
            <path d={`M${cx - 2.6} ${cy} L${cx} ${cy - 66} L${cx + 2.6} ${cy} Z`} style={{ fill: cv('ink') }} />
          </g>
        )}
        <circle cx={cx} cy={cy} r="6" style={{ fill: cv('ink') }} />
        <circle cx={cx} cy={cy} r="2.4" style={{ fill: cv('panel') }} />
      </svg>
      <div className="-mt-1 text-center leading-tight">
        <div className="text-[15px] font-semibold" style={{ color: toneColor(tone) }}>{label ?? '—'}</div>
        {sub && <div className="num text-[11px] text-ink-3 mt-0.5">{sub}</div>}
      </div>
    </div>
  )
}
