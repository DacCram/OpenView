import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BONDS_PATH, predictionsPath, type BondRow, type BondsResponse, type PredictionCategory, type PredictionsResponse, type SpreadStatus, type YieldPoint } from '../lib/apiV2'
import { useApi } from '../lib/hooks'
import { fmtPrice } from '../lib/format'
import { Avatar } from '../components/ui'
import { Chg, Spark } from '../components/macro/Spark'
import { Panel, SectionError, Segmented, Skel } from '../components/macro/Panel'
import { YieldCurveChart, CURVE_COLORS } from '../components/bonds/YieldCurveChart'
import { SpreadPill } from '../components/bonds/SpreadPill'
import { bpsClass, bpsDiff, classifySpread, curveShiftSummary, curveShiftVerdict, fmtBps, fmtYield, hasCurve, REF_LABEL, spreadColor, type CurveRef } from '../components/bonds/curveUtil'
import { PredictionCard } from '../components/odds/PredictionCard'
import { byVolumeDesc } from '../components/odds/oddsUtil'

const chartLink = (s: string) => `/c/${encodeURIComponent(s)}`
const MACRO_LABEL: Record<string, string> = { 'DX-Y.NYB': 'DXY', '^VIX': 'VIX', 'GC=F': 'Gold', 'CL=F': 'Oil', DXY: 'DXY' }

type BondsState = ReturnType<typeof useApi<BondsResponse>>

function Arrow({ v }: { v: number | null }) {
  if (v == null || v === 0) return <span className="inline-block w-3 text-white/30">·</span>
  return <span className={`inline-block w-3 text-[9px] ${bpsClass(v)}`} aria-hidden>{v > 0 ? '▲' : '▼'}</span>
}

function BpsCell({ v }: { v: number | null }) {
  return <span className={`inline-flex items-center justify-end gap-0.5 mv-num ${bpsClass(v)}`}><Arrow v={v} />{fmtBps(v)}</span>
}

// ---------- (a) comparative curve ----------
function CurveSection({ b }: { b: BondsState }) {
  const [show, setShow] = useState<Record<CurveRef, boolean>>({ m1Ago: true, y1Ago: false })
  const curve = b.data?.curve ?? []
  const ok = hasCurve(curve)
  const refs = (['m1Ago', 'y1Ago'] as CurveRef[]).filter((r) => show[r])
  const toggle = (r: CurveRef) => setShow((s) => ({ ...s, [r]: !s[r] }))
  const color: Record<CurveRef, string> = { m1Ago: CURVE_COLORS.m1Ago, y1Ago: CURVE_COLORS.y1Ago }
  return (
    <Panel
      className="xl:col-span-8"
      title="US Treasury yield curve"
      stale={!!b.data?.stale}
      right={
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="mv-chip" style={{ color: CURVE_COLORS.current, background: 'rgba(56,225,255,.10)', borderColor: 'rgba(56,225,255,.3)' }}>Current</span>
          {(['m1Ago', 'y1Ago'] as CurveRef[]).map((r) => (
            <button key={r} aria-pressed={show[r]} onClick={() => toggle(r)} className="mv-chip cursor-pointer" style={{ color: show[r] ? color[r] : 'rgba(255,255,255,.4)', background: show[r] ? 'rgba(255,255,255,.07)' : 'transparent', borderColor: show[r] ? color[r] : 'rgba(255,255,255,.12)' }}>
              <span className="inline-block w-3 border-t border-dashed" style={{ borderColor: 'currentColor' }} />{REF_LABEL[r]}
            </button>
          ))}
        </div>
      }
    >
      {b.loading && !b.data ? <Skel className="h-[300px]" /> : !b.data || !ok ? <SectionError msg={b.error ? 'Yield curve unavailable' : 'No curve data'} onRetry={b.reload} /> : (
        <>
          <YieldCurveChart curve={curve} showM1={show.m1Ago} showY1={show.y1Ago} height={280} />
          <div className="mt-2 flex flex-col gap-1.5">
            {refs.length === 0 && <div className="text-[12px] text-white/45">Enable a comparison to see how the curve has shifted.</div>}
            {refs.map((r) => (
              <div key={r} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
                <span className="mv-chip" style={{ color: color[r], borderColor: 'rgba(255,255,255,.12)' }}>{REF_LABEL[r]}</span>
                {['2Y', '10Y', '30Y'].map((t) => {
                  const s = curveShiftSummary(curve, t, r)
                  const d = bpsDiff(curve.find((c) => c.tenor === t)?.current, curve.find((c) => c.tenor === t)?.[r])
                  return s ? <span key={t} className={`mv-num ${bpsClass(d)}`}>{s}</span> : null
                })}
                {curveShiftVerdict(curve, r) && <span className="text-white/55">· {curveShiftVerdict(curve, r)}</span>}
              </div>
            ))}
          </div>
        </>
      )}
    </Panel>
  )
}

