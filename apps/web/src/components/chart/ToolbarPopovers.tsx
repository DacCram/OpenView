import { useState } from 'react'
import { INDICATOR_DEFAULTS, INDICATOR_LABEL, type IndicatorInstance, type IndicatorKind } from '../../lib/indicators'
import { MAX_COMPARE } from '../../lib/chart/compare'
import { compareColorFor, indicatorColor, useThemePalette } from '../../lib/chart/chartTheme'
import type { ChartPrefs } from '../../lib/chartPrefs'
import { fmtPrice } from '../../lib/format'
import { IcEye, IcEyeOff, IcX } from './Icons'
import { SymbolSearch } from './SymbolSearch'

const KINDS = Object.keys(INDICATOR_LABEL) as IndicatorKind[]
const uid = () => Math.random().toString(36).slice(2, 9)

/** `<input type=color>` only accepts #rrggbb. */
const toHex = (c: string): string => {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(c)
  return m ? '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('') : '#888888'
}

export function IndicatorsPanel({ value, onChange }: { value: IndicatorInstance[]; onChange: (f: (p: IndicatorInstance[]) => IndicatorInstance[]) => void }) {
  const [kind, setKind] = useState<IndicatorKind>('ema')
  const palette = useThemePalette()
  const patch = (id: string, p: Partial<IndicatorInstance>) => onChange((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i)))
  const num = (v: string, min = 1) => Math.max(min, Math.round(parseFloat(v) || min))
  return (
    <div className="p-3 flex flex-col gap-2">
      <div className="flex items-center justify-between"><span className="cv-label">Indicators</span><span className="text-[11px] cv-ink3">Alt + I</span></div>
      <div className="flex flex-col gap-1 max-h-[46vh] overflow-y-auto scroll-thin">
        {value.length === 0 && <div className="text-[12.5px] cv-ink3 px-1 py-2">No indicators yet. Add one below.</div>}
        {value.map((i) => (
          <div key={i.id} className="cv-row flex items-center gap-2 px-2 py-1" style={{ opacity: i.visible ? 1 : 0.55 }}>
            <button className="cv-tbtn !h-7 !min-w-7 !px-1.5" data-active={i.visible} aria-label={i.visible ? 'Hide indicator' : 'Show indicator'} onClick={() => patch(i.id, { visible: !i.visible })}>{i.visible ? <IcEye /> : <IcEyeOff />}</button>
            <span className="text-[13px] flex-1 min-w-0 truncate">{INDICATOR_LABEL[i.kind]}</span>
            {i.kind !== 'vwap' && <input className="cv-input cv-num !h-7 w-14 text-center !px-1" type="number" min={1} value={i.period} onChange={(e) => patch(i.id, { period: num(e.target.value) })} title={i.kind === 'macd' ? 'Fast' : 'Period'} />}
            {(i.kind === 'macd' || i.kind === 'supertrend' || i.kind === 'bb') && (
              <input className="cv-input cv-num !h-7 w-14 text-center !px-1" type="number" min={1} step={i.kind === 'macd' ? 1 : 0.5} value={i.period2 ?? 0}
                onChange={(e) => patch(i.id, { period2: i.kind === 'macd' ? num(e.target.value) : Math.max(0.5, parseFloat(e.target.value) || 1) })} title={i.kind === 'macd' ? 'Slow' : 'Multiplier'} />
            )}
            <input type="color" value={toHex(indicatorColor(i.kind, i.color, palette))} onChange={(e) => patch(i.id, { color: e.target.value })} className="cv-swatch" aria-label="Color" />
            <button className="cv-tbtn !h-7 !min-w-7 !px-1.5" aria-label="Remove indicator" onClick={() => onChange((prev) => prev.filter((x) => x.id !== i.id))}><IcX /></button>
          </div>
        ))}
      </div>
      <div className="flex gap-2 pt-1">
        <select className="cv-select flex-1 !h-8" value={kind} onChange={(e) => setKind(e.target.value as IndicatorKind)}>{KINDS.map((k) => <option key={k} value={k}>{INDICATOR_LABEL[k]}</option>)}</select>
        <button className="cv-btn cv-btn-accent" onClick={() => onChange((prev) => [...prev, { id: uid(), kind, ...INDICATOR_DEFAULTS[kind], visible: true }])}>Add</button>
      </div>
    </div>
  )
}

