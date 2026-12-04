import { useEffect, useState, type KeyboardEvent } from 'react'
import type { PredictionMarket } from '../../lib/apiV2'
import { ProbabilityHistory } from './ProbabilityHistory'
import { catLabel, endsIn, fmtProb, fmtUsd, isBinary, topOutcomes, yesProbOf } from './oddsUtil'

const SRC_LABEL = { polymarket: 'Polymarket', kalshi: 'Kalshi' } as const
const srcLabel = (s: PredictionMarket['source']) => SRC_LABEL[s] ?? 'Market'

/** Source as plain muted text (no badge). Name kept for existing imports. */
export function SourceBadge({ source }: { source: PredictionMarket['source'] }) {
  return <span className="text-[10.5px] text-ink-3">{srcLabel(source)}</span>
}

/** True after first paint so width transitions animate from 0 on mount. */
function useMounted(): boolean {
  const [m, setM] = useState(false)
  useEffect(() => { const id = requestAnimationFrame(() => setM(true)); return () => cancelAnimationFrame(id) }, [])
  return m
}

const Track = ({ p, on, delay = 0, strong = true }: { p: number; on: boolean; delay?: number; strong?: boolean }) => (
  <div className="h-[3px] rounded-full overflow-hidden bg-ink/10">
    <div className="h-full rounded-full mv-bar-fill" style={{ width: on ? `${Math.max(0, Math.min(1, p)) * 100}%` : '0%', background: strong ? 'rgb(var(--blue))' : 'rgb(var(--ink-3))', transitionDelay: `${delay}ms` }} />
  </div>
)

export function ProbBar({ m, outcomes = 3, compact = false }: { m: PredictionMarket; outcomes?: number; compact?: boolean }) {
  const on = useMounted()
  if (isBinary(m)) {
    const yes = Math.max(0, Math.min(1, yesProbOf(m) ?? 0))
    return (
      <div>
        <div className="flex items-baseline justify-between mv-num mb-1.5">
          <span className={`${compact ? 'text-[15px]' : 'text-[20px]'} font-semibold tracking-tight text-ink`}>{fmtProb(yes)}<span className="text-[11px] font-medium text-ink-3 ml-1.5">Yes</span></span>
          <span className="text-[11px] text-ink-3">No {fmtProb(1 - yes)}</span>
        </div>
        <Track p={yes} on={on} />
      </div>
    )
  }
  const top = topOutcomes(m, outcomes)
  if (!top.length) return <div className="text-[11.5px] text-ink-3">No odds</div>
  return (
    <div className="flex flex-col gap-1.5">
      {top.map((o, i) => (
        <div key={o.label} className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 text-[11.5px] mb-1">
            <span className={`truncate ${i === 0 ? 'text-ink' : 'text-ink-2'}`}>{o.label}</span>
            <span className={`mv-num shrink-0 font-semibold ${i === 0 ? 'text-ink' : 'text-ink-2'}`}>{fmtProb(o.probability)}</span>
          </div>
          <Track p={o.probability} on={on} delay={i * 80} strong={i === 0} />
        </div>
      ))}
    </div>
  )
}

const OutLink = ({ url, label = 'Open' }: { url: string; label?: string }) => (
  <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="ed-link">{label} <span aria-hidden>↗</span></a>
)

const dateStr = (t: number | null) => (t == null ? '—' : new Date(t * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }))

/**
 * variant 'card' = grid item (hairline top, no box); 'row' = dense list item (right-rail panel).
 * expandable => click reveals the probability history + stats; otherwise the whole item is an outbound link.
 */
