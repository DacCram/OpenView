import { useEffect, useState } from 'react'
import { P, type Calendar, type OwnershipResponse, type ResearchResponse } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import {
  DASH, EARNINGS_TIME_LABEL, compactNumber, countdownParts, formatCountdown, fmtDay, fmtIsoDay, fmtMoney, fmtPercent, fullNumber, insiderBias, isNum,
} from '../../lib/researchLogic'
import { Freshness } from '../Freshness'
import { Block, SkeletonRows, Unavailable, dirText } from './parts'

/** Re-renders every `ms` (1s when the target is under a day away, else 30s) so the countdown stays live. */
function useNow(target: number | null): number {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (target == null) return
    const fast = Math.abs(target - Date.now() / 1000) < 86400
    const id = setInterval(() => { if (!document.hidden) setNow(Date.now() / 1000) }, fast ? 1000 : 30000)
    setNow(Date.now() / 1000)
    return () => clearInterval(id)
  }, [target])
  return now
}

export function CalendarTab({ data, symbol, active, onRetry }: { data: ResearchResponse; symbol: string; active: boolean; onRetry: () => void }) {
  const own = useApi<OwnershipResponse>(active ? P.ownership(symbol) : null)
  const o = own.data
  return (
    <div className="rp-stack">
      <div className="rp-split rp-split-eq items-start">
        <Block title="Earnings and dividends">
          {data.calendar ? <CalendarBlock c={data.calendar} /> : <Unavailable what="The calendar" meta={data} detail={data.errors.calendar} onRetry={onRetry} />}
        </Block>
        <Block title="Who owns it" right={o ? <Freshness meta={o} onRetry={own.reload} /> : undefined}>
          {own.loading && !o ? <SkeletonRows rows={3} /> : o ? <Composition o={o} /> : <Unavailable what="Ownership" meta={null} detail={own.error} onRetry={own.reload} />}
        </Block>
      </div>
      {o && (
        <div className="rp-split rp-split-eq items-start">
          <Block title="Insider activity" note={o.insiderSentiment ? `Last ${o.insiderSentiment.windowDays} days of reported open-market trades` : 'Recent reported trades'}>
            <Insiders o={o} />
          </Block>
          <Block title="Top holders" note={o.institutionsCount != null ? `${fullNumber(o.institutionsCount, 0)} institutions hold shares` : undefined}>
            <Holders o={o} />
          </Block>
        </div>
      )}
    </div>
  )
}

function Row({ k, v, title }: { k: string; v: string; title?: string }) {
  return <div title={title}><span className="rp-k">{k}</span><span className="rp-v">{v}</span></div>
}

function CalendarBlock({ c }: { c: Calendar }) {
  const now = useNow(c.earningsDate)
  const parts = countdownParts(c.earningsDate, now)
  const pays = isNum(c.dividendRate) || isNum(c.dividendYieldPct) || isNum(c.exDividendDate)
  return (
    <div>
      {c.earningsDate == null ? (
        <p className="text-[13px] text-ink-2 pb-3">The next earnings date has not been announced.</p>
      ) : (
        <div className="pb-4">
          <div className="rp-sub">{parts?.past ? 'Last reported' : 'Next earnings'}</div>
          <div className="mt-1 flex items-baseline gap-3 flex-wrap">
            <span className="text-[28px] leading-none font-semibold tracking-tight num text-ink" aria-live="off" aria-label={parts ? `${parts.past ? '' : 'in '}${parts.days} days ${parts.hours} hours${parts.past ? ' ago' : ''}` : undefined}>{formatCountdown(parts)}</span>
            {parts && !parts.past && <span className="rp-sub">from now</span>}
          </div>
          <div className="text-[13px] text-ink-2 mt-1.5">{fmtDay(c.earningsDate)}{c.earningsTime ? `, ${EARNINGS_TIME_LABEL[c.earningsTime].toLowerCase()}` : ''}</div>
        </div>
      )}
      <div className="rp-kv" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
        <Row k="Ex-dividend date" v={pays || c.exDividendDate != null ? fmtDay(c.exDividendDate) : 'No dividend'} />
        <Row k="Dividend paid" v={fmtDay(c.dividendDate)} />
        <Row k="Annual dividend" v={fmtMoney(c.dividendRate)} />
        <Row k="Dividend yield" v={fmtPercent(c.dividendYieldPct, 2)} />
        <Row k="Payout ratio" v={fmtPercent(c.payoutRatioPct, 1)} title="Share of earnings paid out as dividends" />
      </div>
    </div>
  )
}

