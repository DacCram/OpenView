import { useState } from 'react'
import type { AnalystView, Dossier as DossierT, DossierNews, Filing, TechGroup, Technicals } from '../../lib/apiV2'
import {
  analystNeedle, analystRatingFromMean, countdownLabel, countShares, fmtBig, fmtDateShort, fmtDec, fmtPctPlain, fmtPctSigned, fmtRel, perfTint, rangePct,
  ratingTone, relVolume, techNeedle, upsidePct,
} from '../../lib/dossierLogic'
import { fmtPrice, timeAgo } from '../../lib/format'
import { Skeleton } from '../ui'
import { Gauge } from './Gauge'
import { IcArrowRight, IcChevDown, IcExternal } from './dIcons'
import { Seasonals } from './Seasonals'
import { Collapse, cv, Row, Section, Toggle } from './parts'

const Missing = ({ children }: { children: string }) => <div className="text-[12px] text-ink-3 py-1">{children}</div>

/* ---------------- (2) volume ---------------- */
export function VolumeSection({ volume, avg }: { volume: number | null | undefined; avg: number | null | undefined }) {
  const rel = relVolume(volume, avg)
  const max = Math.max(volume ?? 0, avg ?? 0) || 1
  const vPct = volume != null ? (volume / max) * 100 : 0
  const aPct = avg != null ? (avg / max) * 100 : 0
  return (
    <Section title="Volume vs 30D average" right={<span className="num text-[13px] font-semibold text-ink">{fmtRel(rel)}</span>}>
      <div className="relative h-[6px] rounded-full overflow-hidden" style={{ background: 'rgb(var(--ink) / .08)' }}>
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${aPct}%`, background: 'rgb(var(--ink) / .16)' }} />
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${vPct}%`, background: cv('accent'), transition: 'width .5s cubic-bezier(.3,.9,.3,1)' }} />
      </div>
      <div className="flex justify-between mt-2 text-[11.5px]">
        <span className="text-ink-3">Today <span className="num text-ink-2 ml-1">{fmtBig(volume)}</span></span>
        <span className="text-ink-3">30D avg <span className="num text-ink-2 ml-1">{fmtBig(avg)}</span></span>
      </div>
    </Section>
  )
}

/* ---------------- (3) news spotlight ---------------- */
export function NewsSection({ news, loading }: { news: DossierNews[] | undefined; loading: boolean }) {
  const [more, setMore] = useState(false)
  const first = news?.[0]
  return (
    <Section>
      {loading && !news && <Skeleton className="h-[88px]" />}
      {news && !first && <Missing>No recent company news.</Missing>}
      {first && (
        <a href={first.url} target="_blank" rel="noopener noreferrer" className="block rounded-card px-3.5 py-3 transition-colors hover:brightness-110" style={{ background: cv('accent', 0.08) }}>
          <div className="flex items-center gap-1.5 text-[11px] text-ink-2"><span className="font-medium" style={{ color: cv('accent') }}>News</span><span className="text-ink-3">·</span><span className="num">{timeAgo(first.publishedAt)}</span><IcExternal className="ml-auto text-ink-3" /></div>
          <div className="mt-1.5 text-[13.5px] font-medium leading-snug text-ink line-clamp-2">{first.title}</div>
          <div className="mt-1 text-[11.5px] text-ink-3 truncate">{first.source}</div>
        </a>
      )}
      {news && news.length > 1 && (
        <>
          <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-medium text-ink-2 hover:text-ink transition-colors">
            {more ? 'Show less' : 'More news'}{more ? <IcChevDown style={{ transform: 'rotate(180deg)' }} size={13} /> : <IcArrowRight size={12} />}
          </button>
          <Collapse open={more}>
            <ul className="mt-1 divide-y divide-[var(--line)]">
              {news.slice(1).map((n) => (
                <li key={n.id}>
                  <a href={n.url} target="_blank" rel="noopener noreferrer" className="block py-2.5 group">
                    <div className="text-[12.5px] leading-snug text-ink-2 group-hover:text-ink line-clamp-2 transition-colors">{n.title}</div>
                    <div className="mt-0.5 text-[11px] text-ink-3 truncate">{n.source} <span className="mx-0.5">·</span> <span className="num">{timeAgo(n.publishedAt)}</span></div>
                  </a>
                </li>
              ))}
            </ul>
          </Collapse>
        </>
      )}
    </Section>
  )
}

