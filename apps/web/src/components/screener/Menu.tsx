import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Small anchored popover: trigger button + panel. Closes on outside pointer-down and Esc; focus returns to the trigger. */
export function Menu({ label, children, align = 'left', className = '', panelClass = '', title, active }: {
  label: ReactNode; children: ReactNode | ((close: () => void) => ReactNode); align?: 'left' | 'right'; className?: string; panelClass?: string; title?: string; active?: boolean
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [open])
  const close = () => setOpen(false)
  return (
    <div ref={root} className="relative inline-block">
      <button ref={btn} type="button" title={title} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={`btn ${active ? '!border-accent/50' : ''} ${className}`}>
        {label}
        <svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden className="text-ink-3"><path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className={`popover pop-in absolute z-40 mt-1.5 min-w-[200px] max-w-[calc(100vw-24px)] p-2 ${align === 'right' ? 'right-0' : 'left-0'} ${panelClass}`}>
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  )
}
