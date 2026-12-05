import type { EarningsEvent, MacroEvent } from '../../lib/apiV2'
import type { DividendEvent } from '../../lib/apiV4'
import { dayDiff, isUpcoming, shortMacroTitle } from './eventsUtil'

export type CalKind = 'central' | 'data' | 'earnings' | 'dividends'
export const CAL_KINDS: readonly { id: CalKind; label: string }[] = [
  { id: 'central', label: 'Central banks' }, { id: 'data', label: 'Data' }, { id: 'earnings', label: 'Earnings' }, { id: 'dividends', label: 'Dividends' },
]
export const CAL_RANGES = [{ id: 14, label: '2 weeks' }, { id: 30, label: '1 month' }, { id: 90, label: '3 months' }] as const
export type CalRange = (typeof CAL_RANGES)[number]['id']

export interface CalEvent {
  id: string; kind: CalKind; date: number; title: string
  symbol?: string; name?: string | null; region?: string; /** short secondary text: timing, estimate, amount */ detail?: string
}
export interface CalendarInput { earnings?: EarningsEvent[]; macro?: MacroEvent[]; dividends?: DividendEvent[] }

const CENTRAL = new Set(['fomc', 'boe', 'ecb', 'boj', 'snb', 'rba', 'boc'])
export const macroKindToCal = (kind: string): CalKind => (CENTRAL.has(kind.toLowerCase()) ? 'central' : 'data')

const CENTRAL_TITLE: Record<string, string> = { fomc: 'FOMC rate decision', boe: 'Bank of England rate decision', ecb: 'ECB rate decision' }
export function macroTitle(m: Pick<MacroEvent, 'kind' | 'title'>): string {
  return CENTRAL_TITLE[m.kind.toLowerCase()] ?? shortMacroTitle(m.kind, m.title)
}
const timing = (t: EarningsEvent['time']): string | null => (t === 'bmo' ? 'Before open' : t === 'amc' ? 'After close' : null)

/** Build the calendar: map each source to CalEvent, keep selected kinds inside [today, today + days], soonest first (stable tie order). */
export function buildCalendar(res: CalendarInput | null | undefined, opts: { kinds: readonly CalKind[]; days: number; now?: number }): CalEvent[] {
  if (!res) return []
  const now = opts.now ?? Date.now()
  const want = new Set(opts.kinds)
  const out: CalEvent[] = []
  for (const m of res.macro ?? []) out.push({ id: `m:${m.date}:${m.title}`, kind: macroKindToCal(m.kind), date: m.date, title: macroTitle(m), region: m.region })
  for (const e of res.earnings ?? []) {
    const bits = [timing(e.time), e.epsEstimate != null ? `EPS est ${e.epsEstimate.toFixed(2)}` : null].filter(Boolean)
    out.push({ id: `e:${e.symbol}:${e.date}`, kind: 'earnings', date: e.date, title: 'Earnings', symbol: e.symbol, name: e.name, detail: bits.join(', ') || undefined })
  }
  for (const d of res.dividends ?? []) {
    out.push({ id: `d:${d.symbol}:${d.exDate}`, kind: 'dividends', date: d.exDate, title: 'Ex-dividend', symbol: d.symbol, name: d.name, detail: d.amount != null ? `${d.amount.toFixed(d.amount < 1 ? 4 : 2)} per share${d.payDate ? `, pays ${new Date(d.payDate * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : ''}` : undefined })
  }
  const order: Record<CalKind, number> = { central: 0, data: 1, earnings: 2, dividends: 3 }
  return out
    .filter((e) => want.has(e.kind) && isUpcoming(e.date, now) && dayDiff(e.date, now) <= opts.days)
    .sort((a, b) => a.date - b.date || order[a.kind] - order[b.kind] || (a.symbol ?? a.title).localeCompare(b.symbol ?? b.title))
}

export interface CalDay { key: string; date: number; events: CalEvent[] }
export function groupDays(events: readonly CalEvent[]): CalDay[] {
  const out: CalDay[] = []
  for (const e of events) {
    const d = new Date(e.date * 1000)
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`
    const last = out[out.length - 1]
    if (last && last.key === key) last.events.push(e); else out.push({ key, date: e.date, events: [e] })
  }
  return out
}

/** Union of symbols from every watchlist and the portfolio: upper-cased, unique, sorted, capped (keeps the request URL short). */
export function calendarSymbols(lists: readonly (readonly string[])[], portfolio: readonly string[], cap = 150): string[] {
  const set = new Set<string>()
  for (const l of lists) for (const s of l) if (s && !s.startsWith('^') && !s.endsWith('=F') && !s.endsWith('=X') && !/-USD$/i.test(s)) set.add(s.toUpperCase())
  for (const s of portfolio) if (s) set.add(s.toUpperCase())
  return [...set].sort().slice(0, cap)
}
