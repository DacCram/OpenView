import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Preset, type ScreenerRow } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi, useLocalStorage } from '../lib/hooks'
import { fmtCompact, fmtNum, fmtPrice, fmtPct, dirClass, timeAgo } from '../lib/format'
import { ErrorNote, Segmented, Skeleton } from '../components/ui'
import { TickerLogo } from '../components/TickerLogo'
import { SectorHeatmap } from '../components/heatmap/SectorHeatmap'
import { IconX } from '../components/icons'

type Rel = 'any' | 'above' | 'below'
interface Filters {
  sectors: string[]
  capMin: string; capMax: string // billions
  chgMin: string; chgMax: string
  peMin: string; peMax: string
  fpeMin: string; fpeMax: string
  rsiMin: string; rsiMax: string
  sma50: Rel; sma200: Rel
  relVolMin: string
  fromHighMax: string // within X% of 52w high
}
const EMPTY: Filters = { sectors: [], capMin: '', capMax: '', chgMin: '', chgMax: '', peMin: '', peMax: '', fpeMin: '', fpeMax: '', rsiMin: '', rsiMax: '', sma50: 'any', sma200: 'any', relVolMin: '', fromHighMax: '' }

const n = (s: string): number | null => { const v = parseFloat(s); return isFinite(v) ? v : null }
const inRange = (v: number | null, min: string, max: string, scale = 1): boolean => {
  const lo = n(min), hi = n(max)
  if (lo == null && hi == null) return true
  if (v == null) return false
  return (lo == null || v >= lo * scale) && (hi == null || v <= hi * scale)
}

function apply(rows: ScreenerRow[], f: Filters): ScreenerRow[] {
  const fh = n(f.fromHighMax)
  return rows.filter((r) =>
    (!f.sectors.length || (r.sector != null && f.sectors.includes(r.sector))) &&
    inRange(r.marketCap, f.capMin, f.capMax, 1e9) && inRange(r.changePct, f.chgMin, f.chgMax) &&
    inRange(r.pe, f.peMin, f.peMax) && inRange(r.forwardPe, f.fpeMin, f.fpeMax) && inRange(r.rsi14, f.rsiMin, f.rsiMax) &&
    (f.sma50 === 'any' || (r.priceVsSma50Pct != null && (f.sma50 === 'above' ? r.priceVsSma50Pct > 0 : r.priceVsSma50Pct < 0))) &&
    (f.sma200 === 'any' || (r.priceVsSma200Pct != null && (f.sma200 === 'above' ? r.priceVsSma200Pct > 0 : r.priceVsSma200Pct < 0))) &&
    (n(f.relVolMin) == null || (r.relVolume != null && r.relVolume >= (n(f.relVolMin) as number))) &&
    (fh == null || (r.pctFrom52wHigh !== null && r.pctFrom52wHigh >= -Math.abs(fh))))
}

type Col = { key: keyof ScreenerRow; label: string; fmt: (r: ScreenerRow) => string; color?: boolean; lo?: boolean }
const COLS: Col[] = [
  { key: 'price', label: 'Price', fmt: (r) => fmtPrice(r.price) },
  { key: 'changePct', label: 'Chg %', fmt: (r) => fmtPct(r.changePct), color: true },
  { key: 'marketCap', label: 'Mkt cap', fmt: (r) => fmtCompact(r.marketCap) },
  { key: 'pe', label: 'P/E', fmt: (r) => fmtNum(r.pe) },
  { key: 'forwardPe', label: 'Fwd P/E', fmt: (r) => fmtNum(r.forwardPe), lo: true },
  { key: 'rsi14', label: 'RSI', fmt: (r) => fmtNum(r.rsi14, 0) },
  { key: 'priceVsSma50Pct', label: 'vs SMA50', fmt: (r) => fmtPct(r.priceVsSma50Pct), color: true, lo: true },
  { key: 'priceVsSma200Pct', label: 'vs SMA200', fmt: (r) => fmtPct(r.priceVsSma200Pct), color: true },
  { key: 'relVolume', label: 'Rel vol', fmt: (r) => (r.relVolume == null ? '—' : r.relVolume.toFixed(2) + 'x') },
  { key: 'pctFrom52wHigh', label: '% from 52W high', fmt: (r) => fmtPct(r.pctFrom52wHigh), color: true },
]

