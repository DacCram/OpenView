import { Link } from 'react-router-dom'
import { P, type PortfolioResponse } from '../../lib/apiV4'
import { dirClass, fmtPct } from '../../lib/format'
import { useApi, useLocalStorage } from '../../lib/hooks'
import { IconChevron } from '../icons'
import { fmtMoney, fmtMoneySigned, todayPnl } from './quoteLogic'

function Line({ k, v, cls = '' }: { k: string; v: string; cls?: string }) {
  return <div className="flex items-baseline justify-between py-1"><span className="text-t12 text-ink-3">{k}</span><span className={`num text-t12 ${cls || 'text-ink'}`}>{v}</span></div>
}

/** Compact portfolio totals pinned to the bottom of the sidebar. Collapsed by default to one line; links to /p. */
export function PortfolioSummary() {
  const [open, setOpen] = useLocalStorage<boolean>('ov.sidebar.pf', false)
  const pf = useApi<PortfolioResponse>(P.portfolio('USD'), 60000)
  const d = pf.data
  const has = !!d && d.holdings.length > 0
  const base = d?.base ?? 'USD'
  const today = has ? todayPnl(d!.totals) : null
  return (
    <div className="shrink-0 border-t border-line">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="w-full flex items-center gap-2 px-4 h-11 text-left hover:bg-hover/[.04] transition-colors">
        <IconChevron size={12} className="text-ink-3 transition-transform duration-150" style={{ transform: open ? 'rotate(90deg)' : 'none' }} />
        <span className="text-t13 font-medium flex-1">Portfolio</span>
        {has ? (
          <>
            <span className="num text-t13">{fmtMoney(d!.totals.value, base)}</span>
            <span className={`num text-t12 ${dirClass(today!.amount)}`}>{today!.pct != null ? fmtPct(today!.pct) : fmtMoneySigned(today!.amount, base)}</span>
          </>
        ) : <span className="text-t12 text-ink-3">{pf.loading && !d ? 'Loading' : pf.error && !d ? 'Unavailable' : 'No holdings'}</span>}
      </button>
      {open && (
        <div className="px-4 pb-3">
          {has ? (
            <>
              <Line k="Value" v={fmtMoney(d!.totals.value, base)} />
              <Line k={today!.includesExt ? 'Today, with after-hours' : 'Today'} v={`${fmtMoneySigned(today!.amount, base)}${today!.pct != null ? ' ' + fmtPct(today!.pct) : ''}`} cls={dirClass(today!.amount)} />
              <Line k="Unrealized" v={`${fmtMoneySigned(d!.totals.unrealized, base)} ${fmtPct(d!.totals.unrealizedPct)}`} cls={dirClass(d!.totals.unrealized)} />
            </>
          ) : (
            <p className="text-t12 text-ink-3 py-1">{pf.error && !d ? 'Portfolio could not be loaded.' : 'Add a holding to see your value and daily P&L here.'}{pf.error && !d && <button type="button" onClick={pf.reload} className="ml-2 underline underline-offset-2 text-ink-2 hover:text-ink">Retry</button>}</p>
          )}
          <Link to="/p" className="inline-block mt-1 text-t12 text-ink-2 hover:text-ink underline underline-offset-2 decoration-line-strong">Open portfolio</Link>
        </div>
      )}
    </div>
  )
}
