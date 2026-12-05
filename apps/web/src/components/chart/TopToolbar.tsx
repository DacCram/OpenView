import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { TickerLogo } from '../TickerLogo'
import type { LiveQuote } from '../../lib/chart/useLiveQuote'
import { CHART_TYPES, EXTRA_INTERVALS, FAV_INTERVALS, intervalDef, type ChartInterval, type ChartType } from '../../lib/chart/intervals'
import type { ChartPrefs } from '../../lib/chartPrefs'
import type { IndicatorInstance } from '../../lib/indicators'
import { ObjectTreePanel } from '../panels/ObjectTreePanel'
import { dirClass, fmtPct, fmtPrice, fmtSigned } from '../../lib/format'
import type { DrawingsApi } from './drawings'
import { CHART_TYPE_ICON, IcBell, IcCamera, IcChevron, IcCompare, IcExitFullscreen, IcFullscreen, IcGear, IcIndicators, IcLayout1, IcLayout2, IcPanel, IcRedo, IcTarget, IcTree, IcUndo } from './Icons'
import { Popover } from './Popover'
import { AlertPanel, ComparePanel, SettingsPanel } from './ToolbarPopovers'
import { Tip } from './Tip'
import { useSlideUnderline } from './SlideUnderline'

export type PopId = 'type' | 'tf' | 'extras' | 'indicators' | 'compare' | 'alert' | 'settings' | 'tree'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export const MOD = isMac ? '⌘' : 'Ctrl'

interface BtnProps {
  label: string; kbd?: string; active?: boolean; disabled?: boolean; badge?: number
  onClick?: () => void; children: ReactNode; btnRef?: RefObject<HTMLButtonElement | null>; className?: string
}
function TBtn({ label, kbd, active, disabled, badge, onClick, children, btnRef, className = '' }: BtnProps) {
  return (
    <Tip label={label} kbd={kbd} disabled={disabled}>
      <button ref={btnRef} type="button" className={`cv-tbtn ${className}`} data-active={!!active} disabled={disabled} aria-label={label} aria-pressed={active} onClick={onClick}>
        {children}
        {badge != null && badge > 0 && <span className="cv-badge cv-num">{badge}</span>}
      </button>
    </Tip>
  )
}

/** Interval selector: text tabs with one sliding 2px underline. */
function IntervalBar({ interval, onPick, open, setOpen, extraRef }: { interval: ChartInterval; onPick: (i: ChartInterval) => void; open: PopId | null; setOpen: (p: PopId | null) => void; extraRef: RefObject<HTMLButtonElement | null> }) {
  const isExtra = EXTRA_INTERVALS.includes(interval)
  const { wrap, style } = useSlideUnderline(interval)
  return (
    <div className="cv-seg" ref={wrap} role="group" aria-label="Interval">
      <span className="cv-seg-ind" style={style} />
      {FAV_INTERVALS.map((id) => (
        <button key={id} className="cv-seg-btn" data-active={interval === id} onClick={() => onPick(id)} aria-pressed={interval === id}>{intervalDef(id).label}</button>
      ))}
      <button ref={extraRef} className="cv-seg-btn" data-active={isExtra} aria-haspopup="listbox" aria-expanded={open === 'extras'} aria-label="More intervals" onClick={() => setOpen(open === 'extras' ? null : 'extras')}>
        {isExtra ? intervalDef(interval).label : null}<IcChevron />
      </button>
    </div>
  )
}

export interface TopToolbarProps {
  symbol: string
  name?: string | null
  live: LiveQuote
  prefs: ChartPrefs
  patchPrefs: (p: Partial<ChartPrefs>) => void
  interval: ChartInterval
  onInterval: (i: ChartInterval) => void
  ctype: ChartType
  onCtype: (c: ChartType) => void
  indicators: IndicatorInstance[]
  compare: string[]
  onAddCompare: (s: string) => void
  onRemoveCompare: (s: string) => void
  forcedPercent: boolean
  drawings: DrawingsApi
  open: PopId | null
  setOpen: (p: PopId | null) => void
  onSpotlight: () => void
  onCreateAlert: (type: 'price_above' | 'price_below', threshold: number) => Promise<void>
  onScreenshot: () => void
  /** price-target fan */
  targetsOn: boolean
  onToggleTargets: () => void
  /** research panel under the chart */
  researchOpen: boolean
  onToggleResearch: () => void
  fullscreen: boolean
  onToggleFullscreen: () => void
  /** phone layout: only symbol, price, compare, alerts, object tree and settings live here (the rest is in the bottom pill bar) */
  compact?: boolean
}

