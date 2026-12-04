import type { ReactNode } from 'react'
import type { Quote } from '../../lib/api'
import { useApi, useProfile } from '../../lib/hooks'
import { dirClass, fmtCompact, fmtNum, fmtPrice, fmtSigned } from '../../lib/format'
import { Avatar, Badge, Skeleton } from '../ui'
import { IconExternal } from '../icons'
import { Empty, PanelHeader, usePanelSymbol } from './shared'

interface Fundamentals { symbol: string; source: 'yfinance' | 'edgar'; metrics: Record<string, number | string | null | undefined>; stale?: boolean }

const num = (m: Fundamentals['metrics'] | undefined, ...keys: string[]): number | null => {
  for (const k of keys) { const v = m?.[k]; if (typeof v === 'number' && isFinite(v)) return v }
  return null
}
const pctFrac = (v: number | null): string => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)
/** yfinance dividendYield is a percent in newer builds (0.44) and a fraction in older (0.0044): normalise to a percent string. */
const divYield = (v: number | null): string => (v == null ? '—' : `${(v > 0.2 ? v : v * 100).toFixed(2)}%`)

function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="rounded-[12px] bg-white/[.04] border border-white/[.06] px-2.5 py-1.5 min-w-0">
      <div className="label !text-[9.5px]">{label}</div>
      <div className={`num text-[12.5px] truncate ${tone ?? ''}`}>{value}</div>
    </div>
  )
}

function RangeBar({ lo, hi, v }: { lo: number; hi: number; v: number }) {
  const pct = hi > lo ? Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100)) : 50
  return (
    <div>
      <div className="relative h-1.5 rounded-full bg-white/10">
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: 'linear-gradient(90deg,#FF4D5E,#38E1FF,#00E676)', transition: 'width .5s ease' }} />
        <div className="absolute top-1/2 w-3 h-3 rounded-full bg-white -translate-x-1/2 -translate-y-1/2 shadow-[0_0_0_2px_#0B0F17]" style={{ left: `${pct}%`, transition: 'left .5s ease' }} />
      </div>
      <div className="flex justify-between num text-[10.5px] text-white/50 mt-1"><span>{fmtPrice(lo)}</span><span className="text-white/70">{pct.toFixed(0)}%</span><span>{fmtPrice(hi)}</span></div>
    </div>
  )
}

