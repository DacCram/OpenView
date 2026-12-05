import { COLUMNS, COL_GROUPS, DEFAULT_COLS, normalizeCols, type ColKey } from '../../lib/screenerLogic'
import { Menu } from './Menu'

/** Show / hide any metric. The ticker column is always present. Order follows the catalogue, new columns append in catalogue order. */
export function ColumnPicker({ cols, onChange }: { cols: ColKey[]; onChange: (c: ColKey[]) => void }) {
  const on = new Set(cols)
  const flip = (k: ColKey) => {
    if (k === 'symbol') return
    if (on.has(k)) { if (cols.length > 2) onChange(cols.filter((c) => c !== k)) } else {
      // insert at the catalogue position so a re-enabled column returns to its natural place
      const order = COLUMNS.map((c) => c.key)
      const next = [...cols, k].sort((a, b) => order.indexOf(a) - order.indexOf(b))
      onChange(['symbol', ...next.filter((c) => c !== 'symbol')])
    }
  }
  return (
    <Menu label={<span>Columns <span className="num text-ink-3">{cols.length - 1}</span></span>} align="right" panelClass="w-[300px]">
      <div className="max-h-[420px] overflow-y-auto pr-1">
        {COL_GROUPS.map((g) => (
          <fieldset key={g} className="m-0 border-0 p-0 pb-2">
            <legend className="px-2 pb-0.5 pt-1 text-t11 font-semibold text-ink-3">{g}</legend>
            {COLUMNS.filter((c) => c.group === g).map((c) => (
              <label key={c.key} className={`flex items-center gap-2 rounded-dense px-2 py-1 text-t12 ${c.key === 'symbol' ? 'text-ink-3' : 'cursor-pointer text-ink-2 hover:bg-hover/[.06] hover:text-ink'}`} title={c.desc}>
                <input type="checkbox" className="accent-[rgb(var(--accent))]" checked={on.has(c.key)} disabled={c.key === 'symbol'} onChange={() => flip(c.key)} />
                <span className="truncate">{c.key === 'symbol' ? 'Ticker and name' : c.label}</span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <div className="border-t border-line pt-2">
        <button type="button" className="ed-link" onClick={() => onChange(normalizeCols([...DEFAULT_COLS]))}>Reset to default columns</button>
      </div>
    </Menu>
  )
}
