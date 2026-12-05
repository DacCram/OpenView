import { useEffect, useState } from 'react'
import type { ScaleMode } from '../../lib/chartPrefs'
import { RANGE_IDS, type RangeId } from '../../lib/chart/ranges'
import { formatClock, TIMEZONES, type TzId } from '../../lib/chart/tz'
import { IcClock } from './Icons'
import { Tip } from './Tip'
import { useSlideUnderline } from './SlideUnderline'

interface Props {
  range: RangeId | null
  onRange: (r: RangeId) => void
  tz: TzId
  onTz: (t: TzId) => void
  scale: ScaleMode
  forcedPercent: boolean
  onScale: (m: ScaleMode) => void
  autoScale: boolean
  /** toggle price auto-scaling */
  onAuto: () => void
  /** extended hours (pre/after market) toggle; hidden on daily+ intervals */
  extended: boolean
  extendedAvailable: boolean
  onExtended: (v: boolean) => void
}

/** 32px bottom bar: date ranges, live session clock + timezone, scale toggles. Scrolls horizontally on small screens. */
export function RangeBar({ range, onRange, tz, onTz, scale, forcedPercent, onScale, autoScale, onAuto, extended, extendedAvailable, onExtended }: Props) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])
  const pct = scale === 'percent'
  const { wrap, style } = useSlideUnderline(range, 7)
  return (
    <div className="cv-panel cv-bt cv-noscroll cv-rangebar flex items-center gap-1 px-2 overflow-x-auto overflow-y-hidden shrink-0" role="toolbar" aria-label="Range and scale">
      <div className="cv-seg" ref={wrap} role="group" aria-label="Date range">
        <span className="cv-seg-ind" data-edge="top" style={style} />
        {RANGE_IDS.map((r) => (
          <Tip key={r} label={r === 'All' ? 'Full history' : r === 'YTD' ? 'Year to date' : `Last ${r}`} side="top">
            <button className="cv-rbtn" data-active={range === r} aria-pressed={range === r} onClick={() => onRange(r)}>{r}</button>
          </Tip>
        ))}
      </div>
      <div className="flex-1 min-w-3" />
      <span className="cv-num cv-ink2 hidden min-[480px]:inline-flex items-center gap-1.5 text-[12px] shrink-0 px-1.5" title="Session clock">
        <IcClock /><span className="cv-ink">{formatClock(now, tz)}</span>
      </span>
      <select className="cv-select shrink-0 hidden min-[480px]:block" value={tz} aria-label="Timezone" onChange={(e) => onTz(e.target.value as TzId)}>
        {TIMEZONES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      <span className="cv-sep hidden min-[480px]:block" />
      {extendedAvailable && (
        <Tip label={extended ? 'Hide pre- and after-market bars' : 'Show pre- and after-market bars'} side="top">
          <button className="cv-tbtn cv-num !h-6 !min-w-0 !px-2 !text-[12px]" data-active={extended} aria-pressed={extended} onClick={() => onExtended(!extended)}>ext</button>
        </Tip>
      )}
      <Tip label={forcedPercent ? 'Percentage (on while comparing)' : 'Percentage scale'} side="top">
        <button className="cv-tbtn cv-num !h-6 !min-w-0 !px-2 !text-[12px]" data-active={pct} aria-pressed={pct} onClick={() => { if (!forcedPercent) onScale(pct ? 'normal' : 'percent') }}>%</button>
      </Tip>
      <Tip label="Logarithmic scale" side="top">
        <button className="cv-tbtn cv-num !h-6 !min-w-0 !px-2 !text-[12px]" data-active={scale === 'log'} aria-pressed={scale === 'log'} disabled={forcedPercent} onClick={() => onScale(scale === 'log' ? 'normal' : 'log')}>log</button>
      </Tip>
      <Tip label={autoScale ? "Auto-scale price (on). Click to lock the range" : "Auto-scale price (off). Click to turn on"} side="top">
        <button className="cv-tbtn cv-num !h-6 !min-w-0 !px-2 !text-[12px]" data-active={autoScale} aria-pressed={autoScale} onClick={onAuto}>auto</button>
      </Tip>
    </div>
  )
}
export default RangeBar
