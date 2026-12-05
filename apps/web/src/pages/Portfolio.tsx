import { useMemo, useState } from 'react'
import { API_BASE, api } from '../lib/api'
import { P, type HoldingInput, type PortfolioResponse } from '../lib/apiV4'
import { useApi, useLocalStorage } from '../lib/hooks'
import { bestWorst, dayWithExtended, fmtMoney, fmtSignedMoney, fmtSignedPct, sumTotals, tone, type Base } from '../lib/portfolioLogic'
import { Freshness } from '../components/Freshness'
import { TickerLink } from '../components/TickerLink'
import { Segmented } from '../components/ui'
import { Allocation } from '../components/portfolio/Allocation'
import { HoldingForm } from '../components/portfolio/HoldingForm'
import { HoldingsTable } from '../components/portfolio/HoldingsTable'
import { ImportPanel } from '../components/portfolio/ImportPanel'
import { PerformancePanel } from '../components/portfolio/PerformancePanel'
import { downloadText } from '../components/screener/download'
import { Empty, SectionError, Skel } from '../components/macro/Panel'

const BASES = [{ id: 'USD', label: 'USD' }, { id: 'GBP', label: 'GBP' }] as const
const toneText = (n: number | null | undefined): string => { const t = tone(n); return t === 'gain' ? 'text-gain' : t === 'loss' ? 'text-loss' : 'text-ink' }
const PORTFOLIO_URL = P.portfolio().split('?')[0]

function Figure({ label, value, sub, cls = 'text-ink' }: { label: string; value: string; sub?: React.ReactNode; cls?: string }) {
  return (
    <div className="min-w-0 py-1 sm:px-6 sm:first:pl-0">
      <div className="text-t12 text-ink-3">{label}</div>
      <div className={`num truncate font-semibold tracking-[-.02em] ${cls}`} style={{ fontSize: 'var(--fig-lg)', lineHeight: 1.15 }}>{value}</div>
      {sub && <div className="mt-0.5 text-t12">{sub}</div>}
    </div>
  )
}

