export const MAX_COMPARE = 5
/** Legacy fixed colours; the chart uses `compareColorFor(palette, i)` from chartTheme. */
export const COMPARE_COLORS = ['#6EA8FF', '#E879F9', '#FDE047', '#2DD4BF', '#FB923C']
export const compareColor = (i: number): string => COMPARE_COLORS[i % COMPARE_COLORS.length]

export interface BasePoint { t: number; c: number }
export interface LinePoint { time: number; value: number }

/**
 * Align a compare series to the main series timeline and rebase it so that, at the first timestamp where both
 * exist, it equals the main series close. On a Percentage price scale this makes all lines start from the same
 * point; on a normal scale they overlay the main price. Uses the latest compare point at or before each base time.
 * Base times before the first compare point are omitted.
 */
export function rebaseCompare(points: { t: number; c: number }[], base: BasePoint[]): LinePoint[] {
  const pts = [...points].filter((p) => Number.isFinite(p.c) && p.c !== 0).sort((a, b) => a.t - b.t)
  if (!pts.length || !base.length) return []
  const aligned: (number | null)[] = []
  let j = -1
  for (const b of base) {
    while (j + 1 < pts.length && pts[j + 1].t <= b.t) j++
    aligned.push(j >= 0 ? pts[j].c : null)
  }
  const first = aligned.findIndex((v) => v != null)
  if (first < 0) return []
  const scale = base[first].c / (aligned[first] as number)
  const out: LinePoint[] = []
  for (let i = first; i < base.length; i++) {
    const v = aligned[i]
    if (v != null) out.push({ time: base[i].t, value: v * scale })
  }
  return out
}

/** Total change of a compare series over its full length, in percent (null if not computable). */
export function compareChangePct(points: { c: number; t?: number }[], fromT?: number | null): number | null {
  // `fromT`: measure from the first point at/after that time (the visible window start) so the chip matches the % axis
  const pts = fromT != null ? points.filter((p) => (p.t ?? 0) >= fromT) : points
  if (pts.length < 2) return null
  const a = pts[0].c, b = pts[pts.length - 1].c
  return a ? ((b - a) / a) * 100 : null
}
