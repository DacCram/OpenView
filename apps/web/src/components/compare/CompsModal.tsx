import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type SearchResult } from '../../lib/api'
import { useApp } from '../../lib/AppContext'
import { comparePath, type CompareResponse } from '../../lib/apiV2'
import { useDossiers } from '../../lib/dossierData'
import { useApi } from '../../lib/hooks'
import { useChartPalette } from '../../lib/theme'
import { fmtBig } from '../../lib/dossierLogic'
import { TickerLogo } from '../TickerLogo'
import { Skeleton } from '../ui'
import { IcPlus, IcX } from '../dossier/dIcons'
import { CompareChart } from './CompareChart'
import { rankTable, totalReturn } from './compLogic'

const MAX = 4

/** Peer comparison: pick 2-4 tickers, normalised performance chart + fundamentals table with the best value per row highlighted. */
export function CompsModal() {
  const [open, setOpen] = useState(false)
  const [symbols, setSymbols] = useState<string[]>([])
  const { watchlist, activeSymbol } = useApp()
  const wlRef = useRef({ watchlist, activeSymbol })
  wlRef.current = { watchlist, activeSymbol }
  const lastFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const f = (e: Event) => {
      const req = ((e as CustomEvent<{ symbols?: string[] }>).detail?.symbols ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean)
      setOpen((wasOpen) => { if (!wasOpen) lastFocus.current = document.activeElement as HTMLElement | null; return true })
      setSymbols((cur) => {
        const base = [...new Set([...cur, ...req])]
        if (base.length === 0 && wlRef.current.activeSymbol) base.push(wlRef.current.activeSymbol)
        if (base.length < 2) { const peer = wlRef.current.watchlist.find((s) => !base.includes(s)); if (peer) base.push(peer) }
        return base.slice(0, MAX)
      })
    }
    window.addEventListener('ov:comps', f)
    return () => window.removeEventListener('ov:comps', f)
  }, [])
  const close = useCallback(() => { setOpen(false); setTimeout(() => lastFocus.current?.focus?.(), 0) }, [])
  if (!open) return null
  return <Modal symbols={symbols} setSymbols={setSymbols} close={close} />
}

