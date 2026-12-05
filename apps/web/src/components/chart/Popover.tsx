import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { portalRoot } from '../../lib/chart/portal'

interface PopoverProps {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  children: ReactNode
  width?: number
  align?: 'start' | 'end'
  /** open above the anchor (bottom bars) */
  side?: 'bottom' | 'top'
  className?: string
}

/** Anchored dropdown rendered in a portal (safe inside horizontally scrolling toolbars). Closes on outside click / Esc. */
export function Popover({ open, anchorRef, onClose, children, width = 320, align = 'start', side = 'bottom', className = '' }: PopoverProps) {
  const el = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ left: number; top?: number; bottom?: number; width: number; maxH: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) { setBox(null); return }
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect()
      if (!a) return
      const vw = window.innerWidth, vh = window.innerHeight
      const w = Math.min(width, vw - 16)
      const left = Math.max(8, Math.min(align === 'end' ? a.right - w : a.left, vw - w - 8))
      if (side === 'top') { setBox({ left, bottom: vh - a.top + 8, width: w, maxH: Math.max(160, a.top - 20) }); return }
      const top = a.bottom + 8
      setBox({ left, top, width: w, maxH: Math.max(160, vh - top - 12) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, anchorRef, width, align, side])

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (el.current?.contains(t) || anchorRef.current?.contains(t)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key) }
  }, [open, onClose, anchorRef])

  if (!open || !box) return null
  return createPortal(
    <div ref={el} className={`cv-pop ${className}`} role="dialog" style={{ left: box.left, top: box.top, bottom: box.bottom, width: box.width, maxHeight: box.maxH }}>
      {children}
    </div>,
    portalRoot(),
  )
}
export default Popover
