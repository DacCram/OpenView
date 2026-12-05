import { useRef } from 'react'
import { CHART_TYPES, FAV_INTERVALS, intervalDef, type ChartInterval, type ChartType } from '../../lib/chart/intervals'
import { CHART_TYPE_ICON, IcExitFullscreen, IcFullscreen, IcIndicators, IcPencil } from './Icons'
import { Popover } from './Popover'
import type { PopId } from './TopToolbar'

interface Props {
  interval: ChartInterval
  onInterval: (i: ChartInterval) => void
  ctype: ChartType
  onCtype: (c: ChartType) => void
  indicatorCount: number
  onIndicators: () => void
  drawOpen: boolean
  onDraw: () => void
  fullscreen: boolean
  onFullscreen: () => void
  open: PopId | null
  setOpen: (p: PopId | null) => void
}

/** Phone (<768px) floating bottom pill bar: timeframe, chart type, indicators, drawing tools, full screen. All targets are 44px. */
export function MobileBar({ interval, onInterval, ctype, onCtype, indicatorCount, onIndicators, drawOpen, onDraw, fullscreen, onFullscreen, open, setOpen }: Props) {
  const tfRef = useRef<HTMLButtonElement>(null)
  const typeRef = useRef<HTMLButtonElement>(null)
  const TypeIcon = CHART_TYPE_ICON[ctype]
  const close = () => setOpen(null)
  return (
    <>
      <div className="cv-pillbar" role="toolbar" aria-label="Chart controls">
        <button ref={tfRef} className="cv-pill-btn cv-num" aria-haspopup="dialog" aria-expanded={open === 'tf'} aria-label={`Timeframe ${intervalDef(interval).label}`} onClick={() => setOpen(open === 'tf' ? null : 'tf')}>
          {intervalDef(interval).label}
        </button>
        <button ref={typeRef} className="cv-pill-btn" aria-haspopup="dialog" aria-expanded={open === 'type'} aria-label="Chart type" onClick={() => setOpen(open === 'type' ? null : 'type')}><TypeIcon /></button>
        <button className="cv-pill-btn" aria-label="Indicators" onClick={onIndicators}>
          <IcIndicators />{indicatorCount > 0 && <span className="cv-badge cv-num">{indicatorCount}</span>}
        </button>
        <button className="cv-pill-btn" data-active={drawOpen} aria-pressed={drawOpen} aria-label="Drawing tools" onClick={onDraw}><IcPencil /></button>
        <button className="cv-pill-btn" data-active={fullscreen} aria-pressed={fullscreen} aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} onClick={onFullscreen}>
          {fullscreen ? <IcExitFullscreen /> : <IcFullscreen />}
        </button>
      </div>
      <Popover open={open === 'tf'} anchorRef={tfRef} onClose={close} width={264} side="top">
        <div className="p-2 grid grid-cols-4 gap-1" role="listbox" aria-label="Timeframe">
          {FAV_INTERVALS.map((id) => (
            <button key={id} role="option" aria-selected={interval === id} className="cv-pop-item cv-num !h-11 !justify-center" data-active={interval === id} onClick={() => { onInterval(id); close() }}>
              {intervalDef(id).label}
            </button>
          ))}
        </div>
      </Popover>
      <Popover open={open === 'type'} anchorRef={typeRef} onClose={close} width={220} side="top">
        <div className="p-1.5 flex flex-col">
          {CHART_TYPES.map((t) => {
            const I = CHART_TYPE_ICON[t.id]
            return <button key={t.id} className="cv-pop-item !h-11" data-active={ctype === t.id} onClick={() => { onCtype(t.id); close() }}><I />{t.label}</button>
          })}
        </div>
      </Popover>
    </>
  )
}
export default MobileBar
