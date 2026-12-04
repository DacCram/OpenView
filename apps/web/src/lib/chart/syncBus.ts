/** Tiny pub/sub used to mirror the crosshair between split panes. */
export interface SyncBus {
  emit: (fromId: string, time: number | null) => void
  on: (id: string, cb: (time: number | null) => void) => () => void
}
export function createSyncBus(): SyncBus {
  const subs = new Map<string, (t: number | null) => void>()
  return {
    emit: (from, time) => { subs.forEach((cb, id) => { if (id !== from) cb(time) }) },
    on: (id, cb) => { subs.set(id, cb); return () => { if (subs.get(id) === cb) subs.delete(id) } },
  }
}
