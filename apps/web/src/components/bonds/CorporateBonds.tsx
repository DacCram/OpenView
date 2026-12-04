import { useMemo, useState } from 'react'
import { CORP_BONDS_PATH, type BondIssuer, type CorporateBonds as Corp, type CreditTier } from '../../lib/apiV2'
import { useApi } from '../../lib/hooks'
import { fmtPrice } from '../../lib/format'
import { selectSymbol } from '../../lib/selectSymbol'
import { TickerLogo } from '../TickerLogo'
import { Chg, Spark } from '../macro/Spark'
import { Empty, Section, SectionError, SeeAll, Skel, Tabs } from '../macro/Panel'
import {
  TIER_LABEL, barLayout, barTotal, compactTiers, filterIssuers, filterTiers, fmtIsoDate, fmtSpreadBps, fmtYieldPct, issuerSub, maxOf,
  sortBy, sourceLine, type CorpFilter, type CorpSort,
} from './corpUtil'

const FILTERS = [{ id: 'ig', label: 'Investment grade' }, { id: 'hy', label: 'High yield' }, { id: 'etf', label: 'ETFs' }, { id: 'all', label: 'All' }] as const
const SORTS = [{ id: 'yield', label: 'Yield' }, { id: 'spread', label: 'Spread' }] as const

/** Two-tone bar: US Treasury yield (blue) + spread (amber) on a subtle track, length proportional to yield vs the list max. */
function TwoTone({ treasury, bps, max }: { treasury: number | null; bps: number | null; max: number }) {
  const b = barLayout(treasury, bps, max)
  return (
    <div className="cb-track" role="img" aria-label={`US Treasury ${fmtYieldPct(treasury)}, spread ${fmtSpreadBps(bps)}`}>
      <span className="cb-seg cb-treasury" style={{ width: `${b.treasuryPct}%` }} />
      <span className="cb-seg cb-spread" style={{ left: `${b.treasuryPct}%`, width: `${b.spreadPct}%` }} />
    </div>
  )
}

/** Subtitle for tier rows whose name equals the title (AAA/AA/A/BBB). */
const ICE_SUB = 'ICE BofA index'

function BondRow({ lead, title, sub, yieldPct, bps, treasury, max, onClick, spreadWord }: {
  lead: React.ReactNode; title: string; sub: string; yieldPct: number | null; bps: number | null; treasury: number | null; max: number; onClick?: () => void; spreadWord?: string
}) {
  const body = (
    <>
      <div className="flex items-center gap-3 min-w-0">
        {lead}
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-ink truncate leading-tight">{title}</div>
          <div className="text-[11.5px] text-ink-3 mv-num truncate mt-0.5">{sub || ' '}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="mv-num text-[16px] font-bold text-ink tracking-tight leading-tight">{fmtYieldPct(yieldPct)}</div>
          <div className="mv-num text-[12px] text-amber mt-0.5" title={spreadWord}>{fmtSpreadBps(bps)}</div>
        </div>
      </div>
      <div className="mt-2.5"><TwoTone treasury={treasury} bps={bps} max={max} /></div>
    </>
  )
  const cls = 'block w-full text-left py-3 border-b border-line min-w-0'
  return onClick ? <button type="button" onClick={onClick} className={`${cls} cursor-pointer hover:bg-hover/[.04] transition-colors`}>{body}</button> : <div className={cls}>{body}</div>
}

/** Circular quality badge for index rows (not a company, so not a TickerLogo). */
const TierBadge = ({ id, size = 40 }: { id: string; size?: number }) => (
  <span className="shrink-0 inline-flex items-center justify-center rounded-full border border-line-strong text-ink-2 font-semibold mv-num" style={{ width: size, height: size, fontSize: id.length > 2 ? 11 : 13 }}>{id}</span>
)

function IssuerRow({ b, max }: { b: BondIssuer; max: number }) {
  return (
    <BondRow lead={<TickerLogo symbol={b.symbol} name={b.issuer} size={40} />} title={b.issuer} sub={issuerSub(b)} yieldPct={b.yield} bps={b.gSpreadBps} treasury={b.treasuryYield} max={max}
      onClick={b.symbol ? () => selectSymbol(b.symbol) : undefined} spreadWord="G-spread" />
  )
}
function TierRow({ t, max }: { t: CreditTier; max: number }) {
  return (
    <BondRow lead={<TierBadge id={t.id} />} title={TIER_LABEL[t.id] ?? t.id} sub={t.name === (TIER_LABEL[t.id] ?? t.id) ? ICE_SUB : t.name} yieldPct={t.yield} bps={t.oasBps} treasury={t.treasuryYield ?? (t.yield != null && t.oasBps != null ? t.yield - t.oasBps / 100 : null)} max={max} spreadWord="Option-adjusted spread" />
  )
}

function EtfRow({ e }: { e: Corp['etfs'][number] }) {
  return (
    <button type="button" onClick={() => selectSymbol(e.symbol)} className="flex items-center gap-3 w-full text-left py-3 border-b border-line cursor-pointer hover:bg-hover/[.04] transition-colors min-w-0">
      <TickerLogo symbol={e.symbol} name={e.name} size={32} />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-ink leading-tight">{e.symbol}</div>
        <div className="text-[11.5px] text-ink-3 truncate">{e.name}</div>
      </div>
      <Spark data={e.spark} changePct={e.changePct} width={64} height={24} area={false} />
      <div className="text-right w-[84px] shrink-0">
        <div className="mv-num text-[13px] font-semibold">{fmtPrice(e.price)}</div>
        <Chg v={e.changePct} className="text-[11.5px]" />
      </div>
    </button>
  )
}

