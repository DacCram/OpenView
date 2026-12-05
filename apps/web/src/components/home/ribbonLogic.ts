import type { RibbonItem, RibbonLeg, Session } from '../../lib/apiV4'

export type RibbonMode = 'cash' | 'futures'
export const RIBBON_MODE_KEY = 'ov.ribbon.mode'

export interface PickedLeg { leg: RibbonLeg; isFuture: boolean }

/** Futures mode shows the future leg where the item has one; otherwise (FTSE, DAX, VIX) the cash leg. */
export function pickLeg(item: RibbonItem, mode: RibbonMode): PickedLeg {
  if (mode === 'futures' && item.future) return { leg: item.future, isFuture: true }
  return { leg: item.cash, isFuture: false }
}

/** "Pre" / "After" marker for legs trading outside the regular session; null otherwise. */
export function sessionMarker(session: Session | undefined | null): 'Pre' | 'After' | null {
  return session === 'pre' ? 'Pre' : session === 'after' ? 'After' : null
}

/** Display name for a symbol in the hero: ribbon label when known. */
export function labelFor(items: RibbonItem[], commodities: { symbol: string; name: string }[], symbol: string): string | null {
  for (const it of items) { if (it.cash.symbol === symbol || it.future?.symbol === symbol) return it.label }
  return commodities.find((c) => c.symbol === symbol)?.name ?? null
}

/** Keep spark data that can be drawn (finite, >= 2 points). */
export const cleanSpark = (s: number[] | null | undefined): number[] => (s ?? []).filter((v) => typeof v === 'number' && isFinite(v))
