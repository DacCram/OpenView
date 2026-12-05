import { useMemo, useState } from 'react'
import { P, type Spreads, type WithMeta } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { useChartPalette } from '../../lib/theme'
import { Freshness } from '../Freshness'
import { MultiLineChart, type LineSpec } from './MultiLineChart'
import { Empty, Section, SectionError, Skel } from './Panel'
import { fmtBpsPlain, regimeSentence, spreadRegime, statsFromPoints } from './spreadLogic'

type Range = '1y' | '5y' | '10y'
const RANGES: { id: Range; label: string; window: string }[] = [{ id: '1y', label: '1Y', window: 'year' }, { id: '5y', label: '5Y', window: '5 years' }, { id: '10y', label: '10Y', window: '10 years' }]
const NAME: Record<'ig' | 'hy', string> = { ig: 'Investment grade', hy: 'High yield' }

/** IG and HY option-adjusted spreads (FRED, ICE BofA indices) in basis points, with where today sits in the window. */
export function SpreadsPanel({ fallback }: { fallback?: Spreads | null }) {
  const [range, setRange] = useState<Range>('5y')
  const palette = useChartPalette()
  const r = useApi<WithMeta<Spreads>>(P.spreads(range), 3600000)
  const data: Spreads | null = r.data ?? (range === '1y' ? fallback ?? null : null)
  const win = RANGES.find((x) => x.id === range)!

  const specs = useMemo<LineSpec[]>(() => (data?.series ?? []).map((s, i) => ({
    id: s.key, label: NAME[s.key] ?? s.label, color: palette.series[i === 0 ? 1 : 0],
    data: s.points.filter((p) => Number.isFinite(p.bps)).map((p) => ({ time: p.t, value: p.bps })).sort((a, b) => a.time - b.time), width: 2,
  })), [data, palette])
  const hasData = specs.some((s) => s.data.length > 1)

  return (
    <Section id="spreads" title="Credit spreads"
      right={<div className="flex items-center gap-4">
        <div className="flex gap-3.5" role="group" aria-label="Range">
          {RANGES.map((x) => (
            <button key={x.id} type="button" aria-pressed={range === x.id} onClick={() => setRange(x.id)}
              className={`relative py-0.5 text-t12 transition-colors ${range === x.id ? 'font-semibold text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
              {x.label}{range === x.id && <span aria-hidden className="absolute -bottom-px left-0 right-0 h-0.5 rounded-full bg-ink" />}
            </button>
          ))}
        </div>
        <Freshness meta={r.data ?? (r.error && !data ? { error: r.error, stale: true } : null)} onRetry={r.reload} />
      </div>}>
      {r.loading && !data ? <Skel className="mt-3 h-[300px]" />
        : !data ? <SectionError msg="Credit spread history could not load." onRetry={r.reload} />
        : !hasData ? <Empty>No spread history for this window yet.</Empty>
        : (
          <div className="pt-3">
            <MultiLineChart series={specs} format={fmtBpsPlain} height={260} ariaLabel={`Investment grade and high yield credit spreads over the last ${win.window}`} />
            <div className="mv-scroll pt-3">
              <table className="w-full min-w-[480px] border-separate border-spacing-0 text-t13">
                <thead><tr className="text-t11 text-ink-3">
                  <th scope="col" className="py-1.5 text-left font-medium">Spread (OAS)</th>
                  {['Now', 'Average', 'Low', 'High', 'Percentile', 'Regime'].map((h) => <th key={h} scope="col" className="px-3 py-1.5 text-right font-medium">{h}</th>)}
                </tr></thead>
                <tbody>
                  {(['ig', 'hy'] as const).map((k) => {
                    const s = data.stats?.[k] ?? statsFromPoints((data.series.find((x) => x.key === k)?.points ?? []))
                    const reg = spreadRegime(s.percentile)
                    return (
                      <tr key={k}>
                        <th scope="row" className="border-t border-line py-2.5 text-left font-medium">{NAME[k]}</th>
                        <td className="num border-t border-line px-3 text-right font-semibold">{fmtBpsPlain(s.current)}</td>
                        <td className="num border-t border-line px-3 text-right text-ink-2">{fmtBpsPlain(s.avg)}</td>
                        <td className="num border-t border-line px-3 text-right text-ink-2">{fmtBpsPlain(s.min)}</td>
                        <td className="num border-t border-line px-3 text-right text-ink-2">{fmtBpsPlain(s.max)}</td>
                        <td className="num border-t border-line px-3 text-right">{s.percentile == null ? '—' : Math.round(s.percentile)}</td>
                        <td className={`border-t border-line px-3 text-right ${reg?.id === 'stressed' || reg?.id === 'elevated' ? 'text-amber' : 'text-ink-2'}`}>{reg?.label ?? '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="m-0 pt-2 text-t12 text-ink-2">
              {(['hy', 'ig'] as const).map((k) => regimeSentence(`${NAME[k]} spread`, win.window, data.stats?.[k] ?? statsFromPoints(data.series.find((x) => x.key === k)?.points ?? []))).filter(Boolean).join(' ')}
              {' '}<span className="text-ink-3">Percentile is the share of days in the window with a tighter spread; it describes the past, not the next move.</span>
            </p>
          </div>
        )}
    </Section>
  )
}
