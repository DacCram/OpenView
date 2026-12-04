/** Dashboard row/ticker clicks: ask the right dock (worker B) to open the dossier for `symbol`. No navigation. */
export function selectSymbol(symbol: string): void {
  window.dispatchEvent(new CustomEvent('ov:select-symbol', { detail: { symbol } }))
}