const LAST_KEY: keyof ScreenerRow = COLS[COLS.length - 1].key
const W_SYM = 150, W_COL = 76, W_LAST = 120 // 150 + 9*76 + 120 = 954px: fits the ~1002px content area at 1440 with the dock open

/** True while the element can still scroll to the right (drives the edge-fade cue). */
function useCanScrollRight<T extends HTMLElement>(dep: unknown): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const upd = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 2)
    upd()
    el.addEventListener('scroll', upd, { passive: true })
    const ro = new ResizeObserver(upd)
    ro.observe(el); if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => { el.removeEventListener('scroll', upd); ro.disconnect() }
  }, [dep])
  return [ref, more]
}

function NumPair({ label, a, b, onA, onB }: { label: string; a: string; b: string; onA: (v: string) => void; onB: (v: string) => void }) {
  return (
    <div><div className="label mb-1 whitespace-nowrap truncate">{label}</div>
      <div className="flex gap-1.5"><input className="input w-full min-w-0 num" placeholder="min" value={a} onChange={(e) => onA(e.target.value)} /><input className="input w-full min-w-0 num" placeholder="max" value={b} onChange={(e) => onB(e.target.value)} /></div>
    </div>
  )
}
function RelSel({ label, v, on }: { label: string; v: Rel; on: (v: Rel) => void }) {
  return <div><div className="label mb-1 whitespace-nowrap truncate">{label}</div><select className="input w-full" value={v} onChange={(e) => on(e.target.value as Rel)}><option value="any">Any</option><option value="above">Above</option><option value="below">Below</option></select></div>
}

type Tab = 'table' | 'heatmap'
const TABS: { id: Tab; label: string }[] = [{ id: 'table', label: 'Table' }, { id: 'heatmap', label: 'Heatmap' }]

