import { useMemo, useState } from 'react'
import { P, type PerformanceResponse } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { excessReturn, fmtSignedPct, lastPct, toSeries } from '../../lib/portfolioLogic'
import { useChartPalette } from '../../lib/theme'
import { Freshness } from '../Freshness'
import { MultiLineChart, type LineSpec } from '../macro/MultiLineChart'
import { Empty, SectionError, Skel } from '../macro/Panel'

const RANGES = [{ id: '1m', label: '1M' }, { id: '3m', label: '3M' }, { id: '6m', label: '6M' }, { id: 'ytd', label: 'YTD' }, { id: '1y', label: '1Y' }] as const
const BENCHES = [{ symbol: '^GSPC', label: 'S&P 500' }, { symbol: '^FTSE', label: 'FTSE 100' }] as const

/** Portfolio vs S&P 500 / FTSE 100, in percent since the start of the range. Method: today's holdings applied to past prices. */
export function PerformancePanel({ enabled }: { enabled: boolean }) {
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('3m')
  const [on, setOn] = useState<string[]>(['^GSPC', '^FTSE'])
  const palette = useChartPalette()
  const r = useApi<PerformanceResponse>(enabled ? P.performance(range, on.length ? on : ['^GSPC']) : null, 300000)

  const specs = useMemo<LineSpec[]>(() => {
    if (!r.data) return []
    const out: LineSpec[] = [{ id: 'pf', label: 'Portfolio', color: palette.accent, data: toSeries(r.data.points), width: 2 }]
    r.data.benchmarks.filter((b) => on.includes(b.symbol)).forEach((b, i) => out.push({ id: b.symbol, label: b.name || b.symbol, color: palette.series[i % palette.series.length], data: toSeries(b.points), width: 1 }))
    return out
  }, [r.data, on, palette])

  const pf = lastPct(r.data?.points)
  const hasData = specs.length > 0 && specs[0].data.length > 1

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pb-3">
        <h2 className="m-0 text-t15 font-semibold">Performance vs benchmarks</h2>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <div className="flex gap-3" role="group" aria-label="Benchmarks">
            {BENCHES.map((b) => (
              <label key={b.symbol} className="flex cursor-pointer items-center gap-1.5 text-t12 text-ink-2">
                <input type="checkbox" className="accent-[rgb(var(--accent))]" checked={on.includes(b.symbol)} onChange={() => setOn((p) => (p.includes(b.symbol) ? p.filter((x) => x !== b.symbol) : [...p, b.symbol]))} />{b.label}
              </label>
            ))}
          </div>
          <div className="flex gap-3.5" role="group" aria-label="Range">
            {RANGES.map((x) => (
              <button key={x.id} type="button" aria-pressed={range === x.id} onClick={() => setRange(x.id)}
                className={`relative py-0.5 text-t12 transition-colors ${range === x.id ? 'font-semibold text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
                {x.label}{range === x.id && <span aria-hidden className="absolute -bottom-px left-0 right-0 h-0.5 rounded-full bg-ink" />}
              </button>
            ))}
          </div>
        </div>
      </div>
      {!enabled ? <Empty>Add a holding to see how it has tracked the S&amp;P 500 and FTSE 100.</Empty>
        : r.loading && !r.data ? <Skel className="h-[280px]" />
        : !r.data ? <SectionError msg="Performance history could not load." onRetry={r.reload} />
        : !hasData ? <Empty>Not enough price history yet for this range.</Empty>
        : (
          <>
            <MultiLineChart series={specs} format={(v) => fmtSignedPct(v)} height={280} zeroLine ariaLabel={`Portfolio return versus benchmarks over ${range}`} />
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 pt-2 text-t12 text-ink-2">
              <span>
                {r.data.benchmarks.filter((b) => on.includes(b.symbol)).map((b) => {
                  const ex = excessReturn(pf, lastPct(b.points))
                  return ex == null ? null : <span key={b.symbol} className="mr-5">vs {b.name}: <span className={`num ${ex > 0 ? 'text-gain' : ex < 0 ? 'text-loss' : ''}`}>{ex > 0 ? '+' : ''}{ex.toFixed(2)} pts</span></span>
                })}
              </span>
              <Freshness meta={r.data} onRetry={r.reload} />
            </div>
          </>
        )}
      <p className="m-0 pt-1 text-t11 text-ink-3">Based on current holdings: today&rsquo;s positions applied to past prices, so it ignores when you actually bought or sold.</p>
    </div>
  )
}
