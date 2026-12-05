import { useSyncExternalStore } from 'react'

/** Tiny shared store: desktop sidebar open/closed (persisted `ov.sidebar.open`) and the mobile bottom-sheet flag (not persisted). */
export const SIDEBAR_OPEN_KEY = 'ov.sidebar.open'

const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

function readOpen(): boolean { try { return localStorage.getItem(SIDEBAR_OPEN_KEY) !== '0' } catch { return true } }
let open = readOpen()
let sheet = false

export function setSidebarOpen(v: boolean): void {
  open = v
  try { localStorage.setItem(SIDEBAR_OPEN_KEY, v ? '1' : '0') } catch { /* ignore */ }
  emit()
}
export const toggleSidebar = (): void => {
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) setSheetOpen(!sheet)
  else setSidebarOpen(!open)
}
export function setSheetOpen(v: boolean): void { sheet = v; emit() }

export const useSidebarOpen = (): boolean => useSyncExternalStore(sub, () => open, () => true)
export const useSheetOpen = (): boolean => useSyncExternalStore(sub, () => sheet, () => false)
