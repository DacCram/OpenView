import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { portalRoot } from '../../lib/chart/portal'

interface TipProps {
  label: string
  /** keyboard shortcut badge, e.g. "Alt I" */
  kbd?: string
  side?: 'bottom' | 'top' | 'right'
  disabled?: boolean
  children: ReactNode
}

/** Fast custom tooltip (rendered in a portal so scrolling toolbars never clip it). */
export function Tip({ label, kbd, side = 'bottom', disabled, children }: TipProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)

  const hide = useCallback(() => { clearTimeout(timer.current); setPos(null) }, [])
  const show = useCallback(() => {
    if (disabled) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const r = ref.current?.getBoundingClientRect()
      if (!r || r.width === 0) return
      if (side === 'right') setPos({ x: r.right + 8, y: r.top + r.height / 2 })
      else if (side === 'top') setPos({ x: r.left + r.width / 2, y: r.top - 8 })
      else setPos({ x: r.left + r.width / 2, y: r.bottom + 8 })
    }, 70)
  }, [disabled, side])
  useEffect(() => () => clearTimeout(timer.current), [])

  const style: React.CSSProperties & Record<string, string | number> =
    side === 'right'
      ? { left: pos?.x ?? 0, top: pos?.y ?? 0, '--tx': '0px', '--ty': '-50%', transform: 'translateY(-50%)' }
      : side === 'top'
        ? { left: Math.min(Math.max(pos?.x ?? 0, 70), window.innerWidth - 70), top: pos?.y ?? 0, '--tx': '-50%', '--ty': '-100%', transform: 'translate(-50%,-100%)' }
        : { left: Math.min(Math.max(pos?.x ?? 0, 70), window.innerWidth - 70), top: pos?.y ?? 0, '--tx': '-50%', '--ty': '0px', transform: 'translateX(-50%)' }

  return (
    <span ref={ref} className="inline-flex" onMouseEnter={show} onMouseLeave={hide} onFocus={(e) => { if ((e.target as HTMLElement).matches?.(':focus-visible')) show() }} onBlur={hide} onPointerDown={hide} onClick={hide}>
      {children}
      {pos && createPortal(
        <div className="cv-tip" role="tooltip" style={style}>
          {label}
          {kbd && <span className="cv-kbd">{kbd}</span>}
        </div>,
        portalRoot(),
      )}
    </span>
  )
}
export default Tip