function Modal({ symbols, setSymbols, close }: { symbols: string[]; setSymbols: (f: (p: string[]) => string[]) => void; close: () => void }) {
  const pal = useChartPalette()
  const dlg = useRef<HTMLDivElement>(null)
  const ds = useDossiers(symbols)
  const cmp = useApi<CompareResponse>(symbols.length ? comparePath(symbols, '1d', '1y') : null)
  const dossiers = symbols.map((s) => (ds[s]?.data && ds[s].data!.symbol.toUpperCase() === s ? ds[s].data! : null))
  const oneYear = symbols.map((s) => { const sr = cmp.data?.series.find((x) => x.symbol.toUpperCase() === s); return sr ? totalReturn(sr.points) : null })
  const rows = useMemo(() => rankTable(dossiers, oneYear), [dossiers, oneYear]) // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => (cmp.data?.series ?? []).filter((s) => symbols.includes(s.symbol.toUpperCase())).sort((a, b) => symbols.indexOf(a.symbol.toUpperCase()) - symbols.indexOf(b.symbol.toUpperCase())), [cmp.data, symbols])
  const colorOf = (s: string) => pal.series[Math.max(0, symbols.indexOf(s)) % pal.series.length]

  // Esc closes; Tab is trapped inside the dialog
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); return }
      if (e.key !== 'Tab' || !dlg.current) return
      const els = [...dlg.current.querySelectorAll<HTMLElement>('button:not([disabled]),input,a[href],[tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null)
      if (!els.length) return
      const first = els[0], last = els[els.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      else if (!dlg.current.contains(document.activeElement)) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', f, true)
    return () => document.removeEventListener('keydown', f, true)
  }, [close])
  useEffect(() => { dlg.current?.querySelector<HTMLInputElement>('input')?.focus() }, [])

  const add = (s: string) => setSymbols((p) => (p.includes(s.toUpperCase()) || p.length >= MAX ? p : [...p, s.toUpperCase()]))
  const remove = (s: string) => setSymbols((p) => p.filter((x) => x !== s))
  const names = (s: string) => ds[s]?.data?.name ?? series.find((x) => x.symbol.toUpperCase() === s)?.name ?? null

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 md:p-8 bg-black/55 fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div ref={dlg} role="dialog" aria-modal="true" aria-label="Compare companies" className="relative flex flex-col w-full max-w-[880px] max-h-full rounded-card border border-line-strong bg-pop shadow-pop overflow-hidden pop-in">
        <header className="shrink-0 flex items-center gap-3 px-5 h-12 border-b border-line">
          <h2 className="text-[14px] font-semibold text-ink">Compare</h2>
          <span className="text-[12px] text-ink-3 hidden sm:inline">2 to {MAX} companies</span>
          <span className="flex-1" />
          <kbd className="kbd hidden sm:inline-flex">Esc</kbd>
          <button type="button" aria-label="Close" onClick={close} className="w-7 h-7 rounded-md inline-flex items-center justify-center text-ink-2 hover:text-ink hover:bg-hover/[.07]"><IcX size={15} /></button>
        </header>

        <div className="shrink-0 px-5 py-3 border-b border-line flex flex-wrap items-center gap-2">
          {symbols.map((s) => (
            <span key={s} className="inline-flex items-center gap-2 h-8 pl-1.5 pr-1 rounded-full border border-line-strong text-[12.5px] font-semibold text-ink">
              <TickerLogo symbol={s} name={names(s)} size={20} />
              <span style={{ boxShadow: `0 2px 0 ${colorOf(s)}` }}>{s.replace('-USD', '')}</span>
              <button type="button" aria-label={`Remove ${s}`} onClick={() => remove(s)} className="w-5 h-5 rounded-full inline-flex items-center justify-center text-ink-3 hover:text-ink hover:bg-hover/[.1]"><IcX size={11} /></button>
            </span>
          ))}
          {symbols.length < MAX && <Adder onAdd={add} taken={symbols} />}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <section className="px-5 pt-4 pb-2">
            <div className="text-[10.5px] font-medium uppercase tracking-[.09em] text-ink-3 mb-2">1-year performance, rebased to 0%</div>
            {cmp.loading && !cmp.data ? <Skeleton className="h-[240px]" /> : <CompareChart series={series} colors={symbols.map(colorOf)} />}
            <div className="flex flex-wrap gap-4 mt-2 text-[11.5px] text-ink-2">
              {symbols.map((s) => <span key={s} className="inline-flex items-center gap-1.5"><span className="inline-block w-3 h-[3px] rounded-full" style={{ background: colorOf(s) }} />{s.replace('-USD', '')}</span>)}
            </div>
          </section>

          <section className="px-5 pt-3 pb-5 overflow-x-auto">
            <table className="w-full min-w-[420px] text-[12.5px] border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className="text-left font-normal text-ink-3 py-2 pr-3 w-[170px]" />
                  {symbols.map((s) => (
                    <th key={s} className="py-2 px-2 text-right font-semibold text-ink">
                      <span className="inline-flex items-center gap-1.5 justify-end"><TickerLogo symbol={s} name={names(s)} size={18} />{s.replace('-USD', '')}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-line">
                  <td className="py-1.5 pr-3 text-ink-3">Market cap</td>
                  {symbols.map((s, i) => <td key={s} className="py-1.5 px-2 text-right num text-ink-2">{dossiers[i] ? fmtBig(dossiers[i]!.stats.marketCap) : <Skeleton className="h-3.5 w-12 ml-auto" />}</td>)}
                </tr>
                {rows.map(({ metric, values, best }) => (
                  <tr key={metric.id} className="border-b border-line last:border-0">
                    <td className="py-1.5 pr-3 text-ink-3">{metric.label}<span className="ml-1.5 text-[10px] text-ink-3/70">{metric.dir === 'lower' ? 'lower' : 'higher'}</span></td>
                    {values.map((v, i) => {
                      const win = best.includes(i)
                      return (
                        <td key={symbols[i]} data-best={win ? 'true' : undefined} className={`py-1.5 px-2 text-right num ${win ? 'font-bold text-ink' : 'text-ink-2'}`} style={win ? { background: 'rgb(var(--accent) / .12)' } : undefined}>
                          {dossiers[i] || v != null ? metric.fmt(v) : <Skeleton className="h-3.5 w-10 ml-auto" />}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-ink-3">Highlighted: best in row (lower is better for valuation multiples and debt; higher for margins, growth, ROE, yield and return).</p>
          </section>
        </div>
      </div>
    </div>
  )
}

function Adder({ onAdd, taken }: { onAdd: (s: string) => void; taken: string[] }) {
  const [val, setVal] = useState('')
  const [res, setRes] = useState<SearchResult[]>([])
  const [idx, setIdx] = useState(0)
  useEffect(() => {
    const t = val.trim()
    if (!t) { setRes([]); return }
    let alive = true
    const id = setTimeout(async () => {
      try { const r = await api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(t)}`); if (alive) { setRes(r.results.filter((x) => !taken.includes(x.symbol.toUpperCase())).slice(0, 6)); setIdx(0) } } catch { if (alive) setRes([]) }
    }, 160)
    return () => { alive = false; clearTimeout(id) }
  }, [val, taken])
  const pick = (s: string) => { onAdd(s); setVal(''); setRes([]) }
  return (
    <div className="relative">
      <div className="flex items-center gap-1.5 h-8 rounded-full border border-line px-2.5 focus-within:border-accent transition-colors">
        <IcPlus size={12} className="text-ink-3" />
        <input value={val} onChange={(e) => setVal(e.target.value)} placeholder="Add ticker" aria-label="Add ticker to compare" autoComplete="off" spellCheck={false}
          className="w-[116px] bg-transparent text-[12.5px] text-ink placeholder:text-ink-3 outline-none"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, res.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
            else if (e.key === 'Enter') { e.preventDefault(); const r = res[idx]; if (r) pick(r.symbol); else if (val.trim()) pick(val.trim()) }
          }} />
      </div>
      {res.length > 0 && (
        <div className="popover pop-in absolute left-0 top-full mt-1 z-30 w-[280px] p-1" role="listbox">
          {res.map((r, i) => (
            <button key={r.symbol + i} type="button" role="option" aria-selected={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => pick(r.symbol)}
              className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left ${i === idx ? 'bg-hover/[.08]' : ''}`}>
              <TickerLogo symbol={r.symbol} name={r.name} size={22} />
              <div className="min-w-0 flex-1"><div className="text-[12.5px] font-semibold leading-tight text-ink">{r.symbol}</div><div className="text-[11px] text-ink-3 truncate leading-tight">{r.name}</div></div>
              <span className="text-[10.5px] text-ink-3">{r.exchange}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
