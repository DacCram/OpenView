export const LS_PREFIX = 'ov.drawings.'
export const lsKey = (symbol: string) => `${LS_PREFIX}${symbol.toUpperCase()}`
export const lsTsKey = (symbol: string) => `${lsKey(symbol)}.ts`

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** True when an exported drawings JSON holds zero drawings (or is missing/unparseable). */
export function isEmptyDrawingsJson(json: string | null | undefined): boolean {
  if (!json) return true
  try {
    const v: unknown = JSON.parse(json)
    if (Array.isArray(v)) return v.length === 0
    if (v && typeof v === 'object') {
      const d = (v as { drawings?: unknown }).drawings
      if (Array.isArray(d)) return d.length === 0
    }
    return false
  } catch { return true }
}

export interface LocalDoc { json: string | null; ts: number | null }

export function readLocal(store: StorageLike | null, symbol: string): LocalDoc {
  if (!store) return { json: null, ts: null }
  try {
    const json = store.getItem(lsKey(symbol))
    const raw = store.getItem(lsTsKey(symbol))
    const ts = raw == null ? null : Number(raw)
    return { json, ts: ts != null && Number.isFinite(ts) ? ts : null }
  } catch { return { json: null, ts: null } }
}

export function writeLocal(store: StorageLike | null, symbol: string, json: string, ts: number): void {
  if (!store) return
  try { store.setItem(lsKey(symbol), json); store.setItem(lsTsKey(symbol), String(ts)) } catch { /* quota / private mode */ }
}

export interface SyncInput {
  localJson: string | null
  localTs: number | null
  remoteJson: string | null
  remoteUpdatedAt: number | null
}
export type SyncDecision = 'keep' | 'import' | 'push'

/**
 * Merge rule on load (local was already applied instantly):
 *  - remote empty/missing: push local up when it has drawings, else keep.
 *  - local never saved (null): import remote.
 *  - identical: keep.
 *  - remote newer than local ts: import; otherwise local is newer: push it.
 */
export function decideSync(i: SyncInput): SyncDecision {
  const remoteEmpty = isEmptyDrawingsJson(i.remoteJson)
  if (remoteEmpty) return !isEmptyDrawingsJson(i.localJson) ? 'push' : 'keep'
  if (i.localJson == null) return 'import'
  if (i.localJson === i.remoteJson) return 'keep'
  const lts = i.localTs ?? 0
  const rts = i.remoteUpdatedAt ?? 0
  if (rts > lts) return 'import'
  return 'push'
}
