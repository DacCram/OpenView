import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMatch, useNavigate } from 'react-router-dom'
import { api, type AlertEvent, type Quote } from './api'
import { isTyping, useApi, useLocalStorage } from './hooks'
import { subscribeAlerts, subscribeTicks } from './ws'
import { fmtPrice } from './format'
import { useSyncStatus } from './status'
import { orderWithPins, useWatchlists, usePins } from './watchlists'
import type { WatchlistDoc } from './apiV2'

export const LAST_SYMBOL_KEY = 'ov.lastSymbol'
export type PanelId = 'watchlist' | 'dossier' | 'news' | 'odds' | 'alerts' | 'tree'
export const PANEL_IDS: PanelId[] = ['watchlist', 'dossier', 'news', 'odds', 'alerts', 'tree']
export interface Toast { id: number; title: string; body: string; tone: 'info' | 'gain' | 'loss' }
interface Ctx {
  /** Symbols of the ACTIVE watchlist. */
  watchlist: string[]
  watchlists: WatchlistDoc[]
  activeListId: number
  setActiveList: (id: number) => void
  createList: (name: string) => number
  renameList: (id: number, name: string) => void
  deleteList: (id: number) => boolean
  quotes: Record<string, Quote>
  /** Add / remove / reorder act on the active list. */
  addSymbol: (s: string) => void
  removeSymbol: (s: string) => void
  reorder: (from: number, to: number) => void
  /** Symbol selected on non-chart pages (dossier subject). */
  selected: string | null
  /** v4: open a symbol's chart (/c/:symbol) and remember it as the selection. Also reachable via window event `ov:select-symbol`. */
  selectSymbol: (s: string) => void
  /** Active symbol: the /c/:symbol route's, else `selected`, else the first watchlist symbol. */
  activeSymbol: string | null
  /** Step through the active watchlist (+1 / -1). On /c/* navigates, elsewhere selects. */
  stepSymbol: (dir: 1 | -1) => void
  /** Back-compat alias for `selected` (falls back to first watchlist symbol); setPeek only updates the selection. */
  peek: string | null
  setPeek: (s: string | null) => void
  direction: 'up' | 'down'
  toasts: Toast[]
  pushToast: (t: Omit<Toast, 'id'>) => void
  dismissToast: (id: number) => void
  searchOpen: boolean
  setSearchOpen: (b: boolean) => void
  railOpen: boolean
  setRailOpen: (b: boolean) => void
  eventsSeen: number
  /** Desktop right panel: active panel + collapsed/expanded (both persisted). Mobile bottom sheet uses railOpen. */
  panel: PanelId
  setPanel: (p: PanelId) => void
  panelOpen: boolean
  setPanelOpen: (b: boolean) => void
  /** Open a given panel (expands the dock / mobile sheet). */
  openPanel: (p: PanelId) => void
}
const C = createContext<Ctx | null>(null)
export const useApp = (): Ctx => {
  const c = useContext(C)
  if (!c) throw new Error('AppProvider missing')
  return c
}

const SELECTED_KEY = 'ov.selected'
const normSym = (s: string): string => { try { return decodeURIComponent(s).toUpperCase() } catch { return s.toUpperCase() } }

