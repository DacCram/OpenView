import { cloneElement, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Small anchored popover (portal + fixed positioning, so backdrop-filtered headers can't clip or re-anchor it).
 * `trigger` receives open state and must spread `{ onClick, 'aria-expanded' }`; children may be a node or `(close) => node`.
 */
export function Menu({ trigger, children, width = 280, align = 'right', label }: {
  trigger: (p: { open: boolean; toggle: () => void }) => ReactElement<{ onClick?: () => void }>
  children: ReactNode | ((close: () => void) => ReactNode)
  width?: number
  align?: 'left' | 'right'
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; w: number }>({ top: 0, left: 0, w: width })
  const close = useCallback(() => setOpen(false), [])
  const toggle = useCallback(() => setOpen((o) => !o), [])

  const place = useCallback(() => {
    const r = anchor.current?.getBoundingClientRect()
    if (!r) return
    const w = Math.min(width, window.innerWidth - 16)
    const raw = align === 'right' ? r.right - w : r.left
    setPos({ top: Math.round(r.bottom + 6), left: Math.round(Math.max(8, Math.min(raw, window.innerWidth - w - 8))), w })
  }, [align, width])

  useLayoutEffect(() => { if (open) place() }, [open, place])
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node
      if (pop.current?.contains(t) || anchor.current?.contains(t)) return
      setOpen(false)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', down)
    window.addEventListener('touchstart', down)
    window.addEventListener('keydown', key)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('mousedown', down); window.removeEventListener('touchstart', down)
      window.removeEventListener('keydown', key); window.removeEventListener('resize', place)
    }
  }, [open, place])

  const t = trigger({ open, toggle })
  return (
    <>
      <span ref={anchor} className="inline-flex">{isValidElement(t) ? cloneElement(t, { onClick: toggle }) : t}</span>
      {open && createPortal(
        <div ref={pop} role="dialog" aria-label={label} className="popover pop-in fixed z-[80] overflow-hidden" style={{ top: pos.top, left: pos.left, width: pos.w }}>
          {typeof children === 'function' ? children(close) : children}
        </div>, document.body)}
    </>
  )
}
