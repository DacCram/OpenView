import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { LiveQuote } from '../../lib/chart/useLiveQuote'
import { CHART_TYPES, EXTRA_INTERVALS, FAV_INTERVALS, intervalDef, type ChartInterval, type ChartType } from '../../lib/chart/intervals'
import type { ChartPrefs } from '../../lib/chartPrefs'
import type { IndicatorInstance } from '../../lib/indicators'
import { dirClass, fmtPct, fmtPrice, fmtSigned } from '../../lib/format'
import type { DrawingsApi } from './drawings'
import { CHART_TYPE_ICON, IcBell, IcCamera, IcChevron, IcCompare, IcGear, IcIndicators, IcLayout1, IcLayout2, IcRedo, IcUndo } from './Icons'
import { Popover } from './Popover'
import { AlertPanel, ComparePanel, IndicatorsPanel, SettingsPanel } from './ToolbarPopovers'
import { Tip } from './Tip'

export type PopId = 'type' | 'extras' | 'indicators' | 'compare' | 'alert' | 'settings'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export const MOD = isMac ? '⌘' : 'Ctrl'

function Monogram({ symbol, size = 24 }: { symbol: string; size?: number }) {
  let h = 0
  for (const ch of symbol) h = (h * 31 + ch.charCodeAt(0)) % 360
  const txt = symbol.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?'
  return (
    <span className="rounded-full inline-flex items-center justify-center font-bold shrink-0 text-white/90"
      style={{ width: size, height: size, fontSize: size * 0.4, background: `linear-gradient(135deg, hsl(${h} 65% 42%), hsl(${(h + 50) % 360} 65% 28%))`, border: '1px solid rgba(255,255,255,.16)' }}>
      {txt}
    </span>
  )
}

export function TickerLogo({ symbol, logo, size = 24 }: { symbol: string; logo?: string | null; size?: number }) {
  const [bad, setBad] = useState<string | null>(null)
  if (!logo || bad === logo) return <Monogram symbol={symbol} size={size} />
  return <img src={logo} alt="" width={size} height={size} className="rounded-full shrink-0 object-cover bg-white" style={{ width: size, height: size }} onError={() => setBad(logo)} />
}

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

/** Segmented interval control with an animated sliding highlight (measured, transform-based). */
function IntervalBar({ interval, onPick, open, setOpen, extraRef }: { interval: ChartInterval; onPick: (i: ChartInterval) => void; open: PopId | null; setOpen: (p: PopId | null) => void; extraRef: RefObject<HTMLButtonElement | null> }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null)
  const isExtra = EXTRA_INTERVALS.includes(interval)
  const measure = () => {
    const w = wrap.current
    if (!w) return
    const el = w.querySelector<HTMLElement>('[data-active="true"]')
    setInd(el ? { x: el.offsetLeft, w: el.offsetWidth } : null)
  }
  useLayoutEffect(() => {
    measure()
    const w = wrap.current
    if (!w || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(w)
    if (document.fonts?.ready) void document.fonts.ready.then(measure)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interval])
  return (
    <div className="cv-seg" ref={wrap} role="group" aria-label="Interval">
      <span className="cv-seg-ind" style={{ width: ind?.w ?? 0, transform: `translateX(${ind?.x ?? 0}px)`, opacity: ind ? 1 : 0 }} />
      {FAV_INTERVALS.map((id) => (
        <button key={id} className="cv-seg-btn" data-active={interval === id} onClick={() => onPick(id)} aria-pressed={interval === id}>{intervalDef(id).label}</button>
      ))}
      <button ref={extraRef} className="cv-seg-btn inline-flex items-center gap-1" data-active={isExtra} aria-haspopup="listbox" aria-expanded={open === 'extras'} aria-label="More intervals" onClick={() => setOpen(open === 'extras' ? null : 'extras')}>
        {isExtra ? intervalDef(interval).label : null}<IcChevron />
      </button>
    </div>
  )
}

export interface TopToolbarProps {
  symbol: string
  logo?: string | null
  live: LiveQuote
  prefs: ChartPrefs
  patchPrefs: (p: Partial<ChartPrefs>) => void
  interval: ChartInterval
  onInterval: (i: ChartInterval) => void
  ctype: ChartType
  onCtype: (c: ChartType) => void
  indicators: IndicatorInstance[]
  onIndicators: (f: (p: IndicatorInstance[]) => IndicatorInstance[]) => void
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
}

