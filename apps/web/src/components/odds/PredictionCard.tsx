import { useEffect, useState, type KeyboardEvent } from 'react'
import type { PredictionMarket } from '../../lib/apiV2'
import { ProbabilityHistory } from './ProbabilityHistory'
import { catLabel, endsIn, fmtProb, fmtUsd, isBinary, topOutcomes, yesProbOf } from './oddsUtil'

const SRC = {
  polymarket: { label: 'Polymarket', color: '#7AA2FF', bg: 'rgba(122,162,255,.12)', border: 'rgba(122,162,255,.3)' },
  kalshi: { label: 'Kalshi', color: '#2EE6B8', bg: 'rgba(46,230,184,.10)', border: 'rgba(46,230,184,.3)' },
} as const

export function SourceBadge({ source }: { source: PredictionMarket['source'] }) {
  const s = SRC[source] ?? SRC.polymarket
  return (
    <span className="mv-chip" style={{ color: s.color, background: s.bg, borderColor: s.border }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: s.color }} />{s.label}
    </span>
  )
}

/** True after first paint so width transitions animate from 0 on mount. */
function useMounted(): boolean {
  const [m, setM] = useState(false)
  useEffect(() => { const id = requestAnimationFrame(() => setM(true)); return () => cancelAnimationFrame(id) }, [])
  return m
}

