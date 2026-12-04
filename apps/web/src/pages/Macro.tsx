import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { BONDS_PATH, predictionsPath, type BondRow, type BondsResponse, type PredictionCategory, type PredictionsResponse, type SpreadStatus, type YieldPoint } from '../lib/apiV2'
import { useApp } from '../lib/AppContext'
import { useApi } from '../lib/hooks'
import { fmtPrice } from '../lib/format'
import { selectSymbol } from '../lib/selectSymbol'
import { TickerLogo } from '../components/TickerLogo'
import { Chg, Spark } from '../components/macro/Spark'
import { Empty, Section, SectionError, Skel, Tabs } from '../components/macro/Panel'
import { YieldCurveChart, CURVE_COLORS } from '../components/bonds/YieldCurveChart'
import { SpreadPill } from '../components/bonds/SpreadPill'
import { bpsClass, bpsDiff, classifySpread, curveShiftSummary, curveShiftVerdict, fmtBps, fmtYield, hasCurve, REF_LABEL, type CurveRef } from '../components/bonds/curveUtil'
import { CorporateBonds } from '../components/bonds/CorporateBonds'
import { EventRadar } from '../components/events/EventRadar'
import { PredictionCard } from '../components/odds/PredictionCard'
import { byVolumeDesc } from '../components/odds/oddsUtil'

const MACRO_LABEL: Record<string, string> = { 'DX-Y.NYB': 'US Dollar (DXY)', '^VIX': 'VIX', 'GC=F': 'Gold', 'CL=F': 'Crude oil', DXY: 'US Dollar (DXY)' }

type BondsState = ReturnType<typeof useApi<BondsResponse>>

