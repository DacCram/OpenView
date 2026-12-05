import { useEffect, useMemo, useRef, useState } from 'react'
import type { ScreenerRowV4 } from '../../lib/apiV4'
import { useDensity } from '../../lib/density'
import { fmtCompact, fmtPrice } from '../../lib/format'
import { COL_BY_KEY, type ColKey, type ColumnDef, type SortKey } from '../../lib/screenerLogic'
import { TickerLink } from '../TickerLink'
import { TickerLogo } from '../TickerLogo'
import { Spark } from '../macro/Spark'
import { GradePill } from './GradePill'

const HEAD_H = 34
const OVERSCAN = 8

const perfClass = (v: number | null): string => (v == null || v === 0 ? 'text-ink-3' : v > 0 ? 'text-gain' : 'text-loss')
const pct1 = (v: number | null): string => (v == null ? '—' : `${v.toFixed(1)}%`)

function RangeBar({ pos }: { pos: number | null }) {
  if (pos == null) return <span className="text-ink-3">—</span>
  const p = Math.max(0, Math.min(100, pos))
  return (
    <span className="inline-flex items-center gap-2 justify-end" title={`${Math.round(p)}% of the way from the 52-week low to the high`}>
      <span className="relative block h-px w-[52px] bg-line-strong" aria-hidden>
        <i className="absolute top-1/2 block h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink" style={{ left: `${p}%` }} />
      </span>
      <span className="num w-[26px] text-right text-ink-2">{Math.round(p)}</span>
    </span>
  )
}