export function ProbBar({ m, outcomes = 3, compact = false }: { m: PredictionMarket; outcomes?: number; compact?: boolean }) {
  const on = useMounted()
  if (isBinary(m)) {
    const yes = Math.max(0, Math.min(1, yesProbOf(m) ?? 0))
    return (
      <div>
        <div className="flex items-baseline justify-between mv-num">
          <span className={compact ? 'text-[13px] font-semibold' : 'text-[15px] font-semibold'} style={{ color: '#00E676' }}>Yes {fmtProb(yes)}</span>
          <span className="text-[11px]" style={{ color: 'rgba(255,77,94,.9)' }}>No {fmtProb(1 - yes)}</span>
        </div>
        <div className="mt-1 h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(255,77,94,.28)' }}>
          <div className="h-full rounded-full mv-bar-fill" style={{ width: on ? `${yes * 100}%` : '0%', background: 'linear-gradient(90deg,#00B85C,#00E676)' }} />
        </div>
      </div>
    )
  }
  const top = topOutcomes(m, outcomes)
  if (!top.length) return <div className="text-[11.5px] text-white/40">No odds</div>
  return (
    <div className="flex flex-col gap-1">
      {top.map((o, i) => (
        <div key={o.label} className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
            <span className="truncate text-white/75">{o.label}</span>
            <span className="mv-num shrink-0 font-semibold" style={{ color: i === 0 ? '#38E1FF' : 'rgba(255,255,255,.7)' }}>{fmtProb(o.probability)}</span>
          </div>
          <div className="h-1 rounded-full overflow-hidden bg-white/[.07]">
            <div className="h-full rounded-full mv-bar-fill" style={{ width: on ? `${Math.max(0, Math.min(1, o.probability)) * 100}%` : '0%', background: i === 0 ? '#38E1FF' : 'rgba(56,225,255,.45)', transitionDelay: `${i * 80}ms` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

const OutLink = ({ url, label = 'Open', className = '' }: { url: string; label?: string; className?: string }) => (
  <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={`inline-flex items-center gap-1 text-[11.5px] font-semibold hover:underline ${className}`} style={{ color: '#38E1FF' }}>
    {label}<span aria-hidden>↗</span>
  </a>
)

const dateStr = (t: number | null) => (t == null ? '—' : new Date(t * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }))

/**
 * variant 'card' = grid card; 'row' = dense list item (right-rail panel).
 * expandable => click reveals the probability history + stats; otherwise the whole item is an outbound link.
 */
export function PredictionCard({ m, variant = 'card', expandable = true }: { m: PredictionMarket; variant?: 'card' | 'row'; expandable?: boolean }) {
  const [open, setOpen] = useState(false)
  const row = variant === 'row'
  const toggle = () => expandable && setOpen((o) => !o)
  const onKey = (e: KeyboardEvent) => { if (expandable && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); toggle() } }

  const body = (
    <>
      <div className="flex items-center gap-1.5 min-w-0 mb-1.5">
        <SourceBadge source={m.source} />
        {m.category && <span className="mv-chip" style={{ color: 'rgba(255,255,255,.6)', background: 'rgba(255,255,255,.06)' }}>{catLabel(m.category)}</span>}
        <span className="ml-auto mv-num text-[10.5px] text-white/40 shrink-0" title="Time until resolution">ends {endsIn(m.endDate)}</span>
      </div>
      <div className={`font-medium leading-snug text-white/90 ${row ? 'text-[12.5px]' : 'text-[13.5px] min-h-[2.75em]'}`} style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={m.title}>{m.title}</div>
      <div className="mt-2"><ProbBar m={m} compact={row} outcomes={row ? 2 : 3} /></div>
      <div className="flex items-center justify-between mt-2 text-[11px]">
        <span className="text-white/45">24h vol <span className="mv-num text-white/75">{fmtUsd(m.volume24h)}</span></span>
        {expandable ? <span className="text-white/35" aria-hidden>{open ? 'Hide ▴' : 'Odds history ▾'}</span> : <span style={{ color: '#38E1FF' }} aria-hidden>Open ↗</span>}
      </div>
    </>
  )

  const shell = `mv-panel mv-lift block min-w-0 ${row ? 'p-2.5 !rounded-xl' : 'p-3'}`
  if (!expandable) {
    return <a href={m.url} target="_blank" rel="noopener noreferrer" className={`${shell} no-underline text-inherit`}>{body}</a>
  }
  return (
    <div className={shell} style={open ? { borderColor: 'rgba(56,225,255,.25)' } : undefined}>
      <div role="button" tabIndex={0} aria-expanded={open} onClick={toggle} onKeyDown={onKey} className="cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-cyan-300/60 rounded-md">{body}</div>
      {open && (
        <div className="mv-expand mt-2.5 pt-2.5 border-t" style={{ borderColor: 'rgba(255,255,255,.07)' }}>
          <ProbabilityHistory id={m.id} height={row ? 70 : 84} />
          <div className="grid grid-cols-3 gap-2 mt-2.5 text-[11px]">
            <div><div className="mv-label !text-[9.5px]">24h vol</div><div className="mv-num text-white/85">{fmtUsd(m.volume24h)}</div></div>
            <div><div className="mv-label !text-[9.5px]">Liquidity</div><div className="mv-num text-white/85">{fmtUsd(m.liquidity)}</div></div>
            <div><div className="mv-label !text-[9.5px]">Ends</div><div className="mv-num text-white/85">{dateStr(m.endDate)}</div></div>
          </div>
          <div className="mt-2 flex justify-end"><OutLink url={m.url} label={`View on ${SRC[m.source]?.label ?? 'source'}`} /></div>
        </div>
      )}
    </div>
  )
}

/** Ultra-dense single-link row (Dashboard pulse): title, thin animated bar, lead probability, 24h volume. */
export function PredictionMini({ m }: { m: PredictionMarket }) {
  const on = useMounted()
  const bin = isBinary(m)
  const lead = bin ? { label: 'Yes', probability: yesProbOf(m) ?? 0 } : topOutcomes(m, 1)[0]
  const p = Math.max(0, Math.min(1, lead?.probability ?? 0))
  const src = SRC[m.source] ?? SRC.polymarket
  return (
    <a href={m.url} target="_blank" rel="noopener noreferrer" className="mv-lift block rounded-xl px-2 py-1.5 no-underline text-inherit min-w-0" title={m.title}>
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: src.color }} title={src.label} />
        <span className="truncate text-[12px] text-white/90 flex-1 min-w-0">{m.title}</span>
        <span className="mv-chip shrink-0" style={{ color: src.color, background: src.bg, borderColor: src.border, padding: '0 6px', fontSize: 9.5 }}>{src.label}</span>
      </div>
      <div className="flex items-center gap-2 mt-1 min-w-0">
        <div className="flex-1 h-1.5 rounded-full overflow-hidden min-w-0" style={{ background: bin ? 'rgba(255,77,94,.28)' : 'rgba(255,255,255,.07)' }}>
          <div className="h-full rounded-full mv-bar-fill" style={{ width: on ? `${p * 100}%` : '0%', background: bin ? 'linear-gradient(90deg,#00B85C,#00E676)' : '#38E1FF' }} />
        </div>
        <span className="mv-num text-[11.5px] font-semibold shrink-0 truncate max-w-[40%]" style={{ color: bin ? '#00E676' : '#38E1FF' }}>{bin ? '' : `${lead?.label ?? ''} `}{fmtProb(p)}</span>
        <span className="mv-num text-[10.5px] text-white/45 shrink-0 w-12 text-right">{fmtUsd(m.volume24h)}</span>
      </div>
    </a>
  )
}
