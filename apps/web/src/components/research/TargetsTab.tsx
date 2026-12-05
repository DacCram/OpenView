import { useState } from 'react'
import type { ResearchResponse, Targets } from '../../lib/apiV4'
import {
  RATING_LABELS, fmtMoney, fmtPercent, ratingLabelFromMean, ratingSegments, spreadLabels, targetSpectrum, upsidePct, type RatingSegment,
} from '../../lib/researchLogic'
import { AnchoredPop, Block, Unavailable, dirText, useAnchor, useCountUp, useElementWidth } from './parts'

type TickKey = 'price' | 'mean' | 'median' | 'low' | 'high'
const TICK_NAME: Record<TickKey, string> = { price: 'Current price', mean: 'Mean target', median: 'Median target', low: 'Lowest target (bear case)', high: 'Highest target (bull case)' }

/** Consensus segment fills: accent ramp for buy side, quiet ink for hold, amber ramp for sell side. Never green/red. */
const SEG_FILL: Record<RatingSegment['key'], string> = {
  strongBuy: 'rgb(var(--accent) / 1)', buy: 'rgb(var(--accent) / .55)', hold: 'rgb(var(--ink-3) / .45)',
  sell: 'rgb(var(--amber) / .55)', strongSell: 'rgb(var(--amber) / 1)',
}

export function TargetsTab({ data, price, onRetry }: { data: ResearchResponse; price: number | null; onRetry: () => void }) {
  const t = data.targets
  if (!t) return <Unavailable what="Price targets" meta={data} detail={data.errors.targets} onRetry={onRetry} />
  const cur = data.currency ?? 'USD'
  const sym = cur === 'USD' ? '$' : cur === 'GBP' || cur === 'GBp' ? '£' : cur === 'EUR' ? '€' : ''
  return (
    <div className="rp-split rp-split-2 items-start">
      <Block title="Analyst price targets" note={t.analysts != null ? `Range of ${t.analysts} analyst${t.analysts === 1 ? '' : 's'} over the next 12 months` : 'Range of analyst targets'}>
        <TargetSpectrum t={t} price={price ?? t.price} sym={sym} />
      </Block>
      <Block title="Consensus rating" note={t.rating.mean != null ? `Mean ${t.rating.mean.toFixed(1)} on a 1 (strong buy) to 5 (strong sell) scale` : undefined}>
        <Consensus rating={t.rating} />
      </Block>
    </div>
  )
}

