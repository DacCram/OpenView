import { P, type FomcResponse } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { Skeleton } from '../ui'
import { fmtPp, fmtProb, fmtVolume } from './computeLogic'
import { CardBody, CardFoot, ProbBar } from './parts'

const fmtDate = (t: number | null): string => (t ? new Date(t * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '')

/** Next FOMC decision: probability of each outcome with its 24h shift. */
export function FomcCard() {
  const api = useApi<FomcResponse>(P.fomc, 180000)
  const d = api.data
  const lead = d ? d.outcomes.reduce((b, o) => (o.probability > b ? o.probability : b), 0) : 0
  return (
    <section aria-label="Next FOMC decision" className="mt-[var(--gap)] pt-5 border-t border-line">
      <h3 className="text-t15 font-semibold">Next FOMC</h3>
      <CardBody loading={api.loading} error={api.error} hasData={!!d} onRetry={api.reload} skeleton={<div className="pt-3 space-y-3">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="w-full h-5" />)}</div>}>
        {d && (
          <>
            <p className="text-t13 text-ink-2 mt-0.5">{d.title}{d.meetingDate ? <span className="text-ink-3">{`, ${fmtDate(d.meetingDate)}`}</span> : null}</p>
            <ul className="mt-4 space-y-3">
              {d.outcomes.map((o) => (
                <li key={o.key} className="grid grid-cols-[minmax(0,7.5rem)_1fr_3rem_4.5rem] sm:grid-cols-[8.5rem_1fr_3.25rem_5rem] items-center gap-x-3">
                  <span className="text-t13 text-ink-2 truncate">{o.label}</span>
                  <ProbBar p={o.probability} strong={o.probability === lead} />
                  <span className="num text-t13 text-right">{fmtProb(o.probability)}</span>
                  <span className="num text-t12 text-ink-3 text-right" title="Change in the last 24 hours">{fmtPp(o.change24h)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-t12 text-ink-3 num">Volume {fmtVolume(d.volume)}, last 24h {fmtVolume(d.volume24h)}</p>
          </>
        )}
        <CardFoot meta={d ? { asOf: d.asOf, source: d.source, stale: d.stale || !!api.error, error: api.error ?? d.error } : null} url={d?.url} onRetry={api.reload} />
      </CardBody>
    </section>
  )
}
