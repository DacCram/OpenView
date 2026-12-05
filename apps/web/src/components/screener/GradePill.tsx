import type { ScreenerRowV4 } from '../../lib/apiV4'
import { gradeTone } from '../../lib/grades'

const FACTORS: { key: 'valuation' | 'growth' | 'profitability' | 'momentum' | 'revisions'; label: string }[] = [
  { key: 'valuation', label: 'Valuation' }, { key: 'growth', label: 'Growth' }, { key: 'profitability', label: 'Profitability' },
  { key: 'momentum', label: 'Momentum' }, { key: 'revisions', label: 'Revisions' },
]

/** Overall factor grade on a neutral accent ramp (never green/red). Hover or focus lists the five factor grades. */
export function GradePill({ grades }: { grades: ScreenerRowV4['grades'] }) {
  const overall = grades?.overall ?? null
  if (!grades || !overall) return <span className="text-ink-3 num">—</span>
  const t = gradeTone(overall)
  return (
    <span className="relative inline-block group/gp">
      <span tabIndex={0} aria-label={`Overall grade ${overall}. ${FACTORS.map((f) => `${f.label} ${grades[f.key] ?? 'not available'}`).join(', ')}`}
        className={`inline-flex min-w-[34px] justify-center rounded-md px-1.5 py-0.5 text-t11 font-semibold num cursor-default ${t.className}`} style={t.style}>{overall}</span>
      <span role="tooltip" className="popover pointer-events-none absolute left-0 top-full z-30 mt-1 hidden w-[150px] p-2 text-t12 group-hover/gp:block group-focus-within/gp:block">
        <span className="block text-t11 text-ink-3 pb-1">Factor grades vs sector peers</span>
        {FACTORS.map((f) => (
          <span key={f.key} className="flex items-center justify-between py-0.5">
            <span className="text-ink-2">{f.label}</span><span className={`num font-semibold ${grades[f.key] ? 'text-ink' : 'text-ink-3'}`}>{grades[f.key] ?? '—'}</span>
          </span>
        ))}
      </span>
    </span>
  )
}