export function TopToolbar(p: TopToolbarProps) {
  const { live, open, setOpen, prefs } = p
  const typeRef = useRef<HTMLButtonElement>(null)
  const extraRef = useRef<HTMLButtonElement>(null)
  const indRef = useRef<HTMLButtonElement>(null)
  const cmpRef = useRef<HTMLButtonElement>(null)
  const alertRef = useRef<HTMLButtonElement>(null)
  const setRef = useRef<HTMLButtonElement>(null)
  const treeRef = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(null)
  const root = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(1600)
  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el); setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const labels = w >= 1500
  const TypeIcon = CHART_TYPE_ICON[p.ctype]
  const split = prefs.layout === '2x1'
  const activeInds = p.indicators.filter((i) => i.visible).length
  const chgCls = dirClass(live.changePct)

  return (
    <div ref={root} className="cv-panel cv-bb cv-noscroll cv-topbar flex items-center gap-1 px-2 overflow-x-auto overflow-y-hidden shrink-0" role="toolbar" aria-label="Chart toolbar">
      {/* ticker pill */}
      <Tip label="Search symbol" kbd={`${MOD} K`}>
        <button className="cv-tbtn cv-ticker" onClick={p.onSpotlight} aria-label={`Change symbol, current ${p.symbol}`}>
          <TickerLogo symbol={p.symbol} name={p.name ?? undefined} size={22} />
          <span className="cv-num font-semibold tracking-tight cv-ink text-[13px]">{p.symbol.replace(/^\^/, '')}</span>
        </button>
      </Tip>
      {/* live price + change (semantic colour: price data only) */}
      <span key={live.flashKey} className={`cv-num inline-flex gap-2 h-7 items-center px-1.5 rounded shrink-0 ${live.flash === 'up' ? 'cv-flash-up' : live.flash === 'down' ? 'cv-flash-down' : ''}`} aria-live="off">
        <span className="text-[14px] font-semibold cv-ink">{fmtPrice(live.price)}</span>
        <span className={`text-[12px] font-medium ${chgCls}`}>{w >= 1100 && <>{fmtSigned(live.change)} </>}{fmtPct(live.changePct)}</span>
      </span>

      {!p.compact && (
        <>
      <span className="cv-sep" />
      <IntervalBar interval={p.interval} onPick={p.onInterval} open={open} setOpen={setOpen} extraRef={extraRef} />
      <Popover open={open === 'extras'} anchorRef={extraRef} onClose={close} width={150}>
        <div className="p-1.5 flex flex-col">
          {EXTRA_INTERVALS.map((id) => (
            <button key={id} className="cv-pop-item cv-num" data-active={p.interval === id} onClick={() => { p.onInterval(id); close() }}>
              {intervalDef(id).label}{intervalDef(id).resample && <span className="ml-auto text-[10.5px] cv-ink3">resampled</span>}
            </button>
          ))}
        </div>
      </Popover>

      <span className="cv-sep" />
      {/* chart type */}
      <TBtn label="Chart type" btnRef={typeRef} onClick={() => setOpen(open === 'type' ? null : 'type')} active={open === 'type'}>
        <TypeIcon /><IcChevron />
      </TBtn>
      <Popover open={open === 'type'} anchorRef={typeRef} onClose={close} width={200}>
        <div className="p-1.5 flex flex-col">
          {CHART_TYPES.map((t) => {
            const I = CHART_TYPE_ICON[t.id]
            return <button key={t.id} className="cv-pop-item" data-active={p.ctype === t.id} onClick={() => { p.onCtype(t.id); close() }}><I />{t.label}</button>
          })}
        </div>
      </Popover>

      {/* indicators */}
      <TBtn label="Indicators" kbd="Alt I" btnRef={indRef} badge={activeInds} active={open === 'indicators'} onClick={() => setOpen(open === 'indicators' ? null : 'indicators')}>
        <IcIndicators />{labels && <span>Indicators</span>}
      </TBtn>

        </>
      )}

      {/* compare */}
      <TBtn label="Compare symbol" kbd="Alt C" btnRef={cmpRef} badge={p.compare.length} active={open === 'compare'} onClick={() => setOpen(open === 'compare' ? null : 'compare')}>
        <IcCompare />{labels && <span>Compare</span>}
      </TBtn>
      <Popover open={open === 'compare'} anchorRef={cmpRef} onClose={close} width={340}>
        <ComparePanel symbol={p.symbol} compare={p.compare} forcedPercent={p.forcedPercent} onAdd={p.onAddCompare} onRemove={p.onRemoveCompare} />
      </Popover>

      <TBtn label={p.targetsOn ? 'Hide analyst price targets' : 'Show analyst price targets'} active={p.targetsOn} onClick={p.onToggleTargets}>
        <IcTarget />{labels && <span>Targets</span>}
      </TBtn>

      {!p.compact && (
        <>
          <span className="cv-sep" />
          <TBtn label={split ? 'Single chart' : 'Split into two charts'} active={split} onClick={() => p.patchPrefs({ layout: split ? '1x1' : '2x1' })}>
            {split ? <IcLayout2 /> : <IcLayout1 />}
          </TBtn>
        </>
      )}

      <div className="flex-1 min-w-2" />

      <TBtn label="Add price alert" btnRef={alertRef} active={open === 'alert'} onClick={() => setOpen(open === 'alert' ? null : 'alert')}><IcBell /></TBtn>
      <Popover open={open === 'alert'} anchorRef={alertRef} onClose={close} width={300} align="end">
        <AlertPanel key={p.symbol + String(live.price != null)} symbol={p.symbol} price={live.price} onCreate={async (t, v) => { await p.onCreateAlert(t, v); close() }} />
      </Popover>
      <TBtn label="Object tree" btnRef={treeRef} active={open === 'tree'} onClick={() => setOpen(open === 'tree' ? null : 'tree')}><IcTree /></TBtn>
      <Popover open={open === 'tree'} anchorRef={treeRef} onClose={close} width={320} align="end">
        <div className="h-[min(420px,60vh)]"><ObjectTreePanel /></div>
      </Popover>
      <TBtn label={p.researchOpen ? 'Hide research panel' : 'Show research panel'} active={p.researchOpen} onClick={p.onToggleResearch}><IcPanel />{labels && <span>Research</span>}</TBtn>
      {/* undo/redo are duplicated in the left drawing toolbar; drop them here when the row would otherwise clip camera/settings */}
      {!p.compact && w >= 980 && <TBtn label="Undo" kbd={`${MOD} Z`} disabled={!p.drawings.canUndo} onClick={p.drawings.undo}><IcUndo /></TBtn>}
      {!p.compact && w >= 980 && <TBtn label="Redo" kbd={`${MOD} ⇧ Z`} disabled={!p.drawings.canRedo} onClick={p.drawings.redo}><IcRedo /></TBtn>}
      {!p.compact && <TBtn label="Screenshot" onClick={p.onScreenshot}><IcCamera /></TBtn>}
      {!p.compact && <TBtn label={p.fullscreen ? 'Exit full screen' : 'Full screen'} active={p.fullscreen} onClick={p.onToggleFullscreen}>{p.fullscreen ? <IcExitFullscreen /> : <IcFullscreen />}</TBtn>}
      <TBtn label="Settings" btnRef={setRef} active={open === 'settings'} onClick={() => setOpen(open === 'settings' ? null : 'settings')}><IcGear /></TBtn>
      <Popover open={open === 'settings'} anchorRef={setRef} onClose={close} width={300} align="end">
        <SettingsPanel prefs={prefs} patch={p.patchPrefs} split={split} />
      </Popover>
    </div>
  )
}
export default TopToolbar
