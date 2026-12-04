import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useSyncStatus } from './status'
import { profilePath, type Profile } from './apiV2'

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

/* ---------- v2 additions ---------- */

const profileCache = new Map<string, Profile | null>()
const profileWait = new Map<string, Promise<Profile | null>>()
const profileSubs = new Set<() => void>()
let profileActive = 0
const profileQueue: (() => void)[] = []

/** Cached, de-duplicated, concurrency-limited (2) profile fetch. Never throws; resolves null on failure. */
export function loadProfile(symbol: string): Promise<Profile | null> {
  const key = symbol.toUpperCase()
  if (profileCache.has(key)) return Promise.resolve(profileCache.get(key) ?? null)
  const inflight = profileWait.get(key)
  if (inflight) return inflight
  const p = new Promise<Profile | null>((resolve) => {
    const run = () => {
      profileActive++
      api<Profile>(profilePath(key))
        .then((d) => { profileCache.set(key, d); resolve(d) })
        .catch(() => { resolve(null) })
        .finally(() => {
          profileWait.delete(key); profileActive--
          profileSubs.forEach((f) => f())
          profileQueue.shift()?.()
        })
    }
    if (profileActive < 2) run(); else profileQueue.push(run)
  })
  profileWait.set(key, p)
  return p
}

/** Lazy company profile (logo, sector, ...). `enabled=false` => no request (returns cached value if any). */
export function useProfile(symbol: string | null | undefined, enabled = true): Profile | null {
  const [, force] = useState(0)
  const key = symbol?.toUpperCase() ?? null
  useEffect(() => {
    if (!key || !enabled || profileCache.has(key)) return
    let alive = true
    void loadProfile(key).then(() => { if (alive) force((n) => n + 1) })
    return () => { alive = false }
  }, [key, enabled])
  return key ? profileCache.get(key) ?? null : null
}

let finnhubFlag: boolean | null = null
let finnhubWait: Promise<boolean> | null = null
/** true when the backend has a Finnhub key (profiles then carry real logos, so watchlists can afford to fetch them). */
export function useFinnhub(): boolean {
  const [v, setV] = useState<boolean>(finnhubFlag ?? false)
  useEffect(() => {
    if (finnhubFlag != null) { setV(finnhubFlag); return }
    finnhubWait ??= api<{ finnhub?: boolean }>('/api/health').then((h) => !!h.finnhub).catch(() => false)
    let alive = true
    void finnhubWait.then((f) => { finnhubFlag = f; if (alive) setV(f) })
    return () => { alive = false }
  }, [])
  return v
}

/** Returns a flash class ('flash-up' | 'flash-down' variants) for ~600ms whenever `value` changes. */
export function useFlash(value: number | null | undefined): string {
  const prev = useRef<number | null | undefined>(value)
  const parity = useRef(false)
  const [cls, setCls] = useState('')
  useEffect(() => {
    const p = prev.current
    prev.current = value
    if (value == null || p == null || value === p) return
    parity.current = !parity.current
    setCls(`${value > p ? 'flash-up' : 'flash-down'}${parity.current ? '' : '-alt'}`)
    const id = setTimeout(() => setCls(''), 650)
    return () => clearTimeout(id)
  }, [value])
  return cls
}

/** Re-render every `ms` (for relative timestamps). */
export function useTicker(ms = 30000): void {
  const [, f] = useState(0)
  useEffect(() => { const id = setInterval(() => f((n) => n + 1), ms); return () => clearInterval(id) }, [ms])
}

/** True when keyboard focus is in an editable element (skip global hotkeys). */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  if (!t) return false
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable
}
