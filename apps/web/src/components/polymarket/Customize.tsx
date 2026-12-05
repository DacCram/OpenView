import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { P, type PolyEvent, type PolyPin, type PolySearchResult } from '../../lib/apiV4'
import { IconX } from '../icons'
import { IconDown, IconGrip, IconUp } from '../shellIcons'
import { monthLabel } from './computeLogic'
import { moveById, type PolyPinsApi } from './usePolyPins'

export function pinTitle(p: PolyPin): string {
  if (p.kind === 'compute') {
    const chip = typeof p.config.chip === 'string' ? p.config.chip : 'B300'
    return `GPU compute, ${chip}${typeof p.config.month === 'string' ? ' ' + monthLabel(p.config.month) : ''}`
  }
  if (p.kind === 'fomc') return 'Next FOMC decision'
  return typeof p.config.title === 'string' ? p.config.title : (p.ref ?? 'Market').replace(/-/g, ' ')
}

/** Dialog to reorder, remove and add Polymarket markets (search, or paste a polymarket.com link or slug). */
export function Customize({ pins, onClose }: { pins: PolyPinsApi; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<PolySearchResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const list = pins.pins

  useEffect(() => {
    box.current?.focus()
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [onClose])
  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) { setResults(null); return }
    let alive = true
    setSearching(true)
    const id = setTimeout(() => {
      api<{ results: PolySearchResult[] }>(P.polySearch(t)).then((r) => { if (alive) { setResults(r.results ?? []); setNote(null) } })
        .catch((e) => { if (alive) { setResults([]); setNote(e instanceof Error ? `Search failed: ${e.message}` : 'Search failed') } })
        .finally(() => { if (alive) setSearching(false) })
    }, 250)
    return () => { alive = false; clearTimeout(id) }
  }, [q])

  const has = (slug: string) => list.some((p) => p.kind === 'event' && p.ref === slug)
  const addEvent = async (slug: string, title: string) => {
    setBusy(slug)
    try { await pins.add('event', slug, { title }); setNote(null) } catch { /* surfaced by onError */ } finally { setBusy(null) }
  }
  const addPasted = async () => {
    const v = paste.trim()
    if (!v) return
    setBusy('paste'); setNote(null)
    try {
      const ev = await api<PolyEvent>(P.polyEvent(v))
      if (has(ev.slug)) setNote('That market is already on your list.')
      else { await pins.add('event', ev.slug, { title: ev.title }); setPaste('') }
    } catch (e) { setNote(e instanceof Error ? `Could not find that market: ${e.message}` : 'Could not find that market') } finally { setBusy(null) }
  }
  const drop = (to: number) => {
    if (drag == null || drag === to) { setDrag(null); return }
    const ids = list.map((p) => p.id), from = ids.indexOf(drag)
    if (from >= 0) { ids.splice(to, 0, ids.splice(from, 1)[0]); pins.reorder(ids) }
    setDrag(null)
  }
  const hasKind = (k: PolyPin['kind']) => list.some((p) => p.kind === k)

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-canvas/70 backdrop-blur-[2px] fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Customize prediction markets" className="popover pop-in w-full max-w-lg max-h-[90dvh] overflow-y-auto outline-none rounded-b-none sm:rounded-b-[var(--radius-card)]">
        <div className="flex items-center justify-between px-5 h-12 border-b border-line sticky top-0 bg-pop z-10">
          <h2 className="text-t15 font-semibold">Customize markets</h2>
          <button type="button" onClick={onClose} className="text-t12 text-ink-2 hover:text-ink px-2 h-7 rounded-ctl hover:bg-hover/[.07]">Done</button>
        </div>

        <div className="px-5 pt-4">
          <h3 className="text-t13 font-medium mb-2">On your home page</h3>
          {list.length === 0 && <p className="text-t13 text-ink-3 py-2">Nothing pinned yet. Search below or paste a Polymarket link.</p>}
          <ul>
            {list.map((p, i) => (
              <li key={p.id} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(p.id)); setDrag(p.id) }}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); drop(i) }} onDragEnd={() => setDrag(null)}
                className={`flex items-center gap-2 h-10 border-b border-line ${drag === p.id ? 'opacity-40' : ''}`}>
                <span className="text-ink-3 drag-handle cursor-grab" aria-hidden><IconGrip /></span>
                <span className="flex-1 min-w-0 text-t13 truncate">{pinTitle(p)}</span>
                <button type="button" aria-label={`Move ${pinTitle(p)} up`} disabled={i === 0} onClick={() => pins.reorder(moveById(list, p.id, -1).map((x) => x.id))} className="lift w-7 h-7 rounded-ctl inline-flex items-center justify-center text-ink-2 disabled:opacity-30 disabled:pointer-events-none"><IconUp /></button>
                <button type="button" aria-label={`Move ${pinTitle(p)} down`} disabled={i === list.length - 1} onClick={() => pins.reorder(moveById(list, p.id, 1).map((x) => x.id))} className="lift w-7 h-7 rounded-ctl inline-flex items-center justify-center text-ink-2 disabled:opacity-30 disabled:pointer-events-none"><IconDown /></button>
                <button type="button" aria-label={`Remove ${pinTitle(p)}`} onClick={() => pins.remove(p.id)} className="lift w-7 h-7 rounded-ctl inline-flex items-center justify-center text-ink-3 hover:text-loss"><IconX size={12} /></button>
              </li>
            ))}
          </ul>
          {(!hasKind('compute') || !hasKind('fomc')) && (
            <div className="flex flex-wrap gap-2 mt-3">
              {!hasKind('compute') && <button type="button" className="btn" disabled={busy === 'compute'} onClick={() => { setBusy('compute'); pins.add('compute', null, { chip: 'B300', month: '2026-12' }).catch(() => undefined).finally(() => setBusy(null)) }}>Add GPU compute</button>}
              {!hasKind('fomc') && <button type="button" className="btn" disabled={busy === 'fomc'} onClick={() => { setBusy('fomc'); pins.add('fomc', null, {}).catch(() => undefined).finally(() => setBusy(null)) }}>Add Fed decision</button>}
            </div>
          )}
        </div>

        <div className="px-5 pt-6 pb-5">
          <h3 className="text-t13 font-medium mb-2">Add a market</h3>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Polymarket" aria-label="Search Polymarket" spellCheck={false} className="input w-full !py-2 text-t13" />
          {searching && <p className="text-t12 text-ink-3 mt-2">Searching</p>}
          {results && !searching && results.length === 0 && <p className="text-t12 text-ink-3 mt-2">No markets matched.</p>}
          {results && results.length > 0 && (
            <ul className="mt-2">
              {results.slice(0, 6).map((r) => (
                <li key={r.slug} className="flex items-center gap-3 py-2 border-b border-line">
                  <div className="min-w-0 flex-1"><div className="text-t13 truncate" title={r.title}>{r.title}</div>{r.volume != null && <div className="text-t11 text-ink-3 num">Volume ${Math.round(r.volume).toLocaleString('en-US')}</div>}</div>
                  <button type="button" className="btn shrink-0" disabled={has(r.slug) || busy === r.slug} onClick={() => addEvent(r.slug, r.title)}>{has(r.slug) ? 'Added' : 'Add market'}</button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex gap-2">
            <input value={paste} onChange={(e) => setPaste(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void addPasted() }} placeholder="Paste a polymarket.com link or slug" aria-label="Polymarket link or slug" spellCheck={false} className="input flex-1 !py-2 text-t13" />
            <button type="button" className="btn shrink-0" disabled={!paste.trim() || busy === 'paste'} onClick={() => void addPasted()}>Add market</button>
          </div>
          {note && <p className="text-t12 text-ink-2 mt-2" role="status">{note}</p>}
        </div>
      </div>
    </div>
  )
}