export function ComparePanel({ symbol, compare, forcedPercent, onAdd, onRemove }: { symbol: string; compare: string[]; forcedPercent: boolean; onAdd: (s: string) => void; onRemove: (s: string) => void }) {
  const palette = useThemePalette()
  const full = compare.length >= MAX_COMPARE
  return (
    <div className="p-3 flex flex-col gap-2">
      <div className="flex items-center justify-between"><span className="cv-label">Compare symbol</span><span className="text-[11px] cv-ink3">Alt + C</span></div>
      {compare.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {compare.map((s, i) => (
            <span key={s} className="cv-chip" style={{ pointerEvents: 'auto' }}>
              <i style={{ width: 8, height: 8, borderRadius: 9999, background: compareColorFor(palette, i), display: 'inline-block' }} />{s}
              <button aria-label={`Remove ${s}`} onClick={() => onRemove(s)}><IcX size={11} /></button>
            </span>
          ))}
        </div>
      )}
      {full
        ? <div className="text-[12.5px] cv-ink2 px-1 py-2">Maximum of {MAX_COMPARE} comparison symbols reached.</div>
        : <SymbolSearch placeholder="Add ticker (e.g. SPY)" exclude={[symbol.toUpperCase(), ...compare]} onPick={(s) => onAdd(s)} />}
      <p className="text-[11.5px] cv-ink3 leading-snug px-1">
        {forcedPercent ? 'Percentage scale is on while comparing. Remove all symbols to return to the normal scale.' : 'Adding a symbol switches the price scale to percentage so series start at the same point.'}
      </p>
    </div>
  )
}

function Row({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <div className="flex-1 min-w-0"><div className="text-[13px]">{label}</div>{hint && <div className="text-[11.5px] cv-ink3 leading-snug">{hint}</div>}</div>
      <button role="switch" aria-checked={on} aria-label={label} className="cv-switch" data-on={on} onClick={() => onChange(!on)} />
    </div>
  )
}

export function SettingsPanel({ prefs, patch, split }: { prefs: ChartPrefs; patch: (p: Partial<ChartPrefs>) => void; split: boolean }) {
  return (
    <div className="p-3 flex flex-col">
      <span className="cv-label mb-1">Chart settings</span>
      <Row label="Gridlines" on={prefs.grid} onChange={(v) => patch({ grid: v })} />
      <Row label="Symbol watermark" on={prefs.watermark} onChange={(v) => patch({ watermark: v })} />
      <Row label="Extended hours" hint="Saved as a preference. The data feed currently serves regular-session bars only." on={prefs.extended} onChange={(v) => patch({ extended: v })} />
      {split && <Row label="Sync crosshair" on={prefs.crosshairSync} onChange={(v) => patch({ crosshairSync: v })} />}
    </div>
  )
}

export function AlertPanel({ symbol, price, onCreate }: { symbol: string; price: number | null; onCreate: (type: 'price_above' | 'price_below', threshold: number) => Promise<void> }) {
  const [val, setVal] = useState(price != null ? String(Number(price.toFixed(price >= 1 ? 2 : 4))) : '')
  const [busy, setBusy] = useState(false)
  const n = parseFloat(val)
  const ok = Number.isFinite(n) && n > 0
  const go = async (t: 'price_above' | 'price_below') => { if (!ok || busy) return; setBusy(true); try { await onCreate(t, n) } finally { setBusy(false) } }
  return (
    <div className="p-3 flex flex-col gap-2.5">
      <span className="cv-label">Price alert · {symbol}</span>
      <div className="flex items-center gap-2">
        <input className="cv-input cv-num flex-1" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} aria-label="Alert price" onKeyDown={(e) => { if (e.key === 'Enter') void go(n >= (price ?? n) ? 'price_above' : 'price_below') }} />
        <span className="text-[11.5px] cv-ink3 cv-num">now {fmtPrice(price)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button className="cv-btn" style={{ color: 'rgb(var(--gain))' }} disabled={!ok || busy} onClick={() => void go('price_above')}>Crosses above</button>
        <button className="cv-btn" style={{ color: 'rgb(var(--loss))' }} disabled={!ok || busy} onClick={() => void go('price_below')}>Crosses below</button>
      </div>
    </div>
  )
}
