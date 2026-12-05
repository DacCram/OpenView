import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { CandleV4, CandlesResponse as CandlesMeta } from '../apiV4'
import { useSyncStatus } from '../status'

/** v4 candles payload; the freshness fields (asOf/source/session/stale/error) are optional so an older backend still works. */
export type CandlesResponse = Partial<Omit<CandlesMeta, 'candles'>> & { candles: CandleV4[] }
export interface CandlesState { data: CandlesResponse | null; error: string | null; loading: boolean; reload: () => void }

/**
 * Like useApi, but only ever returns data that was fetched for the *current* path (never the previous
 * interval/range's response while the new one loads). Polling failures keep the last good data for the same path.
 */
export function useCandles(path: string, intervalMs: number): CandlesState {
  const { nonce } = useSyncStatus()
  const [res, setRes] = useState<{ path: string; data: CandlesResponse } | null>(null)
  const [err, setErr] = useState<{ path: string; msg: string } | null>(null)
  const [local, setLocal] = useState(0)
  const reload = useCallback(() => setLocal((n) => n + 1), [])
  const seq = useRef(0)

  useEffect(() => {
    let alive = true
    const run = async () => {
      const my = ++seq.current
      try {
        const d = await api<CandlesResponse>(path)
        if (alive && my === seq.current) { setRes({ path, data: d }); setErr(null) }
      } catch (e) {
        if (alive && my === seq.current) setErr({ path, msg: e instanceof Error ? e.message : 'Failed' })
      }
    }
    void run()
    const id = intervalMs > 0 ? setInterval(() => { if (!document.hidden) void run() }, intervalMs) : undefined
    return () => { alive = false; if (id) clearInterval(id) }
  }, [path, intervalMs, nonce, local])

  const data = res && res.path === path ? res.data : null
  const error = err && err.path === path ? err.msg : null
  return { data, error, loading: !data && !error, reload }
}
