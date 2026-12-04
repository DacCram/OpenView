import { useEffect, useState } from 'react'
import type { Candle } from '../../lib/api'
import { fmtCompact, fmtPct, fmtPrice, fmtSigned } from '../../lib/format'
import { IcX } from './Icons'

export interface LegendExtra { label: string; color: string; value: number | null; compact?: boolean }
export interface CompareChip { symbol: string; color: string; pct: number | null }

interface Props {
  symbol: string
  name?: string
  intervalLabel: string
  bar: Candle | null
  prevClose: number | null
  extras: LegendExtra[]
  compare: CompareChip[]
  onRemoveCompare?: (s: string) => void
}

const W = 'rgb(var(--ink))'
const dim = 'rgb(var(--ink-2))'
const GAIN = 'rgb(var(--gain))'
const LOSS = 'rgb(var(--loss))'

/** True below 480px: the legend collapses to a single tappable line there. */
function useNarrow(): boolean {
  const q = '(max-width: 479px)'
  const [n, setN] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setN(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return n
}

/** High-contrast OHLC legend: ink values (theme-aware), gain/loss colouring on C and Chg only. Mono + tabular-nums. */
export function Legend({ symbol, name, intervalLabel, bar, prevClose, extras, compare, onRemoveCompare }: Props) {
  const ref = bar ? (prevClose ?? bar.o) : null
  const chg = bar && ref ? bar.c - ref : null
  const pct = bar && ref ? ((bar.c - ref) / ref) * 100 : null
  const col = chg == null || chg === 0 ? W : chg > 0 ? GAIN : LOSS
  const narrow = useNarrow()
  const [open, setOpen] = useState(false)
  const Item = ({ k, v, c = W }: { k: string; v: string; c?: string }) => (
    <span className="inline-flex gap-1 whitespace-nowrap"><span style={{ color: dim }}>{k}</span><span style={{ color: c, fontWeight: 600 }}>{v}</span></span>
  )
  if (narrow && !open) {
    return (
      <div className="cv-legend">
        <button type="button" className="cv-legend-line flex items-center gap-1.5 text-[12.5px] font-semibold leading-5 whitespace-nowrap" aria-expanded={false} aria-label="Show OHLC details" onClick={() => setOpen(true)}>
          <span>{symbol}</span>
          <span className="cv-num inline-flex gap-1"><span style={{ color: dim }}>C</span><span style={{ color: col }}>{fmtPrice(bar?.c)}</span><span style={{ color: col }}>{fmtPct(pct)}</span></span>
          <span aria-hidden style={{ color: dim }}>▾</span>
        </button>
      </div>
    )
  }
  return (
    <div className="cv-legend">
      <div className="flex items-center gap-1.5 text-[13px] font-semibold leading-5" style={{ color: W }}>
        <span>{symbol}</span>
        {name && <span className="truncate font-medium" style={{ color: dim, maxWidth: 220 }}>{name}</span>}
        <span style={{ color: dim }}>·</span>
        <span style={{ color: dim }} className="font-medium">{intervalLabel}</span>
        {narrow && <button type="button" className="cv-legend-line ml-1" style={{ color: dim }} aria-expanded aria-label="Collapse OHLC details" onClick={() => setOpen(false)}>▴</button>}
      </div>
      <div className="cv-num flex flex-wrap gap-x-3 gap-y-0 text-[12.5px] leading-5">
        <Item k="O" v={fmtPrice(bar?.o)} />
        <Item k="H" v={fmtPrice(bar?.h)} />
        <Item k="L" v={fmtPrice(bar?.l)} />
        <Item k="C" v={fmtPrice(bar?.c)} c={col} />
        <Item k="Vol" v={fmtCompact(bar?.v)} />
        <Item k="Chg" v={`${fmtSigned(chg)} (${fmtPct(pct)})`} c={col} />
      </div>
      {(extras.length > 0 || compare.length > 0) && (
        <div className="cv-num flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-5 mt-0.5">
          {extras.map((e) => (
            <span key={e.label} className="whitespace-nowrap" style={{ color: e.color, fontWeight: 600 }}>{e.label} <span style={{ color: W }}>{e.value == null ? '—' : (e.compact ? fmtCompact(e.value) : fmtPrice(e.value))}</span></span>
          ))}
          {compare.map((c) => (
            <span key={c.symbol} className="cv-chip">
              <i style={{ width: 8, height: 8, borderRadius: 9999, background: c.color, display: 'inline-block' }} />
              {c.symbol}
              <span className="cv-num" style={{ color: c.pct == null ? dim : c.pct >= 0 ? GAIN : LOSS }}>{fmtPct(c.pct)}</span>
              {onRemoveCompare && <button aria-label={`Remove ${c.symbol}`} onClick={() => onRemoveCompare(c.symbol)}><IcX size={11} /></button>}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
export default Legend
