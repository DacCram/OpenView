import { useState } from 'react'
import type { BondsResponse, SpreadStatus } from '../../lib/apiV2'
import { Empty, Section, SectionError, Skel } from '../macro/Panel'
import { CURVE_COLORS, YieldCurveChart } from './YieldCurveChart'
import { bpsClass, bpsDiff, classifySpread, curveShiftSummary, curveShiftVerdict, fmtBps, fmtYield, hasCurve, REF_LABEL, type CurveRef } from './curveUtil'

interface Bonds { data: BondsResponse | null; error: string | null; loading: boolean; reload: () => void }

const STATUS_NOTE: Record<SpreadStatus, string> = {
  Inverted: 'Inverted: short rates are above long rates.', Flat: 'Flat: little term premium.', Normal: 'Normal: long rates above short rates.',
}

function SpreadRow({ label, sub, v }: { label: string; sub: string; v: { bps: number | null; status: SpreadStatus | null } | undefined }) {
  const status = v?.status ?? classifySpread(v?.bps)
  return (
    <div className="border-t border-line py-3 first:border-t-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-t13 font-semibold">{label}</span>
        <span className={`text-t12 ${status === 'Inverted' ? 'text-amber' : 'text-ink-2'}`}>{status ?? '—'}</span>
      </div>
      <div className="num mt-1 text-t28 font-semibold tracking-[-.03em]">{v?.bps == null ? '—' : fmtBps(v.bps)}<span className="ml-1.5 text-t13 font-normal tracking-normal text-ink-3">bps</span></div>
      <div className="text-t11 text-ink-3">{sub}{status ? `. ${STATUS_NOTE[status]}` : ''}</div>
    </div>
  )
}

/** US Treasury curve (now vs 1M / 1Y ago) with 2s10s and 3m10s status alongside. */
export function CurvePanel({ b }: { b: Bonds }) {
  const [show, setShow] = useState<Record<CurveRef, boolean>>({ m1Ago: true, y1Ago: false })
  const curve = b.data?.curve ?? []
  const ok = hasCurve(curve)
  const refs = (['m1Ago', 'y1Ago'] as CurveRef[]).filter((r) => show[r])
  const color: Record<CurveRef, string> = { m1Ago: CURVE_COLORS.m1Ago, y1Ago: CURVE_COLORS.y1Ago }
  return (
    <div className="grid min-w-0 gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Section id="curve" title="US Treasury yield curve"
        right={<div className="flex flex-wrap items-center gap-4 text-t12">
          <span className="inline-flex items-center gap-1.5 text-ink-2"><i className="inline-block h-0.5 w-3.5" style={{ background: CURVE_COLORS.current }} />Now</span>
          {(['m1Ago', 'y1Ago'] as CurveRef[]).map((r) => (
            <button key={r} type="button" aria-pressed={show[r]} onClick={() => setShow((s) => ({ ...s, [r]: !s[r] }))} className={`inline-flex items-center gap-1.5 transition-colors ${show[r] ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
              <i className="inline-block w-3.5 border-t border-dashed" style={{ borderColor: show[r] ? color[r] : 'currentColor' }} />{REF_LABEL[r]}
            </button>
          ))}
        </div>}>
        {b.loading && !b.data ? <Skel className="mt-3 h-[300px]" /> : !b.data ? <SectionError msg="The yield curve could not load." onRetry={b.reload} />
          : !ok ? <Empty>No curve data right now.</Empty> : (
            <div className="pt-3">
              <YieldCurveChart curve={curve} showM1={show.m1Ago} showY1={show.y1Ago} height={290} />
              <div className="mt-2 flex min-h-[20px] flex-col gap-1">
                {refs.length === 0 && <div className="text-t12 text-ink-3">Turn on a comparison to see how the curve has shifted.</div>}
                {refs.map((r) => (
                  <div key={r} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-t12">
                    <span className="w-[52px] text-ink-3">{REF_LABEL[r]}</span>
                    {['2Y', '10Y', '30Y'].map((t) => {
                      const s = curveShiftSummary(curve, t, r)
                      const p = curve.find((c) => c.tenor === t)
                      return s ? <span key={t} className={`num ${bpsClass(bpsDiff(p?.current, p?.[r]))}`}>{s}</span> : null
                    })}
                    {curveShiftVerdict(curve, r) && <span className="text-ink-3">{curveShiftVerdict(curve, r)}</span>}
                  </div>
                ))}
              </div>
              <div className="pt-1 text-t11 text-ink-3">{b.data.asOf ? `Treasury curve as of ${b.data.asOf}.` : ''}{b.data.stale ? ' Showing the last good data.' : ''}</div>
            </div>
          )}
      </Section>
      <Section title="Curve spreads">
        {b.loading && !b.data ? <Skel className="mt-3 h-[220px]" /> : !b.data ? <SectionError msg="Spreads could not load." onRetry={b.reload} /> : (
          <div className="pt-3">
            <SpreadRow label="2s10s" sub="10-year minus 2-year yield" v={b.data.spreads?.s2s10} />
            <SpreadRow label="3m10s" sub="10-year minus 3-month yield" v={b.data.spreads?.s3m10} />
            <div className="grid grid-cols-3 gap-3 border-t border-line pt-3">
              {['2Y', '10Y', '30Y'].map((t) => {
                const p = curve.find((c) => c.tenor === t)
                return (
                  <div key={t}>
                    <div className="text-t11 text-ink-3">{t}</div>
                    <div className="num text-t15 font-semibold">{fmtYield(p?.current)}</div>
                    <div className={`num text-t11 ${bpsClass(p?.changeBps)}`}>{p?.changeBps == null ? '—' : `${fmtBps(p.changeBps)} bps today`}</div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </Section>
    </div>
  )
}
