import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { INDICATOR_DEFAULTS, INDICATOR_GROUPS, INDICATOR_INFO, INDICATOR_LABEL, type IndicatorInstance, type IndicatorKind } from '../lib/indicators'
import { indicatorColor, useThemePalette } from '../lib/chart/chartTheme'
import { portalRoot } from '../lib/chart/portal'
import { IcEye, IcEyeOff, IcPlus, IcSearch, IcX } from './chart/Icons'

const KINDS = Object.keys(INDICATOR_LABEL) as IndicatorKind[]
const uid = () => Math.random().toString(36).slice(2, 9)
const toHex = (c: string): string => {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(c)
  return m ? '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('') : '#888888'
}

interface Field { key: 'period' | 'period2'; label: string; min: number; max?: number; step?: number; int?: boolean; hint?: string }
/** Editable parameters per indicator kind. */
export function fieldsFor(kind: IndicatorKind): Field[] {
  switch (kind) {
    case 'vwap': return []
    case 'macd': return [{ key: 'period', label: 'Fast', min: 1, int: true }, { key: 'period2', label: 'Slow', min: 2, int: true }]
    case 'bb': return [{ key: 'period', label: 'Length', min: 2, int: true }, { key: 'period2', label: 'Multiplier', min: 0.5, step: 0.5 }]
    case 'supertrend': return [{ key: 'period', label: 'ATR length', min: 1, int: true }, { key: 'period2', label: 'Multiplier', min: 0.5, step: 0.5 }]
    case 'vpvr': return [{ key: 'period', label: 'Rows', min: 4, max: 200, int: true }, { key: 'period2', label: 'Value area %', min: 10, max: 100, int: true }]
    case 'autofib': return [{ key: 'period', label: 'Lookback', min: 0, int: true, hint: '0 = visible range' }]
    default: return [{ key: 'period', label: 'Length', min: 1, int: true }]
  }
}
const clampField = (f: Field, raw: string, fallback: number): number => {
  const n = parseFloat(raw)
  if (!Number.isFinite(n)) return fallback
  const v = f.int ? Math.round(n) : n
  return Math.min(f.max ?? Infinity, Math.max(f.min, v))
}

/** Number input that lets you type freely (e.g. "2" on the way to "24") and only commits valid in-range values; blur snaps to the range. */
function NumField({ f, value, onCommit }: { f: Field; value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => { setText(String(value)) }, [value])
  return (
    <input className="cv-input cv-num !h-8 w-16 text-center !px-1" type="number" inputMode="decimal" min={f.min} max={f.max} step={f.step ?? 1} value={text} aria-label={f.label}
      onChange={(e) => {
        setText(e.target.value)
        const n = parseFloat(e.target.value)
        if (Number.isFinite(n) && n >= f.min && n <= (f.max ?? Infinity)) onCommit(f.int ? Math.round(n) : n)
      }}
      onBlur={() => { const v = clampField(f, text, value); setText(String(v)); if (v !== value) onCommit(v) }} />
  )
}

/**
 * Indicators dialog (Alt+I): catalogue on the left (grouped, searchable, click to add), the indicators on this chart on the right
 * (visibility, parameters, colour, remove). Renders into a portal so it also works while the chart is fullscreen.
 */
