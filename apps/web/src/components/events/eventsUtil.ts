import type { EarningsEvent, EventsResponse, MacroEvent } from '../../lib/apiV2'

export interface RadarEvent {
  id: string; kind: 'earnings' | 'macro'; date: number; title: string; short?: string
  symbol?: string; name?: string | null; region?: MacroEvent['region']; time?: EarningsEvent['time']; epsEstimate?: number | null
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY = 86400000

/** Calendar-day difference between an event date (unix sec, calendar date in UTC) and the viewer's local today. */
export function dayDiff(dateSec: number, nowMs: number = Date.now()): number {
  const e = new Date(dateSec * 1000), n = new Date(nowMs)
  return Math.round((Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / DAY)
}

export function countdown(days: number): string {
  if (days <= 0) return days === 0 ? 'today' : `${-days}d ago`
  if (days === 1) return 'tomorrow'
  if (days < 14) return `in ${days} days`
  if (days < 60) return `in ${Math.round(days / 7)} weeks`
  return `in ${Math.round(days / 30)} months`
}

export const fmtEventDate = (sec: number): string => { const d = new Date(sec * 1000); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}` }
export const fmtDayHeading = (sec: number): string => { const d = new Date(sec * 1000); return `${DOW[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}` }
export const timeLabel = (t: EarningsEvent['time']): string | null => (t === 'bmo' ? 'before open' : t === 'amc' ? 'after close' : null)

const SHORT_KIND: Record<string, string> = { NFP: 'Nonfarm Payrolls', CPI: 'CPI', FOMC: 'FOMC rate decision', BOE: 'BoE rate decision' }
/** Compact label for known macro kinds ("US Nonfarm Payrolls / Employment Situation (Nov 2026)" -> "Nonfarm Payrolls (Nov 2026)"); falls back to the full title. */
export function shortMacroTitle(kind: string, title: string): string {
  const base = SHORT_KIND[kind.toUpperCase()]
  if (!base) return title
  const ref = kind.toUpperCase() === 'FOMC' || kind.toUpperCase() === 'BOE' ? null : /\(([^)]*\d{4}[^)]*)\)\s*$/.exec(title)?.[1]
  return ref ? `${base} (${ref})` : base
}

/**
 * Still upcoming? Timestamps with a real time of day must be >= now. Date-only placeholders (00:00 or 12:00 UTC) stay
 * on the radar through the end of that UTC day.
 */
export function isUpcoming(dateSec: number, nowMs: number = Date.now()): boolean {
  const tod = ((dateSec % 86400) + 86400) % 86400
  if (tod === 0 || tod === 43200) return nowMs < (dateSec - tod + 86400) * 1000
  return dateSec * 1000 >= nowMs
}

/** Earnings + macro -> one list, upcoming only (past events dropped), soonest first; stable on ties (macro before earnings). */
export function mergeEvents(res: Pick<EventsResponse, 'earnings' | 'macro'> | null | undefined, nowMs: number = Date.now(), limit = Infinity): RadarEvent[] {
  if (!res) return []
  const out: RadarEvent[] = []
  for (const m of res.macro ?? []) out.push({ id: `m:${m.date}:${m.title}`, kind: 'macro', date: m.date, title: m.title, short: shortMacroTitle(m.kind, m.title), region: m.region })
  for (const e of res.earnings ?? []) out.push({ id: `e:${e.symbol}:${e.date}`, kind: 'earnings', date: e.date, title: `${e.symbol} earnings`, symbol: e.symbol, name: e.name, time: e.time, epsEstimate: e.epsEstimate })
  return out.filter((e) => isUpcoming(e.date, nowMs)).sort((a, b) => a.date - b.date || (a.kind === b.kind ? a.title.localeCompare(b.title) : a.kind === 'macro' ? -1 : 1)).slice(0, limit)
}

export interface DayGroup { key: string; date: number; events: RadarEvent[] }
/** Group (already sorted) events by calendar day. */
export function groupByDay(events: RadarEvent[]): DayGroup[] {
  const out: DayGroup[] = []
  for (const e of events) {
    const d = new Date(e.date * 1000)
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`
    const last = out[out.length - 1]
    if (last && last.key === key) last.events.push(e); else out.push({ key, date: e.date, events: [e] })
  }
  return out
}
