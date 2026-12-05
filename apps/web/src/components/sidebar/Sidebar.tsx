import { useEffect, useRef, useState } from 'react'
import { useMedia } from '../../lib/hooks'
import { Splitter, useSplit } from '../Splitter'
import { SidebarBody } from './SidebarBody'
import { setSheetOpen, useSheetOpen, useSidebarOpen } from './sidebarState'

export const SIDEBAR_DEFAULT = 300, SIDEBAR_MIN = 240, SIDEBAR_MAX = 520

/** Global right sidebar. md+: resizable (`ov.sidebar.width`), collapsible with `]` (`ov.sidebar.open`). Below 768px: a bottom sheet opened from the top bar. */
export function Sidebar() {
  const desktop = useMedia('(min-width: 768px)')
  return desktop ? <DesktopSidebar /> : <MobileSheet />
}

function DesktopSidebar() {
  const open = useSidebarOpen()
  const [w, setW] = useSplit('ov.sidebar.width', SIDEBAR_DEFAULT, SIDEBAR_MIN, SIDEBAR_MAX)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    if (!dragging) return
    const up = () => setDragging(false)
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
    return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up) }
  }, [dragging])

  return (
    <aside aria-label="Watchlists" aria-hidden={!open} inert={!open} className="relative z-20 shrink-0 h-full"
      style={{ width: open ? w + 1 : 0, transition: dragging ? 'none' : 'width .24s var(--ease)' }}>
      <div className="absolute inset-0 overflow-hidden bg-panel">
        <div className="h-full min-w-0 ml-px" style={{ width: w }}><SidebarBody width={w} /></div>
      </div>
      {open && (
        <div onPointerDownCapture={() => setDragging(true)} className="absolute left-0 inset-y-0 flex">
          <Splitter axis="x" invert label="Resize sidebar" onDrag={(dx) => setW((v) => v + dx)} onReset={() => setW(SIDEBAR_DEFAULT)} />
        </div>
      )}
    </aside>
  )
}

function MobileSheet() {
  const open = useSheetOpen()
  const [dy, setDy] = useState(0)
  const start = useRef<number | null>(null)
  const [everOpen, setEverOpen] = useState(false)
  useEffect(() => { if (open) setEverOpen(true) }, [open])
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheetOpen(false) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open])
  useEffect(() => () => setSheetOpen(false), [])
  const end = () => { if (start.current == null) return; start.current = null; if (dy > 80) setSheetOpen(false); setDy(0) }

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50" style={{ opacity: open ? 1 : 0, pointerEvents: open ? 'auto' : 'none', transition: 'opacity .2s' }} onClick={() => setSheetOpen(false)} aria-hidden />
      <section role="dialog" aria-label="Watchlists" aria-hidden={!open} inert={!open}
        className="fixed inset-x-0 bottom-0 z-40 h-[72dvh] flex flex-col rounded-t-[16px] bg-pop border border-line-strong border-b-0 shadow-pop"
        style={{ transform: open ? `translateY(${dy}px)` : 'translateY(105%)', transition: start.current != null ? 'none' : 'transform .3s cubic-bezier(.2,.8,.2,1)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <div className="shrink-0 pt-2 pb-1 flex justify-center touch-none cursor-grab"
          onPointerDown={(e) => { start.current = e.clientY; (e.target as HTMLElement).setPointerCapture(e.pointerId) }}
          onPointerMove={(e) => { if (start.current != null) setDy(Math.max(0, e.clientY - start.current)) }} onPointerUp={end} onPointerCancel={end}>
          <span className="w-10 h-1 rounded-full bg-hover/25" />
        </div>
        <div className="flex-1 min-h-0">{everOpen && <SidebarBody width={380} />}</div>
      </section>
    </>
  )
}
