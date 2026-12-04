import { useMemo } from 'react'
import { eventsPath, type EventsResponse } from '../../lib/apiV2'
import { useApi } from '../../lib/hooks'
import { selectSymbol } from '../../lib/selectSymbol'
import { TickerLogo } from '../TickerLogo'
import { Empty, Section, SectionError, SeeAll, Skel } from '../macro/Panel'
import { countdown, dayDiff, fmtDayHeading, fmtEventDate, groupByDay, mergeEvents, timeLabel, type RadarEvent } from './eventsUtil'

const Region = ({ r }: { r?: string }) => (r ? <span className="text-[10.5px] font-semibold tracking-wide text-ink-3 shrink-0">{r}</span> : null)

function CompactRow({ e }: { e: RadarEvent }) {
  const isE = e.kind === 'earnings'
  const inner = (
    <>
      <span className="mv-num text-[11.5px] text-ink-3 w-[44px] shrink-0 uppercase">{fmtEventDate(e.date)}</span>
      {isE ? <TickerLogo symbol={e.symbol!} name={e.name} size={20} /> : <span className="w-[20px] shrink-0 text-center text-ink-3" aria-hidden>◷</span>}
      <span className="text-[13px] leading-[17px] text-ink min-w-0 flex-1 line-clamp-2" title={isE ? undefined : e.title}>{isE ? <><span className="font-semibold">{e.symbol}</span> earnings</> : e.short ?? e.title}</span>
      {isE ? <span className="text-[10.5px] text-ink-3 shrink-0">{timeLabel(e.time ?? null) ?? ''}</span> : <Region r={e.region} />}
    </>
  )
  return isE
    ? <button type="button" onClick={() => selectSymbol(e.symbol!)} className="ed-row !py-2">{inner}</button>
    : <div className="ed-row !py-2 !cursor-default hover:!bg-transparent">{inner}</div>
}

function FullRow({ e, now }: { e: RadarEvent; now: number }) {
  const isE = e.kind === 'earnings'
  const body = (
    <>
      {isE && <TickerLogo symbol={e.symbol!} name={e.name} size={26} />}
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-ink line-clamp-2" title={isE ? undefined : e.title}>{isE ? <><span className="font-semibold">{e.symbol}</span>{e.name ? <span className="text-ink-3"> · {e.name}</span> : null}</> : e.short ?? e.title}</div>
        <div className="text-[11px] text-ink-3 truncate">
          {isE ? [timeLabel(e.time ?? null), e.epsEstimate != null ? `EPS est ${e.epsEstimate.toFixed(2)}` : null].filter(Boolean).join(' · ') || 'Earnings' : `${e.region === 'UK' ? 'United Kingdom' : 'United States'} · ${e.kind.toUpperCase()}`}
        </div>
      </div>
      <span className="text-[11.5px] text-ink-3 shrink-0 mv-num">{countdown(dayDiff(e.date, now))}</span>
    </>
  )
  return isE ? <button type="button" onClick={() => selectSymbol(e.symbol!)} className="ed-row !py-2">{body}</button> : <div className="ed-row !py-2 !cursor-default hover:!bg-transparent">{body}</div>
}

function Column({ title, events, empty, now }: { title: string; events: RadarEvent[]; empty: string; now: number }) {
  const groups = groupByDay(events)
  return (
    <div className="min-w-0">
      <div className="mv-label pt-3 pb-1">{title}</div>
      {groups.length === 0 ? <Empty>{empty}</Empty> : groups.map((g) => (
        <div key={g.key} className="pt-2">
          <div className="text-[11px] font-semibold text-ink-2 pb-0.5">{fmtDayHeading(g.date)}</div>
          <div>{g.events.map((e) => <FullRow key={e.id} e={e} now={now} />)}</div>
        </div>
      ))}
    </div>
  )
}

/** Upcoming earnings (for `symbols`) + curated macro dates. `compact` = next ~6 merged by date (Dashboard); else two columns. */
export function EventRadar({ symbols, compact }: { symbols: string[]; compact?: boolean }) {
  const key = useMemo(() => [...new Set(symbols.map((s) => s.toUpperCase()))].sort().join(','), [symbols])
  const r = useApi<EventsResponse>(eventsPath(key ? key.split(',') : []), 600000)
  const now = Date.now()
  const merged = useMemo(() => mergeEvents(r.data, Date.now()), [r.data])
  const loading = r.loading && !r.data
  const failed = !r.data && !!r.error

  if (compact) {
    const list = merged.slice(0, 6)
    return (
      <Section title="Event radar" right={<SeeAll to="/m#events">Calendar</SeeAll>}>
        {loading ? <div className="flex flex-col gap-2 pt-2">{Array.from({ length: 5 }, (_, i) => <Skel key={i} className="h-[30px]" />)}</div>
          : failed ? <SectionError msg="Event calendar unavailable" onRetry={r.reload} />
          : list.length === 0 ? <Empty>No upcoming earnings for your watchlist and no scheduled macro events in the calendar.</Empty>
          : <div className="ed-rows">{list.map((e) => <CompactRow key={e.id} e={e} />)}</div>}
      </Section>
    )
  }
  const earnings = merged.filter((e) => e.kind === 'earnings').slice(0, 10), macro = merged.filter((e) => e.kind === 'macro').slice(0, 8)
  return (
    <Section id="events" title="Event radar" right={<span className="text-[11.5px] text-ink-3">Earnings for your watchlist · FOMC, CPI, jobs, BoE</span>}>
      {loading ? <div className="grid gap-6 md:grid-cols-2 pt-3"><Skel className="h-[200px]" /><Skel className="h-[200px]" /></div>
        : failed ? <SectionError msg="Event calendar unavailable" onRetry={r.reload} />
        : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12">
            <Column title="Earnings" events={earnings} now={now} empty={symbols.length === 0 ? 'Add symbols to a watchlist to see their earnings dates.' : 'No upcoming earnings in the next 60 days for your watchlist.'} />
            <Column title="Macro" events={macro} now={now} empty="No scheduled macro events in the calendar." />
          </div>
        )}
    </Section>
  )
}
