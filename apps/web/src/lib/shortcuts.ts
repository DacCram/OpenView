import { useEffect } from 'react'
import { useApp } from './AppContext'
import { toggleDensity } from './density'
import { toggleSidebar } from '../components/sidebar/sidebarState'

/**
 * v4 global keyboard shortcuts. Everything here is skipped while typing in an input.
 * Chart-only keys (1-6, Alt+T/H/V/F/L/I) are bound by the chart page itself and only listed here for the cheatsheet.
 * Up/Down scrubbing of the active watchlist lives in AppContext (`stepSymbol`).
 */
export type ShortcutAction = 'search' | 'cheatsheet' | 'sidebar' | 'density'

export interface KeyLike { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }

/** Pure mapping from a key event to a global action (null = not ours). `typing` = focus is in an editable element. */
export function resolveShortcut(e: KeyLike, typing: boolean): ShortcutAction | null {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') return 'search' // works even while typing
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return null
  if (e.key === '/') return 'search'
  if (e.key === '?') return 'cheatsheet'
  if (e.key === ']') return 'sidebar'
  if (e.shiftKey && e.key.toLowerCase() === 'd') return 'density'
  return null
}

export interface ShortcutRow { keys: string[]; label: string }
export interface ShortcutGroup { title: string; rows: ShortcutRow[] }
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  { title: 'Everywhere', rows: [
    { keys: ['/', 'Ctrl K'], label: 'Search symbols and company names' },
    { keys: ['?'], label: 'Show this list' },
    { keys: [']'], label: 'Show or hide the sidebar' },
    { keys: ['Shift D'], label: 'Switch between comfortable and compact density' },
    { keys: ['↑', '↓'], label: 'Step through the active watchlist' },
    { keys: ['Esc'], label: 'Close a dialog or cancel the current tool' },
  ] },
  { title: 'Chart: timeframes', rows: [
    { keys: ['1'], label: '1 minute' }, { keys: ['2'], label: '5 minutes' }, { keys: ['3'], label: '15 minutes' },
    { keys: ['4'], label: '1 hour' }, { keys: ['5'], label: '1 day' }, { keys: ['6'], label: '1 week' },
  ] },
  { title: 'Chart: tools', rows: [
    { keys: ['Alt T'], label: 'Trendline' }, { keys: ['Alt H'], label: 'Horizontal line' }, { keys: ['Alt V'], label: 'Vertical line' },
    { keys: ['Alt F'], label: 'Fibonacci retracement' }, { keys: ['Alt L'], label: 'Logarithmic scale' }, { keys: ['Alt I'], label: 'Indicators' },
  ] },
]

export const CHEATSHEET_EVENT = 'ov:cheatsheet'
export const openCheatsheet = (): void => { window.dispatchEvent(new CustomEvent(CHEATSHEET_EVENT)) }

function typingIn(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

/** Mount once (Layout). */
export function useGlobalShortcuts(): void {
  const { searchOpen, setSearchOpen } = useApp()
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const act = resolveShortcut(e, typingIn(e))
      if (!act) return
      if (act !== 'search' && document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      if (act === 'search') setSearchOpen(!searchOpen)
      else if (act === 'cheatsheet') openCheatsheet()
      else if (act === 'sidebar') toggleSidebar()
      else toggleDensity()
    }
    const open = () => setSearchOpen(true)
    window.addEventListener('keydown', f)
    window.addEventListener('ov:spotlight', open)
    return () => { window.removeEventListener('keydown', f); window.removeEventListener('ov:spotlight', open) }
  }, [searchOpen, setSearchOpen])
}
