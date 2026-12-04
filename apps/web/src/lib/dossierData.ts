/** Data hooks for the company dossier: per-symbol in-memory caches so ↑/↓ scrubbing is instant. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, type Quote } from './api'
import { dossierPath, type Dossier } from './apiV2'

interface Entry<T> { data: T | null; at: number; error: string | null; inflight: boolean }
function makeStore<T>(path: (s: string) => string, ttl: number) {
  const map = new Map<string, Entry<T>>()
  const subs = new Set<() => void>()
  let version = 0
  const emit = () => { version++; subs.forEach((f) => f()) }
  const load = (symbol: string, force = false): void => {
    const key = symbol.toUpperCase()
    const e = map.get(key)
    if (e?.inflight) return
    if (e?.data && !force && Date.now() - e.at < ttl) return
    map.set(key, { data: e?.data ?? null, at: e?.at ?? 0, error: null, inflight: true })
    emit()
    api<T>(path(key))
      .then((d) => { map.set(key, { data: d, at: Date.now(), error: null, inflight: false }) })
      .catch((err) => { const p = map.get(key); map.set(key, { data: p?.data ?? null, at: p?.at ?? 0, error: err instanceof Error ? err.message : 'Failed', inflight: false }) })
      .finally(emit)
  }
  const get = (symbol: string): Entry<T> | undefined => map.get(symbol.toUpperCase())
  const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
  const snapshot = () => version
  return { load, get, subscribe, snapshot }
}

const dossiers = makeStore<Dossier>(dossierPath, 60_000)
const quotes = makeStore<Quote>((s) => `/api/quote/${encodeURIComponent(s)}`, 15_000)

export interface CachedState<T> { data: T | null; loading: boolean; error: string | null; reload: () => void }

function useStore<T>(store: ReturnType<typeof makeStore<T>>, symbol: string | null | undefined, pollMs: number): CachedState<T> {
  useSyncExternalStore(store.subscribe, store.snapshot)
  const key = symbol?.toUpperCase() ?? null
  useEffect(() => {
    if (!key) return
    store.load(key)
    if (!pollMs) return
    const id = setInterval(() => { if (!document.hidden) store.load(key) }, pollMs)
    return () => clearInterval(id)
  }, [key, store, pollMs])
  const reload = useCallback(() => { if (key) store.load(key, true) }, [key, store])
  const e = key ? store.get(key) : undefined
  return { data: e?.data ?? null, loading: !!e?.inflight || (!!key && !e), error: e?.error ?? null, reload }
}

/** Dossier for `symbol` (cached 60s, instantly available for visited/prefetched symbols). */
export const useDossier = (symbol: string | null | undefined): CachedState<Dossier> => useStore(dossiers, symbol, 120_000)
/** Quote for `symbol`, polled every 30s, cached per symbol. */
export const useSymbolQuote = (symbol: string | null | undefined): CachedState<Quote> => useStore(quotes, symbol, 30_000)
/** Warm the dossier cache (neighbours of the active symbol). */
export const prefetchDossier = (symbol: string): void => dossiers.load(symbol)
export const getCachedDossier = (symbol: string): Dossier | null => dossiers.get(symbol)?.data ?? null

/** Fetch dossiers for several symbols (comparison). Shares the cache. */
export function useDossiers(symbols: string[]): Record<string, CachedState<Dossier>> {
  useSyncExternalStore(dossiers.subscribe, dossiers.snapshot)
  const key = symbols.join(',')
  const ref = useRef(symbols)
  ref.current = symbols
  const [, bump] = useState(0)
  useEffect(() => { for (const s of ref.current) dossiers.load(s); bump((n) => n + 1) }, [key])
  const out: Record<string, CachedState<Dossier>> = {}
  for (const s of symbols) {
    const e = dossiers.get(s)
    out[s] = { data: e?.data ?? null, loading: !!e?.inflight || !e, error: e?.error ?? null, reload: () => dossiers.load(s, true) }
  }
  return out
}
