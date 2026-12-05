import { useLayoutEffect, useRef, useState } from 'react'
import { useApp } from '../../lib/AppContext'
import { IconPlus } from '../icons'
import { IconMore } from '../shellIcons'
import { Menu } from '../topbar/Menu'

/** Watchlist tabs (text + one sliding underline). Double-click a tab or use its menu to rename or delete. */
export function ListTabs() {
  const { watchlists, activeListId, setActiveList, createList, renameList, deleteList } = useApp()
  const [editing, setEditing] = useState<{ id: number; value: string } | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false)
  const key = `${activeListId}|${watchlists.map((l) => l.name).join('|')}|${editing?.id ?? ''}|${adding != null}`

  useLayoutEffect(() => {
    const w = wrap.current
    if (!w) return
    const measure = () => {
      const el = w.querySelector<HTMLElement>('[data-active="true"]')
      if (!el) { setInd(null); return }
      setInd((p) => (p && p.x === el.offsetLeft && p.w === el.offsetWidth ? p : { x: el.offsetLeft, w: el.offsetWidth }))
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(w)
    return () => ro.disconnect()
  }, [key])
  useLayoutEffect(() => { if (ind && !ready) { const id = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(id) } }, [ind, ready])

  const commit = () => { if (editing) { const nm = editing.value.trim(); if (nm) renameList(editing.id, nm) } setEditing(null) }
  const last = watchlists.length <= 1

  return (
    <div className="relative min-w-0 flex-1 h-full overflow-x-auto no-scrollbar" role="tablist" aria-label="Watchlists">
      <div ref={wrap} className="relative flex items-stretch h-full w-max min-w-full pl-2 pr-2">
        {watchlists.map((l) => {
          const active = l.id === activeListId
          if (editing?.id === l.id) {
            return (
              <span key={l.id} className="flex items-center px-1" data-active={active}>
                <input autoFocus value={editing.value} maxLength={28} aria-label="List name" spellCheck={false}
                  onChange={(e) => setEditing({ id: l.id, value: e.target.value })} onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setEditing(null) }} onBlur={commit}
                  className="w-[110px] rounded-ctl border border-accent bg-transparent px-2 py-0.5 text-t13 text-ink outline-none" />
              </span>
            )
          }
          return (
            <span key={l.id} data-active={active} className="relative flex items-stretch shrink-0">
              <button type="button" role="tab" aria-selected={active} title="Double-click to rename"
                onClick={() => setActiveList(l.id)} onDoubleClick={() => { setActiveList(l.id); setEditing({ id: l.id, value: l.name }) }}
                className={`pl-2.5 ${active ? 'pr-1' : 'pr-2.5'} text-t13 font-medium whitespace-nowrap transition-colors ${active ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
                {l.name}
              </button>
              {active && (
                <Menu width={200} label={`${l.name} options`} trigger={({ open }) => (
                  <button type="button" aria-label={`${l.name} options`} aria-expanded={open} className="self-center w-6 h-6 mr-1 rounded-md inline-flex items-center justify-center text-ink-3 hover:text-ink hover:bg-hover/[.07]"><IconMore size={14} /></button>
                )}>
                  {(close) => (
                    <div className="p-1.5">
                      <button type="button" className="w-full text-left px-2.5 h-8 rounded-ctl text-t13 hover:bg-hover/[.07]" onClick={() => { close(); setEditing({ id: l.id, value: l.name }) }}>Rename list</button>
                      <button type="button" disabled={last} title={last ? 'The last list cannot be deleted' : undefined}
                        className="w-full text-left px-2.5 h-8 rounded-ctl text-t13 text-loss hover:bg-loss/10 disabled:opacity-40 disabled:pointer-events-none"
                        onClick={() => { if (!l.symbols.length || window.confirm(`Delete "${l.name}" and its ${l.symbols.length} symbols?`)) { deleteList(l.id); close() } }}>Delete list</button>
                    </div>
                  )}
                </Menu>
              )}
            </span>
          )
        })}
        {adding != null ? (
          <span className="flex items-center px-1">
            <input autoFocus value={adding} maxLength={28} placeholder="List name" aria-label="New list name" spellCheck={false}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { createList(adding); setAdding(null) } else if (e.key === 'Escape') setAdding(null) }}
              onBlur={() => { if (adding.trim()) createList(adding); setAdding(null) }}
              className="w-[110px] rounded-ctl border border-accent bg-transparent px-2 py-0.5 text-t13 text-ink placeholder:text-ink-3 outline-none" />
          </span>
        ) : (
          <button type="button" onClick={() => setAdding('')} aria-label="New list" title="New list" className="shrink-0 inline-flex items-center px-2.5 text-ink-3 hover:text-ink transition-colors"><IconPlus size={13} /></button>
        )}
        <span aria-hidden className="absolute bottom-0 left-0 h-[2px] pointer-events-none bg-accent" style={{ width: ind ? ind.w - 20 : 0, transform: `translateX(${(ind?.x ?? 0) + 10}px)`, opacity: ind ? 1 : 0, transition: ready ? 'transform .22s var(--ease), width .22s var(--ease), opacity .12s' : 'none' }} />
      </div>
    </div>
  )
}
