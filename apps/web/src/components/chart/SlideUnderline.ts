import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

/**
 * One 2px accent underline that slides under the child marked `[data-active="true"]` inside `wrap`.
 * Render `<span className="cv-seg-ind" style={style} />` inside the (position: relative) wrapper.
 * `dep` is any value that changes when the active child changes.
 */
export function useSlideUnderline(dep: unknown, inset = 8): { wrap: RefObject<HTMLDivElement | null>; style: CSSProperties } {
  const wrap = useRef<HTMLDivElement>(null)
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false)
  const measure = useCallback(() => {
    const w = wrap.current
    if (!w) return
    const el = w.querySelector<HTMLElement>('[data-active="true"]')
    if (!el) { setInd(null); return }
    // offsets are relative to the wrapper (it is the offsetParent); Tip wrappers are static so button offsets are direct
    const x = el.offsetLeft, wd = el.offsetWidth
    setInd((prev) => (prev && prev.x === x && prev.w === wd ? prev : { x, w: wd }))
  }, [])
  useLayoutEffect(() => {
    measure()
    const w = wrap.current
    if (!w || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(w)
    if (document.fonts?.ready) void document.fonts.ready.then(measure)
    return () => ro.disconnect()
  }, [dep, measure])
  // no slide-in from x=0 on first paint
  useEffect(() => { if (ind && !ready) { const id = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(id) } }, [ind, ready])
  return {
    wrap,
    style: { width: Math.max(0, (ind?.w ?? 0) - inset * 2), transform: `translateX(${(ind?.x ?? 0) + inset}px)`, opacity: ind ? 1 : 0, transition: ready ? undefined : 'none' },
  }
}
