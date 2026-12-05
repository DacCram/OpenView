import { useState } from 'react'
import {
  CAP_BANDS, INDICES, PRESETS, RANGE_DEFS, RANGE_GROUPS, REGIONS, activeFilterCount, capBandOf, describeFilters, emptyFilters, hasActiveFilters,
  matchPreset, setRange, type Preset, type RangeKey, type ScreenFilters,
} from '../../lib/screenerLogic'
import { Menu } from './Menu'
import { RangeInput } from './RangeInput'

function toggle<T>(xs: readonly T[], x: T): T[] { return xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x] }

function CheckList<T extends string>({ items, selected, onToggle, labelOf }: { items: readonly T[]; selected: readonly T[]; onToggle: (x: T) => void; labelOf?: (x: T) => string }) {
  return (
    <div className="max-h-[280px] overflow-y-auto" role="group">
      {items.map((x) => (
        <label key={x} className="flex items-center gap-2 px-2 py-1.5 rounded-dense text-t12 text-ink-2 hover:bg-hover/[.06] hover:text-ink cursor-pointer">
          <input type="checkbox" className="accent-[rgb(var(--accent))]" checked={selected.includes(x)} onChange={() => onToggle(x)} />
          <span className="truncate">{labelOf ? labelOf(x) : x}</span>
        </label>
      ))}
    </div>
  )
}

const summarise = (xs: readonly string[], all: string): string => (xs.length === 0 ? all : xs.length <= 2 ? xs.join(', ') : `${xs.length} selected`)

/** Presets as plain text choices (not pills), a compact control row and an expandable drawer with every numeric filter. */
export function FilterBar({ filters, onChange, onPreset, sectors, shown, total }: {
  filters: ScreenFilters; onChange: (f: ScreenFilters) => void; onPreset: (p: Preset) => void; sectors: string[]; shown: number; total: number
}) {
  const [drawer, setDrawer] = useState(false)
  const preset = matchPreset(filters)
  const active = activeFilterCount(filters)
  const frags = describeFilters(filters, preset?.name)
  const band = capBandOf(filters.ranges.cap)

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1" role="group" aria-label="Presets">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" onClick={() => (preset?.id === p.id ? onChange(emptyFilters()) : onPreset(p))} aria-pressed={preset?.id === p.id} title={p.formula}
            className={`relative py-1 text-t13 transition-colors ${preset?.id === p.id ? 'text-ink font-semibold' : 'text-ink-3 hover:text-ink-2'}`}>
            {p.name}
            {preset?.id === p.id && <span aria-hidden className="absolute left-0 right-0 -bottom-px h-0.5 bg-ink rounded-full" />}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-[170px]" type="search" placeholder="Search ticker or name" aria-label="Search ticker or name" value={filters.q} onChange={(e) => onChange({ ...filters, q: e.target.value })} />
        <select className="input" aria-label="Market cap" value={band}
          onChange={(e) => {
            const b = CAP_BANDS.find((x) => x.id === e.target.value)
            onChange(setRange(filters, 'cap', b ? { min: b.min, max: b.max } : null))
          }}>
          <option value="any">Any market cap</option>
          {CAP_BANDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          {band === 'custom' && <option value="custom">Custom range</option>}
        </select>
        <Menu label={<span>Sector: <span className="text-ink-2">{summarise(filters.sectors, 'All')}</span></span>} active={filters.sectors.length > 0}>
          <CheckList items={sectors} selected={filters.sectors} onToggle={(s) => onChange({ ...filters, sectors: toggle(filters.sectors, s) })} />
          {sectors.length === 0 && <div className="px-2 py-1.5 text-t12 text-ink-3">Sectors appear once data loads.</div>}
        </Menu>
        <Menu label={<span>Region: <span className="text-ink-2">{summarise(filters.regions, 'All')}</span></span>} active={filters.regions.length > 0}>
          <CheckList items={REGIONS} selected={filters.regions} onToggle={(r) => onChange({ ...filters, regions: toggle(filters.regions, r) })} />
        </Menu>
        <Menu label={<span>Index: <span className="text-ink-2">{summarise(filters.indices.map((i) => INDICES.find((x) => x.id === i)?.label ?? i), 'All')}</span></span>} active={filters.indices.length > 0}>
          <CheckList items={INDICES.map((i) => i.id)} selected={filters.indices} labelOf={(i) => INDICES.find((x) => x.id === i)?.label ?? i} onToggle={(i) => onChange({ ...filters, indices: toggle(filters.indices, i) })} />
        </Menu>
        <button type="button" className="btn" aria-expanded={drawer} onClick={() => setDrawer((d) => !d)}>
          {drawer ? 'Hide filters' : 'More filters'}{active > 0 && <span className="num text-ink-3">{active}</span>}
        </button>
      </div>

      {drawer && (
        <div className="grid gap-x-10 gap-y-5 border-y border-line py-4 sm:grid-cols-2 xl:grid-cols-3 pop-in">
          {RANGE_GROUPS.map((g) => (
            <fieldset key={g} className="min-w-0 m-0 p-0 border-0">
              <legend className="text-t12 font-semibold text-ink pb-1">{g}</legend>
              {RANGE_DEFS.filter((d) => d.group === g).map((d) => (
                <RangeInput key={d.key} label={d.label} unit={d.unit} value={filters.ranges[d.key]} onChange={(r) => onChange(setRange(filters, d.key as RangeKey, r))} />
              ))}
            </fieldset>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-t12 text-ink-3 min-h-[18px]" aria-live="polite">
        <span className="num text-ink-2">{shown.toLocaleString()} of {total.toLocaleString()} names</span>
        {hasActiveFilters(filters) ? (
          <>
            <span className="min-w-0 text-ink-2">
              {preset ? <><span className="font-semibold text-ink">{preset.name}</span>: {preset.formula}</> : frags.join(', ')}
            </span>
            <button type="button" className="ed-link underline underline-offset-2" onClick={() => onChange(emptyFilters())}>Clear all</button>
          </>
        ) : <span>No filters. Pick a preset or narrow by market cap, sector or region.</span>}
      </div>
    </div>
  )
}