// ---------- (b) spreads ----------
const GAUGE_MIN = -100, GAUGE_MAX = 200
function Gauge({ bps }: { bps: number }) {
  const pos = (v: number) => `${((Math.max(GAUGE_MIN, Math.min(GAUGE_MAX, v)) - GAUGE_MIN) / (GAUGE_MAX - GAUGE_MIN)) * 100}%`
  return (
    <div className="relative h-1.5 rounded-full overflow-visible mt-2" style={{ background: 'linear-gradient(90deg,rgba(255,77,94,.55) 0%,rgba(255,77,94,.55) 33.3%,rgba(255,176,32,.6) 33.3%,rgba(255,176,32,.6) 41.7%,rgba(0,230,118,.5) 41.7%,rgba(0,230,118,.5) 100%)' }}>
      <span className="absolute top-1/2 w-3 h-3 rounded-full -translate-x-1/2 -translate-y-1/2 transition-[left] duration-700" style={{ left: pos(bps), background: '#0B0F17', border: '2px solid #fff' }} />
    </div>
  )
}

function SpreadBlock({ label, sub, v }: { label: string; sub: string; v: { bps: number | null; status: SpreadStatus | null } | undefined }) {
  const status = v?.status ?? classifySpread(v?.bps)
  const c = spreadColor(status)
  return (
    <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,.03)', border: '1px solid rgba(255,255,255,.06)' }}>
      <div className="flex items-center justify-between gap-2"><span className="text-[12.5px] font-semibold">{label}</span><SpreadPill status={status} bps={v?.bps} /></div>
      <div className="text-[10.5px] text-white/40">{sub}</div>
      <div className="mv-num text-[34px] leading-tight font-semibold mt-1" style={{ color: v?.bps == null ? 'rgba(255,255,255,.5)' : c }}>
        {v?.bps == null ? '—' : fmtBps(v.bps)}<span className="text-[13px] text-white/45 ml-1.5">bps</span>
      </div>
      {v?.bps != null && <Gauge bps={v.bps} />}
    </div>
  )
}

