import { useState } from 'react'
import type { Holding, HoldingInput } from '../../lib/apiV4'
import { fmtPrice } from '../../lib/format'
import { fmtMoney, fmtQty, fmtSignedMoney, fmtSignedPct, sortHoldings, tone, type Base, type HoldingSort } from '../../lib/portfolioLogic'
import { TickerLink } from '../TickerLink'
import { TickerLogo } from '../TickerLogo'
import { HoldingForm } from './HoldingForm'

const toneClass = (n: number | null): string => { const t = tone(n); return t === 'gain' ? 'text-gain' : t === 'loss' ? 'text-loss' : 'text-ink-3' }

interface Col { key: HoldingSort | null; label: string; align: 'left' | 'right'; w: number }
const COLS: Col[] = [
  { key: 'symbol', label: 'Holding', align: 'left', w: 220 },
  { key: 'quantity', label: 'Quantity', align: 'right', w: 88 },
  { key: null, label: 'Avg cost', align: 'right', w: 104 },
  { key: null, label: 'Price', align: 'right', w: 100 },
  { key: 'value', label: 'Value', align: 'right', w: 112 },
  { key: 'dayChangePct', label: 'Day', align: 'right', w: 124 },
  { key: 'unrealizedPct', label: 'Total return', align: 'right', w: 140 },
  { key: 'weightPct', label: 'Weight', align: 'right', w: 74 },
  { key: null, label: 'Account', align: 'left', w: 84 },
  { key: null, label: '', align: 'right', w: 128 },
]

/** Hairline holdings table; the ticker column sticks while the table scrolls inside its own container. */
export function HoldingsTable({ holdings, base, onUpdate, onDelete }: {
  holdings: Holding[]; base: Base; onUpdate: (id: number, input: HoldingInput) => Promise<void>; onDelete: (id: number) => Promise<void>
}) {
  const [sort, setSort] = useState<{ key: HoldingSort; dir: 'asc' | 'desc' }>({ key: 'value', dir: 'desc' })
  const [editing, setEditing] = useState<number | null>(null)
  const [confirm, setConfirm] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const rows = sortHoldings(holdings, sort.key, sort.dir)
  const click = (k: HoldingSort) => setSort((s) => (s.key === k ? { key: k, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: k === 'symbol' ? 'asc' : 'desc' }))
  const minW = COLS.reduce((a, c) => a + c.w, 0)

  return (
    <div className="overflow-x-auto" role="region" aria-label="Holdings" tabIndex={0}>
      <table className="w-full border-separate border-spacing-0 text-t13" style={{ minWidth: minW }}>
        <thead>
          <tr>
            {COLS.map((c, i) => (
              <th key={c.label || 'actions'} scope="col" aria-sort={c.key && sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                className={`border-b border-line-strong bg-canvas p-0 text-t11 font-medium ${i === 0 ? 'sticky left-0 z-10' : ''}`} style={{ width: c.w }}>
                {c.key ? (
                  <button type="button" onClick={() => click(c.key as HoldingSort)} className={`flex h-9 w-full items-center gap-1 px-3 transition-colors hover:text-ink ${c.align === 'right' ? 'justify-end' : ''} ${sort.key === c.key ? 'text-ink' : 'text-ink-3'}`}>
                    {c.label}{sort.key === c.key && <span aria-hidden className="text-[9px]">{sort.dir === 'asc' ? '▲' : '▼'}</span>}
                  </button>
                ) : <span className={`flex h-9 items-center px-3 text-ink-3 ${c.align === 'right' ? 'justify-end' : ''}`}>{c.label}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            editing === h.id ? (
              <tr key={h.id}>
                <td colSpan={COLS.length} className="border-b border-line bg-hover/[.03] px-3 py-4">
                  <HoldingForm holding={h} onCancel={() => setEditing(null)} onSubmit={async (input) => { await onUpdate(h.id, input); setEditing(null) }} />
                </td>
              </tr>
            ) : (
              <tr key={h.id} className="group">
                <td className="sticky left-0 z-[5] border-b border-line bg-canvas px-3 py-2 group-hover:bg-[color-mix(in_srgb,rgb(var(--hover))_5%,rgb(var(--canvas)))]">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <TickerLogo symbol={h.symbol} name={h.name} size={24} />
                    <div className="min-w-0 leading-tight">
                      <TickerLink symbol={h.symbol} className="font-semibold text-ink">{h.symbol}</TickerLink>
                      {h.name && <div className="min-w-0"><TickerLink symbol={h.symbol} className="text-t11 text-ink-3">{h.name}</TickerLink></div>}
                    </div>
                  </div>
                </td>
                <td className="num border-b border-line px-3 text-right group-hover:bg-hover/[.045]">{fmtQty(h.quantity)}</td>
                <td className="num border-b border-line px-3 text-right text-ink-2 group-hover:bg-hover/[.045]">{fmtPrice(h.avgCost)}<span className="ml-1 text-2xs text-ink-3">{h.currency ?? ''}</span></td>
                <td className="num border-b border-line px-3 text-right group-hover:bg-hover/[.045]">
                  {fmtPrice(h.price)}
                  {h.extPrice != null && h.session !== 'regular' && h.session !== 'closed' && <div className="text-t11 text-ink-3">{h.session === 'pre' ? 'Pre' : 'After'} {fmtPrice(h.extPrice)}</div>}
                </td>
                <td className="num border-b border-line px-3 text-right group-hover:bg-hover/[.045]">{fmtMoney(h.value, base)}</td>
                <td className={`num border-b border-line px-3 text-right group-hover:bg-hover/[.045] ${toneClass(h.dayChange)}`}>
                  {fmtSignedMoney(h.dayChange, base)}<div className="text-t11">{fmtSignedPct(h.dayChangePct)}</div>
                </td>
                <td className={`num border-b border-line px-3 text-right group-hover:bg-hover/[.045] ${toneClass(h.unrealized)}`}>
                  {fmtSignedMoney(h.unrealized, base)}<div className="text-t11">{fmtSignedPct(h.unrealizedPct)}</div>
                </td>
                <td className="num border-b border-line px-3 text-right text-ink-2 group-hover:bg-hover/[.045]">{h.weightPct == null ? '—' : `${h.weightPct.toFixed(1)}%`}</td>
                <td className="border-b border-line px-3 text-t12 text-ink-2 group-hover:bg-hover/[.045]">{h.account ?? <span className="text-ink-3">—</span>}</td>
                <td className="whitespace-nowrap border-b border-line px-3 text-right text-t12 group-hover:bg-hover/[.045]">
                  {confirm === h.id ? (
                    <span className="inline-flex items-center gap-3">
                      <button type="button" className="text-loss hover:underline" disabled={busy === h.id}
                        onClick={async () => { setBusy(h.id); try { await onDelete(h.id) } finally { setBusy(null); setConfirm(null) } }}>Delete {h.symbol}</button>
                      <button type="button" className="text-ink-3 hover:text-ink" onClick={() => setConfirm(null)}>Keep</button>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-3">
                      <button type="button" className="text-ink-3 hover:text-ink" onClick={() => setEditing(h.id)} aria-label={`Edit ${h.symbol}`}>Edit</button>
                      <button type="button" className="text-ink-3 hover:text-loss" onClick={() => setConfirm(h.id)} aria-label={`Delete ${h.symbol}`}>Delete</button>
                    </span>
                  )}
                </td>
              </tr>
            )
          ))}
        </tbody>
      </table>
    </div>
  )
}
