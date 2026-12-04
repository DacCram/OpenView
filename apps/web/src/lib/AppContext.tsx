import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type AlertEvent, type Quote } from './api'
import { useApi, useLocalStorage } from './hooks'
import { subscribeAlerts, subscribeTicks } from './ws'
import { fmtPrice } from './format'
import { useSyncStatus } from './status'

export const LAST_SYMBOL_KEY = 'ov.lastSymbol'
export type PanelId = 'watchlist' | 'fundamentals' | 'news' | 'odds' | 'alerts' | 'tree'
export const PANEL_IDS: PanelId[] = ['watchlist', 'fundamentals', 'news', 'odds', 'alerts', 'tree']
export interface Toast { id: number; title: string; body: string; tone: 'info' | 'gain' | 'loss' }
interface Ctx {
  watchlist: string[]
  quotes: Record<string, Quote>
  addSymbol: (s: string) => void
  removeSymbol: (s: string) => void
  reorder: (from: number, to: number) => void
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

const DEFAULT_WL = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'BTC-USD']

export function AppProvider({ children }: { children: ReactNode }) {
  const [cached, setCached] = useLocalStorage<string[]>('ov.watchlist', DEFAULT_WL)
  const [watchlist, setWatchlist] = useState<string[]>(cached)
  const loadedRef = useRef(false)
  const wl = useApi<{ symbols: string[] }>('/api/watchlist')
  useEffect(() => {
    if (wl.data && !loadedRef.current) { loadedRef.current = true; setWatchlist(wl.data.symbols); setCached(wl.data.symbols) }
  }, [wl.data, setCached])

  const persist = useCallback((next: string[]) => {
    setWatchlist(next); setCached(next)
    api('/api/watchlist', { method: 'PUT', json: { symbols: next } }).catch(() => { /* kept locally */ })
  }, [setCached])
  const addSymbol = useCallback((s: string) => {
    const u = s.trim().toUpperCase()
    if (!u) return
    setWatchlist((p) => { if (p.includes(u)) return p; const n = [...p, u]; persist(n); return n })
  }, [persist])
  const removeSymbol = useCallback((s: string) => persist(watchlist.filter((x) => x !== s)), [persist, watchlist])
  const reorder = useCallback((from: number, to: number) => {
    if (from === to) return
    const n = [...watchlist]; const [m] = n.splice(from, 1); n.splice(to, 0, m); persist(n)
  }, [persist, watchlist])

  const symKey = [...new Set([...watchlist, '^GSPC'])].join(',')
  const q = useApi<{ quotes: Quote[] }>(`/api/quotes?symbols=${encodeURIComponent(symKey)}`, 20000)
  const [live, setLive] = useState<Record<string, number>>({})
  useEffect(() => subscribeTicks(watchlist, (t) => setLive((p) => ({ ...p, [t.symbol]: t.price }))), [watchlist])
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

  const [peek, setPeek] = useState<string | null>(null)
  useEffect(() => { if (!peek && watchlist.length) setPeek(watchlist[0]) }, [peek, watchlist])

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
  const [panelRaw, setPanel] = useLocalStorage<PanelId>('ov.panel', 'watchlist')
  const panel: PanelId = PANEL_IDS.includes(panelRaw) ? panelRaw : 'watchlist'
  const [panelOpen, setPanelOpen] = useLocalStorage<boolean>('ov.panelOpen', true)
  const openPanel = useCallback((p: PanelId) => { setPanel(p); setPanelOpen(true); setRailOpen(true) }, [setPanel, setPanelOpen])
  useSyncStatus()

  const value: Ctx = { watchlist, quotes, addSymbol, removeSymbol, reorder, peek, setPeek, direction, toasts, pushToast, dismissToast, searchOpen, setSearchOpen, railOpen, setRailOpen, eventsSeen, panel, setPanel, panelOpen, setPanelOpen, openPanel }
  return <C.Provider value={value}>{children}</C.Provider>
}