export function Portfolio() {
  const [base, setBase] = useLocalStorage<Base>('ov.portfolio.base', 'USD')
  const b: Base = base === 'GBP' ? 'GBP' : 'USD'
  const r = useApi<PortfolioResponse>(P.portfolio(b), 30000)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const d = r.data
  const holdings = d?.holdings ?? []
  const totals = d?.totals ?? (holdings.length ? sumTotals(holdings) : null)
  const day = totals ? dayWithExtended(totals) : null
  const bw = useMemo(() => bestWorst(holdings), [holdings])

  const add = async (input: HoldingInput) => { await api(PORTFOLIO_URL, { method: 'POST', json: input }); setAdding(false); r.reload() }
  const update = async (id: number, input: HoldingInput) => {
    const { symbol: _s, ...rest } = input
    void _s
    await api(P.holding(id), { method: 'PATCH', json: rest }); r.reload()
  }
  const remove = async (id: number) => {
    try { await api(P.holding(id), { method: 'DELETE' }); r.reload() }
    catch (e) { setNote(e instanceof Error ? `Could not delete: ${e.message}` : 'Could not delete the holding.') }
  }
  const exportCsv = async () => {
    setNote(null)
    try {
      const res = await fetch(API_BASE + P.portfolioCsv)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      downloadText(`openview-portfolio-${new Date().toISOString().slice(0, 10)}.csv`, await res.text())
    } catch (e) { setNote(e instanceof Error ? `Export failed: ${e.message}` : 'Export failed.') }
  }

  const loadingFirst = r.loading && !d
  const failedFirst = !d && !!r.error
  const empty = !!d && holdings.length === 0

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col pb-10" style={{ gap: 'var(--gap)' }}>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex items-baseline gap-4">
          <h1 className="m-0 text-t20 font-semibold tracking-[-.01em]">Portfolio</h1>
          <Freshness meta={d ?? (r.error ? { error: r.error, stale: true } : null)} onRetry={r.reload} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented items={BASES} value={b} onChange={(v) => setBase(v as Base)} />
          <button type="button" className="btn btn-accent" onClick={() => { setAdding((a) => !a); setImporting(false) }} aria-expanded={adding}>{adding ? 'Close form' : 'Add holding'}</button>
          <button type="button" className="btn" onClick={() => { setImporting((a) => !a); setAdding(false) }} aria-expanded={importing}>Import CSV</button>
          <button type="button" className="btn" onClick={() => void exportCsv()} disabled={!holdings.length}>Export CSV</button>
        </div>
      </header>
      {note && <div className="-mt-4 text-t12 text-amber" role="alert">{note} <button type="button" className="ed-link underline" onClick={() => setNote(null)}>Dismiss</button></div>}

      {loadingFirst && <div className="flex flex-col gap-3"><Skel className="h-14 w-72" /><Skel className="h-40" /></div>}
      {failedFirst && <SectionError msg={`Portfolio could not load: ${r.error}`} onRetry={r.reload} />}

      {adding && (
        <section className="border-y border-line py-4" aria-label="Add a holding">
          <h2 className="m-0 pb-3 text-t15 font-semibold">Add a holding</h2>
          <HoldingForm onSubmit={add} onCancel={() => setAdding(false)} />
        </section>
      )}
      {importing && <ImportPanel onClose={() => setImporting(false)} onDone={r.reload} />}

      {empty && !adding && !importing && (
        <section className="flex flex-col items-start gap-3 py-6" aria-label="Empty portfolio">
          <h2 className="m-0 text-t20 font-semibold">Start with your first holding</h2>
          <p className="m-0 max-w-[52ch] text-t13 text-ink-2">Add a ticker, how many shares you own and what you paid. OpenView then tracks value, day and total return, allocation and how you compare with the S&amp;P 500 and FTSE 100. Already have a spreadsheet? Import it as CSV.</p>
          <div className="flex gap-2"><button type="button" className="btn btn-accent" onClick={() => setAdding(true)}>Add holding</button><button type="button" className="btn" onClick={() => setImporting(true)}>Import CSV</button></div>
        </section>
      )}

      {totals && holdings.length > 0 && (
        <section aria-label="Portfolio totals">
          <div className="text-t12 text-ink-3">Total value</div>
          <div className="num font-semibold tracking-[-.02em]" style={{ fontSize: 'var(--fig-hero)', lineHeight: 1.05 }}>{fmtMoney(totals.value, b)}</div>
          <div className="mt-4 grid divide-line sm:grid-cols-3 sm:divide-x">
            <Figure label="Day's P&L" value={fmtSignedMoney(day?.total ?? totals.dayChange, b)} cls={toneText(day?.total)}
              sub={<span className={`num ${toneText(day?.total)}`}>{fmtSignedPct(day?.pct)}{day?.ext != null && <span className="ml-2 text-ink-3">incl. {fmtSignedMoney(day.ext, b)} after hours</span>}</span>} />
            <Figure label="Unrealised P&L" value={fmtSignedMoney(totals.unrealized, b)} cls={toneText(totals.unrealized)} sub={<span className={`num ${toneText(totals.unrealized)}`}>{fmtSignedPct(totals.unrealizedPct)}</span>} />
            <Figure label="Total cost" value={fmtMoney(totals.cost, b)} sub={<span className="text-ink-3">{holdings.length} {holdings.length === 1 ? 'holding' : 'holdings'}</span>} />
          </div>
        </section>
      )}

      {d && holdings.length > 0 && (
        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <PerformancePanel enabled />
          <div className="flex min-w-0 flex-col gap-8">
            <Allocation allocation={d.allocation} base={b} />
            {bw && (
              <div>
                <h2 className="m-0 pb-2 text-t15 font-semibold">Best and worst</h2>
                {([['Best', bw.best], ['Worst', bw.worst]] as const).map(([label, h]) => (
                  <div key={label} className="flex items-baseline gap-3 border-t border-line py-2 text-t13 first:border-t-0">
                    <span className="w-12 text-t12 text-ink-3">{label}</span>
                    <span className="min-w-0 flex-1 truncate"><TickerLink symbol={h.symbol} className="font-semibold">{h.symbol}</TickerLink>{h.name && <span className="ml-2 text-t12 text-ink-3">{h.name}</span>}</span>
                    <span className={`num ${toneText(h.unrealizedPct)}`}>{fmtSignedPct(h.unrealizedPct)}</span>
                  </div>
                ))}
                <p className="m-0 pt-1 text-t11 text-ink-3">Ranked by total return since purchase.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {d && holdings.length > 0 && (
        <section aria-label="Holdings">
          <h2 className="m-0 pb-2 text-t15 font-semibold">Holdings</h2>
          <HoldingsTable holdings={holdings} base={b} onUpdate={update} onDelete={remove} />
          <p className="m-0 pt-3 text-t11 text-ink-3">
            Values are in {b}.{Object.keys(d.fx ?? {}).length > 0 && ` FX: ${Object.entries(d.fx).map(([k, v]) => `${k} ${Number(v).toFixed(4)}`).join(', ')}.`} UK listings quoted in pence are converted to pounds.
          </p>
        </section>
      )}
      {!d && !loadingFirst && !failedFirst && <Empty>No portfolio data yet.</Empty>}
    </div>
  )
}
