import { useEffect, useMemo } from 'react'
import { P, type Chip, type ComputeResponse, type PolyPin } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { Segmented, Skeleton } from '../ui'
import { CHIPS, availableChips, fmtPp, fmtUsd, fmtVolume, monthLabel, monthsFor, resolveSelection, toPp } from './computeLogic'
import { ForwardCurve } from './ForwardCurve'
import { Histogram } from './Histogram'
import { CardBody, CardFoot } from './parts'

const isChip = (v: unknown): v is Chip => typeof v === 'string' && (CHIPS as string[]).includes(v)

/** The signature card: what the market says a GPU-hour will cost, as a distribution and as a term structure. */
export function ComputeCard({ pin, onConfig }: { pin: PolyPin; onConfig: (cfg: Record<string, unknown>) => void }) {
  const cfgChip: Chip = isChip(pin.config.chip) ? pin.config.chip : 'B300'
  const cfgMonth = typeof pin.config.month === 'string' ? pin.config.month : '2026-12'
  const api = useApi<ComputeResponse>(P.compute(cfgChip, cfgMonth), 180000)
  const d = api.data
  const available = d?.available
  const sel = resolveSelection(available, cfgChip, cfgMonth)
  const chips = availableChips(available)
  const months = monthsFor(available, sel.chip)
  const shown = d && d.chip === cfgChip && d.month === cfgMonth ? d : null

  // the configured chip/month may no longer exist: snap to the nearest and persist
  useEffect(() => { if (available && (sel.chip !== cfgChip || sel.month !== cfgMonth)) onConfig({ chip: sel.chip, month: sel.month }) }, [available, sel.chip, sel.month, cfgChip, cfgMonth]) // eslint-disable-line react-hooks/exhaustive-deps

  const move = useMemo(() => {
    const rows = (shown?.ladder ?? []).filter((r) => r.change24h != null)
    if (!rows.length) return null
    const top = rows.reduce((b, r) => (Math.abs(toPp(r.change24h) ?? 0) > Math.abs(toPp(b.change24h) ?? 0) ? r : b), rows[0])
    return Math.abs(toPp(top.change24h) ?? 0) >= 0.05 ? top : null
  }, [shown])

  const pickChip = (c: Chip) => { const r = resolveSelection(available, c, cfgMonth); onConfig({ chip: r.chip, month: r.month }) }
  const pickMonth = (m: string) => onConfig({ chip: sel.chip, month: m })

  return (
    <section aria-label="GPU compute prices" className="panel pad-cell !p-0 overflow-hidden">
      <div className="px-[var(--pad-x)] pt-[var(--pad-y)] flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div>
          <h3 className="text-t15 font-semibold">GPU compute</h3>
          <p className="text-t12 text-ink-3">What traders expect a GPU-hour to rent for</p>
        </div>
        {chips.length > 0 && <Segmented items={chips} value={chips.includes(cfgChip) ? cfgChip : sel.chip} onChange={pickChip} />}
      </div>

      <div className="px-[var(--pad-x)] pb-[var(--pad-y)]">
        <CardBody loading={api.loading} error={api.error} hasData={!!d} onRetry={api.reload}
          skeleton={<div className="pt-5"><Skeleton className="w-48 h-9" /><Skeleton className="w-full h-32 mt-5" /><Skeleton className="w-full h-32 mt-5" /></div>}>
          <div className="mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div>
              <div className="text-t12 text-ink-3">Implied price</div>
              <div className="flex items-baseline gap-2">
                <span className="num font-semibold tracking-[-0.02em] leading-none" style={{ fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', fontSize: 'var(--fig-lg)' }}>{fmtUsd(shown?.impliedPrice)}</span>
                <span className="text-t13 text-ink-2">per GPU-hour</span>
              </div>
              <div className="mt-1 text-t12 text-ink-3 num">Median {fmtUsd(shown?.impliedMedian)}</div>
            </div>
            <label className="flex items-center gap-2 text-t12 text-ink-3">
              <span>Month</span>
              <select value={sel.month} onChange={(e) => pickMonth(e.target.value)} aria-label="Contract month"
                className="input !rounded-full !pl-3 !pr-2 text-t13 text-ink bg-transparent cursor-pointer">
                {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                {!months.includes(sel.month) && <option value={sel.month}>{monthLabel(sel.month)}</option>}
              </select>
            </label>
          </div>

          <div className="mt-5" aria-busy={!shown}>
            <div className="text-t12 text-ink-3 mb-1">Chance the average lands between strikes</div>
            {shown ? <Histogram distribution={shown.distribution} implied={shown.impliedPrice} /> : <Skeleton className="w-full h-[170px]" />}
          </div>

          <div className="mt-5 pt-4 border-t border-line">
            <div className="text-t12 text-ink-3 mb-1">Forward curve, {sel.chip} by month</div>
            {shown ? <ForwardCurve curve={shown.curve} month={sel.month} onPick={pickMonth} /> : <Skeleton className="w-full h-[170px]" />}
          </div>

          {shown && (
            <dl className="mt-4 pt-3 border-t border-line grid grid-cols-2 gap-x-6 gap-y-2 text-t12">
              <div><dt className="text-ink-3">Volume</dt><dd className="num text-t13 text-ink">{fmtVolume(shown.volume)}</dd></div>
              <div><dt className="text-ink-3">24h volume</dt><dd className="num text-t13 text-ink">{fmtVolume(shown.volume24h)}</dd></div>
              {move && <div className="col-span-2"><dt className="text-ink-3">Biggest 24h move</dt><dd className="num text-t13 text-ink">Above ${move.strike}: {Math.round(move.probAbove * 100)}% now, {fmtPp(move.change24h)}</dd></div>}
            </dl>
          )}
          <CardFoot meta={d ? { asOf: d.asOf, source: d.source, stale: d.stale || !!api.error, error: api.error ?? d.error } : null} url={shown?.url ?? d?.url} onRetry={api.reload} />
        </CardBody>
      </div>
    </section>
  )
}