export function FundamentalsPanel() {
  const { symbol } = usePanelSymbol()
  const q = useApi<Quote>(`/api/quote/${encodeURIComponent(symbol)}`, 30000)
  const f = useApi<Fundamentals>(`/api/fundamentals/${encodeURIComponent(symbol)}`)
  const profile = useProfile(symbol)
  const quote = q.data && q.data.symbol.toUpperCase() === symbol ? q.data : null
  const fund = f.data && f.data.symbol.toUpperCase() === symbol ? f.data : null
  const m = fund?.metrics
  const volRatio = quote && quote.avgVolume30d ? quote.volume / quote.avgVolume30d : null

  const eps = num(m, 'trailingEps', 'epsDiluted')
  const dy = num(m, 'dividendYield')
  const highlights: [string, string][] = []
  const add = (label: string, v: string, ok: boolean) => { if (ok) highlights.push([label, v]) }
  const rev = num(m, 'totalRevenue', 'revenue'), ni = num(m, 'netIncomeToCommon', 'netIncome')
  add('Revenue', fmtCompact(rev), rev != null)
  add('Net income', fmtCompact(ni), ni != null)
  const nm = num(m, 'profitMargins', 'netMargin'); add('Net margin', pctFrac(nm), nm != null)
  const gm = num(m, 'grossMargins'); add('Gross margin', pctFrac(gm), gm != null)
  const rg = num(m, 'revenueGrowth'); add('Revenue growth', pctFrac(rg), rg != null)
  const roe = num(m, 'returnOnEquity'); add('ROE', pctFrac(roe), roe != null)
  const fcf = num(m, 'freeCashflow', 'operatingCashFlow'); add('Free cash flow', fmtCompact(fcf), fcf != null)
  const de = num(m, 'debtToEquity'); add('Debt / equity', fmtNum(de, 0), de != null)
  const beta = num(m, 'beta'); add('Beta', fmtNum(beta, 2), beta != null)
  const ta = num(m, 'totalAssets'); add('Total assets', fmtCompact(ta), ta != null)
  const asOf = typeof m?.revenueAsOf === 'string' ? m.revenueAsOf : typeof m?.netIncomeAsOf === 'string' ? m.netIncomeAsOf : null

  const name = profile?.name ?? quote?.name ?? symbol
  const sector = profile?.sector ?? quote?.sector
  const industry = profile?.industry ?? quote?.industry
  const desc = profile?.description ?? quote?.description

  return (
    <div className="flex flex-col h-full min-h-0">
      <PanelHeader title="Fundamentals" sub={symbol} right={fund ? <Badge tone={fund.source === 'edgar' ? 'amber' : 'neutral'}>{fund.source === 'edgar' ? 'SEC EDGAR' : 'Yahoo'}</Badge> : undefined} />
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3.5">
        <div className="flex items-center gap-3">
          <Avatar symbol={symbol} size={38} src={profile?.logo} />
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold leading-tight truncate">{name}</div>
            <div className="text-[11px] text-white/45 num leading-tight mt-0.5">{symbol}</div>
          </div>
          {quote && (
            <div className="text-right shrink-0">
              <div className="num text-[15px] font-semibold leading-tight">{fmtPrice(quote.price)}</div>
              <div className={`num text-[11px] ${dirClass(quote.change)}`}>{fmtSigned(quote.change)} ({fmtSigned(quote.changePct)}%)</div>
            </div>
          )}
        </div>
        {(profile?.exchange || sector || industry || profile?.country) && (
          <div className="flex flex-wrap gap-1 -mt-1">
            {profile?.exchange && <Badge className="max-w-full truncate">{profile.exchange.replace(/,? INC\.?$/i, '')}</Badge>}
            {sector && <Badge tone="accent">{sector}</Badge>}
            {industry && industry !== sector && <Badge className="max-w-full truncate">{industry}</Badge>}
            {profile?.country && <Badge>{profile.country}</Badge>}
          </div>
        )}

        {q.loading && !quote && <Skeleton className="h-28" />}
        {q.error && !quote && <Empty>Quote unavailable: {q.error}</Empty>}
        {quote && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <Stat label="Market cap" value={fmtCompact(quote.marketCap ?? profile?.marketCap)} />
              <Stat label="P/E" value={fmtNum(quote.pe ?? num(m, 'trailingPE'))} />
              <Stat label="Fwd P/E" value={fmtNum(quote.forwardPe ?? num(m, 'forwardPE'))} />
              <Stat label="EPS" value={eps == null ? '—' : fmtNum(eps, 2)} />
              {dy != null && <Stat label="Dividend yield" value={divYield(dy)} />}
              <Stat label="Day range" value={`${fmtPrice(quote.low)} – ${fmtPrice(quote.high)}`} />
            </div>
            <div>
              <div className="label mb-1.5">52-week range</div>
              {quote.low52w != null && quote.high52w != null ? <RangeBar lo={quote.low52w} hi={quote.high52w} v={quote.price} /> : <div className="text-[12px] text-white/40">Unavailable</div>}
            </div>
            <div>
              <div className="flex justify-between label mb-1.5"><span>Volume vs 30D avg</span><span className="num normal-case tracking-normal text-white/50">{fmtCompact(quote.volume)} / {fmtCompact(quote.avgVolume30d)}</span></div>
              <div className="h-1.5 rounded-full bg-white/10 relative overflow-hidden">
                <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${Math.min(100, (volRatio ?? 0) * 50)}%`, transition: 'width .5s ease' }} />
                <div className="absolute inset-y-0 left-1/2 w-px bg-white/50" />
              </div>
              <div className="num text-[10.5px] text-white/40 mt-1">{volRatio != null ? `${volRatio.toFixed(2)}x average` : 'No average volume'}</div>
            </div>
          </>
        )}

        {f.loading && !fund && <Skeleton className="h-24" />}
        {highlights.length > 0 && (
          <div>
            <div className="label mb-1.5">{fund?.source === 'edgar' ? `EDGAR highlights${asOf ? ` · FY ${asOf.slice(0, 4)}` : ''}` : 'Highlights'}</div>
            <div className="grid grid-cols-2 gap-1.5">{highlights.slice(0, 8).map(([l, v]) => <Stat key={l} label={l} value={v} />)}</div>
          </div>
        )}
        {f.error && !fund && <div className="text-[11.5px] text-white/35">Fundamentals unavailable for {symbol}.</div>}

        {desc && <p className="text-[11.5px] text-white/50 leading-relaxed line-clamp-5">{desc}</p>}
        {profile?.weburl && <a href={profile.weburl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11.5px] text-accent/90 hover:text-accent self-start">{profile.weburl.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')} <IconExternal /></a>}
      </div>
    </div>
  )
}
