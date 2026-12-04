import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type SearchResult } from '../lib/api'
import { useApp } from '../lib/AppContext'
import { Avatar } from './ui'

export function Spotlight() {
  const { searchOpen, setSearchOpen, addSymbol, watchlist, setPeek } = useApp()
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
      else if (e.key === 'Escape') setSearchOpen(false)
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [searchOpen, setSearchOpen])

  useEffect(() => { if (searchOpen) { setQ(''); setRes([]); setErr(null); setTimeout(() => input.current?.focus(), 30) } }, [searchOpen])

  useEffect(() => {
    const t = q.trim()
    if (!t) { setRes([]); return }
    setBusy(true)
    const id = setTimeout(async () => {
      try { const r = await api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(t)}`); setRes(r.results.slice(0, 10)); setIdx(0); setErr(null) }
      catch (e) { setErr(e instanceof Error ? e.message : 'Search failed') }
      finally { setBusy(false) }
    }, 200)
    return () => clearTimeout(id)
  }, [q])

  if (!searchOpen) return null
  const go = (s: string) => { setSearchOpen(false); setPeek(s); nav(`/charts/${encodeURIComponent(s)}`) }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, res.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { const r = res[idx]; if (r) go(r.symbol); else if (q.trim()) go(q.trim().toUpperCase()) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/50 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) setSearchOpen(false) }}>
      <div className="glass-card w-full max-w-xl overflow-hidden">
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search stocks, ETFs, crypto, indices…"
          className="w-full bg-transparent px-6 py-5 text-lg outline-none placeholder:text-white/35 border-b border-white/10" />
        <div className="max-h-[50vh] overflow-y-auto scroll-thin p-2">
          {err && <div className="p-4 text-[13px] text-white/50">{err}</div>}
          {!err && !res.length && <div className="p-4 text-[13px] text-white/40">{busy ? 'Searching…' : q ? 'No results. Press Enter to open as a symbol.' : 'Type to search. Enter opens the chart.'}</div>}
          {res.map((r, i) => (
            <div key={r.symbol + i} onMouseEnter={() => setIdx(i)} onClick={() => go(r.symbol)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-full cursor-pointer ${i === idx ? 'bg-white/10' : ''}`}>
              <Avatar symbol={r.symbol} size={32} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[14px]">{r.symbol}</div>
                <div className="text-[12px] text-white/45 truncate">{r.name}</div>
              </div>
              <span className="text-[11px] text-white/35">{r.exchange} · {r.type}</span>
              <button className="btn !py-1 !px-3" disabled={watchlist.includes(r.symbol)} onClick={(e) => { e.stopPropagation(); addSymbol(r.symbol) }}>
                {watchlist.includes(r.symbol) ? 'Watching' : '+ Watch'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
