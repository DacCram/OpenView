import { useSyncExternalStore } from 'react'

/** v4 layout density (orchestrator-owned). Sets html[data-density]; CSS keys off it (see index.css `--density`). */
export type Density = 'comfortable' | 'compact'
export const DENSITY_KEY = 'ov.density'

const subs = new Set<() => void>()
let current: Density = read()

function read(): Density {
  try { return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable' } catch { return 'comfortable' }
}
function apply(d: Density): void { if (typeof document !== 'undefined') document.documentElement.dataset.density = d }
apply(current)

export function setDensity(d: Density): void {
  current = d
  try { localStorage.setItem(DENSITY_KEY, d) } catch { /* ignore */ }
  apply(d)
  subs.forEach((f) => f())
}
export const toggleDensity = (): void => setDensity(current === 'compact' ? 'comfortable' : 'compact')
export const getDensity = (): Density => current
export function useDensity(): Density {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => current, () => current)
}
