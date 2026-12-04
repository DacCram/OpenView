/**
 * Market session clocks (pure functions, no globals). Public holidays are out of scope (excl. holidays).
 *  - LSE:  Mon-Fri 08:00-16:30 Europe/London  -> open | closed
 *  - US equities: Mon-Fri America/New_York: pre 04:00-09:30, open 09:30-16:00, after 16:00-20:00, else closed
 * All schedule maths happens in the exchange's local wall-clock time, so DST shifts are handled by Intl, never by fixed UTC offsets.
 */
export type SessionState = 'open' | 'pre' | 'after' | 'closed'
export interface SessionInfo {
  state: SessionState
  label: string
  /** instant at which `state` next changes (always in the future) */
  nextChange: Date
  /** the state that begins at `nextChange` */
  nextState: SessionState
}

export const LONDON = 'Europe/London'
export const NEW_YORK = 'America/New_York'

interface Parts { y: number; mo: number; d: number; h: number; mi: number; s: number; dow: number }

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' })
    fmtCache.set(tz, f)
  }
  return f
}
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(date: Date, tz: string): Parts {
  const o: Record<string, string> = {}
  for (const p of formatter(tz).formatToParts(date)) o[p.type] = p.value
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, dow: DOW[o.weekday] ?? 0 }
}

/** UTC instant for a wall-clock time in `tz` (resolves DST by fixed-point iteration). */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, tz: string): Date {
  const want = Date.UTC(y, mo - 1, d, h, mi, 0)
  let guess = want
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), tz)
    const got = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s)
    const diff = want - got
    if (diff === 0) break
    guess += diff
  }
  return new Date(guess)
}

interface Boundary { min: number; state: SessionState }
/** Ascending local minutes-of-day at which the state changes on a trading weekday, with the state that STARTS there. */
interface Schedule { tz: string; before: SessionState; bounds: Boundary[] }

const LSE: Schedule = { tz: LONDON, before: 'closed', bounds: [{ min: 8 * 60, state: 'open' }, { min: 16 * 60 + 30, state: 'closed' }] }
const US: Schedule = { tz: NEW_YORK, before: 'closed', bounds: [{ min: 4 * 60, state: 'pre' }, { min: 9 * 60 + 30, state: 'open' }, { min: 16 * 60, state: 'after' }, { min: 20 * 60, state: 'closed' }] }

const LABEL: Record<SessionState, string> = { open: 'Open', pre: 'Pre-market', after: 'After-hours', closed: 'Closed' }

function evaluate(now: Date, sch: Schedule): SessionInfo {
  const p = zonedParts(now, sch.tz)
  const minNow = p.h * 60 + p.mi + p.s / 60
  const weekday = p.dow >= 1 && p.dow <= 5
  let state: SessionState = sch.before
  if (weekday) for (const b of sch.bounds) if (minNow >= b.min) state = b.state

  // next boundary strictly after `now`: scan today then following days (calendar arithmetic on the local date)
  for (let add = 0; add < 8; add++) {
    const day = new Date(Date.UTC(p.y, p.mo - 1, p.d + add))
    const dow = day.getUTCDay()
    if (dow < 1 || dow > 5) continue
    for (const b of sch.bounds) {
      const at = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), Math.floor(b.min / 60), b.min % 60, sch.tz)
      if (at.getTime() > now.getTime()) return { state, label: LABEL[state], nextChange: at, nextState: b.state }
    }
  }
  /* unreachable: a boundary always exists within 8 days */
  return { state, label: LABEL[state], nextChange: new Date(now.getTime() + 864e5), nextState: state }
}

export const lseSession = (now: Date): SessionInfo => evaluate(now, LSE)
export const usSession = (now: Date): SessionInfo => evaluate(now, US)

/** "2h 14m", "45m", "3d 4h" for a positive duration in ms. */
export function fmtCountdown(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000))
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${mm}m`
  return `${mm}m`
}

const clockFmt = new Map<string, Intl.DateTimeFormat>()
/** HH:MM:SS (24h) in a time zone, plus the zone abbreviation (GMT/BST, EST/EDT). */
export function clockIn(now: Date, tz: string, seconds = true): { time: string; abbr: string } {
  let f = clockFmt.get(`${tz}|${seconds}`)
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' as const } : {}), timeZoneName: 'short' })
    clockFmt.set(`${tz}|${seconds}`, f)
  }
  let time = '', abbr = ''
  const parts = f.formatToParts(now)
  const h = parts.find((x) => x.type === 'hour')?.value ?? '00'
  const m = parts.find((x) => x.type === 'minute')?.value ?? '00'
  const s = parts.find((x) => x.type === 'second')?.value
  time = seconds ? `${h}:${m}:${s ?? '00'}` : `${h}:${m}`
  abbr = parts.find((x) => x.type === 'timeZoneName')?.value ?? ''
  // en-GB renders New York as "GMT-5"/"GMT-4"; normalise to the familiar US abbreviations
  if (tz === NEW_YORK) abbr = /-4$/.test(abbr) ? 'EDT' : /-5$/.test(abbr) ? 'EST' : abbr
  if (tz === LONDON) abbr = abbr === 'GMT+1' ? 'BST' : abbr
  return { time, abbr }
}
