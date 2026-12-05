import { useEffect, useState } from 'react'
import { useMedia } from '../../lib/hooks'
import { LONDON, NEW_YORK, clockIn, fmtCountdown, lseSession, usSession, type SessionInfo, type SessionState } from '../../lib/sessions'
import { sessionShort } from './clockLogic'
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

/** Session dot: accent = regular session open, amber = pre / after, hollow = closed. (Green/red stay reserved for price data.) */
function SessionDot({ state }: { state: SessionState }) {
  const base = 'inline-block w-1.5 h-1.5 rounded-full shrink-0'
  if (state === 'open') return <span className={`${base} bg-accent`} aria-hidden />
  if (state === 'pre' || state === 'after') return <span className={`${base} bg-amber`} aria-hidden />
  return <span className={`${base} border border-ink-3`} aria-hidden />
}

function nextLine(s: SessionInfo, now: Date): string {
  const eta = fmtCountdown(s.nextChange.getTime() - now.getTime())
  const next = s.nextState === 'open' ? 'Opens' : s.nextState === 'closed' ? 'Closes' : s.nextState === 'pre' ? 'Pre-market starts' : 'After-hours starts'
  return `${next} in ${eta}`
}

interface Row { id: string; name: string; tz: string; info: SessionInfo; hours: string }

function Details({ rows, now }: { rows: Row[]; now: Date }) {
  return (
    <div className="p-4 flex flex-col gap-4">
      {rows.map((r) => {
        const c = clockIn(now, r.tz)
        return (
          <div key={r.id}>
            <div className="flex items-baseline gap-2">
              <span className="text-t13 font-medium">{r.name}</span>
              <span className="flex-1" />
              <span className="num text-t13">{c.time}</span>
              <span className="text-t11 text-ink-3 w-7">{c.abbr}</span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-t12 text-ink-2"><SessionDot state={r.info.state} />{r.info.label}<span className="text-ink-3">{nextLine(r.info, now)}</span></div>
            <div className="text-t11 text-ink-3 mt-1">{r.hours}</div>
          </div>
        )
      })}
      <div className="text-t11 text-ink-3 border-t border-line pt-3">Regular sessions, holidays not shown.</div>
    </div>
  )
}

export function DualClock() {
  const now = useNow(1000)
  const wide = useMedia('(min-width: 1280px)')
  const mid = useMedia('(min-width: 1024px)')
  const lse = lseSession(now), us = usSession(now)
  const ldn = clockIn(now, LONDON, mid), nyc = clockIn(now, NEW_YORK, mid)
  const rows: Row[] = [
    { id: 'ldn', name: 'London', tz: LONDON, info: lse, hours: 'Open 08:00 to 16:30, Monday to Friday' },
    { id: 'nyc', name: 'New York', tz: NEW_YORK, info: us, hours: 'Pre 04:00, open 09:30, after 16:00 to 20:00 ET, Monday to Friday' },
  ]

  const Half = ({ code, c, s }: { code: string; c: { time: string }; s: SessionInfo }) => (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="text-t11 font-medium text-ink-3">{code}</span>
      <span className="num text-t12 text-ink">{c.time}</span>
      <SessionDot state={s.state} />
      {wide && <span className="text-t11 text-ink-3 w-10">{sessionShort(s.state)}</span>}
    </span>
  )

  return (
    <Menu width={320} label="Market sessions" trigger={({ open }) => (
      <button type="button" aria-expanded={open} aria-label={`Market clocks. London ${sessionShort(lse.state)}, New York ${sessionShort(us.state)}`}
        className="flex items-center gap-3 h-7 px-2 rounded-ctl hover:bg-hover/[.06] transition-colors duration-120">
        <Half code="LDN" c={ldn} s={lse} />
        <span className="w-px h-3.5 bg-line-strong" aria-hidden />
        <Half code="NYC" c={nyc} s={us} />
      </button>
    )}>
      <Details rows={rows} now={now} />
    </Menu>
  )
}