export function PredictionCard({ m, variant = 'card', expandable = true }: { m: PredictionMarket; variant?: 'card' | 'row'; expandable?: boolean }) {
  const [open, setOpen] = useState(false)
  const row = variant === 'row'
  const toggle = () => expandable && setOpen((o) => !o)
  const onKey = (e: KeyboardEvent) => { if (expandable && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); toggle() } }

  const body = (
    <>
      <div className="flex items-center gap-1.5 min-w-0 mb-1.5 text-[10.5px] text-ink-3">
        <span className="uppercase tracking-[.08em] font-semibold">{srcLabel(m.source)}</span>
        {m.category && <><span aria-hidden>·</span><span>{catLabel(m.category)}</span></>}
        <span className="ml-auto mv-num shrink-0" title="Time until resolution">ends {endsIn(m.endDate)}</span>
      </div>
      <div className={`font-medium leading-snug text-ink ${row ? 'text-[12.5px]' : 'text-[13.5px] min-h-[2.75em]'}`} style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={m.title}>{m.title}</div>
      <div className="mt-2.5"><ProbBar m={m} compact={row} outcomes={row ? 2 : 3} /></div>
      <div className="flex items-center justify-between mt-2.5 text-[11px]">
        <span className="text-ink-3">24h vol <span className="mv-num text-ink-2">{fmtUsd(m.volume24h)}</span></span>
        {expandable ? <span className="text-ink-3" aria-hidden>{open ? 'Hide ▴' : 'Odds history ▾'}</span> : <span className="text-ink-2" aria-hidden>Open ↗</span>}
      </div>
    </>
  )

  const shell = `block min-w-0 border-t border-line ${row ? 'pt-2.5 pb-2' : 'pt-3 pb-1'}`
  if (!expandable) return <a href={m.url} target="_blank" rel="noopener noreferrer" className={`${shell} no-underline text-inherit`}>{body}</a>
  return (
    <div className={shell}>
      <div role="button" tabIndex={0} aria-expanded={open} onClick={toggle} onKeyDown={onKey} className="cursor-pointer outline-none rounded-sm">{body}</div>
      {open && (
        <div className="mv-expand mt-2.5 pt-2.5 border-t border-line">
          <ProbabilityHistory id={m.id} height={row ? 70 : 84} />
          <div className="grid grid-cols-3 gap-2 mt-2.5 text-[11px]">
            <div><div className="mv-label !text-[9.5px]">24h vol</div><div className="mv-num text-ink">{fmtUsd(m.volume24h)}</div></div>
            <div><div className="mv-label !text-[9.5px]">Liquidity</div><div className="mv-num text-ink">{fmtUsd(m.liquidity)}</div></div>
            <div><div className="mv-label !text-[9.5px]">Ends</div><div className="mv-num text-ink">{dateStr(m.endDate)}</div></div>
          </div>
          <div className="mt-2 flex justify-end"><OutLink url={m.url} label={`View on ${srcLabel(m.source)}`} /></div>
        </div>
      )}
    </div>
  )
}

/** Dense single-link row (Dashboard pulse): title, lead probability, thin bar; source + volume as small text. */
export function PredictionMini({ m }: { m: PredictionMarket }) {
  const on = useMounted()
  const bin = isBinary(m)
  const lead = bin ? { label: 'Yes', probability: yesProbOf(m) ?? 0 } : topOutcomes(m, 1)[0]
  const p = Math.max(0, Math.min(1, lead?.probability ?? 0))
  return (
    <a href={m.url} target="_blank" rel="noopener noreferrer" className="ed-row !items-start !gap-4" title={m.title}>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] leading-snug text-ink line-clamp-2">{m.title}</div>
        <div className="mt-1.5"><Track p={p} on={on} /></div>
        <div className="mt-1 text-[10.5px] text-ink-3 truncate">{srcLabel(m.source)} · {fmtUsd(m.volume24h)} 24h · ends {endsIn(m.endDate)}</div>
      </div>
      <div className="text-right shrink-0 pt-px">
        <div className="mv-num text-[17px] font-semibold tracking-tight text-ink">{fmtProb(p)}</div>
        <div className="text-[10.5px] text-ink-3 max-w-[84px] truncate">{bin ? 'Yes' : lead?.label ?? ''}</div>
      </div>
    </a>
  )
}