function Composition({ o }: { o: OwnershipResponse }) {
  const ins = isNum(o.insidersPct) ? Math.max(0, o.insidersPct) : null
  const inst = isNum(o.institutionsPct) ? Math.max(0, o.institutionsPct) : null
  if (ins == null && inst == null) return <p className="rp-sub py-2">Ownership breakdown is not published for this symbol.</p>
  const other = Math.max(0, 100 - (ins ?? 0) - (inst ?? 0))
  const segs = [
    { k: 'Insiders', v: ins, fill: 'rgb(var(--accent) / 1)' },
    { k: 'Institutions', v: inst, fill: 'rgb(var(--accent) / .45)' },
    { k: 'Public and other', v: other, fill: 'rgb(var(--ink-3) / .35)' },
  ]
  return (
    <div>
      <div className="flex h-2.5 gap-px rounded-full overflow-hidden" role="img" aria-label={segs.map((s) => `${s.k} ${fmtPercent(s.v, 1)}`).join(', ')}>
        {segs.map((s) => isNum(s.v) && s.v > 0 && <div key={s.k} style={{ flex: s.v, background: s.fill }} title={`${s.k}: ${fmtPercent(s.v, 1)}`} />)}
      </div>
      <div className="grid grid-cols-3 gap-2 mt-3">
        {segs.map((s) => (
          <div key={s.k} className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] text-ink-3"><span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ background: s.fill }} /><span className="truncate">{s.k}</span></div>
            <div className="num text-[15px] text-ink mt-0.5 pl-3.5">{fmtPercent(s.v, 1)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Insiders({ o }: { o: OwnershipResponse }) {
  const [all, setAll] = useState(false)
  const s = o.insiderSentiment
  const tx = all ? o.insiderTx : o.insiderTx.slice(0, 8)
  if (!s && !o.insiderTx.length) return <p className="rp-sub py-2">No insider trades are on record for this symbol.</p>
  const bias = s ? insiderBias(s.buys, s.sells) : null
  const netVal = s?.netValue
  return (
    <div>
      {s && (
        <div className="mb-3">
          <div className="flex items-baseline justify-between gap-3 text-[12px] mb-1.5">
            <span className="text-ink-2"><span className="num text-ink">{s.buys}</span> buys and <span className="num text-ink">{s.sells}</span> sells</span>
            {isNum(netVal) && <span className="text-ink-2" title={fullNumber(netVal, 0)}>{netVal >= 0 ? 'Net bought' : 'Net sold'} <span className="num text-ink">${compactNumber(Math.abs(netVal))}</span></span>}
          </div>
          {bias == null ? <div className="h-2 rounded-full" style={{ background: 'rgb(var(--ink) / .06)' }} /> : (
            <div className="flex h-2 gap-px rounded-full overflow-hidden" role="img" aria-label={`${s.buys} buys, ${s.sells} sells`}>
              {s.buys > 0 && <div style={{ flex: s.buys, background: 'rgb(var(--gain) / .8)' }} />}
              {s.sells > 0 && <div style={{ flex: s.sells, background: 'rgb(var(--loss) / .8)' }} />}
            </div>
          )}
        </div>
      )}
      {tx.length > 0 && (
        <>
          <div className="rp-scroll">
            <table className="rp-table" style={{ minWidth: 460 }}>
              <thead><tr><th>Insider</th><th>Date</th><th>Type</th><th>Shares</th><th>Value</th></tr></thead>
              <tbody>
                {tx.map((t, i) => (
                  <tr key={`${t.name}${t.date}${i}`}>
                    <td className="rp-tall" style={{ maxWidth: 190 }}><div className="text-ink truncate text-[12px]" title={t.name}>{t.name}</div>{t.title && <div className="text-[11px] text-ink-3 truncate" style={{ fontFamily: 'inherit' }} title={t.title}>{t.title}</div>}</td>
                    <td>{fmtIsoDay(t.date)}</td>
                    <td className={t.type === 'buy' ? 'text-gain' : t.type === 'sell' ? 'text-loss' : 'text-ink-3'} style={{ fontFamily: 'inherit' }}>{t.type === 'buy' ? 'Buy' : t.type === 'sell' ? 'Sell' : 'Other'}</td>
                    <td title={fullNumber(t.shares, 0)}>{compactNumber(t.shares)}</td>
                    <td title={fullNumber(t.value, 0)}>{isNum(t.value) ? `$${compactNumber(t.value)}` : DASH}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {o.insiderTx.length > 8 && <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-[12px] text-ink-2 hover:text-ink underline underline-offset-2 decoration-line-strong">{all ? 'Show fewer' : `Show all ${o.insiderTx.length} trades`}</button>}
        </>
      )}
    </div>
  )
}

function Holders({ o }: { o: OwnershipResponse }) {
  if (!o.topHolders.length) return <p className="rp-sub py-2">No institutional holders are listed for this symbol.</p>
  return (
    <div className="rp-scroll">
      <table className="rp-table" style={{ minWidth: 480 }}>
        <thead><tr><th>Holder</th><th>% held</th><th>Shares</th><th>Value</th><th>Change</th></tr></thead>
        <tbody>
          {o.topHolders.slice(0, 10).map((h) => (
            <tr key={h.holder}>
              <td className="rp-tall" style={{ maxWidth: 200 }}><div className="text-ink truncate text-[12px]" title={h.holder}>{h.holder}</div>{h.dateReported && <div className="text-[11px] text-ink-3" style={{ fontFamily: 'inherit' }}>Reported {fmtIsoDay(h.dateReported)}</div>}</td>
              <td>{fmtPercent(h.pctHeld, 2)}</td>
              <td title={fullNumber(h.shares, 0)}>{compactNumber(h.shares)}</td>
              <td title={fullNumber(h.value, 0)}>{isNum(h.value) ? `$${compactNumber(h.value)}` : DASH}</td>
              <td className={dirText(h.changePct)}>{fmtPercent(h.changePct, 1, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