function Legend({ issuers, tiers }: { issuers: boolean; tiers: boolean }) {
  const word = issuers && tiers ? 'G-spread / OAS' : issuers ? 'G-spread' : 'OAS'
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-ink-3 pt-2">
      <span><i className="cb-dot" style={{ background: 'rgb(var(--blue))' }} />US Treasury yield</span>
      <span><i className="cb-dot" style={{ background: 'rgb(var(--amber))' }} />{word}</span>
    </div>
  )
}

const Sub = ({ children }: { children: React.ReactNode }) => <div className="mv-label pt-4 pb-1">{children}</div>

export function CorporateBonds({ variant = 'full', id }: { variant?: 'compact' | 'full'; id?: string }) {
  const r = useApi<Corp>(CORP_BONDS_PATH, 300000)
  const [filter, setFilter] = useState<CorpFilter>('ig')
  const [sort, setSort] = useState<CorpSort>(null)
  const d = r.data
  const compact = variant === 'compact'

  const view = useMemo(() => {
    if (!d) return null
    const f: CorpFilter = compact ? 'ig' : filter
    const issuers = sortBy(filterIssuers(d.issuers, f), compact ? null : sort, (b) => b.yield, (b) => b.gSpreadBps)
    const tiersAll = filterTiers(d.tiers, f)
    const tiers = compact ? compactTiers(d.tiers) : sortBy(tiersAll, sort, (t) => t.yield, (t) => t.oasBps)
    const etfs = f === 'etf' || f === 'all' ? d.etfs : []
    return { issuers: compact ? issuers.slice(0, 5) : issuers, tiers: compact && d.issuers.length > 0 ? [] : tiers, etfs }
  }, [d, filter, sort, compact])

  const maxY = view ? Math.max(0.01, maxOf([...view.issuers.map((b) => barTotal(b.treasuryYield, b.gSpreadBps)), ...view.tiers.map((t) => barTotal(t.treasuryYield ?? (t.yield != null && t.oasBps != null ? t.yield - t.oasBps / 100 : null), t.oasBps))])) : 1
  const loading = r.loading && !d
  const failed = !d && !!r.error
  const nothing = view && view.issuers.length === 0 && view.tiers.length === 0 && view.etfs.length === 0

  const title = compact ? 'Investment-grade bonds' : 'Credit & corporate bonds'
  const right = compact
    ? <SeeAll to="/m#credit">See all bonds</SeeAll>
    : d?.asOf ? <span className="text-[11.5px] text-ink-3 mv-num">As of {fmtIsoDate(d.asOf) ?? d.asOf}</span> : null

  return (
    <Section id={id} title={title} right={right}>
      {!compact && d && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-2 pb-1">
          <Tabs items={FILTERS} value={filter} onChange={setFilter} label="Filter" />
          {filter !== 'etf' && (
            <div className="flex items-center gap-2 text-[11.5px] text-ink-3">
              <span>Sort</span>
              <Tabs size="sm" items={SORTS} value={(sort ?? 'none') as 'yield' | 'spread'} onChange={(v) => setSort((s) => (s === v ? null : v))} label="Sort" />
            </div>
          )}
        </div>
      )}
      {loading ? <div className="flex flex-col gap-3 pt-3">{Array.from({ length: compact ? 4 : 5 }, (_, i) => <Skel key={i} className="h-[58px]" />)}</div>
        : failed ? <SectionError msg="Corporate bond data unavailable" onRetry={r.reload} />
        : d && view && (
          <>
            {nothing ? <Empty>{filter === 'etf' ? 'No corporate bond ETF data right now.' : 'No bonds in this view.'}</Empty> : (
              <>
                {view.tiers.length > 0 && (
                  <>
                    {!compact && (view.issuers.length > 0 || view.etfs.length > 0) && <Sub>Credit quality · ICE BofA indices</Sub>}
                    <div className={`cb-cols ${!compact ? 'cb-2' : ''}`}>{view.tiers.map((t) => <TierRow key={t.id} t={t} max={maxY} />)}</div>
                  </>
                )}
                {view.issuers.length > 0 && (
                  <>
                    {!compact && view.tiers.length > 0 && <Sub>Issuers</Sub>}
                    <div className={`cb-cols ${!compact ? 'cb-2' : ''}`}>
                      {view.issuers.map((b) => <IssuerRow key={`${b.symbol}${b.cusip ?? b.maturity ?? ''}`} b={b} max={maxY} />)}
                    </div>
                  </>
                )}
                {(view.tiers.length > 0 || view.issuers.length > 0) && <Legend issuers={view.issuers.length > 0} tiers={view.tiers.length > 0} />}
                {view.etfs.length > 0 && !compact && (
                  <>
                    {(view.tiers.length > 0 || view.issuers.length > 0) && <Sub>Corporate bond ETFs</Sub>}
                    <div className="cb-cols cb-2">{view.etfs.map((e) => <EtfRow key={e.symbol} e={e} />)}</div>
                  </>
                )}
              </>
            )}
            <p className="text-[11px] text-ink-3 leading-relaxed pt-3 mt-1 border-t border-line">{sourceLine(d)}</p>
          </>
        )}
    </Section>
  )
}
