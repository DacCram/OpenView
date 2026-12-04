import { useEffect, useState } from 'react'
import { useMedia } from '../../lib/hooks'
import { LONDON, NEW_YORK, clockIn, fmtCountdown, lseSession, usSession, type SessionInfo, type SessionState } from '../../lib/sessions'
import { Menu } from './Menu'

/** Ticks once per second, aligned to the wall clock. */
function useNow(stepMs = 1000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const tick = () => { setNow(new Date()); t = setTimeout(tick, stepMs - (Date.now() % stepMs) + 5) }
    t = setTimeout(tick, stepMs - (Date.now() % stepMs) + 5)
    return () => clearTimeout(t)
  }, [stepMs])
  return now
}

/** Session dot: filled accent = regular session open, amber = pre / after-hours, hollow = closed. (Green/red stay reserved for price data.) */
function SessionDot({ state }: { state: SessionState }) {
  const base = 'inline-block w-1.5 h-1.5 rounded-full shrink-0'
  if (state === 'open') return <span className={`${base} bg-accent`} aria-hidden />
  if (state === 'pre' || state === 'after') return <span className={`${base} bg-amber`} aria-hidden />
  return <span className={`${base} border border-ink-3`} aria-hidden />
}

function describe(name: string, s: SessionInfo, now: Date): string {
  const eta = fmtCountdown(s.nextChange.getTime() - now.getTime())
  const next = s.nextState === 'open' ? 'opens' : s.nextState === 'closed' ? 'closes' : s.nextState === 'pre' ? 'pre-market starts' : 'after-hours starts'
  return `${name} · ${s.label} · ${next} in ${eta}`
}

interface Row { id: string; name: string; tz: string; code: string; info: SessionInfo; hours: string }

function Details({ rows, now }: { rows: Row[]; now: Date }) {
  return (
    <div className="p-3 flex flex-col gap-3">
      {rows.map((r) => {
        const c = clockIn(now, r.tz)
        return (
          <div key={r.id}>
            <div className="flex items-center gap-2">
              <SessionDot state={r.info.state} />
              <span className="text-sm font-medium">{r.name}</span>
              <span className="flex-1" />
              <span className="num text-sm">{c.time}</span>
              <span className="text-2xs text-ink-3 w-7">{c.abbr}</span>
            </div>
            <div className="text-xs text-ink-2 mt-1 pl-3.5">{describe(r.code, r.info, now).split(' · ').slice(1).join(' · ')}</div>
            <div className="text-2xs text-ink-3 mt-0.5 pl-3.5">{r.hours}</div>
          </div>
        )
      })}
      <div className="text-2xs text-ink-3 border-t border-line pt-2">Regular sessions, excl. holidays.</div>
    </div>
  )
}

export function DualClock() {
  const now = useNow(1000)
  const wide = useMedia('(min-width: 1024px)')
  const lse = lseSession(now), us = usSession(now)
  const ldn = clockIn(now, LONDON, wide), nyc = clockIn(now, NEW_YORK, wide)
  const rows: Row[] = [
    { id: 'ldn', name: 'London · LSE', tz: LONDON, code: 'LSE', info: lse, hours: 'Mon-Fri 08:00-16:30 London time' },
    { id: 'nyc', name: 'New York · US', tz: NEW_YORK, code: 'US', info: us, hours: 'Mon-Fri pre 04:00-09:30, open 09:30-16:00, after 16:00-20:00 ET' },
  ]

  const Half = ({ code, c, s, name }: { code: string; c: { time: string; abbr: string }; s: SessionInfo; name: string }) => (
    <span className="tip tip-b inline-flex items-center gap-1.5">
      <span className="text-2xs font-semibold tracking-wider text-ink-3">{code}</span>
      <span className="num text-xs text-ink">{c.time}</span>
      {wide && <span className="text-2xs text-ink-3 w-6">{c.abbr}</span>}
      <SessionDot state={s.state} />
      <span className="tip-bubble !flex-col !items-start !gap-0.5 !py-1.5">
        <span className="font-semibold">{describe(name, s, now)}</span>
        <span className="text-ink-3">{c.abbr} · excl. holidays</span>
      </span>
    </span>
  )

  return (
    <Menu width={300} label="Market sessions" trigger={({ open }) => (
      <button type="button" aria-expanded={open} aria-label="Market clocks and sessions" className="flex items-center gap-3 h-7 px-2 rounded-ctl hover:bg-hover/[.06] transition-colors duration-120">
        <Half code="LDN" c={ldn} s={lse} name="LSE" />
        <span className="w-px h-3.5 bg-line-strong" aria-hidden />
        <Half code="NYC" c={nyc} s={us} name="US equities" />
      </button>
    )}>
      <Details rows={rows} now={now} />
    </Menu>
  )
}
