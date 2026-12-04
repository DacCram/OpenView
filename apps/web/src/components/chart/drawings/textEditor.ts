import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts'

export interface TextEditorOpts {
  chart: IChartApi
  series: ISeriesApi<SeriesType>
  /** pane coordinates, as given by the manager's textEdit event */
  x: number
  y: number
  initial: string
  onCommit: (text: string) => void
  onCancel: () => void
}

/** Tiny inline text editor popover rendered inside the chart element. Returns a disposer. */
export function openTextEditor(o: TextEditorOpts): () => void {
  const host = o.chart.chartElement()
  const hostRect = host.getBoundingClientRect()
  let leftScale = 0
  try { leftScale = o.chart.priceScale('left').width() } catch { /* no left scale */ }
  let paneTop = 0
  try { paneTop = (o.series.getPane().getHTMLElement()?.getBoundingClientRect().top ?? hostRect.top) - hostRect.top } catch { /* ignore */ }

  const box = document.createElement('div')
  box.className = 'ovd-text-editor'
  const ta = document.createElement('textarea')
  ta.value = o.initial
  ta.rows = 2
  ta.placeholder = 'Type text...'
  ta.spellcheck = false
  const hint = document.createElement('div')
  hint.className = 'ovd-text-editor-hint'
  hint.textContent = 'Enter save · Shift+Enter newline · Esc cancel'
  box.append(ta, hint)

  const w = Math.min(280, Math.max(160, hostRect.width - 16))
  const left = Math.max(4, Math.min(leftScale + o.x, hostRect.width - w - 8))
  const top = Math.max(4, Math.min(paneTop + o.y, hostRect.height - 90))
  box.style.left = `${left}px`
  box.style.top = `${top}px`
  box.style.width = `${w}px`

  let done = false
  const finish = (commit: boolean) => {
    if (done) return
    done = true
    box.remove()
    if (commit) o.onCommit(ta.value)
    else o.onCancel()
  }
  const stop = (e: Event) => e.stopPropagation()
  for (const ev of ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'wheel', 'touchstart', 'contextmenu']) {
    box.addEventListener(ev, stop)
  }
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true) }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
  })
  ta.addEventListener('blur', () => finish(true))

  host.appendChild(box)
  requestAnimationFrame(() => { ta.focus(); ta.select() })
  return () => { if (!done) { done = true; box.remove() } }
}
