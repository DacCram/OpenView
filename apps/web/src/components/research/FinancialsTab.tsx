import { useState } from 'react'
import { P, type FinLine, type FinancialsResponse } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { useChartPalette } from '../../lib/theme'
import { DASH, KEY_LINES, PER_SHARE_LINES, compactNumber, fmtEps, fmtPercent, fmtPeriod, fullNumber, isNum, orderLines, sparkBars } from '../../lib/researchLogic'
import { Freshness } from '../Freshness'
import { Segmented } from '../ui'
import { Block, SkeletonRows, Unavailable, dirText, useElementWidth } from './parts'

type Stmt = 'income' | 'balance' | 'cashflow'
type Freq = 'annual' | 'quarterly'
const STMT_LABEL: Record<Stmt, string> = { income: 'Income statement', balance: 'Balance sheet', cashflow: 'Cash flow' }
const STMT_ITEMS = (Object.keys(STMT_LABEL) as Stmt[]).map((id) => ({ id, label: STMT_LABEL[id] }))
const FREQ_ITEMS: { id: Freq; label: string }[] = [{ id: 'annual', label: 'Annual' }, { id: 'quarterly', label: 'Quarterly' }]

export function FinancialsTab({ symbol, active }: { symbol: string; active: boolean }) {
  const [stmt, setStmt] = useState<Stmt>('income')
  const [freq, setFreq] = useState<Freq>('annual')
  const q = useApi<FinancialsResponse>(active ? P.financials(symbol, freq) : null)
  const d = q.data && q.data.symbol?.toUpperCase() === symbol.toUpperCase() && q.data.freq === freq ? q.data : null
  const lines = d ? orderLines(stmt, d[stmt] ?? []) : []
  const cur = d?.currency ?? ''

  return (
    <div className="rp-stack">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Segmented items={STMT_ITEMS} value={stmt} onChange={setStmt} />
        <div className="flex items-center gap-3">
          {d && <Freshness meta={d} onRetry={q.reload} />}
          <Segmented items={FREQ_ITEMS} value={freq} onChange={setFreq} />
        </div>
      </div>
      {q.loading && !d && <SkeletonRows rows={7} />}
      {!d && !q.loading && <Unavailable what="Financial statements" meta={null} detail={q.error} onRetry={q.reload} />}
      {d && !lines.length && <p className="rp-sub py-2">No {STMT_LABEL[stmt].toLowerCase()} lines were returned for this symbol.</p>}
      {d && lines.length > 0 && (
        <>
          {stmt === 'balance' && <CashVsDebt lines={d.balance} cur={cur} />}
          <Block title={STMT_LABEL[stmt]} note={`${freq === 'annual' ? 'Fiscal years' : 'Quarters'}, newest first${cur ? `, in ${cur}` : ''}. Hover a figure for the full value. The small bars run oldest to newest.`}>
            <StatementTable lines={lines} periods={d.periods} />
          </Block>
        </>
      )}
    </div>
  )
}

function SparkBars({ values, label }: { values: (number | null)[]; label: string }) {
  const pal = useChartPalette()
  const chrono = [...values].reverse()
  const { bars, zero } = sparkBars(chrono)
  const W = 84, H = 22, gap = 2
  const n = Math.max(1, chrono.length)
  const bw = Math.max(2, (W - gap * (n - 1)) / n)
  const zy = zero * (H - 2) + 1
  return (
    <svg width={W} height={H} role="img" aria-label={`${label}, oldest to newest`} className="block">
      <line x1={0} x2={W} y1={zy} y2={zy} stroke={pal.grid} />
      {bars.map((b, i) => {
        if (b.value == null) return null
        const h = Math.max(1, b.frac * (H - 2))
        return <rect key={i} x={i * (bw + gap)} y={b.neg ? zy : zy - h} width={bw} height={h} rx={1} fill={b.neg ? pal.down : pal.text} opacity={b.neg ? 0.9 : i === bars.length - 1 ? 0.95 : 0.5}><title>{fullNumber(b.value, 2)}</title></rect>
      })}
    </svg>
  )
}

function StatementTable({ lines, periods }: { lines: FinLine[]; periods: string[] }) {
  return (
    <div className="rp-scroll">
      <table className="rp-table" style={{ minWidth: 200 + periods.length * 104 }}>
        <thead>
          <tr>
            <th style={{ minWidth: 150 }}>&nbsp;</th>
            <th style={{ textAlign: 'left' }}>Trend</th>
            {periods.map((p) => <th key={p} title={p}>{fmtPeriod(p)}</th>)}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const key = KEY_LINES.has(l.key)
            const perShare = PER_SHARE_LINES.has(l.key)
            const fmt = (v: number | null) => (perShare ? fmtEps(v) : compactNumber(v))
            return (
              <tr key={l.key} className={key ? 'rp-key' : ''}>
                <td className="rp-tall text-ink" style={{ fontWeight: key ? 600 : 400 }}>{l.label}</td>
                <td className="rp-tall" style={{ textAlign: 'left' }}><SparkBars values={l.values} label={l.label} /></td>
                {periods.map((p, i) => {
                  const v = l.values[i] ?? null
                  const y = l.yoy[i] ?? null
                  return (
                    <td key={p} className="rp-tall" title={isNum(v) ? fullNumber(v, 2) : undefined}>
                      {fmt(v)}
                      <span className={`rp-yoy ${dirText(y)}`} style={{ opacity: y == null ? 0.5 : 0.85 }}>{y == null ? DASH : fmtPercent(y, 1, true)}</span>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function CashVsDebt({ lines, cur }: { lines: FinLine[]; cur: string }) {
  const pal = useChartPalette()
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const cash = lines.find((l) => l.key === 'totalCash')?.values[0] ?? null
  const debt = lines.find((l) => l.key === 'totalDebt')?.values[0] ?? null
  if (!isNum(cash) && !isNum(debt)) return null
  const max = Math.max(isNum(cash) ? cash : 0, isNum(debt) ? debt : 0, 1)
  const net = isNum(cash) && isNum(debt) ? cash - debt : null
  const rows: { label: string; v: number | null; op: number }[] = [{ label: 'Total cash', v: cash, op: 0.75 }, { label: 'Total debt', v: debt, op: 0.35 }]
  return (
    <Block title="Cash and debt" note="Latest period" right={net != null ? <span className="text-[12px] text-ink-2">{net >= 0 ? 'Net cash' : 'Net debt'} <span className="num text-ink font-semibold" title={fullNumber(net, 0)}>{compactNumber(Math.abs(net))}{cur ? ` ${cur}` : ''}</span></span> : undefined}>
      <div ref={ref} className="space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-3">
            <span className="w-20 shrink-0 text-[12px] text-ink-2">{r.label}</span>
            <div className="flex-1 h-2.5 rounded-full relative" style={{ background: 'rgb(var(--ink) / .06)' }}>
              {isNum(r.v) && w > 0 && <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(1, (Math.max(0, r.v) / max) * 100)}%`, background: pal.text, opacity: r.op }} />}
            </div>
            <span className="w-16 shrink-0 text-right num text-[12px] text-ink" title={fullNumber(r.v, 0)}>{compactNumber(r.v)}</span>
          </div>
        ))}
      </div>
    </Block>
  )
}
