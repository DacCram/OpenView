import type { Indicator } from '../../lib/apiV4'

const fin = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

/** "3.2%" for percent series, "+151k" for payroll changes (thousands). */
export function fmtIndicator(i: Pick<Indicator, 'unit' | 'key'>, v: number | null | undefined): string {
  if (!fin(v)) return '—'
  if (i.unit === 'k') return `${v > 0 ? '+' : ''}${Math.round(v).toLocaleString('en-US')}k`
  return `${v.toFixed(2)}%`
}

/** Change vs the previous release: percentage points for rates, thousands for payrolls. */
export function fmtIndicatorChange(i: Pick<Indicator, 'unit' | 'change' | 'prev' | 'key'>): string {
  const c = fin(i.change) ? i.change : null
  if (c == null) return '—'
  if (c === 0) return 'unchanged'
  if (i.unit === 'k') return `${c > 0 ? '+' : ''}${Math.round(c).toLocaleString('en-US')}k vs ${fmtIndicator(i, i.prev)}`
  return `${c > 0 ? '+' : ''}${c.toFixed(2)} pts vs ${fmtIndicator(i, i.prev)}`
}
