/**
 * Multi-watchlist state. Server truth is GET/POST/PATCH/DELETE /api/watchlists; when that endpoint 404s we fall back to the
 * legacy single list (/api/watchlist, mapped to the FIRST list) and keep extra lists in localStorage only.
 * Edits are optimistic and serialised through one promise queue so rapid reorders cannot land out of order.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api, ApiError } from './api'
import { WATCHLISTS_PATH, type WatchlistDoc, type WatchlistsResponse } from './apiV2'
import { useLocalStorage } from './hooks'

export const DEFAULT_WL = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'BTC-USD']
const LISTS_KEY = 'ov.watchlists'
const LEGACY_KEY = 'ov.watchlist'
const ACTIVE_KEY = 'ov.wl.active'

/* ---------- pure helpers (unit tested) ---------- */
export function moveItem<T>(arr: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return arr
  const n = [...arr]
  const [m] = n.splice(from, 1)
  n.splice(to, 0, m)
  return n
}
export const normSymbol = (s: string): string => s.trim().toUpperCase()
export function withSymbol(symbols: string[], s: string): string[] {
  const u = normSymbol(s)
  return !u || symbols.includes(u) ? symbols : [...symbols, u]
}
/** Active list id after `removed` is deleted: stay put unless it was active, then fall to the neighbour. */
export function activeAfterDelete(lists: WatchlistDoc[], active: number, removed: number): number {
  const rest = lists.filter((l) => l.id !== removed)
  if (!rest.length) return active
  if (active !== removed) return active
  const i = lists.findIndex((l) => l.id === removed)
  return (rest[Math.min(i, rest.length - 1)] ?? rest[0]).id
}
/** Unique, trimmed list name ("AI" -> "AI 2" when taken); empty -> fallback. */
export function uniqueListName(lists: WatchlistDoc[], raw: string, fallback = 'New list', ignoreId?: number): string {
  const base = raw.trim().slice(0, 28) || fallback
  const taken = new Set(lists.filter((l) => l.id !== ignoreId).map((l) => l.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let i = 2; i < 99; i++) { const c = `${base} ${i}`; if (!taken.has(c.toLowerCase())) return c }
  return base
}
const sortLists = (l: WatchlistDoc[]): WatchlistDoc[] => [...l].sort((a, b) => a.position - b.position || a.id - b.id)

type Mode = 'remote' | 'legacy' | 'offline'

function initialLists(): WatchlistDoc[] {
  try {
    const raw = localStorage.getItem(LISTS_KEY)
    if (raw) { const v = JSON.parse(raw) as WatchlistDoc[]; if (Array.isArray(v) && v.length) return sortLists(v) }
    const legacy = localStorage.getItem(LEGACY_KEY)
    const syms = legacy ? (JSON.parse(legacy) as string[]) : DEFAULT_WL
    return [{ id: -1, name: 'Core', symbols: Array.isArray(syms) && syms.length ? syms : DEFAULT_WL, position: 0 }]
  } catch { return [{ id: -1, name: 'Core', symbols: DEFAULT_WL, position: 0 }] }
}

export interface WatchlistsApi {
  lists: WatchlistDoc[]
  activeId: number
  active: WatchlistDoc
  setActive: (id: number) => void
  addSymbol: (s: string) => void
  removeSymbol: (s: string) => void
  reorder: (from: number, to: number) => void
  createList: (name: string) => number
  renameList: (id: number, name: string) => void
  deleteList: (id: number) => boolean
  mode: Mode
}

export function useWatchlists(): WatchlistsApi {
  const [lists, setLists] = useState<WatchlistDoc[]>(initialLists)
  const listsRef = useRef(lists)
  const [mode, setMode] = useState<Mode>('offline')
  const modeRef = useRef<Mode>('offline')
  const [activeRaw, setActiveRaw] = useLocalStorage<number>(ACTIVE_KEY, lists[0].id)
  const idMap = useRef(new Map<number, number>()) // temp (negative) id -> server id
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const commit = useCallback((next: WatchlistDoc[]) => {
    listsRef.current = next
    setLists(next)
    try { localStorage.setItem(LISTS_KEY, JSON.stringify(next)); localStorage.setItem(LEGACY_KEY, JSON.stringify(next[0]?.symbols ?? [])) } catch { /* ignore */ }
  }, [])
  const setModeBoth = (m: Mode) => { modeRef.current = m; setMode(m) }
  const enqueue = useCallback((fn: () => Promise<unknown>) => { queue.current = queue.current.then(fn, fn).catch(() => undefined) }, [])
  const real = (id: number): number => idMap.current.get(id) ?? id
  /** A temp id captured by the UI before the POST resolved -> the id currently in state. */
  const live = (id: number): number => (listsRef.current.some((l) => l.id === id) ? id : idMap.current.get(id) ?? id)

  // initial load
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const r = await api<WatchlistsResponse>(WATCHLISTS_PATH)
        if (!alive || !r?.lists?.length) throw new ApiError(404, 'empty')
        setModeBoth('remote')
        commit(sortLists(r.lists))
      } catch (e) {
        if (!alive) return
        if (e instanceof ApiError && e.status === 0) { setModeBoth('offline'); return }
        try {
          const r = await api<{ symbols: string[] }>('/api/watchlist')
          if (!alive) return
          setModeBoth('legacy')
          const cur = listsRef.current
          commit(cur.map((l, i) => (i === 0 ? { ...l, symbols: r.symbols } : l)))
        } catch { if (alive) setModeBoth('offline') }
      }
    })()
    return () => { alive = false }
  }, [commit])

  const activeId = lists.some((l) => l.id === activeRaw) ? activeRaw : lists[0].id
  const active = lists.find((l) => l.id === activeId) ?? lists[0]
  const setActive = useCallback((id: number) => { setActiveRaw(id) }, [setActiveRaw])

  /** Persist a list's symbols to the right endpoint. */
  const pushSymbols = useCallback((id: number, symbols: string[], first: boolean) => {
    enqueue(async () => {
      if (modeRef.current === 'legacy' || modeRef.current === 'offline') {
        if (first) await api('/api/watchlist', { method: 'PUT', json: { symbols } }).catch(() => undefined)
        return
      }
      const rid = real(id)
      if (rid < 0) return // create failed: stays local
      await api(`${WATCHLISTS_PATH}/${rid}`, { method: 'PATCH', json: { symbols } }).catch(() => undefined)
    })
  }, [enqueue])

  const mutate = useCallback((fn: (l: WatchlistDoc) => string[]) => {
    const cur = listsRef.current
    const id = lists.find((l) => l.id === activeId)?.id ?? cur[0].id
    const target = cur.find((l) => l.id === id) ?? cur[0]
    const symbols = fn(target)
    if (symbols === target.symbols) return
    commit(cur.map((l) => (l.id === target.id ? { ...l, symbols } : l)))
    pushSymbols(target.id, symbols, cur[0].id === target.id)
  }, [lists, activeId, commit, pushSymbols])

  const addSymbol = useCallback((s: string) => mutate((l) => withSymbol(l.symbols, s)), [mutate])
  const removeSymbol = useCallback((s: string) => mutate((l) => (l.symbols.includes(s) ? l.symbols.filter((x) => x !== s) : l.symbols)), [mutate])
  const reorder = useCallback((from: number, to: number) => mutate((l) => moveItem(l.symbols, from, to)), [mutate])

  const createList = useCallback((name: string): number => {
    const cur = listsRef.current
    const nm = uniqueListName(cur, name)
    const tmp = -Date.now()
    const position = (cur[cur.length - 1]?.position ?? -1) + 1
    commit([...cur, { id: tmp, name: nm, symbols: [], position }])
    setActiveRaw(tmp)
    enqueue(async () => {
      if (modeRef.current !== 'remote') return
      try {
        const doc = await api<WatchlistDoc>(WATCHLISTS_PATH, { method: 'POST', json: { name: nm, symbols: [] } })
        idMap.current.set(tmp, doc.id)
        const now = listsRef.current
        commit(now.map((l) => (l.id === tmp ? { ...l, id: doc.id, position: doc.position ?? l.position } : l)))
        setActiveRaw((p) => (p === tmp ? doc.id : p))
      } catch { /* kept locally */ }
    })
    return tmp
  }, [commit, enqueue, setActiveRaw])

  const renameList = useCallback((rawId: number, name: string) => {
    const id = live(rawId)
    const cur = listsRef.current
    const nm = uniqueListName(cur, name, cur.find((l) => l.id === id)?.name ?? 'List', id)
    commit(cur.map((l) => (l.id === id ? { ...l, name: nm } : l)))
    enqueue(async () => {
      if (modeRef.current !== 'remote') return
      const rid = real(id)
      if (rid > 0) await api(`${WATCHLISTS_PATH}/${rid}`, { method: 'PATCH', json: { name: nm } }).catch(() => undefined)
    })
  }, [commit, enqueue]) // eslint-disable-line react-hooks/exhaustive-deps

  const deleteList = useCallback((rawId: number): boolean => {
    const id = live(rawId)
    const cur = listsRef.current
    if (cur.length <= 1) return false
    const nextActive = activeAfterDelete(cur, activeId, id)
    commit(cur.filter((l) => l.id !== id))
    setActiveRaw(nextActive)
    enqueue(async () => {
      if (modeRef.current !== 'remote') return
      const rid = real(id)
      if (rid > 0) await api(`${WATCHLISTS_PATH}/${rid}`, { method: 'DELETE' }).catch(() => undefined)
    })
    return true
  }, [activeId, commit, enqueue, setActiveRaw]) // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => ({ lists, activeId, active, setActive, addSymbol, removeSymbol, reorder, createList, renameList, deleteList, mode }),
    [lists, activeId, active, setActive, addSymbol, removeSymbol, reorder, createList, renameList, deleteList, mode])
}