/* ---------------- (4) key stats ---------------- */
function RangeBar52({ lo, hi, price }: { lo: number | null; hi: number | null; price: number | null | undefined }) {
  const pct = rangePct(price, lo, hi)
  return (
    <div className="py-2">
      <div className="flex items-baseline justify-between text-[12.5px]"><span className="text-ink-3">52-week range</span>{pct != null && <span className="num text-[11px] text-ink-3">{pct.toFixed(0)}% of range</span>}</div>
      <div className="relative h-[3px] rounded-full mt-3 mb-1.5" style={{ background: 'rgb(var(--ink) / .14)' }}>
        {pct != null && <>
          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: 'rgb(var(--ink) / .3)', transition: 'width .5s' }} />
          <div className="absolute top-1/2 w-[9px] h-[9px] rounded-full -translate-x-1/2 -translate-y-1/2" style={{ left: `${pct}%`, background: cv('ink'), boxShadow: `0 0 0 2px ${cv('panel')}`, transition: 'left .5s' }} />
        </>}
      </div>
      <div className="flex justify-between num text-[11.5px] text-ink-2"><span>{fmtPrice(lo)}</span><span>{fmtPrice(hi)}</span></div>
    </div>
  )
}

function FilingRow({ f }: { f: Filing }) {
  return (
    <a href={f.url} target="_blank" rel="noopener noreferrer" className="flex items-baseline gap-2.5 py-1.5 group">
      <span className="num shrink-0 w-[46px] text-center rounded-[4px] border border-line text-[10.5px] font-semibold text-ink-2 py-px">{f.form}</span>
      <span className="num text-[11px] text-ink-3 shrink-0">{f.date}</span>
      <span className="text-[12px] text-ink-2 group-hover:text-ink truncate min-w-0 flex-1 transition-colors">{f.description || 'Filing'}</span>
      <IcExternal className="text-ink-3 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
    </a>
  )
}

export function StatsSection({ d, price, marketCap, loading }: { d: DossierT | undefined; price: number | null | undefined; marketCap: number | null | undefined; loading: boolean }) {
  const [all, setAll] = useState(false)
  const s = d?.stats
  if (!s) return <Section title="Key stats">{loading ? <div className="space-y-2"><Skeleton className="h-4" /><Skeleton className="h-4" /><Skeleton className="h-4" /><Skeleton className="h-4" /></div> : <Missing>Stats unavailable.</Missing>}</Section>
  const ne = s.nextEarnings
  return (
    <Section title="Key stats">
      <Row label="Next earnings" value={countdownLabel(ne?.daysUntil, ne?.date)} sub={ne?.date ? `${fmtDateShort(ne.date)}${ne.time ? ` · ${ne.time === 'bmo' ? 'BMO' : 'AMC'}` : ''}` : undefined} />
      <Row label="Market cap" value={fmtBig(s.marketCap ?? marketCap)} />
      <Row label="P/E (TTM)" value={fmtDec(s.pe)} />
      <Row label="Forward P/E" value={fmtDec(s.forwardPe)} />
      <Row label="PEG" value={fmtDec(s.peg)} />
      <Row label="Dividend yield" value={fmtPctPlain(s.dividendYield)} />
      <Collapse open={all}>
        <div className="pt-0.5">
          <Row label="EV / EBITDA" value={fmtDec(s.evEbitda)} />
          <Row label="Price / Sales" value={fmtDec(s.priceSales)} />
          <Row label="Price / Book" value={fmtDec(s.priceBook)} />
          <Row label="Gross margin" value={fmtPctPlain(s.grossMargin)} />
          <Row label="Operating margin" value={fmtPctPlain(s.operatingMargin)} />
          <Row label="Net margin" value={fmtPctPlain(s.netMargin)} />
          <Row label="Revenue growth (YoY)" value={fmtPctPlain(s.revenueGrowth)} />
          <Row label="ROE" value={fmtPctPlain(s.roe)} />
          <Row label="Debt / Equity" value={fmtDec(s.debtEquity)} />
          <Row label="Beta" value={fmtDec(s.beta)} />
          <Row label="Short % of float" value={fmtPctPlain(s.shortPctFloat)} />
          <RangeBar52 lo={s.low52w} hi={s.high52w} price={price} />
          <div className="mt-3 pt-3 border-t border-line">
            <div className="text-[10.5px] font-medium uppercase tracking-[.09em] text-ink-3 mb-1">Latest SEC filings</div>
            {d?.filings?.length ? d.filings.map((f) => <FilingRow key={f.url} f={f} />) : <Missing>No filings found.</Missing>}
          </div>
        </div>
      </Collapse>
      <Toggle open={all} onClick={() => setAll(!all)}>{all ? 'Show fewer stats' : 'Show all stats'}</Toggle>
    </Section>
  )
}

