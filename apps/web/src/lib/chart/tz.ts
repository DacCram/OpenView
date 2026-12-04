export type TzId = 'UTC' | 'Europe/London' | 'America/New_York'
export const TIMEZONES: { id: TzId; label: string; short: string }[] = [
  { id: 'UTC', label: 'UTC', short: 'UTC' },
  { id: 'Europe/London', label: 'London', short: 'LON' },
  { id: 'America/New_York', label: 'New York', short: 'NYC' },
]
export const isTzId = (v: unknown): v is TzId => TIMEZONES.some((t) => t.id === v)

const cache = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = tz + JSON.stringify(opts)
  let f = cache.get(k)
  if (!f) { f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }); cache.set(k, f) }
  return f
}

export const formatClock = (ms: number, tz: TzId): string =>
  fmt(tz, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(ms)

/** Daily+ bars are dated: shifting by +12h makes the UTC calendar day match the exchange day for any zone. */
const DAY_SHIFT = 12 * 3600

export function formatAxisTime(t: number, tz: TzId, dailyPlus: boolean, kind: 'year' | 'month' | 'day' | 'time'): string {
  const ms = (dailyPlus ? t + DAY_SHIFT : t) * 1000
  const zone = dailyPlus ? 'UTC' : tz
  if (kind === 'year') return fmt(zone, { year: 'numeric' }).format(ms)
  if (kind === 'month') return fmt(zone, { month: 'short' }).format(ms)
  if (kind === 'day' || dailyPlus) return fmt(zone, { day: 'numeric', month: 'short' }).format(ms)
  return fmt(zone, { hour: '2-digit', minute: '2-digit', hour12: false }).format(ms)
}

export function formatCrosshairTime(t: number, tz: TzId, dailyPlus: boolean): string {
  if (dailyPlus) return fmt('UTC', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format((t + DAY_SHIFT) * 1000)
  return fmt(tz, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(t * 1000)
}
