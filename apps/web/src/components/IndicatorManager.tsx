import { useState } from 'react'
import { INDICATOR_DEFAULTS, INDICATOR_LABEL, type IndicatorInstance, type IndicatorKind } from '../lib/indicators'

const KINDS = Object.keys(INDICATOR_LABEL) as IndicatorKind[]
const uid = () => Math.random().toString(36).slice(2, 9)

export function IndicatorManager({ value, onChange, onClose }: { value: IndicatorInstance[]; onChange: (v: IndicatorInstance[]) => void; onClose: () => void }) {
  const [kind, setKind] = useState<IndicatorKind>('sma')
  const patch = (id: string, p: Partial<IndicatorInstance>) => onChange(value.map((i) => (i.id === id ? { ...i, ...p } : i)))
  const num = (v: string, min = 1) => Math.max(min, Math.round(parseFloat(v) || min))
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="glass-card w-full max-w-lg p-6 max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between mb-4"><h2 className="text-lg font-semibold">Indicators</h2><button className="btn !px-3" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="overflow-y-auto scroll-thin flex flex-col gap-2 flex-1">
          {value.length === 0 && <div className="text-[13px] text-white/40 p-2">No indicators. Add one below.</div>}
          {value.map((i) => (
            <div key={i.id} className="flex items-center gap-2 glass rounded-full pl-3 pr-2 py-1.5">
              <input type="checkbox" checked={i.visible} onChange={(e) => patch(i.id, { visible: e.target.checked })} aria-label="Visible" className="accent-[#38E1FF]" />
              <span className="text-[13px] flex-1 min-w-0 truncate">{INDICATOR_LABEL[i.kind]}</span>
              {i.kind !== 'vwap' && <input className="input !py-1 !px-3 w-16 num text-center" type="number" min={1} value={i.period} onChange={(e) => patch(i.id, { period: num(e.target.value) })} title={i.kind === 'macd' ? 'Fast' : 'Period'} />}
              {(i.kind === 'macd' || i.kind === 'supertrend' || i.kind === 'bb') && <input className="input !py-1 !px-3 w-16 num text-center" type="number" min={1} step={i.kind === 'macd' ? 1 : 0.5} value={i.period2 ?? 0} onChange={(e) => patch(i.id, { period2: i.kind === 'macd' ? num(e.target.value) : Math.max(0.5, parseFloat(e.target.value) || 1) })} title={i.kind === 'macd' ? 'Slow' : 'Multiplier'} />}
              <input type="color" value={i.color} onChange={(e) => patch(i.id, { color: e.target.value })} className="w-7 h-7 rounded-full bg-transparent border-0 p-0 cursor-pointer" aria-label="Color" />
              <button className="btn btn-danger !px-3 !py-1" onClick={() => onChange(value.filter((x) => x.id !== i.id))} aria-label="Remove">✕</button>
            </div>
          ))}
        </div>
        <div className="flex gap-2 mt-4">
          <select className="input flex-1" value={kind} onChange={(e) => setKind(e.target.value as IndicatorKind)}>{KINDS.map((k) => <option key={k} value={k}>{INDICATOR_LABEL[k]}</option>)}</select>
          <button className="btn btn-accent" onClick={() => onChange([...value, { id: uid(), kind, ...INDICATOR_DEFAULTS[kind], visible: true }])}>Add</button>
        </div>
        <p className="text-[11px] text-white/35 mt-3">Saved to this browser and synced to your server preferences.</p>
      </div>
    </div>
  )
}
