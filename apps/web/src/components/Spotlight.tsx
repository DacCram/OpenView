import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type SearchResult } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { isTyping } from '../lib/hooks'
import { Avatar } from './ui'
import { IconSearch } from './icons'

export function Spotlight() {
  const { searchOpen, setSearchOpen, addSymbol, watchlist, setPeek, quotes } = useApp()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [res, setRes] = useState<SearchResult[]>([])
  const [idx, setIdx] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(!searchOpen) }
      else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e)) { e.preventDefault(); setSearchOpen(true) }
      else if (e.key === 'Escape' && searchOpen) setSearchOpen(false)
    }
    const open = () => setSearchOpen(true)
    window.addEventListener('keydown', f)
    window.addEventListener('ov:spotlight', open)
    return () => { window.removeEventListener('keydown', f); window.removeEventListener('ov:spotlight', open) }
  }, [searchOpen, setSearchOpen])

  useEffect(() => { if (searchOpen) { setQ(''); setRes([]); setErr(null); setIdx(0); setTimeout(() => input.current?.focus(), 30) } }, [searchOpen])

  useEffect(() => {
    const t = q.trim()
    if (!t) { setRes([]); setBusy(false); return }
    setBusy(true)
    let alive = true
    const id = setTimeout(async () => {
      try { const r = await api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(t)}`); if (alive) { setRes(r.results.slice(0, 10)); setIdx(0); setErr(null) } }
      catch (e) { if (alive) setErr(e instanceof Error ? e.message : 'Search failed') }
      finally { if (alive) setBusy(false) }
    }, 200)
    return () => { alive = false; clearTimeout(id) }
  }, [q])

  if (!searchOpen) return null
  const go = (s: string) => { setSearchOpen(false); setPeek(s); nav(`/c/${encodeURIComponent(s)}`) }
  const list: { symbol: string; name: string; meta: string }[] = q.trim()
    ? res.map((r) => ({ symbol: r.symbol, name: r.name, meta: `${r.exchange} · ${r.type}` }))
    : watchlist.slice(0, 8).map((s) => ({ symbol: s, name: quotes[s]?.name ?? '', meta: 'Watchlist' }))
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, list.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { const r = list[idx]; if (r) go(r.symbol); else if (q.trim()) go(q.trim().toUpperCase()) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] md:pt-[12vh] px-3 bg-black/55 backdrop-blur-sm fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setSearchOpen(false) }}>
      <div className="popover pop-in w-full max-w-xl overflow-hidden" style={{ borderRadius: 20 }} role="dialog" aria-label="Search symbols">
        <div className="flex items-center gap-3 px-4 border-b border-white/[.08]">
          <IconSearch size={17} className="text-white/45 shrink-0" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search stocks, ETFs, crypto, indices…" spellCheck={false} autoComplete="off"
            className="w-full bg-transparent py-3.5 text-[15px] outline-none placeholder:text-white/35" />
          <kbd className="kbd shrink-0">Esc</kbd>
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {err && <div className="p-3 text-[13px] text-white/50">{err}</div>}
          {!err && !list.length && <div className="p-3 text-[13px] text-white/40">{busy ? 'Searching…' : q ? 'No results. Press Enter to open as a symbol.' : 'Type to search. Enter opens the chart.'}</div>}
          {!q.trim() && list.length > 0 && <div className="label px-3 pt-1 pb-1">Watchlist</div>}
          {list.map((r, i) => (
            <div key={r.symbol + i} onMouseEnter={() => setIdx(i)} onClick={() => go(r.symbol)}
              className={`flex items-center gap-3 px-3 py-2 rounded-full cursor-pointer transition-colors ${i === idx ? 'bg-white/10' : ''}`}>
              <Avatar symbol={r.symbol} size={28} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[13.5px] leading-tight">{r.symbol}</div>
                <div className="text-[11.5px] text-white/45 truncate leading-tight">{r.name}</div>
              </div>
              <span className="text-[10.5px] text-white/35 hidden sm:block">{r.meta}</span>
              {q.trim() && (
                <button className="btn !py-0.5 !px-2.5 !text-[11.5px]" disabled={watchlist.includes(r.symbol)} onClick={(e) => { e.stopPropagation(); addSymbol(r.symbol) }}>
                  {watchlist.includes(r.symbol) ? 'Watching' : '+ Watch'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
