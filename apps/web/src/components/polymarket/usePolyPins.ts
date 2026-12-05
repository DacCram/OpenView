import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { P, type PolyPin } from '../../lib/apiV4'

/** Instant first paint: pins are mirrored here and used until the API answers. */
export const POLY_PINS_KEY = 'ov.polymarket.pins'

export const DEFAULT_PINS: PolyPin[] = [
  { id: -1, kind: 'compute', ref: null, position: 0, config: { chip: 'B300', month: '2026-12' } },
  { id: -2, kind: 'fomc', ref: null, position: 1, config: {} },
]

export function loadPins(): PolyPin[] {
  try {
    const v = JSON.parse(localStorage.getItem(POLY_PINS_KEY) ?? 'null') as unknown
    if (Array.isArray(v)) return (v as PolyPin[]).filter((p) => p && typeof p.id === 'number' && (p.kind === 'compute' || p.kind === 'fomc' || p.kind === 'event'))
  } catch { /* ignore */ }
  return DEFAULT_PINS
}
const mirror = (pins: PolyPin[]) => { try { localStorage.setItem(POLY_PINS_KEY, JSON.stringify(pins)) } catch { /* ignore */ } }

/** Move item `id` by `dir` positions (pure; used by the up/down buttons). */
export function moveById<T extends { id: number }>(items: T[], id: number, dir: -1 | 1): T[] {
  const i = items.findIndex((x) => x.id === id), j = i + dir
  if (i < 0 || j < 0 || j >= items.length) return items
  const n = [...items]; [n[i], n[j]] = [n[j], n[i]]
  return n
}

export interface PolyPinsApi {
  pins: PolyPin[]; loading: boolean; error: string | null
  add: (kind: PolyPin['kind'], ref: string | null, config?: Record<string, unknown>) => Promise<void>
  remove: (id: number) => void
  reorder: (ids: number[]) => void
  patchConfig: (id: number, config: Record<string, unknown>) => void
  reload: () => void
}

/** Pins from /api/polymarket/pins with optimistic edits, mirrored to localStorage. Failed writes re-sync from the server. */
export function usePolyPins(onError?: (msg: string) => void): PolyPinsApi {
  const [pins, setPins] = useState<PolyPin[]>(loadPins)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef(pins)
  const commit = useCallback((next: PolyPin[]) => { ref.current = next; setPins(next); mirror(next) }, [])
  const [nonce, setNonce] = useState(0)
  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const err = useRef(onError)
  err.current = onError

  useEffect(() => {
    let alive = true
    setLoading(true)
    api<{ pins: PolyPin[] }>(P.pins)
      .then((r) => { if (alive && Array.isArray(r.pins)) { commit([...r.pins].sort((a, b) => a.position - b.position)); setError(null) } })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : 'Failed') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [nonce, commit])

  const fail = useCallback((what: string) => { err.current?.(`${what}. Your list was restored.`); reload() }, [reload])

  const add = useCallback(async (kind: PolyPin['kind'], refv: string | null, config: Record<string, unknown> = {}) => {
    try {
      const pin = await api<PolyPin>(P.pins, { method: 'POST', json: { kind, ref: refv, config } })
      commit([...ref.current.filter((p) => p.id > 0 || p.kind !== kind), pin])
    } catch (e) { err.current?.(e instanceof Error ? `Could not add the market: ${e.message}` : 'Could not add the market'); throw e }
  }, [commit])
  const remove = useCallback((id: number) => {
    commit(ref.current.filter((p) => p.id !== id))
    if (id > 0) void api(P.pin(id), { method: 'DELETE' }).catch(() => fail('Could not remove the market'))
  }, [commit, fail])
  const reorder = useCallback((ids: number[]) => {
    const by = new Map(ref.current.map((p) => [p.id, p]))
    commit(ids.map((id, i) => ({ ...(by.get(id) as PolyPin), position: i })).filter((p) => p.id != null))
    const real = ids.filter((id) => id > 0)
    if (real.length) void api(P.pinOrder, { method: 'PUT', json: { ids: real } }).catch(() => fail('Could not save the order'))
  }, [commit, fail])
  const patchConfig = useCallback((id: number, config: Record<string, unknown>) => {
    commit(ref.current.map((p) => (p.id === id ? { ...p, config: { ...p.config, ...config } } : p)))
    if (id > 0) void api(P.pin(id), { method: 'PATCH', json: { config } }).catch(() => fail('Could not save the selection'))
  }, [commit, fail])

  return { pins, loading, error, add, remove, reorder, patchConfig, reload }
}
