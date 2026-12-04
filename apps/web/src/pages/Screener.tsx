import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Preset, type ScreenerRow } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { useApi, useLocalStorage } from '../lib/hooks'
import { fmtCompact, fmtNum, fmtPrice, fmtPct, dirClass, timeAgo } from '../lib/format'
import { Avatar, Card, ErrorNote, Skeleton } from '../components/ui'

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

type Col = { key: keyof ScreenerRow; label: string; fmt: (r: ScreenerRow) => string; color?: boolean }
const COLS: Col[] = [
  { key: 'price', label: 'Price', fmt: (r) => fmtPrice(r.price) },
  { key: 'changePct', label: 'Chg %', fmt: (r) => fmtPct(r.changePct), color: true },
  { key: 'marketCap', label: 'Mkt cap', fmt: (r) => fmtCompact(r.marketCap) },
  { key: 'pe', label: 'P/E', fmt: (r) => fmtNum(r.pe) },
  { key: 'forwardPe', label: 'Fwd P/E', fmt: (r) => fmtNum(r.forwardPe) },
  { key: 'rsi14', label: 'RSI', fmt: (r) => fmtNum(r.rsi14, 0) },
  { key: 'priceVsSma50Pct', label: 'vs SMA50', fmt: (r) => fmtPct(r.priceVsSma50Pct), color: true },
  { key: 'priceVsSma200Pct', label: 'vs SMA200', fmt: (r) => fmtPct(r.priceVsSma200Pct), color: true },
  { key: 'relVolume', label: 'Rel vol', fmt: (r) => (r.relVolume == null ? '—' : r.relVolume.toFixed(2) + 'x') },
  { key: 'pctFrom52wHigh', label: '% from 52W high', fmt: (r) => fmtPct(r.pctFrom52wHigh), color: true },
]

const LAST_KEY: keyof ScreenerRow = COLS[COLS.length - 1].key

function NumPair({ label, a, b, onA, onB }: { label: string; a: string; b: string; onA: (v: string) => void; onB: (v: string) => void }) {
  return (
    <div><div className="label mb-1">{label}</div>
      <div className="flex gap-1.5"><input className="input w-full min-w-0 num !px-3" placeholder="min" value={a} onChange={(e) => onA(e.target.value)} /><input className="input w-full min-w-0 num !px-3" placeholder="max" value={b} onChange={(e) => onB(e.target.value)} /></div>
    </div>
  )
}
function RelSel({ label, v, on }: { label: string; v: Rel; on: (v: Rel) => void }) {
  return <div><div className="label mb-1">{label}</div><select className="input w-full" value={v} onChange={(e) => on(e.target.value as Rel)}><option value="any">Any</option><option value="above">Above</option><option value="below">Below</option></select></div>
}

