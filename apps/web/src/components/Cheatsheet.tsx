import { useEffect, useRef, useState } from 'react'
import { CHEATSHEET_EVENT, SHORTCUT_GROUPS } from '../lib/shortcuts'

/** `?` opens the full keyboard shortcut list. Esc or a click outside closes it. */
export function Cheatsheet() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const prev = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const f = () => setOpen((o) => !o)
    window.addEventListener(CHEATSHEET_EVENT, f)
    return () => window.removeEventListener(CHEATSHEET_EVENT, f)
  }, [])
  useEffect(() => {
    if (!open) { prev.current?.focus?.(); return }
    prev.current = document.activeElement as HTMLElement | null
    box.current?.focus()
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [open])
  if (!open) return null

  return (
    <div className="fixed inset-0 z-[60] flex items-start sm:items-center justify-center p-3 bg-canvas/70 backdrop-blur-[2px] fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false) }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" className="popover pop-in w-full max-w-2xl max-h-[88dvh] overflow-y-auto outline-none">
        <div className="flex items-center justify-between px-5 h-12 border-b border-line">
          <h2 className="text-t15 font-semibold">Keyboard shortcuts</h2>
          <button type="button" onClick={() => setOpen(false)} className="text-t12 text-ink-2 hover:text-ink px-2 h-7 rounded-ctl hover:bg-hover/[.07]">Close</button>
        </div>
        <div className="grid sm:grid-cols-2 gap-x-10 gap-y-6 p-5">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title} className={g.rows.length > 6 ? 'sm:col-span-1' : ''}>
              <h3 className="text-t12 font-medium text-ink-3 mb-2">{g.title}</h3>
              <ul>
                {g.rows.map((r) => (
                  <li key={r.label} className="flex items-center justify-between gap-4 h-8 border-b border-line last:border-b-0">
                    <span className="text-t13 text-ink-2 truncate">{r.label}</span>
                    <span className="flex items-center gap-1 shrink-0">{r.keys.map((k, i) => (
                      <span key={k} className="flex items-center gap-1">{i > 0 && <span className="text-t11 text-ink-3">or</span>}<kbd className="kbd">{k}</kbd></span>
                    ))}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
