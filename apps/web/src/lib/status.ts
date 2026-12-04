import { useSyncExternalStore } from 'react'
import { isLive, onLiveStatus } from './ws'

/**
 * Global data-health tracker. api.ts reports every request through markOk/markFail; a lightweight /api/health probe
 * tells us whether the API is reachable at all. The top bar shows ONE quiet dot derived from `level`:
 *   ok (green) | degraded (amber: some data stale or failing recently) | down (red: API unreachable)
 */
export interface Health { status?: string; version?: string; finnhub?: boolean; finnhubWs?: string; time?: number; notifiers?: string[] }
export type StatusLevel = 'ok' | 'degraded' | 'down' | 'unknown'
export interface SyncStatus {
  lastOk: number | null; stale: boolean; failing: boolean; refreshing: boolean; nonce: number
  /** null until the first health probe resolves */
  reachable: boolean | null
  lastProbe: number | null
  health: Health | null
  /** ms timestamps of the most recent stale / failed responses */
  lastStaleAt: number | null
  lastFailAt: number | null
  level: StatusLevel
}

const API_BASE: string = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')
const RECENT_MS = 45_000

let state: SyncStatus = {
  lastOk: null, stale: false, failing: false, refreshing: false, nonce: 0,
  reachable: null, lastProbe: null, health: null, lastStaleAt: null, lastFailAt: null, level: 'unknown',
}
const subs = new Set<() => void>()

function derive(s: SyncStatus, now = Date.now()): StatusLevel {
  if (s.reachable === false) return 'down'
  if (s.reachable === null && s.lastOk == null) return s.failing ? 'down' : 'unknown'
  const recentBad = (t: number | null) => t != null && now - t < RECENT_MS
  if (recentBad(s.lastFailAt) || recentBad(s.lastStaleAt)) return 'degraded'
  return 'ok'
}
const set = (p: Partial<SyncStatus>) => {
  const next = { ...state, ...p }
  next.level = derive(next)
  const k = Object.keys(next) as (keyof SyncStatus)[]
  if (k.every((key) => next[key] === state[key])) return // nothing changed: don't wake subscribers
  state = next
  subs.forEach((f) => f())
}

export const markOk = (stale: boolean) => set({ lastOk: Date.now(), stale, failing: false, refreshing: false, reachable: true, ...(stale ? { lastStaleAt: Date.now() } : {}) })
export const markFail = (_hard: boolean) => { set({ failing: true, refreshing: false, lastFailAt: Date.now() }); if (_hard) void probe() }
/** Bump nonce: every useApi hook refetches. */
export const triggerRefresh = () => { set({ nonce: state.nonce + 1, refreshing: true }); void probe() }
export const getStatus = () => state

let probing = false
/** Ping /api/health directly (not via api(), so it never masks per-endpoint failures). */
export async function probe(): Promise<void> {
  if (probing) return
  probing = true
  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 6000)
    const res = await fetch(`${API_BASE}/api/health`, { signal: ctl.signal, headers: { Accept: 'application/json' } })
    clearTimeout(t)
    let health: Health | null = null
    try { health = (await res.json()) as Health } catch { /* non-json */ }
    const ok = res.ok && health?.status === 'ok'
    set({ reachable: ok, lastProbe: Date.now(), health: ok ? health : state.health })
  } catch {
    set({ reachable: false, lastProbe: Date.now() })
  } finally { probing = false }
}

let timer: ReturnType<typeof setInterval> | undefined
/** Start periodic health probing + level re-evaluation (idempotent; call once from the top bar). */
export function startStatusMonitor(): () => void {
  if (!timer) {
    void probe()
    timer = setInterval(() => { void probe(); set({}) }, 20_000)
  }
  const tick = setInterval(() => set({}), 5_000) // let amber decay back to green without new traffic
  return () => { clearInterval(tick) }
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb) } }, () => state)
}

/** Live websocket connection state (true = connected). */
export function useWsConnected(): boolean {
  return useSyncExternalStore((cb) => onLiveStatus(cb), () => isLive())
}

export const LEVEL_LABEL: Record<StatusLevel, string> = {
  ok: 'All systems normal', degraded: 'Some data is delayed', down: 'API unreachable', unknown: 'Connecting',
}
