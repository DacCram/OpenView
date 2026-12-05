import { useEffect, useState } from 'react'
import type { Range } from '../../lib/screenerLogic'

const parse = (s: string): number | undefined => { const t = s.trim().replace(/,/g, ''); if (t === '' || t === '-' || t === '.') return undefined; const n = Number(t); return Number.isFinite(n) ? n : undefined }

function Field({ value, onValue, label, placeholder }: { value: number | undefined; onValue: (n: number | undefined) => void; label: string; placeholder: string }) {
  const [text, setText] = useState(value == null ? '' : String(value))
  // follow external changes (preset applied, filters cleared) but never clobber what the user is mid-typing
  useEffect(() => { if (parse(text) !== value) setText(value == null ? '' : String(value)) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input className="input num w-[72px] text-right" inputMode="decimal" aria-label={label} placeholder={placeholder} value={text}
      onChange={(e) => { setText(e.target.value); onValue(parse(e.target.value)) }} />
  )
}

/** "label [min] to [max] unit" row used by the filter drawer. */
export function RangeInput({ label, unit, value, onChange }: { label: string; unit: string; value: Range | undefined; onChange: (r: Range | null) => void }) {
  const set = (k: 'min' | 'max', n: number | undefined) => {
    const next: Range = { ...(value ?? {}) }
    if (n == null) delete next[k]; else next[k] = n
    onChange(next.min == null && next.max == null ? null : next)
  }
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="text-t12 text-ink-2 min-w-0 truncate">{label}</span>
      <span className="flex items-center gap-1.5 shrink-0">
        <Field value={value?.min} onValue={(n) => set('min', n)} label={`${label} minimum`} placeholder="Min" />
        <span className="text-ink-3 text-t11">to</span>
        <Field value={value?.max} onValue={(n) => set('max', n)} label={`${label} maximum`} placeholder="Max" />
        <span className="text-ink-3 text-t11 w-[18px]">{unit === '$B' ? '$B' : unit}</span>
      </span>
    </div>
  )
}
