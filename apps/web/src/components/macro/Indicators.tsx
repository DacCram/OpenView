import type { Indicator, MacroResponse } from '../../lib/apiV4'
import { Freshness } from '../Freshness'
import { Empty, Section, SectionError, Skel } from './Panel'
import { Spark } from './Spark'
import { fmtIndicator, fmtIndicatorChange } from './indicatorLogic'

/** CPI, core CPI, unemployment, payrolls and the two policy rates: value, change vs the previous release, date and a trend line. */
export function Indicators({ macro }: { macro: { data: MacroResponse | null; error: string | null; loading: boolean; reload: () => void } }) {
  const items: Indicator[] = macro.data?.indicators ?? []
  return (
    <Section id="indicators" title="Macro indicators" right={<Freshness meta={macro.data ?? (macro.error ? { error: macro.error, stale: true } : null)} onRetry={macro.reload} />}>
      {macro.loading && !macro.data ? <div className="flex flex-col gap-2 pt-3">{Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-10" />)}</div>
        : !macro.data ? <SectionError msg="Macro indicators could not load." onRetry={macro.reload} />
        : items.length === 0 ? <Empty>No indicator data yet. The server refreshes FRED series every few hours.</Empty>
        : (
          <div className="mv-scroll">
            <table className="w-full min-w-[560px] border-separate border-spacing-0 text-t13">
              <thead>
                <tr className="text-t11 text-ink-3">
                  <th scope="col" className="py-2 text-left font-medium">Indicator</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Latest</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Change</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">As of</th>
                  <th scope="col" className="py-2 pl-3 text-right font-medium">Trend</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.key}>
                    <th scope="row" className="border-t border-line py-3 text-left font-medium text-ink">{i.label}</th>
                    <td className="num border-t border-line px-3 text-right text-t15 font-semibold">{fmtIndicator(i, i.value)}</td>
                    <td className="num border-t border-line px-3 text-right text-ink-2">{fmtIndicatorChange(i)}</td>
                    <td className="num border-t border-line px-3 text-right text-ink-3">{i.date ?? '—'}</td>
                    <td className="border-t border-line py-2 pl-3"><div className="flex justify-end"><Spark data={i.series.map((p) => p.v)} width={120} height={28} area={false} tone="neutral" /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </Section>
  )
}