function Cell({ c, r }: { c: ColumnDef; r: ScreenerRowV4 }) {
  const v = c.get(r)
  switch (c.kind) {
    case 'grade': return <GradePill grades={r.grades} />
    case 'price': return <span className="num">{fmtPrice(r.price)}{r.currency && r.currency !== 'USD' && <span className="ml-1 text-2xs text-ink-3">{r.currency}</span>}</span>
    case 'perf': { const n = v as number | null; return <span className={`num ${perfClass(n)}`}>{n == null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`}</span> }
    case 'cap': return <span className="num">{fmtCompact(v as number | null)}</span>
    case 'mult': { const n = v as number | null; return <span className="num">{n == null ? '—' : n <= 0 ? 'n/m' : n.toFixed(1)}</span> }
    case 'pct': return <span className="num">{pct1(v as number | null)}</span>
    case 'plain': return <span className="num">{v == null ? '—' : (v as number).toFixed(c.key === 'rsi14' ? 0 : 2)}</span>
    case 'range52': return <RangeBar pos={v as number | null} />
    case 'spark': return <Spark data={r.spark} width={76} height={22} area={false} />
    default: return <span className="truncate block text-ink-2">{(v as string | null) ?? '—'}</span>
  }
}

function SortMark({ dir, order }: { dir: 'asc' | 'desc'; order: number | null }) {
  return (
    <span className="inline-flex items-center gap-0.5 text-ink" aria-hidden>
      <svg width="8" height="8" viewBox="0 0 8 8"><path d={dir === 'asc' ? 'M1 5.5L4 2l3 3.5' : 'M1 2.5L4 6l3-3.5'} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {order != null && <span className="num text-[9px] leading-none">{order}</span>}
    </span>
  )
}

/**
 * Hairline table with a sticky header and sticky first column, windowed so only the rows in view are mounted (fixed row height
 * from the density setting). Pinned tickers are placed first by the caller; this component only draws them.
 */
export function ScreenerTable({ rows, cols, sort, onSort, pins, onPin, extras, onRemoveExtra }: {
  rows: ScreenerRowV4[]; cols: ColKey[]; sort: SortKey[]; onSort: (k: ColKey, additive: boolean) => void
  pins: string[]; onPin: (symbol: string) => void; extras: string[]; onRemoveExtra: (symbol: string) => void
}) {
  const rowH = useDensity() === 'compact' ? 30 : 40
  const wrap = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, h: 600 })
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const measure = () => setView((v) => (v.h === el.clientHeight ? v : { ...v, h: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const defs = useMemo(() => cols.map((k) => COL_BY_KEY[k]), [cols])
  const minW = defs.reduce((a, c) => a + c.width, 0)
  const pinSet = useMemo(() => new Set(pins.map((p) => p.toUpperCase())), [pins])
  const extraSet = useMemo(() => new Set(extras.map((p) => p.toUpperCase())), [extras])
  const start = Math.max(0, Math.floor(view.top / rowH) - OVERSCAN)
  const end = Math.min(rows.length, Math.ceil((view.top + view.h) / rowH) + OVERSCAN)
  const slice = rows.slice(start, end)
  const twoLine = rowH >= 40

  return (
    <div ref={wrap} className="panel relative h-full min-h-[360px] overflow-auto overscroll-contain" onScroll={(e) => { const t = (e.currentTarget as HTMLDivElement).scrollTop; setView((v) => (Math.abs(v.top - t) < 1 ? v : { ...v, top: t })) }}>
      <table className="border-separate border-spacing-0 text-t12" style={{ width: minW, minWidth: '100%', tableLayout: 'fixed' }}>
        <colgroup>{defs.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
        <thead>
          <tr>
            {defs.map((c, i) => {
              const idx = sort.findIndex((s) => s.key === c.key)
              const dir = idx >= 0 ? sort[idx].dir : null
              return (
                <th key={c.key} scope="col" aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className={`sticky-cell sticky top-0 border-b border-line-strong p-0 font-medium ${i === 0 ? 'left-0 z-20' : 'z-10'}`} style={{ height: HEAD_H }}>
                  <button type="button" title={`${c.desc}. Click to sort, Shift-click to add a secondary sort.`} onClick={(e) => onSort(c.key, e.shiftKey)}
                    className={`flex h-full w-full items-center gap-1 px-3 text-t11 transition-colors hover:text-ink ${c.align === 'right' ? 'justify-end' : 'justify-start'} ${dir ? 'text-ink' : 'text-ink-3'} ${i === 0 ? 'pl-10' : ''}`}>
                    <span className="truncate">{c.label}</span>
                    {dir && <SortMark dir={dir} order={sort.length > 1 ? idx + 1 : null} />}
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {start > 0 && <tr aria-hidden style={{ height: start * rowH }}><td colSpan={defs.length} /></tr>}
          {slice.map((r) => {
            const sym = r.symbol.toUpperCase()
            const pinned = pinSet.has(sym)
            return (
              <tr key={r.symbol} className="group" style={{ height: rowH }}>
                {defs.map((c, i) => (
                  i === 0 ? (
                    <td key={c.key} className="sticky-cell sticky left-0 z-[5] border-b border-line px-1" style={{ height: rowH }}>
                      <div className="flex items-center gap-2 min-w-0">
                        <button type="button" onClick={() => onPin(r.symbol)} aria-pressed={pinned} aria-label={pinned ? `Unpin ${r.symbol}` : `Pin ${r.symbol} to the top`} title={pinned ? 'Unpin' : 'Pin to top'}
                          className={`grid h-6 w-6 shrink-0 place-items-center rounded-dense transition-opacity hover:text-ink ${pinned ? 'text-ink opacity-100' : 'text-ink-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}>
                          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden fill={pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"><path d="M9.5 1.5l5 5-2 .5-2.5 3 .5 3-1 1-3-3-4 4-.5-.5 4-4-3-3 1-1 3 .5 3-2.5z" /></svg>
                        </button>
                        <TickerLogo symbol={r.symbol} name={r.name} size={20} />
                        <div className="min-w-0 flex-1 leading-tight">
                          <TickerLink symbol={r.symbol} className="text-t13 font-semibold text-ink">{r.symbol}</TickerLink>
                          {twoLine && <div className="min-w-0"><TickerLink symbol={r.symbol} className="text-t11 text-ink-3" title={`Open ${r.name} chart`}>{r.name}</TickerLink></div>}
                        </div>
                        {extraSet.has(sym) && (
                          <button type="button" onClick={() => onRemoveExtra(r.symbol)} aria-label={`Remove added symbol ${r.symbol}`} title="Remove (added by you)"
                            className="mr-1 grid h-5 w-5 shrink-0 place-items-center rounded-dense text-ink-3 opacity-0 hover:text-ink group-hover:opacity-100 focus-visible:opacity-100">
                            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
                          </button>
                        )}
                      </div>
                    </td>
                  ) : (
                    <td key={c.key} className={`border-b border-line px-3 group-hover:bg-hover/[.045] ${c.align === 'right' ? 'text-right' : 'text-left'} whitespace-nowrap overflow-hidden text-ellipsis`}>
                      <Cell c={c} r={r} />
                    </td>
                  )
                ))}
              </tr>
            )
          })}
          {end < rows.length && <tr aria-hidden style={{ height: (rows.length - end) * rowH }}><td colSpan={defs.length} /></tr>}
        </tbody>
      </table>
    </div>
  )
}
