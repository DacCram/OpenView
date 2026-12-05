import { useMemo } from 'react'
import type { Estimates, EstRow, ResearchResponse } from '../../lib/apiV4'
import { useChartPalette } from '../../lib/theme'
import {
  DASH, compactNumber, findRevisionFor, fmtEps, fmtMultiple, fmtPercent, fmtPeriod, fullNumber, isNum, liveEstRow, netRevisions, revisionTrend, surprisePct, yoyPct,
  type Revision,
} from '../../lib/researchLogic'
import { Block, Unavailable, dirText, useElementWidth } from './parts'

const PERIOD_NOTE: Record<EstRow['period'], string> = { '0y': 'Current year', '+1y': 'Next year', '+2y': 'In two years', '0q': 'Current quarter', '+1q': 'Next quarter' }

export function EstimatesTab({ data, price, onRetry }: { data: ResearchResponse; price: number | null; onRetry: () => void }) {
  const est = data.estimates
  if (!est || (!est.annual.length && !est.quarterly.length)) return <Unavailable what="Estimates" meta={data} detail={data.errors.estimates} onRetry={onRetry} />
  const marketCap = data.snapshot?.marketCap ?? null
  return (
    <div className="rp-stack">
      <Block title="Analyst estimates" note={`Consensus of Wall Street analysts. Forward multiples use the live price${price != null ? '' : ' once it loads'}; net income is implied from EPS and share count.`}>
        <EstTable est={est} live={price} snapPrice={data.price} marketCap={marketCap} />
      </Block>
      <div className="rp-split rp-split-eq">
        <RevenueChart title="Revenue by fiscal year" rows={est.annual} />
        <RevenueChart title="Revenue by quarter" rows={est.quarterly} />
      </div>
      <div className="rp-split rp-split-eq items-start">
        <Revisions est={est} />
        <Surprises surprises={est.surprises} />
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ table
function EstTable({ est, live, snapPrice, marketCap }: { est: Estimates; live: number | null; snapPrice: number | null; marketCap: number | null }) {
  const groups: { title: string; rows: EstRow[] }[] = [
    { title: 'Fiscal years', rows: est.annual }, { title: 'Upcoming quarters', rows: est.quarterly },
  ].filter((g) => g.rows.length)
  return (
    <div className="rp-scroll">
      <table className="rp-table" style={{ minWidth: 980 }}>
        <thead>
          <tr>
            <th rowSpan={2} className="rp-tall" style={{ minWidth: 112 }}>Period</th>
            <th colSpan={4} className="rp-grp rp-gl">Revenue</th>
            <th colSpan={4} className="rp-grp rp-gl">EPS</th>
            <th rowSpan={2} className="rp-gl" title="EPS estimate multiplied by shares outstanding; not a published analyst figure">Net income<br /><span className="font-normal">implied</span></th>
            <th rowSpan={2} className="rp-gl" title="Live price divided by estimated EPS">Fwd P/E</th>
            <th rowSpan={2} title="Market cap divided by estimated revenue">Fwd P/S</th>
            <th rowSpan={2} title="Forward P/E divided by expected EPS growth">PEG</th>
            <th rowSpan={2} className="rp-gl">Analysts<br /><span className="font-normal">rev / EPS</span></th>
          </tr>
          <tr>
            {['Low', 'Avg', 'High', 'YoY'].map((h, i) => <th key={`r${h}`} className={i === 0 ? 'rp-gl' : ''}>{h}</th>)}
            {['Low', 'Avg', 'High', 'YoY'].map((h, i) => <th key={`e${h}`} className={i === 0 ? 'rp-gl' : ''}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <GroupRows key={g.title} title={g.title} rows={g.rows} live={live} snapPrice={snapPrice} marketCap={marketCap} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function GroupRows({ title, rows, live, snapPrice, marketCap }: { title: string; rows: EstRow[]; live: number | null; snapPrice: number | null; marketCap: number | null }) {
  return (
    <>
      <tr><td colSpan={14} className="rp-grp" style={{ fontFamily: 'inherit', fontSize: 11, height: 26 }}>{title}</td></tr>
      {rows.map((r) => {
        const L = liveEstRow(r, live, snapPrice, marketCap)
        const rv = r.revenue, ep = r.eps
        return (
          <tr key={r.period}>
            <td className="rp-tall"><div className="text-[13px] font-semibold text-ink leading-tight">{r.label}</div><div className="text-[11px] text-ink-3 leading-tight" style={{ fontFamily: 'inherit' }}>{PERIOD_NOTE[r.period]}</div></td>
            <td className="rp-gl rp-tall" title={fullNumber(rv?.low, 0)}>{compactNumber(rv?.low)}</td>
            <td className="rp-tall font-semibold" title={fullNumber(rv?.avg, 0)}>{compactNumber(rv?.avg)}</td>
            <td className="rp-tall" title={fullNumber(rv?.high, 0)}>{compactNumber(rv?.high)}</td>
            <td className={`rp-tall ${dirText(rv?.yoyPct)}`}>{fmtPercent(rv?.yoyPct, 1, true)}</td>
            <td className="rp-gl rp-tall">{fmtEps(ep?.low)}</td>
            <td className="rp-tall font-semibold">{fmtEps(ep?.avg)}</td>
            <td className="rp-tall">{fmtEps(ep?.high)}</td>
            <td className={`rp-tall ${dirText(ep?.yoyPct)}`}>{fmtPercent(ep?.yoyPct, 1, true)}</td>
            <td className="rp-gl rp-tall" title={isNum(L.netIncome) ? `Implied: ${fullNumber(L.netIncome, 0)}` : undefined}>{compactNumber(L.netIncome)}</td>
            <td className="rp-gl rp-tall" title={isNum(ep?.avg) && ep.avg <= 0 ? 'Not meaningful for negative earnings' : undefined}>{fmtMultiple(L.forwardPe)}</td>
            <td className="rp-tall">{fmtMultiple(L.forwardPs)}</td>
            <td className="rp-tall">{isNum(L.peg) ? L.peg.toFixed(2) : DASH}</td>
            <td className="rp-gl rp-tall">{rv?.analysts ?? DASH} / {ep?.analysts ?? DASH}</td>
          </tr>
        )
      })}
    </>
  )
}

// ------------------------------------------------------------------ revenue bars with low-high whiskers
function RevenueChart({ title, rows }: { title: string; rows: EstRow[] }) {
  const pal = useChartPalette()
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const items = rows.filter((r) => isNum(r.revenue?.avg))
  if (!items.length) return <Block title={title}><p className="rp-sub py-2">No revenue estimates for this view.</p></Block>
  const H = 168, padL = 44, padR = 8, padT = 12, padB = 34
  const max = Math.max(...items.map((r) => r.revenue!.high ?? r.revenue!.avg!)) * 1.08
  const y = (v: number) => padT + (1 - v / max) * (H - padT - padB)
  const band = Math.max(1, (w - padL - padR) / items.length)
  const bw = Math.min(54, band * 0.5)
  const ticks = [0, 0.5, 1].map((f) => max * f / 1.08)
  return (
    <Block title={title} note="Bar is the average estimate; the line spans the lowest to the highest estimate.">
      <div ref={ref} className="w-full">
        {w > 0 && (
          <svg width={w} height={H} role="img" aria-label={`${title}: ${items.map((r) => `${r.label} ${compactNumber(r.revenue!.avg)}`).join(', ')}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} stroke={pal.grid} />
                <text x={padL - 6} y={y(t) + 3.5} textAnchor="end" fontSize="10.5" fill={pal.textMuted} fontFamily="var(--font-mono)">{compactNumber(t)}</text>
              </g>
            ))}
            {items.map((r, i) => {
              const cx = padL + band * (i + 0.5)
              const rv = r.revenue!
              return (
                <g key={r.period}>
                  <title>{`${r.label}: low ${fullNumber(rv.low, 0)}, avg ${fullNumber(rv.avg, 0)}, high ${fullNumber(rv.high, 0)}`}</title>
                  <rect x={cx - bw / 2} y={y(rv.avg!)} width={bw} height={Math.max(1, y(0) - y(rv.avg!))} rx={2} fill={pal.accent} opacity={0.5} />
                  {isNum(rv.low) && isNum(rv.high) && (
                    <g stroke={pal.text} strokeWidth={1.25}>
                      <line x1={cx} x2={cx} y1={y(rv.high)} y2={y(rv.low)} />
                      <line x1={cx - 5} x2={cx + 5} y1={y(rv.high)} y2={y(rv.high)} />
                      <line x1={cx - 5} x2={cx + 5} y1={y(rv.low)} y2={y(rv.low)} />
                    </g>
                  )}
                  <text x={cx} y={H - 16} textAnchor="middle" fontSize="11" fill={pal.text}>{r.label}</text>
                  <text x={cx} y={H - 3} textAnchor="middle" fontSize="10.5" fill={pal.textMuted} fontFamily="var(--font-mono)">{compactNumber(rv.avg)}</text>
                </g>
              )
            })}
          </svg>
        )}
      </div>
    </Block>
  )
}

// ------------------------------------------------------------------ EPS revisions + trend
function TrendLine({ rev }: { rev: Revision }) {
  const pal = useChartPalette()
  const pts = revisionTrend(rev.trend)
  const vals = pts.map((p) => p.value).filter(isNum)
  const W = 92, H = 26
  if (vals.length < 2) return <span className="text-ink-3">{DASH}</span>
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1
  const xy = pts.map((p, i) => (p.value == null ? null : { x: 3 + (i / (pts.length - 1)) * (W - 6), y: 3 + (1 - (p.value - lo) / span) * (H - 6) }))
  let d = '', pen = false
  for (const p of xy) { if (!p) { pen = false; continue } d += `${pen ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`; pen = true }
  const last = [...xy].reverse().find(Boolean)
  const title = pts.map((p) => `${p.label}: ${fmtEps(p.value)}`).join('\n')
  return (
    <svg width={W} height={H} role="img" aria-label={`EPS estimate trend. ${title.replace(/\n/g, ', ')}`} className="inline-block align-middle">
      <title>{title}</title>
      <path d={d} fill="none" stroke={pal.text} strokeWidth={1.4} strokeLinejoin="round" strokeLinecap="round" />
      {last && <circle cx={last.x} cy={last.y} r={2.6} fill={pal.accent} />}
    </svg>
  )
}

function Revisions({ est }: { est: Estimates }) {
  const labelFor = useMemo(() => {
    const all = [...est.annual, ...est.quarterly]
    return (rev: Revision): string => {
      const row = all.find((r) => findRevisionFor(r, [rev]) != null)
      return row ? row.label : rev.period
    }
  }, [est])
  if (!est.revisions.length) return <Block title="EPS estimate revisions"><p className="rp-sub py-2">No revision data for this symbol.</p></Block>
  return (
    <Block title="EPS estimate revisions" note="Analysts raising or cutting EPS estimates, and where the average sat 90 days ago.">
      <div className="rp-scroll">
        <table className="rp-table" style={{ minWidth: 440 }}>
          <thead>
            <tr><th>Period</th><th>Up / down 7d</th><th>Up / down 30d</th><th>Net 30d</th><th style={{ textAlign: 'left' }}>Trend, 90d to now</th><th>Change</th></tr>
          </thead>
          <tbody>
            {est.revisions.map((r) => {
              const net = netRevisions(r.up30d, r.down30d)
              const drift = yoyPct(r.trend.current, r.trend.d90)
              return (
                <tr key={r.period}>
                  <td className="text-ink font-semibold" style={{ fontFamily: 'inherit' }}>{labelFor(r)}</td>
                  <td>{r.up7d ?? DASH} / {r.down7d ?? DASH}</td>
                  <td>{r.up30d ?? DASH} / {r.down30d ?? DASH}</td>
                  <td>{net == null ? DASH : net > 0 ? `+${net}` : net}</td>
                  <td style={{ textAlign: 'left' }}><TrendLine rev={r} /></td>
                  <td className={dirText(drift)}>{fmtPercent(drift, 1, true)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Block>
  )
}

// ------------------------------------------------------------------ earnings surprise track record
function Surprises({ surprises }: { surprises: Estimates['surprises'] }) {
  const pal = useChartPalette()
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const items = surprises.slice(-8).map((s) => ({ ...s, pct: isNum(s.surprisePct) ? s.surprisePct : surprisePct(s.epsActual, s.epsEstimate) }))
  if (!items.length) return <Block title="Earnings surprises"><p className="rp-sub py-2">No reported quarters for this symbol yet.</p></Block>
  const beats = items.filter((s) => s.pct != null && s.pct > 0).length
  const scored = items.filter((s) => s.pct != null).length
  const H = 214, padL = 8, padR = 8
  const topH = 88, midY = 14 + topH / 2, dotsTop = 128, dotsBot = 176
  const maxAbs = Math.max(5, ...items.map((s) => Math.abs(s.pct ?? 0)))
  const band = Math.max(1, (w - padL - padR) / items.length)
  const bw = Math.min(30, band * 0.5)
  const eps = items.flatMap((s) => [s.epsActual, s.epsEstimate]).filter(isNum)
  const lo = Math.min(...eps, 0), hi = Math.max(...eps, 0.01), span = hi - lo || 1
  const dy = (v: number) => dotsBot - ((v - lo) / span) * (dotsBot - dotsTop)
  return (
    <Block title="Earnings surprises" note={scored ? `Beat estimates in ${beats} of the last ${scored} quarters. Bars show the surprise; dots compare reported EPS (filled) with the estimate (open).` : undefined}>
      <div ref={ref} className="w-full">
        {w > 0 && (
          <svg width={w} height={H} role="img" aria-label={`Earnings surprise history: ${items.map((s) => `${s.period} ${fmtPercent(s.pct, 1, true)}`).join(', ')}`}>
            <line x1={padL} x2={w - padR} y1={midY} y2={midY} stroke={pal.border} />
            <line x1={padL} x2={w - padR} y1={dotsTop - 8} y2={dotsTop - 8} stroke={pal.grid} />
            {items.map((s, i) => {
              const cx = padL + band * (i + 0.5)
              const pct = s.pct
              const h = pct == null ? 0 : (Math.abs(pct) / maxAbs) * (topH / 2 - 12)
              const beat = (pct ?? 0) >= 0
              const act = s.epsActual, est = s.epsEstimate
              return (
                <g key={`${s.period}${i}`}>
                  <title>{`${s.period}: reported ${fmtEps(act)} vs estimate ${fmtEps(est)} (${fmtPercent(pct, 1, true)})`}</title>
                  {pct != null && <rect x={cx - bw / 2} y={beat ? midY - h : midY} width={bw} height={Math.max(1, h)} rx={2} fill={beat ? pal.up : pal.down} opacity={0.85} />}
                  {pct != null && <text x={cx} y={beat ? midY - h - 4 : midY + h + 11} textAnchor="middle" fontSize="10.5" fill={pal.text} fontFamily="var(--font-mono)">{fmtPercent(pct, 0, true)}</text>}
                  {isNum(act) && isNum(est) && <line x1={cx} x2={cx} y1={dy(est)} y2={dy(act)} stroke={pal.textMuted} strokeWidth={1} />}
                  {isNum(est) && <circle cx={cx} cy={dy(est)} r={4} fill="none" stroke={pal.text} strokeWidth={1.4} />}
                  {isNum(act) && <circle cx={cx} cy={dy(act)} r={3.4} fill={pal.accent} />}
                  <text x={cx} y={H - 20} textAnchor="middle" fontSize="10.5" fill={pal.text} fontFamily="var(--font-mono)">{fmtEps(act)}</text>
                  <text x={cx} y={H - 6} textAnchor="middle" fontSize="10" fill={pal.textMuted}>{shortPeriod(s.period, s.date)}</text>
                </g>
              )
            })}
          </svg>
        )}
      </div>
    </Block>
  )
}

function shortPeriod(period: string, date: number | null): string {
  if (period && period.length <= 8) return period
  if (isNum(date)) return fmtPeriod(new Date(date * 1000).toISOString().slice(0, 10))
  return period
}
