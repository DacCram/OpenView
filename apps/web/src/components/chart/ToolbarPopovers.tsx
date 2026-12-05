import { useState } from 'react'
import { BENCHMARKS } from '../../lib/chart/aliases'
import { MAX_COMPARE } from '../../lib/chart/compare'
import { compareColorFor, useThemePalette } from '../../lib/chart/chartTheme'
import type { ChartPrefs } from '../../lib/chartPrefs'
import { fmtPrice } from '../../lib/format'
import { IcX } from './Icons'
import { SymbolSearch } from './SymbolSearch'

export function ComparePanel({ symbol, compare, forcedPercent, onAdd, onRemove }: { symbol: string; compare: string[]; forcedPercent: boolean; onAdd: (s: string) => void; onRemove: (s: string) => void }) {
  const palette = useThemePalette()
  const full = compare.length >= MAX_COMPARE
  const bench = BENCHMARKS.filter((b) => b.symbol !== symbol.toUpperCase())
  return (
    <div className="p-3 flex flex-col gap-3">
      <div className="flex items-center justify-between"><span className="cv-label">Compare with</span><span className="text-[11px] cv-ink3">Alt + C</span></div>
      {compare.length > 0 && (
        <ul className="flex flex-col" aria-label="Active comparisons">
          {compare.map((s, i) => (
            <li key={s} className="flex items-center gap-2 h-8 border-b border-line last:border-0">
              <i aria-hidden style={{ width: 8, height: 8, borderRadius: 9999, background: compareColorFor(palette, i), display: 'inline-block' }} />
              <span className="cv-num text-[13px] font-semibold flex-1">{s}</span>
              <button className="cv-tbtn !h-7 !min-w-7 !px-1.5" aria-label={`Remove ${s}`} onClick={() => onRemove(s)}><IcX size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      {full
        ? <div className="text-[12.5px] cv-ink2 px-1 py-1">Maximum of {MAX_COMPARE} comparison symbols reached. Remove one to add another.</div>
        : (
          <>
            <SymbolSearch placeholder="Ticker or name (SPX, Nasdaq, NVDA)" aliases exclude={[symbol.toUpperCase(), ...compare]} onPick={(s) => onAdd(s)} />
            <div role="group" aria-label="Benchmarks" className="grid grid-cols-2 gap-x-2">
              {bench.map((b) => {
                const on = compare.includes(b.symbol)
                return (
                  <button key={b.symbol} className="cv-pop-item !h-8" data-active={on} disabled={on} onClick={() => onAdd(b.symbol)} title={`Compare with ${b.name}`}>
                    <span className="cv-num font-semibold w-[3.4rem] shrink-0 truncate">{b.symbol.replace(/^\^/, '')}</span>
                    <span className="truncate text-[12px] cv-ink2">{b.name}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      <p className="text-[11.5px] cv-ink3 leading-snug px-1">
        {forcedPercent ? 'Percentage scale is on while comparing. Remove every comparison to return to the price scale.' : 'Comparing switches the price scale to percentage so every line starts at the same point.'}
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
      <Row label="Extended hours" hint="Pre- and after-market bars on intraday intervals, shown dimmed." on={prefs.extended} onChange={(v) => patch({ extended: v })} />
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