export function AppProvider({ children }: { children: ReactNode }) {
  const wls = useWatchlists()
  const watchlist = wls.active.symbols
  const { pins } = usePins()
  const { addSymbol, removeSymbol, reorder } = wls
  const routeMatch = useMatch('/c/:symbol')
  const routeSymbol = routeMatch?.params.symbol ? normSym(routeMatch.params.symbol) : null
  const navigate = useNavigate()

  const [selected, setSelected] = useState<string | null>(() => { try { return localStorage.getItem(SELECTED_KEY) } catch { return null } })
  const setPeek = useCallback((s: string | null) => {
    const u = s ? s.toUpperCase() : null
    setSelected(u)
    try { if (u) localStorage.setItem(SELECTED_KEY, u) } catch { /* ignore */ }
  }, [])
  const activeSymbol = routeSymbol ?? selected ?? watchlist[0] ?? null
  const peek = selected ?? watchlist[0] ?? null

  const symKey = [...new Set([...watchlist, ...(activeSymbol ? [activeSymbol] : []), '^GSPC'])].join(',')
  const q = useApi<{ quotes: Quote[] }>(`/api/quotes?symbols=${encodeURIComponent(symKey)}`, 20000)
  const [live, setLive] = useState<Record<string, number>>({})
  const liveKey = watchlist.join(',')
  useEffect(() => subscribeTicks(watchlist, (t) => setLive((p) => ({ ...p, [t.symbol]: t.price }))), [liveKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const quotes = useMemo(() => {
    const m: Record<string, Quote> = {}
    for (const x of q.data?.quotes ?? []) {
      const lp = live[x.symbol]
      if (lp != null && x.prevClose) m[x.symbol] = { ...x, price: lp, change: lp - x.prevClose, changePct: ((lp - x.prevClose) / x.prevClose) * 100 }
      else m[x.symbol] = x
    }
    return m
  }, [q.data, live])
  const direction: 'up' | 'down' = (quotes['^GSPC']?.changePct ?? 0) >= 0 ? 'up' : 'down'

  const [toasts, setToasts] = useState<Toast[]>([])
  const tid = useRef(1)
  const dismissToast = useCallback((id: number) => setToasts((p) => p.filter((t) => t.id !== id)), [])
  const pushToast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = tid.current++
    setToasts((p) => [...p.slice(-3), { ...t, id }])
    setTimeout(() => dismissToast(id), 8000)
  }, [dismissToast])

  // Alert events: poll + ws push (dedupe by id)
  const seen = useRef(new Set<number>())
  const since = useRef(Math.floor(Date.now() / 1000))
  const [eventsSeen, setEventsSeen] = useState(0)
  const showEvent = useCallback((e: AlertEvent) => {
    if (seen.current.has(e.id)) return
    seen.current.add(e.id)
    setEventsSeen((n) => n + 1)
    pushToast({ title: `Alert · ${e.symbol}`, body: `${e.message} (${fmtPrice(e.price)})`, tone: 'info' })
  }, [pushToast])
  useEffect(() => subscribeAlerts((ev) => showEvent(ev as AlertEvent)), [showEvent])
  useEffect(() => {
    const run = async () => {
      if (document.hidden) return
      try {
        const r = await api<{ events: AlertEvent[] }>(`/api/alerts/events?since=${since.current}`)
        for (const e of r.events) { showEvent(e); since.current = Math.max(since.current, e.ts) }
      } catch { /* backend not ready */ }
    }
    const id = setInterval(run, 30000)
    return () => clearInterval(id)
  }, [showEvent])

  const [searchOpen, setSearchOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(false)
  const [panelRaw, setPanel] = useLocalStorage<string>('ov.panel', 'watchlist')
  const panel: PanelId = panelRaw === 'fundamentals' ? 'dossier' : PANEL_IDS.includes(panelRaw as PanelId) ? (panelRaw as PanelId) : 'watchlist'
  const [panelOpen, setPanelOpen] = useLocalStorage<boolean>('ov.panelOpen', true)
  const openPanel = useCallback((p: PanelId) => { setPanel(p); setPanelOpen(true); setRailOpen(true) }, [setPanel, setPanelOpen])
  useSyncStatus()

  const selectSymbol = useCallback((s: string) => { setPeek(s); navigate(`/c/${encodeURIComponent(s.toUpperCase())}`) }, [setPeek, navigate])
  useEffect(() => {
    const f = (e: Event) => {
      const sym = (e as CustomEvent<{ symbol?: string }>).detail?.symbol
      if (sym) selectSymbol(sym)
    }
    window.addEventListener('ov:select-symbol', f)
    return () => window.removeEventListener('ov:select-symbol', f)
  }, [selectSymbol])

  // scrub in DISPLAY order (pinned tickers float to the top of the sidebar)
  const shown = useMemo(() => orderWithPins(watchlist, pins), [watchlist, pins])
  const stepRef = useRef({ watchlist: shown, activeSymbol, routeSymbol })
  stepRef.current = { watchlist: shown, activeSymbol, routeSymbol }
  const stepSymbol = useCallback((dir: 1 | -1) => {
    const { watchlist: wl, activeSymbol: cur, routeSymbol: rs } = stepRef.current
    if (!wl.length) return
    const i = cur ? wl.indexOf(cur) : -1
    const next = i < 0 ? (dir > 0 ? wl[0] : wl[wl.length - 1]) : wl[Math.max(0, Math.min(wl.length - 1, i + dir))]
    if (!next || next === cur) return
    stepRef.current = { ...stepRef.current, activeSymbol: next } // so rapid key repeats build on this step before React re-renders
    if (rs) navigate(`/c/${encodeURIComponent(next)}`, { replace: true }); else setPeek(next)
  }, [navigate, setPeek])

  // ArrowUp / ArrowDown step through the active watchlist from anywhere (unless typing or a modal is open)
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (isTyping(e) || searchOpen) return
      if (document.querySelector('[aria-modal="true"]')) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('[role="listbox"],[role="menu"],[role="slider"],[role="radiogroup"]')) return
      e.preventDefault()
      stepSymbol(e.key === 'ArrowDown' ? 1 : -1)
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [searchOpen, stepSymbol])

  const { lists, activeId, setActive, createList, renameList, deleteList } = wls
  const value: Ctx = useMemo(() => ({
    watchlist, watchlists: lists, activeListId: activeId, setActiveList: setActive, createList, renameList, deleteList,
    quotes, addSymbol, removeSymbol, reorder, selected, selectSymbol, activeSymbol, stepSymbol, peek, setPeek, direction,
    toasts, pushToast, dismissToast, searchOpen, setSearchOpen, railOpen, setRailOpen, eventsSeen, panel, setPanel, panelOpen, setPanelOpen, openPanel,
  }), [watchlist, lists, activeId, setActive, createList, renameList, deleteList, quotes, addSymbol, removeSymbol, reorder, selected, selectSymbol, activeSymbol, stepSymbol, peek, setPeek, direction,
    toasts, pushToast, dismissToast, searchOpen, railOpen, eventsSeen, panel, setPanel, panelOpen, setPanelOpen, openPanel])
  return <C.Provider value={value}>{children}</C.Provider>
}
