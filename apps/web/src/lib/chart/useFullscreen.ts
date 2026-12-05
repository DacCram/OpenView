import { useCallback, useEffect, useState, type RefObject } from 'react'

/**
 * Full-screen toggle for an element. Uses the Fullscreen API where available; otherwise (iPhone Safari, blocked/denied)
 * `fallback` becomes true and the caller pins the element with `fixed inset-0`. `active` is true in either mode.
 */
export function useFullscreen(ref: RefObject<HTMLElement | null>): { active: boolean; fallback: boolean; toggle: () => void; exit: () => void } {
  const [native, setNative] = useState(false)
  const [fallback, setFallback] = useState(false)
  useEffect(() => {
    const on = () => setNative(!!ref.current && document.fullscreenElement === ref.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [ref])
  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined)
    setFallback(false)
  }, [])
  const toggle = useCallback(() => {
    if (native || fallback) { exit(); return }
    const el = ref.current
    if (el && typeof el.requestFullscreen === 'function' && document.fullscreenEnabled) {
      el.requestFullscreen().catch(() => setFallback(true))
      return
    }
    setFallback(true)
  }, [native, fallback, exit, ref])
  return { active: native || fallback, fallback, toggle, exit }
}
