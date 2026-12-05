/** Portal target for popovers/tooltips/dialogs: the fullscreen element while one is active (body content is invisible then), else <body>. */
export function portalRoot(): HTMLElement {
  if (typeof document === 'undefined') return undefined as unknown as HTMLElement
  return (document.fullscreenElement as HTMLElement | null) ?? document.body
}
