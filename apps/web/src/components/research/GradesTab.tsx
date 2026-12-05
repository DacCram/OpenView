import type { Factor, FactorKey, Grades, ResearchResponse, Signal } from '../../lib/apiV4'
import { gradeFromScore, gradeTone } from '../../lib/grades'
import { DASH, SNAPSHOT_GROUPS, fmtMetricValue, fmtSnap, isNum, ordinal } from '../../lib/researchLogic'
import { AnchoredPop, Block, Unavailable, dirText, useAnchor } from './parts'

const FACTOR_LABEL: Record<FactorKey | 'overall', string> = {
  overall: 'Overall', valuation: 'Valuation', growth: 'Growth', profitability: 'Profitability', momentum: 'Momentum', revisions: 'Revisions',
}
const FACTOR_BLURB: Record<FactorKey, string> = {
  valuation: 'How cheap the stock is against peers', growth: 'Sales and earnings growth', profitability: 'Margins and returns',
  momentum: 'Price trend over 3 to 12 months', revisions: 'Direction of analyst estimates',
}

export function GradesTab({ data, onRetry }: { data: ResearchResponse; onRetry: () => void }) {
  return (
    <div className="rp-stack">
      <Block title="Factor grades" note={gradeNote(data.grades, data.sector)}>
        {data.grades ? <GradeTiles g={data.grades} /> : <Unavailable what="Grades" meta={data} detail={data.errors.grades} onRetry={onRetry} />}
      </Block>
      <Block title="Signals" note="Rule-based reads on price and volume. Hover for the detail.">
        <Signals signals={data.signals} />
      </Block>
      <Block title="Snapshot">
        {data.snapshot ? <SnapshotGrid snap={data.snapshot} /> : <Unavailable what="The snapshot" meta={data} detail={data.errors.snapshot} onRetry={onRetry} />}
      </Block>
    </div>
  )
}

function gradeNote(g: Grades | null, sector: string | null): string {
  if (!g) return 'Percentile ranks against peers'
  const s = g.sector ?? sector
  return s ? `Ranked against ${g.peers} peers in ${s}. Hover a grade for the numbers behind it.` : `Ranked against ${g.peers} stocks across all sectors. Hover a grade for the numbers behind it.`
}

function GradeTiles({ g }: { g: Grades }) {
  const overallScore = (() => {
    const xs = g.factors.map((f) => f.score).filter(isNum)
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
  })()
  return (
    <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(128px, 1fr))' }}>
      <GradeTile name="Overall" blurb="Average of the five factor scores" grade={g.overall ?? gradeFromScore(overallScore)} score={overallScore} metrics={null} big />
      {g.factors.map((f) => <FactorTile key={f.key} f={f} />)}
    </div>
  )
}

function FactorTile({ f }: { f: Factor }) {
  return <GradeTile name={FACTOR_LABEL[f.key] ?? f.key} blurb={FACTOR_BLURB[f.key]} grade={f.grade ?? gradeFromScore(f.score)} score={f.score} metrics={f.metrics} />
}

function GradeTile({ name, blurb, grade, score, metrics, big = false }: { name: string; blurb: string; grade: Factor['grade']; score: number | null; metrics: Factor['metrics'] | null; big?: boolean }) {
  const a = useAnchor()
  const tone = gradeTone(grade)
  const open = a.rect != null
  return (
    <>
      <button type="button" className={`rp-grade ${tone.className}`} style={tone.style} aria-expanded={open} aria-label={`${name} grade ${grade ?? 'not available'}${score != null ? `, score ${Math.round(score)} of 100` : ''}`}
        onMouseEnter={a.on} onMouseLeave={a.off} onFocus={a.on} onBlur={a.off} onClick={a.toggle} onKeyDown={(e) => { if (e.key === 'Escape') a.off() }}>
        <div className="text-[12px] text-ink-2">{name}</div>
        <div className={`${big ? 'text-[34px]' : 'text-[28px]'} leading-none font-semibold tracking-tight mt-2 ${tone.className}`}>{grade ?? DASH}</div>
        <div className="mt-2 h-[3px] rounded-full overflow-hidden" style={{ background: 'rgb(var(--ink) / .10)' }}>
          {isNum(score) && <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, score))}%`, background: 'rgb(var(--accent))' }} />}
        </div>
        <div className="num text-[11px] text-ink-3 mt-1">{isNum(score) ? `Score ${Math.round(score)}` : 'No score'}</div>
      </button>
      {open && (
        <AnchoredPop anchor={a.rect} width={metrics ? 372 : 240} prefer="below">
          <div className="text-[13px] font-semibold text-ink">{name} {grade && <span className="text-ink-2 font-normal">grade {grade}</span>}</div>
          <div className="text-[11px] text-ink-3 mt-0.5 mb-2">{blurb}</div>
          {metrics && metrics.length > 0 ? (
            <table className="w-full text-[11.5px]" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr className="text-ink-3 text-left"><th className="font-medium pb-1">Metric</th><th className="font-medium pb-1 text-right">Value</th><th className="font-medium pb-1 text-right">Sector median</th><th className="font-medium pb-1 text-right">Percentile</th></tr>
              </thead>
              <tbody>
                {metrics.map((m) => (
                  <tr key={m.key} style={{ borderTop: '1px solid var(--line)' }}>
                    <td className="py-1 pr-2 text-ink-2">{m.label}<div className="text-[10.5px] text-ink-3">Better when {m.better}</div></td>
                    <td className="py-1 text-right num text-ink">{fmtMetricValue(m.key, m.value)}</td>
                    <td className="py-1 text-right num text-ink-2">{fmtMetricValue(m.key, m.sectorMedian)}</td>
                    <td className="py-1 text-right num text-ink">{ordinal(m.percentile)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : metrics ? <p className="text-[12px] text-ink-2">No metric detail is available for this factor.</p> : (
            <p className="text-[12px] text-ink-2">Percentile scores are 0 to 100, higher is better. Grades run from A+ (top 8%) to F (bottom 10%).</p>
          )}
        </AnchoredPop>
      )}
    </>
  )
}

function Signals({ signals }: { signals: Signal[] }) {
  if (!signals.length) return <p className="text-[13px] text-ink-2 py-1">No technical signals are firing right now.</p>
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2 m-0 p-0 list-none">
      {signals.map((s) => (
        <li key={s.id}>
          <span className="rp-sig" title={s.detail} tabIndex={0} aria-label={`${s.label}: ${s.tone === 'bull' ? 'bullish' : s.tone === 'bear' ? 'bearish' : 'neutral'}. ${s.detail}`}>
            <i className={s.tone} aria-hidden />{s.label}
          </span>
        </li>
      ))}
    </ul>
  )
}

function SnapshotGrid({ snap }: { snap: NonNullable<ResearchResponse['snapshot']> }) {
  return (
    <div className="grid gap-x-8 gap-y-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 250px), 1fr))' }}>
      {SNAPSHOT_GROUPS.map((grp) => (
        <div key={grp.title} className="min-w-0">
          <div className="text-[12px] font-semibold text-ink-2 mb-1.5">{grp.title}</div>
          <dl className="rp-kv" style={{ gridTemplateColumns: '1fr' }}>
            {grp.fields.map((f) => {
              const v = snap[f.key]
              return (
                <div key={f.key} title={isNum(v) ? String(v) : undefined}>
                  <dt>{f.label}</dt>
                  <dd className={f.kind === 'perf' ? dirText(v) : undefined}>{fmtSnap(f.kind, v)}</dd>
                </div>
              )
            })}
          </dl>
        </div>
      ))}
    </div>
  )
}
