import type { SpreadStatus } from '../../lib/apiV2'
import { classifySpread, spreadColor } from './curveUtil'

export function SpreadPill({ status, bps }: { status?: SpreadStatus | null; bps?: number | null }) {
  const s = status ?? classifySpread(bps)
  if (!s) return null
  const c = spreadColor(s)
  return <span className="mv-chip" style={{ color: c, background: `${c}1f`, borderColor: `${c}55` }}>{s}</span>
}
