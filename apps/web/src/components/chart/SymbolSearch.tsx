import { useEffect, useRef, useState } from 'react'
import { api, type SearchResult } from '../../lib/api'
import { IcSearch } from './Icons'

interface Props {
  onPick: (symbol: string, name?: string) => void
  placeholder?: string
  /** symbols to hide from results */
  exclude?: string[]
  autoFocus?: boolean
}

/** Symbol search box backed by /api/search. Enter picks the first result (or the typed symbol if the API is down). */
export function SymbolSearch({ onPick, placeholder = 'Search symbol', exclude = [], autoFocus = true }: Props) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<SearchResult[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => { if (autoFocus) setTimeout(() => input.current?.focus(), 30) }, [autoFocus])
  useEffect(() => {
    const t = q.trim()
    if (!t) { setRes([]); setErr(false); return }
    let alive = true
    setBusy(true)
    const id = setTimeout(() => {
      api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(t)}`)
        .then((r) => { if (alive) { setRes(r.results ?? []); setErr(false); setIdx(0) } })
        .catch(() => { if (alive) { setRes([]); setErr(true) } })
        .finally(() => { if (alive) setBusy(false) })
    }, 200)
    return () => { alive = false; clearTimeout(id) }
  }, [q])

  const shown = res.filter((r) => !exclude.includes(r.symbol.toUpperCase()))
  const pick = (s: string, n?: string) => { onPick(s.toUpperCase(), n); setQ('') }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40"><IcSearch /></span>
        <input
          ref={input} className="cv-input w-full" style={{ paddingLeft: 30 }} value={q} placeholder={placeholder} spellCheck={false}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, shown.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
            else if (e.key === 'Enter') {
              e.preventDefault()
              const r = shown[idx]
              if (r) pick(r.symbol, r.name)
              else if (q.trim() && !busy) pick(q.trim())
            }
          }}
        />
      </div>
      {err && <div className="text-[12px] text-white/45 px-1">Search unavailable. Press Enter to use the typed symbol.</div>}
      {shown.length > 0 && (
        <div className="flex flex-col max-h-60 overflow-y-auto scroll-thin">
          {shown.slice(0, 12).map((r, i) => (
            <button key={r.symbol} className="cv-pop-item" data-active={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => pick(r.symbol, r.name)}>
              <span className="cv-num font-semibold w-16 shrink-0 truncate">{r.symbol}</span>
              <span className="flex-1 min-w-0 truncate text-white/55 text-[12px]">{r.name}</span>
              <span className="text-[10.5px] text-white/35 shrink-0">{r.exchange}</span>
            </button>
          ))}
        </div>
      )}
      {!busy && q.trim() && !err && shown.length === 0 && <div className="text-[12px] text-white/45 px-1">No matches.</div>}
    </div>
  )
}
export default SymbolSearch
