import { useEffect, useState } from 'react'
import { api } from '../../lib/api'

/** Lazily cached intraday sparks (5m closes of the latest session), fetched 3 at a time and refreshed every 5 minutes. */
const cache = new Map<string, { at: number; pts: number[] }>()
const TTL = 5 * 60_000

export function useSparks(symbols: string[], enabled = true): Record<string, number[]> {
  const [, force] = useState(0)
  const key = symbols.join(',')
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const todo = symbols.filter((s) => { const c = cache.get(s); return !c || Date.now() - c.at > TTL })
    const worker = async () => {
      while (alive && todo.length) {
        const s = todo.shift()!
        try {
          const r = await api<{ candles: { c: number }[] }>(`/api/candles/${encodeURIComponent(s)}?interval=5m&range=1d`)
          const cs = r.candles.map((x) => x.c)
          const step = Math.max(1, Math.ceil(cs.length / 40))
          cache.set(s, { at: Date.now(), pts: cs.filter((_, i) => i % step === 0 || i === cs.length - 1) })
        } catch { cache.set(s, { at: Date.now() - TTL + 30_000, pts: [] }) }
        if (alive) force((n) => n + 1)
      }
    }
    void Promise.all([worker(), worker(), worker()])
    return () => { alive = false }
  }, [key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  const out: Record<string, number[]> = {}
  if (enabled) for (const s of symbols) { const c = cache.get(s); if (c?.pts.length) out[s] = c.pts }
  return out
}
