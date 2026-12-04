import { useLayoutEffect, useRef, useState } from 'react'
import { useApp } from '../../lib/AppContext'
import { IcCheck, IcPlus, IcTrash } from '../dossier/dIcons'

/** Text tabs for the watchlists with one crisp sliding underline. Double-click / right-click a tab to rename or delete it. */
export function WatchlistTabs() {
  const { watchlists, activeListId, setActiveList, createList, renameList, deleteList } = useApp()
  const [editing, setEditing] = useState<{ id: number; value: string } | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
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
    void document.fonts?.ready.then(measure)
    return () => ro.disconnect()
  }, [key])
  useLayoutEffect(() => { if (ind && !ready) { const id = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(id) } }, [ind, ready])

  const commitRename = () => { if (editing) { const nm = editing.value.trim(); if (nm) renameList(editing.id, nm) } setEditing(null); setConfirm(false) }
  const lastList = watchlists.length <= 1
  const list = editing ? watchlists.find((l) => l.id === editing.id) : null

  return (
    <div className="relative min-w-0 flex-1 h-full overflow-x-auto no-scrollbar" role="group" aria-label="Watchlists">
      <div ref={wrap} className="relative flex items-stretch h-full w-max min-w-full pl-2 pr-2">
        {watchlists.map((l) => {
          const active = l.id === activeListId
          if (editing?.id === l.id) {
            return (
              <span key={l.id} className="flex items-center gap-1 px-1" data-active={active}>
                <input autoFocus value={editing.value} maxLength={28} aria-label="List name" spellCheck={false}
                  onChange={(e) => setEditing({ id: l.id, value: e.target.value })} onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); else if (e.key === 'Escape') { setEditing(null); setConfirm(false) } }}
                  onBlur={() => { if (!confirm) commitRename() }}
                  className="w-[104px] rounded-ctl border border-accent bg-transparent px-2 py-0.5 text-[12.5px] text-ink outline-none" />
                <button type="button" aria-label="Save name" title="Save" onMouseDown={(e) => e.preventDefault()} onClick={commitRename} className="w-6 h-6 rounded-md inline-flex items-center justify-center text-ink-2 hover:text-ink hover:bg-hover/[.07]"><IcCheck size={13} /></button>
                <button type="button" disabled={lastList} aria-label={lastList ? 'Cannot delete the last list' : confirm ? `Confirm delete ${list?.name}` : 'Delete list'} title={lastList ? 'Cannot delete the last list' : confirm ? 'Click again to delete' : 'Delete list'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { if (!list?.symbols.length || confirm) { deleteList(l.id); setEditing(null); setConfirm(false) } else setConfirm(true) }}
                  className={`h-6 rounded-md inline-flex items-center justify-center gap-1 px-1.5 text-[11px] disabled:opacity-30 disabled:pointer-events-none ${confirm ? 'text-loss bg-loss/10' : 'text-ink-3 hover:text-loss hover:bg-loss/10'}`}>
                  <IcTrash size={13} />{confirm && 'Delete?'}
                </button>
              </span>
            )
          }
          return (
            <button key={l.id} type="button" data-active={active} aria-current={active ? 'true' : undefined} title="Double-click to rename"
              onClick={() => setActiveList(l.id)} onDoubleClick={() => { setActiveList(l.id); setEditing({ id: l.id, value: l.name }) }}
              onContextMenu={(e) => { e.preventDefault(); setActiveList(l.id); setEditing({ id: l.id, value: l.name }) }}
              className={`shrink-0 px-2.5 text-[12.5px] font-medium whitespace-nowrap transition-colors ${active ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
              {l.name}
            </button>
          )
        })}
        {adding != null ? (
          <span className="flex items-center px-1">
            <input autoFocus value={adding} maxLength={28} placeholder="List name" aria-label="New list name" spellCheck={false}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { createList(adding); setAdding(null) } else if (e.key === 'Escape') setAdding(null) }}
              onBlur={() => { if (adding.trim()) createList(adding); setAdding(null) }}
              className="w-[104px] rounded-ctl border border-accent bg-transparent px-2 py-0.5 text-[12.5px] text-ink placeholder:text-ink-3 outline-none" />
          </span>
        ) : (
          <button type="button" onClick={() => setAdding('')} className="shrink-0 inline-flex items-center gap-1 px-2.5 text-[12px] text-ink-3 hover:text-ink transition-colors whitespace-nowrap"><IcPlus size={12} />New list</button>
        )}
        <span aria-hidden className="absolute bottom-0 left-0 h-[2px] pointer-events-none" style={{ background: 'rgb(var(--accent))', width: ind ? ind.w - 20 : 0, transform: `translateX(${(ind?.x ?? 0) + 10}px)`, opacity: ind ? 1 : 0, transition: ready ? 'transform .22s cubic-bezier(.3,.9,.3,1), width .22s cubic-bezier(.3,.9,.3,1), opacity .12s' : 'none' }} />
      </div>
    </div>
  )
}