export function Screener() {
  const nav = useNavigate()
  const { pushToast } = useApp()
  const scr = useApi<{ rows: ScreenerRow[]; updatedAt?: number; stale?: boolean }>('/api/screener', 300000)
  const presets = useApi<{ presets: Preset[] } | Preset[]>('/api/presets?kind=screener')
  const [f, setF] = useState<Filters>(EMPTY)
  const [sort, setSort] = useState<{ key: keyof ScreenerRow; dir: 1 | -1 }>({ key: 'marketCap', dir: -1 })
  const [newSym, setNewSym] = useState('')
  const [presetName, setPresetName] = useState('')
  const [tab, setTab] = useLocalStorage<Tab>('ov.scr.tab', 'table')
  const [showF, setShowF] = useLocalStorage<boolean>('ov.scr.filters', typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches)
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }))
  const [scrollRef, moreRight] = useCanScrollRight<HTMLDivElement>(tab + String(scr.loading))

  const rows = scr.data?.rows ?? []
  const sectors = useMemo(() => [...new Set(rows.map((r) => r.sector).filter((s): s is string => !!s))].sort(), [rows])
  const shown = useMemo(() => {
    const out = apply(rows, f)
    return out.sort((a, b) => {
      const av = a[sort.key], bv = b[sort.key]
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      return typeof av === 'string' ? av.localeCompare(bv as string) * sort.dir : ((av as number) - (bv as number)) * sort.dir
    })
  }, [rows, f, sort])
  const presetList: Preset[] = Array.isArray(presets.data) ? presets.data : presets.data?.presets ?? []

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); pushToast({ title: ok, body: '', tone: 'gain' }) } catch (e) { pushToast({ title: 'Request failed', body: e instanceof Error ? e.message : 'error', tone: 'loss' }) }
  }
  const header = (k: keyof ScreenerRow, label: string, left = false, lo = false) => (
    <th key={k} onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : -1 }))}
      className={`px-1.5 h-8 label cursor-pointer select-none whitespace-nowrap hover:text-ink-2 sticky top-0 sticky-cell border-b border-line-strong ${left ? 'text-left pl-3 left-0 z-[5]' : 'text-right z-[3]'} ${k === LAST_KEY ? 'pr-3' : ''} ${lo ? 'scr-lo' : ''} ${sort.key === k ? '!text-ink' : ''}`}>
      {label}{sort.key === k && <span className="ml-1 text-accent">{sort.dir === 1 ? '↑' : '↓'}</span>}
    </th>
  )

  return (
    <div className="flex flex-col gap-3 md:h-full md:min-h-0">
      <div className="flex items-center gap-2.5 flex-wrap shrink-0">
        <Segmented items={TABS} value={tab} onChange={setTab} />
        {scr.data?.updatedAt && <span className="text-xs text-ink-3">Updated <span className="num">{timeAgo(scr.data.updatedAt)}</span></span>}
        <div className="flex-1" />
        {tab === 'table' && <button className="btn" onClick={() => setShowF(!showF)} aria-expanded={showF}>{showF ? 'Hide filters' : 'Filters'}</button>}
        {tab === 'table' && <button className="btn btn-ghost" onClick={() => setF(EMPTY)}>Reset</button>}
        <button className="btn" onClick={() => act(() => api('/api/screener/refresh', { method: 'POST' }).then(() => setTimeout(scr.reload, 4000)), 'Rebuild started')}>Rebuild</button>
      </div>

      {tab === 'table' && showF && (
        <section className="panel shrink-0 p-3.5">
          <div className="flex flex-wrap gap-1.5 mb-3.5">
            <button className={`pill ${!f.sectors.length ? 'pill-active' : ''}`} onClick={() => set({ sectors: [] })}>All sectors</button>
            {sectors.map((s) => <button key={s} className={`pill ${f.sectors.includes(s) ? 'pill-active' : ''}`} onClick={() => set({ sectors: f.sectors.includes(s) ? f.sectors.filter((x) => x !== s) : [...f.sectors, s] })}>{s}</button>)}
          </div>
          <div className="grid gap-x-3 gap-y-3.5 [grid-template-columns:repeat(auto-fill,minmax(150px,1fr))]">
            <NumPair label="Market cap ($B)" a={f.capMin} b={f.capMax} onA={(v) => set({ capMin: v })} onB={(v) => set({ capMax: v })} />
            <NumPair label="Change %" a={f.chgMin} b={f.chgMax} onA={(v) => set({ chgMin: v })} onB={(v) => set({ chgMax: v })} />
            <NumPair label="P/E" a={f.peMin} b={f.peMax} onA={(v) => set({ peMin: v })} onB={(v) => set({ peMax: v })} />
            <NumPair label="Forward P/E" a={f.fpeMin} b={f.fpeMax} onA={(v) => set({ fpeMin: v })} onB={(v) => set({ fpeMax: v })} />
            <NumPair label="RSI (14)" a={f.rsiMin} b={f.rsiMax} onA={(v) => set({ rsiMin: v })} onB={(v) => set({ rsiMax: v })} />
            <RelSel label="Price vs SMA50" v={f.sma50} on={(v) => set({ sma50: v })} />
            <RelSel label="Price vs SMA200" v={f.sma200} on={(v) => set({ sma200: v })} />
            <div><div className="label mb-1 whitespace-nowrap">Rel volume ≥</div><input className="input w-full num" placeholder="1.5" value={f.relVolMin} onChange={(e) => set({ relVolMin: e.target.value })} /></div>
            <div><div className="label mb-1 whitespace-nowrap truncate">Within % of 52W high</div><input className="input w-full num" placeholder="10" value={f.fromHighMax} onChange={(e) => set({ fromHighMax: e.target.value })} /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-3.5 pt-3 border-t border-line">
            <span className="label mr-1">Presets</span>
            {presetList.map((p) => (
              <span key={p.id} className="chip !pl-2 !pr-0.5 !py-px !text-xs !font-medium">
                <button className="hover:text-accent transition-colors" onClick={() => setF({ ...EMPTY, ...(p.json as Partial<Filters>) })}>{p.name}</button>
                <button className="w-4 h-4 inline-flex items-center justify-center text-ink-3 hover:text-loss" aria-label="Delete preset" onClick={() => act(() => api(`/api/presets/${p.id}`, { method: 'DELETE' }).then(presets.reload), 'Preset deleted')}><IconX size={10} /></button>
              </span>
            ))}
            <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (!presetName.trim()) return; void act(() => api('/api/presets', { method: 'POST', json: { kind: 'screener', name: presetName.trim(), json: f } }).then(() => { setPresetName(''); presets.reload() }), 'Preset saved') }}>
              <input className="input w-40" placeholder="Save current as" value={presetName} onChange={(e) => setPresetName(e.target.value)} /><button className="btn" type="submit">Save</button>
            </form>
            <div className="flex-1" />
            <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); const s = newSym.trim().toUpperCase(); if (!s) return; void act(() => api('/api/screener/universe', { method: 'POST', json: { symbol: s } }).then(() => { setNewSym(''); return api('/api/screener/refresh', { method: 'POST' }) }), `${s} added to universe`) }}>
              <input className="input w-28" placeholder="Add ticker" value={newSym} onChange={(e) => setNewSym(e.target.value)} /><button className="btn" type="submit">Add</button>
            </form>
          </div>
        </section>
      )}

      {tab === 'heatmap' ? (
        <section className="panel relative overflow-hidden md:flex-1 md:min-h-0 h-[calc(100dvh-210px)] min-h-[360px]">
          {scr.loading && !scr.data ? <div className="p-3"><Skeleton className="h-64" /></div> : <SectorHeatmap onSelect={(s) => nav('/c/' + encodeURIComponent(s))} />}
        </section>
      ) : (
      <section className="panel flex flex-col md:flex-1 md:min-h-0 min-h-[260px] overflow-hidden">
        <div className="text-xs text-ink-3 px-3 h-8 flex items-center border-b border-line shrink-0"><span className="num">{shown.length}</span>&nbsp;of&nbsp;<span className="num">{rows.length}</span>&nbsp;stocks</div>
        {scr.loading && !scr.data ? <div className="p-3 flex flex-col gap-2">{Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-8" />)}</div> : scr.error && !scr.data ? <ErrorNote msg={scr.error} onRetry={scr.reload} /> : rows.length === 0 ? <div className="p-6 text-sm text-ink-3">The screener snapshot is still building. Try again in a minute.</div> : (
          <div className="scr-wrap relative flex-1 min-h-0 flex flex-col">
          <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto max-h-[70vh] md:max-h-none">
            <table className="scr-table w-full text-sm border-separate border-spacing-0">
              <colgroup><col style={{ width: W_SYM }} />{COLS.map((c) => <col key={c.key} className={c.lo ? 'scr-lo' : ''} style={{ width: c.key === LAST_KEY ? W_LAST : W_COL }} />)}</colgroup>
              <thead><tr>{header('symbol', 'Symbol', true)}{COLS.map((c) => header(c.key, c.label, false, c.lo))}</tr></thead>
              <tbody>
                {shown.slice(0, 500).map((r) => (
                  <tr key={r.symbol} onClick={() => nav(`/c/${encodeURIComponent(r.symbol)}`)} className="group cursor-pointer row-hover">
                    <td className="pl-3 pr-1.5 py-1.5 sticky left-0 z-[1] sticky-cell border-b border-line"><div className="flex items-center gap-2.5"><TickerLogo symbol={r.symbol} name={r.name} size={24} /><div className="min-w-0"><div className="font-semibold leading-tight">{r.symbol}</div><div className="text-2xs text-ink-3 max-w-[96px] truncate leading-tight">{r.name}</div></div></div></td>
                    {COLS.map((c, i) => <td key={c.key} className={`px-1.5 py-1.5 text-right num text-[0.8rem] whitespace-nowrap border-b border-line ${c.color ? dirClass(r[c.key] as number | null) : ''} ${i === COLS.length - 1 ? 'pr-3' : ''} ${c.lo ? 'scr-lo' : ''}`}>{c.fmt(r)}</td>)}
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={COLS.length + 1} className="p-6 text-center text-ink-3">No stocks match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
          <div aria-hidden className={`scr-fade ${moreRight ? 'opacity-100' : 'opacity-0'}`} />
          </div>
        )}
      </section>
      )}
    </div>
  )
}
