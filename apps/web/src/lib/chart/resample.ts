import type { CandleV4 as Candle } from '../apiV4'
import { intervalDef, type ChartInterval } from './intervals'

/** Aggregate OHLCV bars into epoch-aligned buckets of `bucketSecs`. Input need not be sorted; output is ascending. */
export function resampleCandles(bars: Candle[], bucketSecs: number): Candle[] {
  if (!(bucketSecs > 0)) return [...bars]
  const sorted = [...bars].sort((a, b) => a.t - b.t)
  const out: Candle[] = []
  let cur: Candle | null = null
  for (const b of sorted) {
    const t = b.t - (((b.t % bucketSecs) + bucketSecs) % bucketSecs)
    if (!cur || cur.t !== t) {
      if (cur) out.push(cur)
      cur = { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, ...(b.ext ? { ext: true as const } : {}) }
    } else {
      cur.h = Math.max(cur.h, b.h)
      cur.l = Math.min(cur.l, b.l)
      cur.c = b.c
      cur.v += b.v
      if (cur.ext && !b.ext) delete cur.ext // a bucket is extended-hours only when every source bar is
    }
  }
  if (cur) out.push(cur)
  return out
}

/** Close-only variant (compare series): last close of each bucket wins. */
export function resampleCloses(points: { t: number; c: number }[], bucketSecs: number): { t: number; c: number }[] {
  if (!(bucketSecs > 0)) return [...points]
  const out: { t: number; c: number }[] = []
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    const t = p.t - (((p.t % bucketSecs) + bucketSecs) % bucketSecs)
    const last = out[out.length - 1]
    if (last && last.t === t) last.c = p.c
    else out.push({ t, c: p.c })
  }
  return out
}

/** Apply the client-side resample required by a UI interval (3m<-1m, 30m<-15m, 2h<-1h); identity otherwise. */
export function resampleForInterval(bars: Candle[], id: ChartInterval): Candle[] {
  const d = intervalDef(id)
  return d.resample ? resampleCandles(bars, d.secs) : bars
}
export function resampleClosesForInterval(points: { t: number; c: number }[], id: ChartInterval): { t: number; c: number }[] {
  const d = intervalDef(id)
  return d.resample ? resampleCloses(points, d.secs) : points
}