function TargetSpectrum({ t, price, sym }: { t: Targets; price: number | null; sym: string }) {
  const sp = targetSpectrum({ low: t.low, high: t.high, mean: t.mean, median: t.median, price })
  const [trackRef, w] = useElementWidth<HTMLDivElement>()
  const [active, setActive] = useState<TickKey | null>(null)
  const anchor = useAnchor()
  const upside = upsidePct(price, t.mean)
  const medUp = upsidePct(price, t.median)
  const shown = useCountUp(upside)
  const money = (n: number | null | undefined) => fmtMoney(n, 2, sym)

  const val = (k: TickKey): number | null => (k === 'price' ? price : k === 'mean' ? t.mean : k === 'median' ? t.median : k === 'low' ? t.low : t.high)
  const hoverProps = (k: TickKey) => ({
    onMouseEnter: (e: React.MouseEvent) => { setActive(k); anchor.on(e) }, onMouseLeave: () => { setActive(null); anchor.off() },
    onFocus: (e: React.FocusEvent) => { setActive(k); anchor.on(e) }, onBlur: () => { setActive(null); anchor.off() },
  })

  if (!sp) {
    return (
      <div>
        <p className="py-2 text-[13px] text-ink-2" role="status">The target range is not available for this symbol. {t.mean != null ? `The mean target is ${money(t.mean)}${upside != null ? ` (${fmtPercent(upside, 1, true)} from the current price)` : ''}.` : ''}</p>
      </div>
    )
  }

  const pxOf = (p: number | null): number | null => (p == null ? null : p * w)
  const labelKeys = (['median', 'mean'] as const).filter((k) => sp.pos[k] != null)
  const centers = spreadLabels(labelKeys.map((k) => pxOf(sp.pos[k]) ?? 0), 78, 34, Math.max(34, w - 34))
  const pricePx = pxOf(sp.pos.price)
  const meanPx = pxOf(sp.pos.mean)
  const gapFrom = pricePx != null && meanPx != null ? Math.min(pricePx, meanPx) : null
  const gapTo = pricePx != null && meanPx != null ? Math.max(pricePx, meanPx) : null
  const aria = `Price ${money(price)}, low ${money(t.low)}, median ${money(t.median)}, mean ${money(t.mean)}, high ${money(t.high)}`

  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-1 mb-5">
        <div>
          <div className={`text-[28px] leading-none font-semibold tracking-tight num ${dirText(upside)}`} aria-label={upside != null ? `${fmtPercent(upside, 1, true)} to the mean target` : undefined}>
            {shown == null ? '—' : fmtPercent(shown, 1, true)}
          </div>
          <div className="rp-sub mt-1.5">{upside == null ? 'No upside figure without a live price' : upside >= 0 ? 'upside to the mean target' : 'downside to the mean target'}</div>
        </div>
        <dl className="flex gap-x-6 text-[12px] pb-0.5">
          <div><dt className="text-ink-3">Median</dt><dd className={`num ${dirText(medUp)}`}>{fmtPercent(medUp, 1, true)}</dd></div>
          <div><dt className="text-ink-3">Mean target</dt><dd className="num text-ink">{money(t.mean)}</dd></div>
          {t.analysts != null && <div><dt className="text-ink-3">Analysts</dt><dd className="num text-ink">{t.analysts}</dd></div>}
        </dl>
      </div>

      <div className="flex items-end gap-3 sm:gap-4" role="group" aria-label={aria}>
        <EndCap k="low" caption="Bear case" value={money(t.low)} hover={hoverProps('low')} align="left" />
        <div className="relative flex-1 min-w-0 pt-9 pb-1">
          <div ref={trackRef} className="rp-track">
            {gapFrom != null && gapTo != null && gapTo - gapFrom > 0.5 && (
              <span className="rp-gap" style={{ left: gapFrom, width: gapTo - gapFrom, background: (upside ?? 0) >= 0 ? 'rgb(var(--gain) / .75)' : 'rgb(var(--loss) / .75)' }} />
            )}
            {(['median', 'mean'] as const).map((k) => sp.pos[k] != null && (
              <button key={k} type="button" aria-label={`${TICK_NAME[k]} ${money(val(k))}`} className={`rp-tick ${k === 'mean' ? 'rp-tick-mean' : ''}`} style={{ left: pxOf(sp.pos[k]) ?? 0 }} {...hoverProps(k)} />
            ))}
            {pricePx != null && (
              <div className="rp-pin" style={{ left: pricePx }}>
                <button type="button" aria-label={`Current price ${money(price)}${sp.edge ? `, ${sp.edge} the target range` : ''}`} className="rp-pin-head" {...hoverProps('price')}>
                  {money(price)}
                </button>
              </div>
            )}
          </div>
          <div className="relative h-9 mt-3" aria-hidden>
            {labelKeys.map((k, i) => (
              <div key={k} className="absolute top-0 text-center whitespace-nowrap" style={{ left: centers[i], transform: 'translateX(-50%)' }}>
                <div className="text-[11px] text-ink-3 leading-tight">{k === 'mean' ? 'Mean' : 'Median'}</div>
                <div className="text-[12px] num text-ink leading-tight">{money(val(k))}</div>
              </div>
            ))}
          </div>
        </div>
        <EndCap k="high" caption="Bull case" value={money(t.high)} hover={hoverProps('high')} align="right" />
      </div>

      {sp.edge && price != null && (
        <p className="rp-sub mt-1" role="status">
          {sp.edge === 'below' ? `Trading ${money(t.low! - price)} below the lowest target, so the pin sits at the left edge.` : `Trading ${money(price - t.high!)} above the highest target, so the pin sits at the right edge.`}
        </p>
      )}

      {active && (
        <AnchoredPop anchor={anchor.rect} width={210} prefer="above">
          <div className="text-[11px] text-ink-3">{TICK_NAME[active]}</div>
          <div className="num text-[15px] font-semibold text-ink mt-0.5">{money(val(active))}</div>
          {active !== 'price' && <div className={`num text-[12px] mt-0.5 ${dirText(upsidePct(price, val(active)))}`}>{fmtPercent(upsidePct(price, val(active)), 1, true)} <span className="text-ink-3 font-sans">from the current price</span></div>}
          {active === 'price' && sp.edge && <div className="text-[12px] text-ink-2 mt-0.5">Outside the target range ({sp.edge === 'below' ? 'below low' : 'above high'}).</div>}
        </AnchoredPop>
      )}
    </div>
  )
}

function EndCap({ k, caption, value, hover, align }: { k: TickKey; caption: string; value: string; hover: object; align: 'left' | 'right' }) {
  return (
    <button type="button" aria-label={`${TICK_NAME[k]} ${value}`} {...hover}
      className={`shrink-0 pb-1 bg-transparent border-0 p-0 cursor-default rounded focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent ${align === 'left' ? 'text-left' : 'text-right'}`}
      style={{ minWidth: 56 }}>
      <div className="text-[11px] text-ink-3 leading-tight">{caption}</div>
      <div className="num text-[13px] text-ink leading-tight mt-0.5">{value}</div>
    </button>
  )
}

function Consensus({ rating }: { rating: Targets['rating'] }) {
  const { total, segments } = ratingSegments(rating)
  const label = rating.label ?? ratingLabelFromMean(rating.mean)
  if (!total) return <p className="py-2 text-[13px] text-ink-2">No analyst ratings are published for this symbol.</p>
  const aria = segments.map((s) => `${s.count} ${RATING_LABELS[s.key].toLowerCase()}`).join(', ')
  return (
    <div>
      <div className="flex items-baseline gap-3 mb-3">
        <span className="text-[20px] leading-none font-semibold text-ink">{label ?? '—'}</span>
        <span className="rp-sub num">{total} ratings</span>
      </div>
      <div className="flex h-2.5 gap-px rounded-full overflow-hidden" role="img" aria-label={aria}>
        {segments.filter((s) => s.count > 0).map((s) => <div key={s.key} title={`${s.label}: ${s.count}`} style={{ flex: s.frac, background: SEG_FILL[s.key] }} />)}
      </div>
      <div className="grid grid-cols-5 gap-1 mt-2.5">
        {segments.map((s) => (
          <div key={s.key} className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] text-ink-3 min-w-0"><span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ background: SEG_FILL[s.key] }} /><span className="truncate">{s.label}</span></div>
            <div className="num text-[13px] text-ink mt-0.5 pl-3.5">{s.count}{s.count > 0 && <span className="text-ink-3 text-[11px]"> {Math.round(s.frac * 100)}%</span>}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