/* ---------------- (5) performance ---------------- */
const PERF_KEYS = ['1W', '1M', '3M', '6M', 'YTD', '1Y'] as const
export function PerformanceSection({ perf, loading }: { perf: DossierT['performance'] | undefined; loading: boolean }) {
  return (
    <Section title="Performance">
      {!perf && loading ? <Skeleton className="h-[120px]" /> : (
        <div className="grid grid-cols-3 gap-1.5">
          {PERF_KEYS.map((k) => {
            const v = perf?.[k] ?? null
            const t = perfTint(v)
            const bg = t.sign === 0 ? 'rgb(var(--ink) / .045)' : cv(t.sign > 0 ? 'gain' : 'loss', t.alpha)
            return (
              <div key={k} className="rounded-card px-2.5 py-2" style={{ background: bg }}>
                <div className="text-[10.5px] text-ink-3 uppercase tracking-wide">{k}</div>
                <div className={`num text-[13px] font-medium mt-0.5 ${t.sign > 0 ? 'text-gain' : t.sign < 0 ? 'text-loss' : 'text-ink-2'}`}>{fmtPctSigned(v)}</div>
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}

/* ---------------- (6) seasonals ---------------- */
export function SeasonalsSection({ d, loading }: { d: DossierT | undefined; loading: boolean }) {
  return (
    <Section title="Seasonals" right={<span className="text-[11px] text-ink-3">Cumulative YTD</span>}>
      {!d && loading ? <Skeleton className="h-[190px]" /> : <Seasonals series={d?.seasonals?.series ?? []} />}
    </Section>
  )
}

/* ---------------- (7) technicals ---------------- */
const actionClass = (a: string) => (a === 'Buy' ? 'text-gain' : a === 'Sell' ? 'text-loss' : 'text-ink-3')
function Counts({ sell, neutral, buy }: { sell: number; neutral: number; buy: number }) {
  return (
    <div className="grid grid-cols-3 text-center">
      {([['Sell', sell, 'text-loss'], ['Neutral', neutral, 'text-ink-2'], ['Buy', buy, 'text-gain']] as const).map(([l, n, c]) => (
        <div key={l}><div className={`num text-[14px] font-medium ${c}`}>{n}</div><div className="text-[10.5px] text-ink-3">{l}</div></div>
      ))}
    </div>
  )
}
function TechTable({ title, g }: { title: string; g: TechGroup }) {
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between mb-1">
        <span className="text-[10.5px] font-medium uppercase tracking-[.09em] text-ink-3">{title}</span>
        <span className="num text-[11px] text-ink-3"><span className="text-loss">{g.sell}</span> · {g.neutral} · <span className="text-gain">{g.buy}</span></span>
      </div>
      <table className="w-full text-[12px]">
        <tbody>
          {g.items.map((it) => (
            <tr key={it.name} className="border-t border-line first:border-t-0">
              <td className="py-1 text-ink-2 pr-2">{it.name}</td>
              <td className="py-1 num text-right text-ink">{it.value == null ? '—' : it.value.toFixed(2)}</td>
              <td className={`py-1 text-right w-[58px] ${actionClass(it.action)}`}>{it.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function TechnicalsSection({ t, loading }: { t: Technicals | null | undefined; loading: boolean }) {
  const [more, setMore] = useState(false)
  return (
    <Section title="Technicals" right={<span className="text-[11px] text-ink-3">Daily</span>}>
      {t === undefined && loading ? <Skeleton className="h-[170px]" /> : !t ? <Missing>Not enough price history for technicals.</Missing> : (
        <>
          <Gauge value={techNeedle(t.score)} label={t.summary} tone={ratingTone(t.summary)} sub={`Score ${t.score >= 0 ? '+' : ''}${t.score.toFixed(2)}`} />
          <div className="mt-3"><Counts {...t.overall} /></div>
          <Toggle open={more} onClick={() => setMore(!more)}>More technicals</Toggle>
          <Collapse open={more}>
            <TechTable title="Oscillators" g={t.oscillators} />
            <TechTable title="Moving averages" g={t.movingAverages} />
          </Collapse>
        </>
      )}
    </Section>
  )
}

/* ---------------- (8) analyst ---------------- */
const SHORT = ['Str. sell', 'Sell', 'Hold', 'Buy', 'Str. buy']
const SEG = [cv('loss'), cv('loss', 0.55), 'rgb(var(--ink) / .25)', cv('gain', 0.55), cv('gain')]
export function AnalystSection({ a, price, loading }: { a: AnalystView | null | undefined; price: number | null | undefined; loading: boolean }) {
  const rating = a ? a.rating ?? analystRatingFromMean(a.recommendationMean) : null
  const needle = a ? (a.recommendationMean != null ? analystNeedle(a.recommendationMean) : a.rating ? ((['Strong Sell', 'Sell', 'Neutral', 'Buy', 'Strong Buy'].indexOf(a.rating) + 0.5) / 5) * 2 - 1 : null) : null
  const shares = countShares(a?.counts)
  const cnt = a?.counts ? [a.counts.strongSell, a.counts.sell, a.counts.hold, a.counts.buy, a.counts.strongBuy] : null
  const tg = a?.target
  const ref = price ?? tg?.current ?? null
  const up = tg?.mean != null && ref != null ? upsidePct(tg.mean, ref) : tg?.upsidePct ?? null
  const lo = tg?.low ?? null, hi = tg?.high ?? null
  const meanPct = rangePct(tg?.mean, lo, hi), curPct = rangePct(ref, lo, hi)
  return (
    <Section title="Analyst rating" right={a?.numAnalysts ? <span className="num text-[11px] text-ink-3">{a.numAnalysts} analysts</span> : undefined}>
      {a === undefined && loading ? <Skeleton className="h-[200px]" /> : !a || (rating == null && !tg && !cnt) ? <Missing>No analyst coverage available.</Missing> : (
        <>
          <Gauge value={needle} label={rating} tone={ratingTone(rating)} sub={a.recommendationMean != null ? `Mean ${a.recommendationMean.toFixed(2)} / 5` : undefined} leftLabel="Sell" rightLabel="Buy" />
          {cnt && (
            <div className="mt-4">
              <div className="flex h-[6px] gap-[2px] rounded-full overflow-hidden">
                {shares.map((s, i) => s > 0 ? <span key={i} style={{ flex: s, background: SEG[i] }} /> : null)}
              </div>
              <div className="grid grid-cols-5 mt-1.5 text-center">
                {cnt.map((n, i) => <div key={i}><div className="num text-[12px] text-ink">{n}</div><div className="text-[9.5px] text-ink-3">{SHORT[i]}</div></div>)}
              </div>
            </div>
          )}
          {tg?.mean != null && (
            <div className="mt-5 pt-4 border-t border-line">
              <div className="text-[10.5px] font-medium uppercase tracking-[.09em] text-ink-3">1-year price target</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="num text-[22px] font-semibold text-ink">{fmtPrice(tg.mean)}</span>
                {up != null && <span className={`num text-[13px] ${up >= 0 ? 'text-gain' : 'text-loss'}`}>({fmtPctSigned(up)})</span>}
              </div>
              {lo != null && hi != null && (
                <div className="mt-3.5">
                  <div className="relative h-[3px] rounded-full" style={{ background: 'rgb(var(--ink) / .16)' }}>
                    {meanPct != null && <span className="absolute -top-[3px] w-[2px] h-[9px] -translate-x-1/2" style={{ left: `${meanPct}%`, background: cv('ink-2') }} />}
                    {curPct != null && <span className="absolute top-1/2 w-[9px] h-[9px] rounded-full -translate-x-1/2 -translate-y-1/2" style={{ left: `${curPct}%`, background: cv('accent'), boxShadow: `0 0 0 2px ${cv('panel')}` }} />}
                  </div>
                  <div className="grid grid-cols-3 mt-2 text-[11px]">
                    <div className="text-left"><div className="text-ink-3">Low</div><div className="num text-ink-2">{fmtPrice(lo)}</div></div>
                    <div className="text-center"><div className="text-ink-3">Mean</div><div className="num text-ink-2">{fmtPrice(tg.mean)}</div></div>
                    <div className="text-right"><div className="text-ink-3">High</div><div className="num text-ink-2">{fmtPrice(hi)}</div></div>
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-3"><span className="inline-block w-[7px] h-[7px] rounded-full" style={{ background: cv('accent') }} />Current <span className="num text-ink-2">{fmtPrice(ref)}</span></div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Section>
  )
}
