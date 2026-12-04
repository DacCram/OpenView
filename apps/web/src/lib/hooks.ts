import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useSyncStatus } from './status'

export interface ApiState<T> { data: T | null; error: string | null; loading: boolean; reload: () => void }

/** Fetch + optional polling. Keeps previous data on error (stale-friendly). Refetches on global refresh nonce. */
export function useApi<T>(path: string | null, intervalMs = 0): ApiState<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(!!path)
  const { nonce } = useSyncStatus()
  const [local, setLocal] = useState(0)
  const reload = useCallback(() => setLocal((n) => n + 1), [])
  const seq = useRef(0)

  useEffect(() => {
    if (!path) { setData(null); setLoading(false); return }
    let alive = true
    const run = async () => {
      const my = ++seq.current
      try {
        const d = await api<T>(path)
        if (alive && my === seq.current) { setData(d); setError(null) }
      } catch (e) {
        if (alive && my === seq.current) setError(e instanceof Error ? e.message : 'Failed')
      } finally {
        if (alive && my === seq.current) setLoading(false)
      }
    }
    setLoading(true)
    void run()
    const id = intervalMs > 0 ? setInterval(() => { if (!document.hidden) void run() }, intervalMs) : undefined
    return () => { alive = false; if (id) clearInterval(id) }
  }, [path, intervalMs, nonce, local])

  return { data, error, loading, reload }
}

export function useLocalStorage<T>(key: string, init: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : init } catch { return init }
  })
  const set = useCallback((n: T | ((p: T) => T)) => {
    setV((p) => {
      const nv = typeof n === 'function' ? (n as (p: T) => T)(p) : n
      try { localStorage.setItem(key, JSON.stringify(nv)) } catch { /* ignore */ }
      return nv
    })
  }, [key])
  return [v, set]
}

export function useMedia(q: string): boolean {
  const [m, setM] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const mq = window.matchMedia(q)
    const f = () => setM(mq.matches)
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [q])
  return m
}