export function TopToolbar(p: TopToolbarProps) {
  const { live, open, setOpen, prefs } = p
  const typeRef = useRef<HTMLButtonElement>(null)
  const extraRef = useRef<HTMLButtonElement>(null)
  const indRef = useRef<HTMLButtonElement>(null)
  const cmpRef = useRef<HTMLButtonElement>(null)
  const alertRef = useRef<HTMLButtonElement>(null)
  const setRef = useRef<HTMLButtonElement>(null)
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
  const labels = w >= 1280
  const TypeIcon = CHART_TYPE_ICON[p.ctype]
  const split = prefs.layout === '2x1'
  const activeInds = p.indicators.filter((i) => i.visible).length
  const chgCls = dirClass(live.changePct)

  return (
    <div ref={root} className="cv-panel cv-bb cv-noscroll flex items-center gap-1.5 px-2 overflow-x-auto overflow-y-hidden shrink-0" style={{ height: 44 }} role="toolbar" aria-label="Chart toolbar">
      {/* ticker pill */}
      <Tip label="Search symbol" kbd={`${MOD} K`}>
        <button className="cv-tbtn !h-8 !pl-1 !pr-3 !rounded-full gap-2" style={{ background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.09)' }} onClick={p.onSpotlight} aria-label={`Change symbol, current ${p.symbol}`}>
          <TickerLogo symbol={p.symbol} logo={p.logo} size={24} />
          <span className="cv-num font-bold tracking-tight text-white text-[13.5px]">{p.symbol.replace(/^\^/, '')}</span>
        </button>
      </Tip>
      {/* live price + change */}
      <span key={live.flashKey} className={`cv-num inline-flex gap-2 h-8 items-center px-2.5 rounded-full shrink-0 ${live.flash === 'up' ? 'cv-flash-up' : live.flash === 'down' ? 'cv-flash-down' : ''}`} style={{ border: '1px solid rgba(255,255,255,.07)' }} aria-live="off">
        <span className="text-[14px] font-semibold text-white">{fmtPrice(live.price)}</span>
        <span className={`text-[12px] font-semibold ${chgCls}`}>{w >= 1100 && <>{fmtSigned(live.change)} </>}{fmtPct(live.changePct)}</span>
      </span>

      <span className="cv-sep" />
      <IntervalBar interval={p.interval} onPick={p.onInterval} open={open} setOpen={setOpen} extraRef={extraRef} />
      <Popover open={open === 'extras'} anchorRef={extraRef} onClose={close} width={150}>
        <div className="p-1.5 flex flex-col">
          {EXTRA_INTERVALS.map((id) => (
            <button key={id} className="cv-pop-item cv-num" data-active={p.interval === id} onClick={() => { p.onInterval(id); close() }}>
              {intervalDef(id).label}{intervalDef(id).resample && <span className="ml-auto text-[10.5px] text-white/35">resampled</span>}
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
      <Popover open={open === 'indicators'} anchorRef={indRef} onClose={close} width={380}>
        <IndicatorsPanel value={p.indicators} onChange={p.onIndicators} />
      </Popover>

      {/* compare */}
      <TBtn label="Compare symbol" kbd="Alt C" btnRef={cmpRef} badge={p.compare.length} active={open === 'compare'} onClick={() => setOpen(open === 'compare' ? null : 'compare')}>
        <IcCompare />{labels && <span>Compare</span>}
      </TBtn>
      <Popover open={open === 'compare'} anchorRef={cmpRef} onClose={close} width={340}>
        <ComparePanel symbol={p.symbol} compare={p.compare} forcedPercent={p.forcedPercent} onAdd={p.onAddCompare} onRemove={p.onRemoveCompare} />
      </Popover>

      <span className="cv-sep" />
      <TBtn label={split ? 'Single chart' : 'Split into two charts'} active={split} onClick={() => p.patchPrefs({ layout: split ? '1x1' : '2x1' })}>
        {split ? <IcLayout2 /> : <IcLayout1 />}
      </TBtn>

      <div className="flex-1 min-w-2" />

      <TBtn label="Add price alert" btnRef={alertRef} active={open === 'alert'} onClick={() => setOpen(open === 'alert' ? null : 'alert')}><IcBell /></TBtn>
      <Popover open={open === 'alert'} anchorRef={alertRef} onClose={close} width={300} align="end">
        <AlertPanel key={p.symbol + String(live.price != null)} symbol={p.symbol} price={live.price} onCreate={async (t, v) => { await p.onCreateAlert(t, v); close() }} />
      </Popover>
      {/* undo/redo are duplicated in the left drawing toolbar; drop them here when the row would otherwise clip camera/settings */}
      {w >= 980 && <TBtn label="Undo" kbd={`${MOD} Z`} disabled={!p.drawings.canUndo} onClick={p.drawings.undo}><IcUndo /></TBtn>}
      {w >= 980 && <TBtn label="Redo" kbd={`${MOD} ⇧ Z`} disabled={!p.drawings.canRedo} onClick={p.drawings.redo}><IcRedo /></TBtn>}
      <TBtn label="Screenshot" onClick={p.onScreenshot}><IcCamera /></TBtn>
      <TBtn label="Settings" btnRef={setRef} active={open === 'settings'} onClick={() => setOpen(open === 'settings' ? null : 'settings')}><IcGear /></TBtn>
      <Popover open={open === 'settings'} anchorRef={setRef} onClose={close} width={300} align="end">
        <SettingsPanel prefs={prefs} patch={p.patchPrefs} split={split} />
      </Popover>
    </div>
  )
}
export default TopToolbar
