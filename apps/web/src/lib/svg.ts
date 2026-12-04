// Tiny pure helpers for hand-drawn SVG charts (yield curves, probability sparklines).
export interface Pt { x: number; y: number }

const r = (n: number) => (Math.round(n * 100) / 100).toString()

/** Linear scale factory. Degenerate domains map to the range midpoint. */
export function scaleLinear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0
  if (!isFinite(span) || span === 0) return () => (r0 + r1) / 2
  return (v) => r0 + ((v - d0) / span) * (r1 - r0)
}

/** SVG path for a polyline; null points break the line into separate sub-paths. */
export function linePath(pts: (Pt | null)[]): string {
  let d = ''
  let pen = false
  for (const p of pts) {
    if (!p || !isFinite(p.x) || !isFinite(p.y)) { pen = false; continue }
    d += `${pen ? 'L' : 'M'}${r(p.x)} ${r(p.y)}`
    pen = true
  }
  return d
}

/** Closed area path under a continuous run of points down to `baseY`. Returns '' for < 2 valid points. */
export function areaPath(pts: (Pt | null)[], baseY: number): string {
  const v = pts.filter((p): p is Pt => !!p && isFinite(p.x) && isFinite(p.y))
  if (v.length < 2) return ''
  return `${linePath(v)}L${r(v[v.length - 1].x)} ${r(baseY)}L${r(v[0].x)} ${r(baseY)}Z`
}

/** Round-number ticks covering [min,max] (about `count` of them). */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!isFinite(min) || !isFinite(max)) return []
  if (min === max) return [min]
  const raw = (max - min) / Math.max(1, count)
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / mag
  const step = (n >= 5 ? 5 : n >= 2 ? 2 : 1) * mag
  const out: number[] = []
  for (let k = Math.ceil(min / step - 1e-9); k * step <= max + step * 1e-9; k++) out.push(Number((k * step).toFixed(10)))
  return out
}

/** Map a numeric series to evenly-spaced points inside a box. */
export function seriesPoints(values: (number | null)[], x0: number, x1: number, scaleY: (v: number) => number): (Pt | null)[] {
  const n = values.length
  return values.map((v, i) => (v == null || !isFinite(v) ? null : { x: n === 1 ? (x0 + x1) / 2 : x0 + (i / (n - 1)) * (x1 - x0), y: scaleY(v) }))
}

/** CSS-variable colour for SVG/inline styles; vars are rgb triplets (see lib/theme.tsx). `cv('gain', .3)` => rgb(var(--gain) / .3). */
export function cv(name: 'canvas' | 'panel' | 'pop' | 'ink' | 'ink-2' | 'ink-3' | 'accent' | 'amber' | 'blue' | 'gain' | 'loss', alpha?: number): string {
  return alpha == null ? `rgb(var(--${name}))` : `rgb(var(--${name}) / ${alpha})`
}