export function IndicatorManager({ value, onChange, onClose }: { value: IndicatorInstance[]; onChange: (f: (p: IndicatorInstance[]) => IndicatorInstance[]) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const palette = useThemePalette()
  const search = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const prevFocus = useRef<Element | null>(null)

  useEffect(() => {
    prevFocus.current = document.activeElement
    search.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return }
      if (e.key === 'Tab' && box.current) {
        const f = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, [tabindex="0"]')].filter((x) => x.offsetParent !== null)
        if (!f.length) return
        const first = f[0], last = f[f.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('keydown', key, true); (prevFocus.current as HTMLElement | null)?.focus?.() }
  }, [onClose])

  const patch = (id: string, p: Partial<IndicatorInstance>) => onChange((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i)))
  const add = (kind: IndicatorKind) => onChange((prev) => [...prev, { id: uid(), kind, ...INDICATOR_DEFAULTS[kind], visible: true }])
  const needle = q.trim().toLowerCase()
  const groups = useMemo(
    () => INDICATOR_GROUPS.map((g) => ({
      g, kinds: KINDS.filter((k) => INDICATOR_INFO[k].group === g && (!needle || `${INDICATOR_LABEL[k]} ${INDICATOR_INFO[k].blurb} ${k}`.toLowerCase().includes(needle))),
    })).filter((x) => x.kinds.length),
    [needle],
  )

  return createPortal(
    <div className="fixed inset-0 z-[950] flex items-end md:items-center justify-center md:p-6 bg-black/50" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="ind-title" className="cv-modal w-full md:max-w-3xl h-[88dvh] md:h-[min(620px,86vh)] flex flex-col">
        <div className="flex items-center gap-3 px-4 h-12 shrink-0 border-b border-line">
          <h2 id="ind-title" className="text-[15px] font-semibold flex-1">Indicators</h2>
          <span className="text-[11px] cv-ink3 hidden md:inline">Alt + I</span>
          <button className="cv-tbtn !h-9 !min-w-9" aria-label="Close indicators" onClick={onClose}><IcX /></button>
        </div>
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <section className="md:w-[46%] min-h-0 flex flex-col md:border-r border-line max-md:h-1/2 max-md:border-b" aria-label="Add an indicator">
            <div className="p-3 pb-2">
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 cv-ink3"><IcSearch /></span>
                <input ref={search} className="cv-input w-full !h-9" style={{ paddingLeft: 30 }} placeholder="Search indicators" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search indicators" />
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-2 pb-3">
              {groups.length === 0 && <p className="text-[12.5px] cv-ink3 px-2 py-3">No indicator matches "{q}".</p>}
              {groups.map(({ g, kinds }) => (
                <div key={g} className="mb-2">
                  <h3 className="text-[12px] font-semibold cv-ink2 px-2 pt-2 pb-1">{g}</h3>
                  {kinds.map((k) => (
                    <button key={k} className="cv-pop-item !h-auto !min-h-[44px] !py-1.5 !items-start group" onClick={() => add(k)} aria-label={`Add ${INDICATOR_LABEL[k]}`}>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13px] cv-ink">{INDICATOR_LABEL[k]}</span>
                        <span className="block text-[11.5px] cv-ink3 leading-snug">{INDICATOR_INFO[k].blurb}</span>
                      </span>
                      <span className="cv-ink3 mt-0.5 shrink-0"><IcPlus size={14} /></span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </section>
          <section className="flex-1 min-h-0 flex flex-col" aria-label="Indicators on this chart">
            <h3 className="text-[12px] font-semibold cv-ink2 px-4 pt-3 pb-1">On this chart <span className="cv-num cv-ink3 font-normal">{value.length}</span></h3>
            <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-3 pb-3 flex flex-col gap-1.5">
              {value.length === 0 && <p className="text-[12.5px] cv-ink3 px-1 py-3">Nothing added yet. Pick an indicator from the list.</p>}
              {value.map((i) => (
                <div key={i.id} className="cv-row px-2 py-1.5 flex flex-col gap-1.5" style={{ opacity: i.visible ? 1 : 0.6 }}>
                  <div className="flex items-center gap-1.5">
                    <button className="cv-tbtn !h-9 !min-w-9" aria-pressed={i.visible} aria-label={`${i.visible ? 'Hide' : 'Show'} ${INDICATOR_LABEL[i.kind]}`} onClick={() => patch(i.id, { visible: !i.visible })}>{i.visible ? <IcEye /> : <IcEyeOff />}</button>
                    <span className="text-[13px] flex-1 min-w-0 truncate">{INDICATOR_LABEL[i.kind]}</span>
                    <input type="color" value={toHex(indicatorColor(i.kind, i.color, palette))} onChange={(e) => patch(i.id, { color: e.target.value })} className="cv-swatch" aria-label={`${INDICATOR_LABEL[i.kind]} colour`} />
                    <button className="cv-tbtn !h-9 !min-w-9" aria-label={`Remove ${INDICATOR_LABEL[i.kind]}`} onClick={() => onChange((prev) => prev.filter((x) => x.id !== i.id))}><IcX /></button>
                  </div>
                  {fieldsFor(i.kind).length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-1 pb-0.5">
                      {fieldsFor(i.kind).map((f) => (
                        <label key={f.key} className="flex items-center gap-2 text-[12px] cv-ink2">
                          {f.label}
                          <NumField f={f} value={i[f.key] ?? INDICATOR_DEFAULTS[i.kind][f.key] ?? f.min} onCommit={(v) => patch(i.id, { [f.key]: v })} />
                          {f.hint && <span className="text-[11px] cv-ink3">{f.hint}</span>}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <p className="text-[11.5px] cv-ink3 px-4 py-2 border-t border-line">Saved in this browser and synced to your server preferences.</p>
          </section>
        </div>
      </div>
    </div>,
    portalRoot(),
  )
}
export default IndicatorManager