/* ---------- v4 pins: pinned tickers float to the top of every list ---------- */
export const PINS_KEY = 'ov.wl.pins'
const PINS_PATH = '/api/prefs/watchlist_pins'

/** Pinned symbols first (in pin order), then the rest in list order. Pure. */
export function orderWithPins(symbols: string[], pins: string[]): string[] {
  const set = new Set(symbols)
  const head = pins.filter((p, i) => set.has(p) && pins.indexOf(p) === i)
  const hs = new Set(head)
  return [...head, ...symbols.filter((s) => !hs.has(s))]
}
export function togglePin(pins: string[], s: string): string[] {
  const u = normSymbol(s)
  return pins.includes(u) ? pins.filter((p) => p !== u) : [...pins, u]
}

const pinSubs = new Set<() => void>()
let pinState: string[] = (() => { try { const v = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] } })()
let pinTimer: ReturnType<typeof setTimeout> | undefined
let pinsLoaded = false

function setPins(next: string[]): void {
  pinState = next
  try { localStorage.setItem(PINS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  pinSubs.forEach((f) => f())
  clearTimeout(pinTimer)
  pinTimer = setTimeout(() => { void api(PINS_PATH, { method: 'PUT', json: { json: pinState } }).catch(() => undefined) }, 400)
}
function loadPinsOnce(): void {
  if (pinsLoaded) return
  pinsLoaded = true
  void api<{ json: unknown }>(PINS_PATH).then((r) => {
    if (Array.isArray(r.json)) { pinState = (r.json as unknown[]).filter((x): x is string => typeof x === 'string'); try { localStorage.setItem(PINS_KEY, JSON.stringify(pinState)) } catch { /* ignore */ } pinSubs.forEach((f) => f()) }
    else if (pinState.length) void api(PINS_PATH, { method: 'PUT', json: { json: pinState } }).catch(() => undefined)
  }).catch(() => undefined)
}
export const getPins = (): string[] => pinState
export function usePins(): { pins: string[]; toggle: (s: string) => void } {
  const pins = useSyncExternalStore((f) => { pinSubs.add(f); loadPinsOnce(); return () => { pinSubs.delete(f) } }, () => pinState, () => pinState)
  const toggle = useCallback((s: string) => setPins(togglePin(pinState, s)), [])
  return { pins, toggle }
}
