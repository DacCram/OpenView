import { useEffect, useState } from 'react'
import type { ScaleMode } from '../../lib/chartPrefs'
import { RANGE_IDS, type RangeId } from '../../lib/chart/ranges'
import { formatClock, TIMEZONES, type TzId } from '../../lib/chart/tz'
import { IcClock } from './Icons'
import { Tip } from './Tip'

interface Props {
  range: RangeId | null
  onRange: (r: RangeId) => void
  tz: TzId
  onTz: (t: TzId) => void
  scale: ScaleMode
  forcedPercent: boolean
  onScale: (m: ScaleMode) => void
  autoScale: boolean
  onAuto: () => void
}

/** 32px bottom bar: date ranges, live session clock + timezone, scale toggles. Scrolls horizontally on small screens. */
export function RangeBar({ range, onRange, tz, onTz, scale, forcedPercent, onScale, autoScale, onAuto }: Props) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])
  const pct = scale === 'percent'
  return (
    <div className="cv-panel cv-bt cv-noscroll flex items-center gap-0.5 px-2 overflow-x-auto overflow-y-hidden shrink-0" style={{ height: 32 }} role="toolbar" aria-label="Range and scale">
      {RANGE_IDS.map((r) => (
        <Tip key={r} label={r === 'All' ? 'Full history' : r === 'YTD' ? 'Year to date' : `Last ${r}`} side="top">
          <button className="cv-rbtn" data-active={range === r} aria-pressed={range === r} onClick={() => onRange(r)}>{r}</button>
        </Tip>
      ))}
      <div className="flex-1 min-w-3" />
      <span className="cv-num inline-flex items-center gap-1.5 text-[12px] text-white/70 shrink-0 px-1.5" title="Session clock">
        <IcClock /><span className="text-white">{formatClock(now, tz)}</span>
      </span>
      <select className="cv-select shrink-0 !h-6" value={tz} aria-label="Timezone" onChange={(e) => onTz(e.target.value as TzId)}>
        {TIMEZONES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      <span className="cv-sep" />
      <Tip label={forcedPercent ? 'Percentage (on while comparing)' : 'Percentage scale'} side="top">
        <button className="cv-rbtn cv-num" data-active={pct} aria-pressed={pct} onClick={() => { if (!forcedPercent) onScale(pct ? 'normal' : 'percent') }}>%</button>
      </Tip>
      <Tip label="Logarithmic scale" side="top">
        <button className="cv-rbtn cv-num" data-active={scale === 'log'} aria-pressed={scale === 'log'} disabled={forcedPercent} style={forcedPercent ? { opacity: 0.35, cursor: 'not-allowed' } : undefined} onClick={() => onScale(scale === 'log' ? 'normal' : 'log')}>log</button>
      </Tip>
      <Tip label="Auto-fit price and time" side="top">
        <button className="cv-rbtn cv-num" data-active={autoScale} aria-pressed={autoScale} onClick={onAuto}>auto</button>
      </Tip>
    </div>
  )
}
export default RangeBar