function BpsCell({ v }: { v: number | null }) {
  return <span className={`mv-num ${bpsClass(v)}`}>{fmtBps(v)}</span>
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
    <Section
      title="US Treasury yield curve"
      right={
        <div className="flex items-center gap-4 flex-wrap text-[11.5px]">
          <span className="inline-flex items-center gap-1.5 text-ink-2"><i className="inline-block w-3.5 h-0.5" style={{ background: CURVE_COLORS.current }} />Current</span>
          {(['m1Ago', 'y1Ago'] as CurveRef[]).map((r) => (
            <button key={r} type="button" aria-pressed={show[r]} onClick={() => toggle(r)} className={`inline-flex items-center gap-1.5 cursor-pointer transition-colors ${show[r] ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
              <i className="inline-block w-3.5 border-t border-dashed" style={{ borderColor: show[r] ? color[r] : 'currentColor' }} />{REF_LABEL[r]}
            </button>
          ))}
        </div>
      }
    >
      {b.loading && !b.data ? <Skel className="h-[300px] mt-3" /> : !b.data || !ok ? <SectionError msg={b.error ? 'Yield curve unavailable' : 'No curve data'} onRetry={b.reload} /> : (
        <div className="pt-3">
          <YieldCurveChart curve={curve} showM1={show.m1Ago} showY1={show.y1Ago} height={290} />
          <div className="mt-3 flex flex-col gap-1.5 min-h-[20px]">
            {refs.length === 0 && <div className="text-[12px] text-ink-3">Enable a comparison to see how the curve has shifted.</div>}
            {refs.map((r) => (
              <div key={r} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
                <span className="text-ink-3 w-[52px]">{REF_LABEL[r]}</span>
                {['2Y', '10Y', '30Y'].map((t) => {
                  const s = curveShiftSummary(curve, t, r)
                  const d = bpsDiff(curve.find((c) => c.tenor === t)?.current, curve.find((c) => c.tenor === t)?.[r])
                  return s ? <span key={t} className={`mv-num ${bpsClass(d)}`}>{s}</span> : null
                })}
                {curveShiftVerdict(curve, r) && <span className="text-ink-3">{curveShiftVerdict(curve, r)}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </Section>
  )
}

// ---------- (b) spreads: plain big numbers + text status ----------
function SpreadBlock({ label, sub, v }: { label: string; sub: string; v: { bps: number | null; status: SpreadStatus | null } | undefined }) {
  const status = v?.status ?? classifySpread(v?.bps)
  return (
    <div className="py-3 border-b border-line first:pt-1">
      <div className="flex items-baseline justify-between gap-2"><span className="text-[13px] font-semibold">{label}</span><SpreadPill status={status} bps={v?.bps} /></div>
      <div className="text-[11px] text-ink-3">{sub}</div>
      <div className="mv-num text-[40px] leading-none font-semibold tracking-[-.04em] mt-2 text-ink">
        {v?.bps == null ? '—' : fmtBps(v.bps)}<span className="text-[13px] text-ink-3 font-normal tracking-normal ml-1.5">bps</span>
      </div>
    </div>
  )
}

function SpreadsSection({ b }: { b: BondsState }) {
  return (
    <Section title="Curve spreads">
      {b.loading && !b.data ? <Skel className="h-[300px] mt-3" /> : !b.data ? <SectionError msg="Spreads unavailable" onRetry={b.reload} /> : (
        <div className="pt-2">
          <SpreadBlock label="2s10s" sub="10Y minus 2Y yield" v={b.data.spreads?.s2s10} />
          <SpreadBlock label="3m10s" sub="10Y minus 3M yield" v={b.data.spreads?.s3m10} />
          <div className="grid grid-cols-3 gap-3 pt-3">
            {['2Y', '10Y', '30Y'].map((t) => {
              const p = b.data!.curve.find((c) => c.tenor === t)
              return (
                <div key={t}>
                  <div className="mv-label">{t}</div>
                  <div className="mv-num text-[17px] font-semibold tracking-[-.03em]">{fmtYield(p?.current)}</div>
                  <div className={`mv-num text-[11px] ${bpsClass(p?.changeBps)}`}>{fmtBps(p?.changeBps, true)}</div>
                </div>
              )
            })}
          </div>
          <p className="text-[11px] text-ink-3 pt-3">Inverted &lt; 0 bps · Flat 0-25 bps · Normal ≥ 25 bps</p>
        </div>
      )}
    </Section>
  )
}

// ---------- (c) maturity table ----------
function TableSection({ b }: { b: BondsState }) {
  const curve: YieldPoint[] = b.data?.curve ?? []
  const max = Math.max(1, ...curve.map((c) => c.current ?? 0))
  return (
    <Section title="Treasury maturities">
      {b.loading && !b.data ? <Skel className="h-[300px] mt-3" /> : !b.data || curve.length === 0 ? <SectionError msg="Treasury table unavailable" onRetry={b.reload} /> : (
        <div className="mv-scroll">
          <table className="w-full text-[12.5px] min-w-[420px] border-separate border-spacing-0">
            <thead>
              <tr className="mv-label text-right">
                <th className="text-left font-semibold py-2">Tenor</th><th className="font-semibold px-2 py-2">Yield</th><th className="font-semibold px-2 py-2">1D</th>
                <th className="font-semibold px-2 py-2">vs 1M</th><th className="font-semibold px-2 py-2">vs 1Y</th><th className="py-2 w-[20%]" aria-label="Level" />
              </tr>
            </thead>
            <tbody>
              {curve.map((c) => (
                <tr key={c.tenor} className="hover:bg-hover/[.04] transition-colors">
                  <td className="text-left font-semibold py-2.5 border-t border-line text-ink">{c.tenor}</td>
                  <td className="text-right px-2 border-t border-line mv-num font-semibold">{fmtYield(c.current)}</td>
                  <td className="text-right px-2 border-t border-line"><BpsCell v={c.changeBps} /></td>
                  <td className="text-right px-2 border-t border-line"><BpsCell v={bpsDiff(c.current, c.m1Ago)} /></td>
                  <td className="text-right px-2 border-t border-line"><BpsCell v={bpsDiff(c.current, c.y1Ago)} /></td>
                  <td className="pl-3 border-t border-line"><div className="h-1 rounded-full bg-ink/10 overflow-hidden"><div className="h-full rounded-full mv-bar-fill" style={{ width: `${((c.current ?? 0) / max) * 100}%`, background: 'rgb(var(--blue))' }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {(b.data.rates?.length ?? 0) > 0 && (
            <div className="pt-4">
              <div className="mv-label pb-1.5">Intraday yields</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3">
                {b.data.rates.map((r) => (
                  <div key={r.symbol} className="min-w-0">
                    <div className="text-[11px] text-ink-3 truncate">{r.name}</div>
                    <div className="flex items-baseline gap-2"><span className="mv-num text-[14px] font-semibold">{fmtYield(r.price)}</span><Chg v={r.changePct} className="text-[11px]" /></div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Section>
  )
}

// ---------- (d) ETFs, (e) FX / vol / commodity strip ----------
function EtfSection({ b }: { b: BondsState }) {
  const rows: BondRow[] = b.data?.etfs ?? []
  return (
    <Section title="Treasury & credit ETFs">
      {b.loading && !b.data ? <Skel className="h-[200px] mt-3" /> : !b.data || rows.length === 0 ? <SectionError msg="ETF data unavailable" onRetry={b.reload} /> : (
        <div className="ed-rows">
          {rows.map((r) => (
            <button key={r.symbol} type="button" onClick={() => selectSymbol(r.symbol)} className="ed-row !py-2">
              <TickerLogo symbol={r.symbol} name={r.name} size={28} />
              <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold leading-tight">{r.symbol}</div><div className="text-[11.5px] text-ink-3 truncate">{r.name}</div></div>
              <Spark data={r.spark} changePct={r.changePct} width={64} height={24} area={false} />
              <div className="text-right w-[84px] shrink-0"><div className="mv-num text-[13px]">{fmtPrice(r.price)}</div><Chg v={r.changePct} className="text-[11.5px]" /></div>
            </button>
          ))}
        </div>
      )}
    </Section>
  )
}

function MacroStrip({ b }: { b: BondsState }) {
  const rows: BondRow[] = b.data?.macro ?? []
  return (
    <Section title="Dollar, volatility & commodities">
      {b.loading && !b.data ? <div className="grid grid-cols-2 gap-4 pt-3">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-[64px]" />)}</div> : !b.data || rows.length === 0 ? <SectionError msg="Market data unavailable" onRetry={b.reload} /> : (
        <div className="grid grid-cols-2 gap-x-8">
          {rows.map((r) => (
            <button key={r.symbol} type="button" onClick={() => selectSymbol(r.symbol)} className="text-left py-3.5 border-b border-line cursor-pointer min-w-0 hover:bg-hover/[.04] transition-colors">
              <div className="mv-label truncate">{MACRO_LABEL[r.symbol] ?? r.name}</div>
              <div className="flex items-end justify-between gap-2 mt-0.5">
                <div><div className="mv-num text-[20px] font-semibold tracking-[-.03em]">{fmtPrice(r.price)}</div><Chg v={r.changePct} className="text-[11.5px]" /></div>
                <Spark data={r.spark} changePct={r.changePct} width={56} height={26} area={false} />
              </div>
            </button>
          ))}
        </div>
      )}
    </Section>
  )
}

// ---------- (f) prediction markets ----------
const CATS = [{ id: 'all', label: 'All' }, { id: 'macro', label: 'Macro' }, { id: 'finance', label: 'Finance' }, { id: 'crypto', label: 'Crypto' }, { id: 'tech', label: 'Tech' }, { id: 'geopolitics', label: 'Geopolitics' }] as const
const SOURCES = [{ id: 'all', label: 'All sources' }, { id: 'polymarket', label: 'Polymarket' }, { id: 'kalshi', label: 'Kalshi' }] as const
type Src = (typeof SOURCES)[number]['id']
const PAGE = 18

function OddsSection() {
  const [cat, setCat] = useState<PredictionCategory>('all')
  const [src, setSrc] = useState<Src>('all')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const r = useApi<PredictionsResponse>(predictionsPath(cat, undefined, 60), 180000)
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return [...(r.data?.items ?? [])]
      .filter((m) => (src === 'all' || m.source === src) && (!needle || `${m.title} ${m.tags.join(' ')}`.toLowerCase().includes(needle)))
      .sort(byVolumeDesc)
  }, [r.data, src, q])
  return (
    <Section id="odds" title={`Prediction markets${r.data ? ` · ${items.length}` : ''}`} right={<span className="text-[11.5px] text-ink-3 hidden sm:inline">Polymarket and Kalshi · sorted by 24h volume</span>}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-2 pb-2">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Tabs items={CATS} value={cat} onChange={(v) => { setCat(v as PredictionCategory); setLimit(PAGE) }} label="Category" />
          <Tabs size="sm" items={SOURCES} value={src} onChange={(v) => { setSrc(v); setLimit(PAGE) }} label="Source" />
        </div>
        <input className="mv-input flex-1 min-w-[140px] sm:max-w-[240px]" placeholder="Search markets" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} aria-label="Search prediction markets" />
      </div>
      {r.loading && !r.data ? <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-4">{Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-[130px]" />)}</div>
        : !r.data ? <SectionError msg="Odds unavailable" onRetry={r.reload} />
        : items.length === 0 ? <Empty>No markets match your filters.</Empty>
        : <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-4 items-start">{items.slice(0, limit).map((m) => <PredictionCard key={m.id} m={m} />)}</div>}
      {items.length > limit && <div className="pt-5"><button type="button" className="ed-link" onClick={() => setLimit((n) => n + PAGE)}>Show more ({items.length - limit} more) <span aria-hidden>↓</span></button></div>}
    </Section>
  )
}

export function Macro() {
  const b = useApi<BondsResponse>(BONDS_PATH, 300000)
  const { watchlist } = useApp()
  const { hash } = useLocation()
  // honour #credit / #events / #odds once the modules exist
  useEffect(() => {
    if (!hash) return
    const id = hash.slice(1)
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 350)
    return () => clearTimeout(t)
  }, [hash])
  return (
    <div className="ed-page pb-12">
      <header className="flex items-end justify-between gap-4 flex-wrap pb-7">
        <div>
          <h1 className="text-[30px] sm:text-[36px] leading-none font-semibold tracking-[-.04em] text-ink m-0">Macro</h1>
          <p className="text-[13px] text-ink-3 mt-2 mb-0">Rates, credit, the calendar and what prediction markets are pricing.</p>
        </div>
        <span className="text-[11.5px] text-ink-3 mv-num">{b.data?.asOf ? `Treasury curve as of ${b.data.asOf}` : ''}</span>
      </header>
      <div className="ed-grid">
        <div className="ed-m ed-w8"><CurveSection b={b} /></div>
        <div className="ed-m ed-w4"><SpreadsSection b={b} /></div>
        <div className="ed-m ed-w7"><TableSection b={b} /></div>
        <div className="ed-m ed-w5 flex flex-col gap-9"><MacroStrip b={b} /><EtfSection b={b} /></div>
        <div className="ed-m ed-w12"><CorporateBonds variant="full" id="credit" /></div>
        <div className="ed-m ed-w12"><EventRadar symbols={watchlist} /></div>
        <div className="ed-m ed-w12"><OddsSection /></div>
      </div>
    </div>
  )
}
