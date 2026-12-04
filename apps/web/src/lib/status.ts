import { useSyncExternalStore } from 'react'

export interface SyncStatus { lastOk: number | null; stale: boolean; failing: boolean; refreshing: boolean; nonce: number }
let state: SyncStatus = { lastOk: null, stale: false, failing: false, refreshing: false, nonce: 0 }
const subs = new Set<() => void>()
const set = (p: Partial<SyncStatus>) => { state = { ...state, ...p }; subs.forEach((f) => f()) }

export const markOk = (stale: boolean) => set({ lastOk: Date.now(), stale, failing: false, refreshing: false })
export const markFail = (_hard: boolean) => set({ failing: true, refreshing: false })
/** Bump nonce: every useApi hook refetches. */
export const triggerRefresh = () => set({ nonce: state.nonce + 1, refreshing: true })
export const getStatus = () => state
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb) } }, () => state)
}
