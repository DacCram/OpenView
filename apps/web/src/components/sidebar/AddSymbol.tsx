import { useEffect, useRef, useState } from 'react'
import { api, type SearchResult } from '../../lib/api'
import { mergeResults, resolveAlias, searchAliases, type SearchRow } from '../../lib/aliases'
import { useApp } from '../../lib/AppContext'
import { TickerLogo } from '../TickerLogo'

/** Add a symbol to the active list. Understands names (Google -> GOOGL) and searches the API. */
export function AddSymbol() {
  const { addSymbol, watchlist } = useApp()
  const [val, setVal] = useState('')
  const [remote, setRemote] = useState<SearchResult[]>([])
  const [idx, setIdx] = useState(0)
  const [focus, setFocus] = useState(false)
  const box = useRef<HTMLFormElement>(null)

  useEffect(() => {
    const t = val.trim()
    if (!t) { setRemote([]); return }
    let alive = true
    const id = setTimeout(async () => {
      try { const r = await api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(t)}`); if (alive) setRemote(r.results ?? []) } catch { if (alive) setRemote([]) }
    }, 180)
    return () => { alive = false; clearTimeout(id) }
  }, [val])
  useEffect(() => {
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setFocus(false) }
    document.addEventListener('mousedown', f)
    return () => document.removeEventListener('mousedown', f)
  }, [])

  const rows: SearchRow[] = val.trim() ? mergeResults(searchAliases(val, 4), remote, 6) : []
  useEffect(() => { setIdx(0) }, [val])
  const add = (s: string) => { addSymbol(s); setVal(''); setRemote([]) }
  const open = focus && rows.length > 0
  return (
    <form ref={box} className="relative px-3 py-2.5 shrink-0 border-t border-line"
      onSubmit={(e) => { e.preventDefault(); const r = rows[idx]; if (open && r) add(r.symbol); else if (val.trim()) add(resolveAlias(val) ?? val.trim().toUpperCase()) }}>
      {open && (
        <div className="popover pop-in absolute left-3 right-3 bottom-full mb-1 p-1 z-20 max-h-[40vh] overflow-y-auto" style={{ transformOrigin: 'bottom' }}>
          {rows.map((r, i) => (
            <button type="button" key={r.symbol} onMouseEnter={() => setIdx(i)} onClick={() => add(r.symbol)}
              className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left ${i === idx ? 'bg-hover/[.08]' : ''}`}>
              <TickerLogo symbol={r.symbol} name={r.name} size={22} />
              <div className="min-w-0 flex-1"><div className="text-t13 font-semibold leading-tight">{r.symbol.replace(/^\^/, '')}</div><div className="text-t11 text-ink-3 truncate leading-tight">{r.name}</div></div>
              <span className="text-t11 text-ink-3">{watchlist.includes(r.symbol) ? 'Added' : r.exchange}</span>
            </button>
          ))}
        </div>
      )}
      <input className="w-full min-w-0 rounded-ctl border border-line bg-transparent px-2.5 h-8 text-t13 text-ink placeholder:text-ink-3 outline-none transition-colors hover:border-line-strong focus:border-accent"
        placeholder="Add a symbol or company" value={val} autoComplete="off" spellCheck={false} aria-label="Add a symbol to this list"
        onFocus={() => setFocus(true)} onChange={(e) => { setVal(e.target.value); setFocus(true) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setIdx((i) => Math.min(i + 1, rows.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setIdx((i) => Math.max(i - 1, 0)) }
          else if (e.key === 'Escape') { setFocus(false); (e.target as HTMLInputElement).blur() }
        }} />
    </form>
  )
}
