import { useRef, useState } from 'react'
import { INTERVALS, type ChartInterval } from '../../lib/chart/intervals'
import { IcChevron } from './Icons'
import { Popover } from './Popover'
import { SymbolSearch } from './SymbolSearch'
import { TickerLogo } from './TopToolbar'

interface Props {
  symbol: string
  logo?: string | null
  interval: ChartInterval
  onInterval: (i: ChartInterval) => void
  /** Primary pane: the symbol button opens the global Spotlight. Secondary pane: an inline search popover. */
  onSymbol?: (s: string) => void
  onSpotlight?: () => void
  label?: string
}

/** Small per-pane header shown in split layout: symbol + interval. */
export function PaneHeader({ symbol, logo, interval, onInterval, onSymbol, onSpotlight, label }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <div className="cv-pane-head">
      {label && <span className="cv-label !text-[9.5px]">{label}</span>}
      <button ref={ref} className="cv-tbtn !h-6 !pl-0.5 !pr-2 !rounded-full gap-1.5" style={{ background: 'rgba(255,255,255,.05)' }} aria-label={`Change symbol, current ${symbol}`}
        onClick={() => { if (onSpotlight) onSpotlight(); else setOpen((o) => !o) }}>
        <TickerLogo symbol={symbol} logo={logo} size={18} />
        <span className="cv-num font-bold text-white text-[12.5px]">{symbol.replace(/^\^/, '')}</span>
        <IcChevron size={10} />
      </button>
      <Popover open={open} anchorRef={ref} onClose={() => setOpen(false)} width={300}>
        <div className="p-3"><SymbolSearch onPick={(s) => { onSymbol?.(s); setOpen(false) }} /></div>
      </Popover>
      <select className="cv-select" value={interval} aria-label="Interval" onChange={(e) => onInterval(e.target.value as ChartInterval)}>
        {INTERVALS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </select>
    </div>
  )
}
export default PaneHeader
