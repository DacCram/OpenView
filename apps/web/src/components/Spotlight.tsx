import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type SearchResult } from '../lib/api'
import { loadRecent, mergeResults, resolveAlias, saveRecent, searchAliases, type RecentItem, type SearchRow } from '../lib/aliases'
import { useApp } from '../lib/AppContext'
import { TickerLogo } from './TickerLogo'
import { IconSearch } from './icons'

interface Row { symbol: string; name: string; exchange?: string; group: 'Recent' | 'Watchlist' | 'Results' }

/** Global search: instant alias matches (Google -> GOOGL) merged with debounced /api/search. Opens with / or Ctrl/Cmd K (see lib/shortcuts.ts). */
export function Spotlight() {
  const { searchOpen, setSearchOpen, addSymbol, watchlist, setPeek, quotes } = useApp()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [remote, setRemote] = useState<SearchResult[]>([])
  const [idx, setIdx] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [recent, setRecent] = useState<RecentItem[]>([])
  const input = useRef<HTMLInputElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (searchOpen) {
      returnFocus.current = document.activeElement as HTMLElement | null
      setQ(''); setRemote([]); setErr(null); setIdx(0); setRecent(loadRecent())
      const id = setTimeout(() => input.current?.focus(), 20)
      return () => clearTimeout(id)
    }
    returnFocus.current?.focus?.()
  }, [searchOpen])

  useEffect(() => {
    const t = q.trim()
    if (!t) { setRemote([]); setBusy(false); setErr(null); return }
    setBusy(true)
    let alive = true
    const id = setTimeout(async () => {
      try {
        const r = await api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(t)}`)
        if (alive) { setRemote(r.results ?? []); setErr(null) }
      } catch (e) { if (alive) { setRemote([]); setErr(e instanceof Error ? e.message : 'Search failed') } }
      finally { if (alive) setBusy(false) }
    }, 150)
    return () => { alive = false; clearTimeout(id) }
  }, [q])

  const rows: Row[] = useMemo(() => {
    const t = q.trim()
    if (t) {
      const merged: SearchRow[] = mergeResults(searchAliases(t, 6), remote, 9)
      return merged.map((r) => ({ symbol: r.symbol, name: r.name, exchange: r.exchange, group: 'Results' as const }))
    }
    const seen = new Set<string>()
    const out: Row[] = []
    for (const r of recent) { seen.add(r.symbol); out.push({ symbol: r.symbol, name: r.name, group: 'Recent' }) }
    for (const s of watchlist) { if (out.length >= 10) break; if (!seen.has(s)) out.push({ symbol: s, name: quotes[s]?.name ?? '', group: 'Watchlist' }) }
    return out
  }, [q, remote, recent, watchlist, quotes])
  useEffect(() => { setIdx(0) }, [q])

  if (!searchOpen) return null
  const close = () => setSearchOpen(false)
  const go = (s: string, name = '') => { saveRecent({ symbol: s, name }); close(); setPeek(s); nav(`/c/${encodeURIComponent(s.toUpperCase())}`) }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Enter') {
      e.preventDefault()
      const r = rows[idx]
      if (r) go(r.symbol, r.name)
      else if (q.trim()) go(resolveAlias(q) ?? q.trim().replace(/\s+/g, '').toUpperCase())
    }
  }
  const empty = !rows.length
  let lastGroup = ''

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] md:pt-[12vh] px-3 bg-canvas/70 backdrop-blur-[2px] fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="popover pop-in w-full max-w-xl overflow-hidden" role="dialog" aria-modal="true" aria-label="Search">
        <div className="flex items-center gap-3 px-4 border-b border-line">
          <IconSearch size={16} className="text-ink-3 shrink-0" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search a company, ticker, index or coin" spellCheck={false} autoComplete="off"
            role="combobox" aria-expanded aria-controls="ov-search-list" aria-activedescendant={rows[idx] ? `ov-s-${idx}` : undefined} aria-label="Search"
            className="w-full bg-transparent py-3.5 text-t15 outline-none placeholder:text-ink-3" />
          <kbd className="kbd shrink-0">Esc</kbd>
        </div>
        <div id="ov-search-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
          {empty && (
            <div className="px-3 py-4 text-t13 text-ink-3">
              {q.trim() ? (busy ? 'Searching' : err ? `Search is unavailable (${err}). Press Enter to open ${q.trim().toUpperCase()}.` : `No matches. Press Enter to open ${q.trim().toUpperCase()}.`) : 'Start typing, for example Nvidia or S&P 500.'}
            </div>
          )}
          {rows.map((r, i) => {
            const head = r.group !== lastGroup && !(q.trim())
            lastGroup = r.group
            const watched = watchlist.includes(r.symbol)
            return (
              <div key={`${r.group}${r.symbol}`}>
                {head && <div className="px-3 pt-2 pb-1 text-t12 text-ink-3">{r.group}</div>}
                <div id={`ov-s-${i}`} role="option" aria-selected={i === idx} onMouseMove={() => { if (idx !== i) setIdx(i) }} onClick={() => go(r.symbol, r.name)}
                  className={`group flex items-center gap-3 px-3 h-11 rounded-ctl cursor-pointer transition-colors duration-100 ${i === idx ? 'bg-hover/[.08]' : ''}`}>
                  <TickerLogo symbol={r.symbol} name={r.name} size={26} />
                  <span className="w-[76px] shrink-0 text-t13 font-semibold truncate">{r.symbol.replace(/^\^/, '')}</span>
                  <span className="min-w-0 flex-1 text-t13 text-ink-2 truncate">{r.name}</span>
                  {r.exchange && <span className="shrink-0 hidden sm:inline-block text-t11 text-ink-3 border border-line rounded px-1.5 leading-[18px]">{r.exchange}</span>}
                  <button type="button" tabIndex={-1} disabled={watched} onClick={(e) => { e.stopPropagation(); addSymbol(r.symbol) }}
                    className={`shrink-0 text-t12 px-2 h-6 rounded-full border border-line text-ink-2 hover:text-ink hover:border-line-strong disabled:opacity-50 ${i === idx ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity`}>
                    {watched ? 'Watching' : 'Watch'}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
        <div className="flex items-center gap-4 px-4 h-9 border-t border-line text-t11 text-ink-3">
          <span><kbd className="kbd">{'↑'}</kbd> <kbd className="kbd">{'↓'}</kbd> move</span>
          <span><kbd className="kbd">Enter</kbd> open chart</span>
        </div>
      </div>
    </div>
  )
}
