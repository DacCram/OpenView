import { useMemo, useState } from 'react'
import { eventsPath, type EventsResponse } from '../../lib/apiV2'
import type { DividendEvent } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { Freshness } from '../Freshness'
import { TickerLink } from '../TickerLink'
import { TickerLogo } from '../TickerLogo'
import { Empty, Section, SectionError, Skel } from '../macro/Panel'
import { CAL_KINDS, CAL_RANGES, buildCalendar, groupDays, type CalEvent, type CalKind, type CalRange } from './calendarUtil'
import { countdown, dayDiff, fmtDayHeading } from './eventsUtil'

type Res = EventsResponse & { dividends?: DividendEvent[] }
const KIND_LABEL: Record<CalKind, string> = { central: 'Central bank', data: 'Data release', earnings: 'Earnings', dividends: 'Dividend' }

function Row({ e }: { e: CalEvent }) {
  return (
    <div className="flex items-center gap-3 border-t border-line py-2 text-t13 first:border-t-0">
      <span className="w-[104px] shrink-0 text-t12 text-ink-3">{KIND_LABEL[e.kind]}</span>
      {e.symbol ? (
        <>
          <TickerLogo symbol={e.symbol} name={e.name} size={20} />
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <TickerLink symbol={e.symbol} className="font-semibold text-ink">{e.symbol}</TickerLink>
            <span className="min-w-0 truncate text-t12 text-ink-3">{e.name ?? ''}</span>
          </span>
        </>
      ) : <span className="min-w-0 flex-1 truncate text-ink" title={e.title}>{e.title}{e.region && <span className="ml-2 text-t12 text-ink-3">{e.region === 'UK' ? 'United Kingdom' : 'United States'}</span>}</span>}
      <span className="hidden shrink-0 text-right text-t12 text-ink-2 num sm:block">{e.symbol ? [e.title, e.detail].filter(Boolean).join(': ') : ''}</span>
    </div>
  )
}

/** Central banks, data releases, earnings and ex-dividend dates for watchlist + portfolio names. Grouped by day, filterable by kind and range. */
export function EventCalendar({ symbols }: { symbols: string[] }) {
  const [kinds, setKinds] = useState<CalKind[]>(['central', 'data', 'earnings', 'dividends'])
  const [days, setDays] = useState<CalRange>(30)
  const r = useApi<Res>(eventsPath(symbols), 600000)
  const now = Date.now()
  const events = useMemo(() => buildCalendar(r.data, { kinds, days }), [r.data, kinds, days])
  const groups = useMemo(() => groupDays(events), [events])
  const toggle = (k: CalKind) => setKinds((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]))
  const loading = r.loading && !r.data
  const failed = !r.data && !!r.error

  return (
    <Section id="events" title="Calendar" right={<Freshness meta={r.data ?? (r.error ? { error: r.error, stale: true } : null)} onRetry={r.reload} />}>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-3">
        <div className="flex flex-wrap gap-x-5 gap-y-1" role="group" aria-label="Event types">
          {CAL_KINDS.map((k) => (
            <label key={k.id} className={`flex cursor-pointer items-center gap-1.5 text-t12 ${kinds.includes(k.id) ? 'text-ink' : 'text-ink-3'}`}>
              <input type="checkbox" className="accent-[rgb(var(--accent))]" checked={kinds.includes(k.id)} onChange={() => toggle(k.id)} />{k.label}
            </label>
          ))}
        </div>
        <div className="flex gap-4" role="group" aria-label="Range">
          {CAL_RANGES.map((x) => (
            <button key={x.id} type="button" aria-pressed={days === x.id} onClick={() => setDays(x.id)}
              className={`relative py-0.5 text-t12 transition-colors ${days === x.id ? 'font-semibold text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
              {x.label}{days === x.id && <span aria-hidden className="absolute -bottom-px left-0 right-0 h-0.5 rounded-full bg-ink" />}
            </button>
          ))}
        </div>
      </div>
      {loading ? <div className="flex flex-col gap-2">{Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-8" />)}</div>
        : failed ? <SectionError msg="The calendar could not load." onRetry={r.reload} />
        : kinds.length === 0 ? <Empty>Choose at least one event type.</Empty>
        : groups.length === 0 ? <Empty>Nothing scheduled in this window{symbols.length === 0 ? '. Add symbols to a watchlist or your portfolio to see their earnings and dividends' : ''}.</Empty>
        : groups.map((g) => (
          <div key={g.key} className="pt-4 first:pt-0">
            <div className="flex items-baseline gap-3 pb-1">
              <h3 className="m-0 text-t13 font-semibold text-ink">{fmtDayHeading(g.date)}</h3>
              <span className="text-t12 text-ink-3">{countdown(dayDiff(g.date, now))}</span>
            </div>
            <div>{g.events.map((e) => <Row key={e.id} e={e} />)}</div>
          </div>
        ))}
    </Section>
  )
}
