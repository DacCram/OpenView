import { useMemo } from 'react'
import { predictionsPath, type PredictionsResponse } from '../../lib/apiV2'
import { useApi } from '../../lib/hooks'
import { StaleChip, Skel } from '../macro/Panel'
import { PredictionCard } from './PredictionCard'
import { baseTicker, byVolumeDesc, splitMatched } from './oddsUtil'

const Heading = ({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) => (
  <div className="flex items-center justify-between px-0.5 mb-1.5 mt-1"><h3 className="mv-label">{children}</h3>{right}</div>
)

function Inner({ symbol }: { symbol?: string }) {
  const r = useApi<PredictionsResponse>(predictionsPath('all', symbol, 24), 180000)
  const items = useMemo(() => r.data?.items ?? [], [r.data])
  const { matched, rest } = useMemo(() => splitMatched(items, symbol), [items, symbol])
  const macro = useMemo(() => [...rest].sort(byVolumeDesc).slice(0, 8), [rest])

  if (r.loading && !r.data) {
    return <div className="p-2.5 flex flex-col gap-2">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-[104px]" />)}</div>
  }
  if (!r.data) {
    return (
      <div className="p-3 flex flex-col items-start gap-2 text-[12.5px] text-white/60">
        <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full" style={{ background: '#FF4D5E' }} />Odds unavailable</div>
        <button className="mv-btn" onClick={r.reload}>Retry</button>
      </div>
    )
  }
  return (
    <div className="p-2.5 flex flex-col gap-2 min-w-0">
      {matched.length > 0 && (
        <>
          <Heading right={<StaleChip show={r.data.stale} />}>Related to {symbol ? baseTicker(symbol) : ''}</Heading>
          {matched.slice(0, 6).map((m) => <PredictionCard key={m.id} m={m} variant="row" />)}
        </>
      )}
      {macro.length > 0 && (
        <>
          <Heading right={matched.length === 0 ? <StaleChip show={r.data.stale} /> : undefined}>Top macro odds</Heading>
          {macro.map((m) => <PredictionCard key={m.id} m={m} variant="row" />)}
        </>
      )}
      {matched.length === 0 && macro.length === 0 && <div className="p-3 text-[12.5px] text-white/50">No prediction markets right now.</div>}
      {r.error && <div className="text-[11px] text-white/40 px-1">Refresh failed - showing last data.</div>}
    </div>
  )
}

/** Compact odds list for the chart right rail. `symbol` => contracts matched to that ticker first, then top macro odds. */
export function PredictionsPanel({ symbol }: { symbol?: string }) {
  return <Inner key={symbol ?? ''} symbol={symbol} />
}
