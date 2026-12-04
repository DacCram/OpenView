import type { SpreadStatus } from '../../lib/apiV2'
import { classifySpread, spreadColor } from './curveUtil'

/** Plain-text spread status ("Normal" / "Flat" / "Inverted"): no pill, no colour blob. Name kept for existing imports. */
export function SpreadPill({ status, bps }: { status?: SpreadStatus | null; bps?: number | null }) {
  const s = status ?? classifySpread(bps)
  if (!s) return null
  return <span className="text-[12px] font-medium" style={{ color: spreadColor(s) }}>{s}</span>
}
