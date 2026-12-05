import { P, type PolyEvent, type PolyPin } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { Skeleton } from '../ui'
import { fmtPp, fmtProb, fmtVolume } from './computeLogic'
import { CardBody, CardFoot, ProbBar } from './parts'

/** Generic pinned market. Binary: one big probability and its 24h shift. Multi-outcome: the five most likely outcomes. */
export function EventCard({ pin }: { pin: PolyPin }) {
  const slug = pin.ref
  const api = useApi<PolyEvent>(slug ? P.polyEvent(slug) : null, 180000)
  const d = api.data
  const titleFallback = typeof pin.config.title === 'string' ? pin.config.title : slug ?? 'Market'
  const sorted = d ? [...d.markets].sort((a, b) => b.probability - a.probability) : []
  const yes = d ? d.markets.find((m) => /^yes$/i.test(m.label)) ?? d.markets[0] : null
  return (
    <section aria-label={d?.title ?? titleFallback} className="mt-[var(--gap)] pt-5 border-t border-line">
      <h3 className="text-t15 font-semibold leading-snug">{d?.title ?? titleFallback}</h3>
      <CardBody loading={api.loading} error={api.error} hasData={!!d} onRetry={api.reload} skeleton={<div className="pt-3"><Skeleton className="w-24 h-8" /><Skeleton className="w-full h-4 mt-3" /></div>}>
        {d && d.kind === 'binary' && yes && (
          <div className="mt-3 flex items-baseline gap-3">
            <span className="num font-semibold tracking-[-0.02em]" style={{ fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', fontSize: 'var(--fig-lg)' }}>{fmtProb(yes.probability)}</span>
            <span className="text-t13 text-ink-2">chance</span>
            <span className="num text-t12 text-ink-3" title="Change in the last 24 hours">{fmtPp(yes.change24h)}</span>
          </div>
        )}
        {d && d.kind === 'multi' && (
          <ul className="mt-3 space-y-3">
            {sorted.slice(0, 5).map((m, i) => (
              <li key={m.id} className="grid grid-cols-[minmax(0,8rem)_1fr_3rem_4.5rem] sm:grid-cols-[10rem_1fr_3.25rem_5rem] items-center gap-x-3">
                <span className="text-t13 text-ink-2 truncate" title={m.label}>{m.label}</span>
                <ProbBar p={m.probability} strong={i === 0} />
                <span className="num text-t13 text-right">{fmtProb(m.probability)}</span>
                <span className="num text-t12 text-ink-3 text-right">{fmtPp(m.change24h)}</span>
              </li>
            ))}
          </ul>
        )}
        {d && <p className="mt-3 text-t12 text-ink-3 num">Volume {fmtVolume(d.volume)}, last 24h {fmtVolume(d.volume24h)}</p>}
        <CardFoot meta={d ? { asOf: d.asOf, source: d.source, stale: d.stale || !!api.error, error: api.error ?? d.error } : null} url={d?.url} onRetry={api.reload} />
      </CardBody>
    </section>
  )
}