export function Screener() {
  const nav = useNavigate()
  const { pushToast } = useApp()
  const scr = useApi<{ rows: ScreenerRow[]; updatedAt?: number; stale?: boolean }>('/api/screener', 300000)
  const presets = useApi<{ presets: Preset[] } | Preset[]>('/api/presets?kind=screener')
  const [f, setF] = useState<Filters>(EMPTY)
  const [sort, setSort] = useState<{ key: keyof ScreenerRow; dir: 1 | -1 }>({ key: 'marketCap', dir: -1 })
  const [newSym, setNewSym] = useState('')
  const [presetName, setPresetName] = useState('')
  const [showF, setShowF] = useLocalStorage<boolean>('ov.scr.filters', true)
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }))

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
  const header = (k: keyof ScreenerRow, label: string, left = false) => (
    <th key={k} onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : -1 }))} className={`px-2 py-2 label cursor-pointer select-none whitespace-nowrap hover:text-white/80 sticky top-0 bg-panel border-b border-white/[.07] ${left ? 'text-left left-0 z-[5]' : 'text-right z-[3]'} ${k === LAST_KEY ? 'pr-3' : ''}`}>
      {label}{sort.key === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
    </th>
  )

  return (
    <div className="flex flex-col gap-3 md:h-full md:min-h-0">
      <Card title="Filters" className="shrink-0" right={<div className="flex gap-2 items-center"><button className="btn !py-1" onClick={() => setShowF(!showF)} aria-expanded={showF}>{showF ? 'Hide' : 'Show'}</button><span className="text-[12px] text-white/40">{scr.data?.updatedAt ? `Updated ${timeAgo(scr.data.updatedAt)}` : ''}{scr.data?.stale ? ' · stale' : ''}</span><button className="btn" onClick={() => setF(EMPTY)}>Reset</button><button className="btn" onClick={() => act(() => api('/api/screener/refresh', { method: 'POST' }).then(() => setTimeout(scr.reload, 4000)), 'Rebuild started')}>Rebuild</button></div>}>
        {showF && <>
        <div className="flex flex-wrap gap-1 mb-3">
          <button className={`pill ${!f.sectors.length ? 'pill-active' : ''}`} onClick={() => set({ sectors: [] })}>All sectors</button>
          {sectors.map((s) => <button key={s} className={`pill ${f.sectors.includes(s) ? 'pill-active' : ''}`} onClick={() => set({ sectors: f.sectors.includes(s) ? f.sectors.filter((x) => x !== s) : [...f.sectors, s] })}>{s}</button>)}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-9 gap-2.5">
          <NumPair label="Market cap ($B)" a={f.capMin} b={f.capMax} onA={(v) => set({ capMin: v })} onB={(v) => set({ capMax: v })} />
          <NumPair label="Change %" a={f.chgMin} b={f.chgMax} onA={(v) => set({ chgMin: v })} onB={(v) => set({ chgMax: v })} />
          <NumPair label="P/E" a={f.peMin} b={f.peMax} onA={(v) => set({ peMin: v })} onB={(v) => set({ peMax: v })} />
          <NumPair label="Forward P/E" a={f.fpeMin} b={f.fpeMax} onA={(v) => set({ fpeMin: v })} onB={(v) => set({ fpeMax: v })} />
          <NumPair label="RSI (14)" a={f.rsiMin} b={f.rsiMax} onA={(v) => set({ rsiMin: v })} onB={(v) => set({ rsiMax: v })} />
          <RelSel label="Price vs SMA50" v={f.sma50} on={(v) => set({ sma50: v })} />
          <RelSel label="Price vs SMA200" v={f.sma200} on={(v) => set({ sma200: v })} />
          <div><div className="label mb-1">Rel volume ≥</div><input className="input w-full num" placeholder="e.g. 1.5" value={f.relVolMin} onChange={(e) => set({ relVolMin: e.target.value })} /></div>
          <div><div className="label mb-1">Within % of 52W high</div><input className="input w-full num" placeholder="e.g. 10" value={f.fromHighMax} onChange={(e) => set({ fromHighMax: e.target.value })} /></div>
        </div>
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <span className="label mr-1">Presets</span>
          {presetList.map((p) => (
            <span key={p.id} className="glass-pill inline-flex items-center pl-3 pr-1 py-0.5 text-[12px]">
              <button className="hover:text-accent" onClick={() => setF({ ...EMPTY, ...(p.json as Partial<Filters>) })}>{p.name}</button>
              <button className="ml-1.5 w-5 h-5 text-white/40 hover:text-loss" aria-label="Delete preset" onClick={() => act(() => api(`/api/presets/${p.id}`, { method: 'DELETE' }).then(presets.reload), 'Preset deleted')}>✕</button>
            </span>
          ))}
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (!presetName.trim()) return; void act(() => api('/api/presets', { method: 'POST', json: { kind: 'screener', name: presetName.trim(), json: f } }).then(() => { setPresetName(''); presets.reload() }), 'Preset saved') }}>
            <input className="input !py-1" placeholder="Save current as…" value={presetName} onChange={(e) => setPresetName(e.target.value)} /><button className="btn !py-1" type="submit">Save</button>
          </form>
          <div className="flex-1" />
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); const s = newSym.trim().toUpperCase(); if (!s) return; void act(() => api('/api/screener/universe', { method: 'POST', json: { symbol: s } }).then(() => { setNewSym(''); return api('/api/screener/refresh', { method: 'POST' }) }), `${s} added to universe`) }}>
            <input className="input !py-1 w-32" placeholder="Add ticker" value={newSym} onChange={(e) => setNewSym(e.target.value)} /><button className="btn !py-1" type="submit">Add</button>
          </form>
        </div>
        </>}
      </Card>

      <section className="panel flex flex-col md:flex-1 md:min-h-0 min-h-[260px] overflow-hidden">
        <div className="text-[11.5px] text-white/40 px-3 py-1.5 border-b border-white/[.06] shrink-0">{shown.length} of {rows.length} stocks</div>
        {scr.loading && !scr.data ? <div className="p-3 flex flex-col gap-2">{Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div> : scr.error && !scr.data ? <ErrorNote msg={scr.error} onRetry={scr.reload} /> : rows.length === 0 ? <div className="p-6 text-[13px] text-white/45">The screener snapshot is still building. Try again in a minute.</div> : (
          <div className="flex-1 min-h-0 overflow-auto max-h-[70vh] md:max-h-none">
            <table className="w-full min-w-[1030px] text-[12.5px] border-separate border-spacing-0">
              <colgroup><col style={{ width: 160 }} />{COLS.map((c) => <col key={c.key} style={{ width: c.key === LAST_KEY ? 138 : 82 }} />)}</colgroup>
              <thead><tr>{header('symbol', 'Symbol', true)}{COLS.map((c) => header(c.key, c.label))}</tr></thead>
              <tbody>
                {shown.slice(0, 500).map((r) => (
                  <tr key={r.symbol} onClick={() => nav(`/c/${encodeURIComponent(r.symbol)}`)} className="group cursor-pointer row-hover">
                    <td className="px-2 py-1.5 sticky left-0 z-[1] bg-panel group-hover:bg-[#151b27] transition-colors border-b border-white/[.04]"><div className="flex items-center gap-2.5"><Avatar symbol={r.symbol} size={26} /><div><div className="font-semibold">{r.symbol}</div><div className="text-[11px] text-white/40 max-w-[110px] truncate">{r.name}</div></div></div></td>
                    {COLS.map((c, i) => <td key={c.key} className={`px-2 py-1.5 text-right num whitespace-nowrap border-b border-white/[.04] ${c.color ? dirClass(r[c.key] as number | null) : ''} ${i === COLS.length - 1 ? 'pr-3' : ''}`}>{c.fmt(r)}</td>)}
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={COLS.length + 1} className="p-6 text-center text-white/40">No stocks match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
