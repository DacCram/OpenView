import { useMemo, useState } from 'react'
import type { PortfolioResponse } from '../../lib/apiV4'
import { allocationSegments, fmtMoney } from '../../lib/portfolioLogic'
import { useChartPalette } from '../../lib/theme'
import { TickerLink } from '../TickerLink'
import { Empty } from '../macro/Panel'

type Mode = 'bySymbol' | 'bySector' | 'byAccount'
const MODES: { id: Mode; label: string }[] = [{ id: 'bySymbol', label: 'Holding' }, { id: 'bySector', label: 'Sector' }, { id: 'byAccount', label: 'Account' }]

/**
 * Allocation as one horizontal stacked bar plus a ranked legend. A donut was rejected on purpose: with 8-20 holdings the arcs are hard to
 * compare, labels collide and the centre is wasted; a single bar keeps part-to-whole and the legend gives exact weights in reading order.
 */
export function Allocation({ allocation, base }: { allocation: PortfolioResponse['allocation']; base: 'USD' | 'GBP' }) {
  const [mode, setMode] = useState<Mode>('bySymbol')
  const palette = useChartPalette()
  const segs = useMemo(() => allocationSegments(allocation[mode] ?? [], 8), [allocation, mode])
  const colors = (i: number, other?: boolean): string => (other ? 'rgb(var(--ink) / .28)' : i < palette.series.length ? palette.series[i] : i === palette.series.length ? 'rgb(var(--ink-2))' : 'rgb(var(--ink-3))')

  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-3 pb-3">
        <h2 className="m-0 text-t15 font-semibold">Allocation</h2>
        <div className="flex gap-4" role="group" aria-label="Group allocation by">
          {MODES.map((m) => (
            <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}
              className={`relative py-0.5 text-t12 transition-colors ${mode === m.id ? 'font-semibold text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
              {m.label}{mode === m.id && <span aria-hidden className="absolute -bottom-px left-0 right-0 h-0.5 rounded-full bg-ink" />}
            </button>
          ))}
        </div>
      </div>
      {segs.length === 0 ? <Empty>No allocation to show for this grouping yet.</Empty> : (
        <>
          <div className="flex h-2.5 w-full overflow-hidden rounded-full" role="img" aria-label={`Allocation by ${MODES.find((m) => m.id === mode)?.label.toLowerCase()}: ${segs.map((s) => `${s.key} ${s.weightPct.toFixed(1)} percent`).join(', ')}`}>
            {segs.map((s, i) => <span key={s.key} style={{ width: `${s.weightPct}%`, background: colors(i, s.other), borderRight: i < segs.length - 1 ? '1px solid rgb(var(--canvas))' : undefined }} />)}
          </div>
          <ul className="m-0 mt-3 list-none p-0">
            {segs.map((s, i) => (
              <li key={s.key} className="flex items-center gap-2.5 border-t border-line py-1.5 text-t12 first:border-t-0">
                <i aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: colors(i, s.other) }} />
                <span className="min-w-0 flex-1 truncate text-ink">{mode === 'bySymbol' && !s.other ? <TickerLink symbol={s.key}>{s.key}</TickerLink> : s.key}</span>
                <span className="num text-ink-3">{fmtMoney(s.value, base, 0)}</span>
                <span className="num w-[52px] text-right text-ink">{s.weightPct.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
