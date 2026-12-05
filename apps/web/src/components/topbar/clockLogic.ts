import type { Session } from '../../lib/apiV4'
import type { SessionState } from '../../lib/sessions'

/** Short session labels shown beside each clock: Pre / Open / After / Closed. */
export const SESSION_SHORT: Record<SessionState, string> = { open: 'Open', pre: 'Pre', after: 'After', closed: 'Closed' }
export const sessionShort = (s: SessionState): string => SESSION_SHORT[s]

/** API quote sessions ('regular') use the same short words. */
export function apiSessionShort(s: Session | undefined | null): string | null {
  if (!s) return null
  return s === 'regular' ? 'Open' : s === 'pre' ? 'Pre' : s === 'after' ? 'After' : 'Closed'
}