function SpreadsSection({ b }: { b: BondsState }) {
  return (
    <Panel className="xl:col-span-4" title="Curve spreads" stale={!!b.data?.stale}>
      {b.loading && !b.data ? <Skel className="h-[300px]" /> : !b.data ? <SectionError msg="Spreads unavailable" onRetry={b.reload} /> : (
        <div className="flex flex-col gap-2">
          <SpreadBlock label="2s10s" sub="10Y minus 2Y yield" v={b.data.spreads?.s2s10} />
          <SpreadBlock label="3m10s" sub="10Y minus 3M yield" v={b.data.spreads?.s3m10} />
          <div className="grid grid-cols-3 gap-2">
            {['2Y', '10Y', '30Y'].map((t) => {
              const p = b.data!.curve.find((c) => c.tenor === t)
              return (
                <div key={t} className="rounded-xl px-2.5 py-2" style={{ background: 'rgba(255,255,255,.03)', border: '1px solid rgba(255,255,255,.06)' }}>
                  <div className="mv-label !text-[9.5px]">{t}</div>
                  <div className="mv-num text-[15px] font-semibold">{fmtYield(p?.current)}</div>
                  <div className={`mv-num text-[10.5px] ${bpsClass(p?.changeBps)}`}>{fmtBps(p?.changeBps, true)}</div>
                </div>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-white/40 px-1">
            <span style={{ color: '#FF4D5E' }}>■ Inverted &lt;0</span><span style={{ color: '#FFB020' }}>■ Flat 0-25</span><span style={{ color: '#00E676' }}>■ Normal ≥25</span>
          </div>
        </div>
      )}
    </Panel>
  )
}

// ---------- (c) maturity table ----------
function TableSection({ b }: { b: BondsState }) {
  const curve: YieldPoint[] = b.data?.curve ?? []
  const max = Math.max(1, ...curve.map((c) => c.current ?? 0))
  return (
    <Panel className="xl:col-span-7" title="Treasury maturities" stale={!!b.data?.stale} bodyClass="!px-0">
      {b.loading && !b.data ? <div className="px-3"><Skel className="h-[300px]" /></div> : !b.data || curve.length === 0 ? <div className="px-3"><SectionError msg="Treasury table unavailable" onRetry={b.reload} /></div> : (
        <div className="mv-scroll">
          <table className="w-full text-[12.5px] min-w-[460px] border-separate border-spacing-0">
            <thead>
              <tr className="mv-label text-right">
                <th className="text-left font-semibold px-3 py-1.5">Tenor</th><th className="font-semibold px-2 py-1.5">Yield</th><th className="font-semibold px-2 py-1.5">1D</th>
                <th className="font-semibold px-2 py-1.5">vs 1M</th><th className="font-semibold px-2 py-1.5">vs 1Y</th><th className="px-3 py-1.5 w-[22%]" aria-label="Level" />
              </tr>
            </thead>
            <tbody>
              {curve.map((c) => (
                <tr key={c.tenor} className="hover:bg-white/[.04] transition-colors">
                  <td className="text-left font-semibold px-3 py-2.5 text-white/85">{c.tenor}</td>
                  <td className="text-right px-2 mv-num font-semibold">{fmtYield(c.current)}</td>
                  <td className="text-right px-2"><BpsCell v={c.changeBps} /></td>
                  <td className="text-right px-2"><BpsCell v={bpsDiff(c.current, c.m1Ago)} /></td>
                  <td className="text-right px-2"><BpsCell v={bpsDiff(c.current, c.y1Ago)} /></td>
                  <td className="px-3"><div className="h-1.5 rounded-full bg-white/[.06] overflow-hidden"><div className="h-full rounded-full mv-bar-fill" style={{ width: `${((c.current ?? 0) / max) * 100}%`, background: 'linear-gradient(90deg,rgba(56,225,255,.4),#38E1FF)' }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {(b.data.rates?.length ?? 0) > 0 && (
            <div className="px-3 pt-3">
              <div className="mv-label mb-1.5">Intraday yields</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {b.data.rates.map((r) => (
                  <div key={r.symbol} className="rounded-xl px-2.5 py-1.5" style={{ background: 'rgba(255,255,255,.03)', border: '1px solid rgba(255,255,255,.06)' }}>
                    <div className="text-[10.5px] text-white/45 truncate">{r.name}</div>
                    <div className="flex items-baseline justify-between gap-1"><span className="mv-num text-[13px] font-semibold">{fmtYield(r.price)}</span><Chg v={r.changePct} className="text-[10.5px]" /></div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  )
}

// ---------- (d) ETFs, (e) macro strip ----------
function EtfSection({ b }: { b: BondsState }) {
  const nav = useNavigate()
  const rows: BondRow[] = b.data?.etfs ?? []
  return (
    <Panel title="Credit & bond ETFs" stale={!!b.data?.stale}>
      {b.loading && !b.data ? <Skel className="h-[200px]" /> : !b.data || rows.length === 0 ? <SectionError msg="ETF data unavailable" onRetry={b.reload} /> : (
        <div className="flex flex-col -mx-1">
          {rows.map((r) => (
            <button key={r.symbol} onClick={() => nav(chartLink(r.symbol))} className="mv-lift flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left cursor-pointer min-w-0">
              <Avatar symbol={r.symbol} size={26} />
              <div className="min-w-0 flex-1"><div className="text-[12.5px] font-semibold">{r.symbol}</div><div className="text-[10.5px] text-white/40 truncate">{r.name}</div></div>
              <Spark data={r.spark} changePct={r.changePct} width={64} height={24} />
              <div className="text-right w-20"><div className="mv-num text-[12.5px]">{fmtPrice(r.price)}</div><Chg v={r.changePct} className="text-[11px]" /></div>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}

function MacroStrip({ b }: { b: BondsState }) {
  const nav = useNavigate()
  const rows: BondRow[] = b.data?.macro ?? []
  return (
    <Panel title="Dollar, vol & commodities" stale={!!b.data?.stale}>
      {b.loading && !b.data ? <div className="grid grid-cols-2 gap-2">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-[74px]" />)}</div> : !b.data || rows.length === 0 ? <SectionError msg="Market data unavailable" onRetry={b.reload} /> : (
        <div className="grid grid-cols-2 gap-2">
          {rows.map((r) => (
            <button key={r.symbol} onClick={() => nav(chartLink(r.symbol))} className="mv-panel mv-lift text-left px-2.5 py-2 cursor-pointer min-w-0" style={{ background: '#0D121B' }}>
              <div className="flex items-center justify-between gap-1"><span className="text-[11.5px] font-semibold text-white/80 truncate">{MACRO_LABEL[r.symbol] ?? r.name}</span><Chg v={r.changePct} className="text-[11px]" /></div>
              <div className="flex items-end justify-between gap-1 mt-0.5"><span className="mv-num text-[15px] font-semibold">{fmtPrice(r.price)}</span><Spark data={r.spark} changePct={r.changePct} width={56} height={24} /></div>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}

// ---------- (f) prediction markets ----------
const CATS = [{ id: 'all', label: 'All' }, { id: 'macro', label: 'Macro' }, { id: 'finance', label: 'Finance' }, { id: 'crypto', label: 'Crypto' }, { id: 'tech', label: 'Tech' }, { id: 'geopolitics', label: 'Geopolitics' }] as const
const SOURCES = [{ id: 'all', label: 'All sources' }, { id: 'polymarket', label: 'Polymarket' }, { id: 'kalshi', label: 'Kalshi' }] as const
type Src = (typeof SOURCES)[number]['id']

function OddsSection() {
  const [cat, setCat] = useState<PredictionCategory>('all')
  const [src, setSrc] = useState<Src>('all')
  const [q, setQ] = useState('')
  const r = useApi<PredictionsResponse>(predictionsPath(cat, undefined, 60), 180000)
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return [...(r.data?.items ?? [])]
      .filter((m) => (src === 'all' || m.source === src) && (!needle || `${m.title} ${m.tags.join(' ')}`.toLowerCase().includes(needle)))
      .sort(byVolumeDesc)
  }, [r.data, src, q])
  return (
    <Panel
      className="xl:col-span-12"
      title={`Prediction markets${r.data ? ` · ${items.length}` : ''}`}
      stale={!!r.data?.stale}
      right={<span className="text-[10.5px] text-white/35 hidden sm:inline">Polymarket + Kalshi · sorted by 24h volume</span>}
    >
      <div className="flex flex-wrap items-center gap-2 mb-2.5">
        <Segmented items={CATS} value={cat} onChange={(v) => setCat(v as PredictionCategory)} />
        <Segmented items={SOURCES} value={src} onChange={setSrc} />
        <input className="mv-input flex-1 min-w-[140px] sm:max-w-[260px]" placeholder="Search markets…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search prediction markets" />
      </div>
      {r.loading ? <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-2">{Array.from({ length: 8 }, (_, i) => <Skel key={i} className="h-[150px]" />)}</div>
        : !r.data ? <SectionError msg="Odds unavailable" onRetry={r.reload} />
        : items.length === 0 ? <div className="text-[12.5px] text-white/45 py-6 text-center">No markets match your filters.</div>
        : <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-2 items-start">{items.map((m) => <PredictionCard key={m.id} m={m} />)}</div>}
    </Panel>
  )
}

export function Macro() {
  const b = useApi<BondsResponse>(BONDS_PATH, 300000)
  return (
    <div className="flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <h1 className="text-[15px] font-semibold tracking-tight">Macro, Bonds &amp; Odds</h1>
        <span className="text-[11px] text-white/40 mv-num">{b.data?.asOf ? `curve as of ${b.data.asOf}` : ''} <Link to="/" className="ml-2 hover:underline" style={{ color: '#38E1FF' }}>Dashboard</Link></span>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2">
        <CurveSection b={b} />
        <SpreadsSection b={b} />
        <TableSection b={b} />
        <div className="xl:col-span-5 flex flex-col gap-2 min-w-0"><EtfSection b={b} /><MacroStrip b={b} /></div>
        <OddsSection />
      </div>
    </div>
  )
}
