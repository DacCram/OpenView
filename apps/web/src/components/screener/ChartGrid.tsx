import { useEffect, useState } from 'react'
import type { ScreenerRowV4 } from '../../lib/apiV4'
import { fmtPct, fmtPrice } from '../../lib/format'
import { TickerLink } from '../TickerLink'
import { Spark } from '../macro/Spark'

const PAGE = 60

/** Contact-sheet of mini charts (hairline cells, not cards): ticker, name, price, day change and the 30-day sparkline. */
export function ChartGrid({ rows }: { rows: ScreenerRowV4[] }) {
  const [limit, setLimit] = useState(PAGE)
  useEffect(() => setLimit(PAGE), [rows.length])
  const slice = rows.slice(0, limit)
  return (
    <div className="panel h-full min-h-[360px] overflow-auto overscroll-contain">
      <ul className="m-0 grid list-none p-0" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
        {slice.map((r) => {
          const up = r.changePct > 0, down = r.changePct < 0
          return (
            <li key={r.symbol} className="min-w-0 border-b border-r border-line px-3 py-2.5 hover:bg-hover/[.045]">
              <div className="flex items-baseline justify-between gap-2">
                <TickerLink symbol={r.symbol} className="text-t13 font-semibold text-ink">{r.symbol}</TickerLink>
                <span className={`num text-t12 ${up ? 'text-gain' : down ? 'text-loss' : 'text-ink-3'}`}>{fmtPct(r.changePct)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <TickerLink symbol={r.symbol} className="text-t11 text-ink-3" title={`Open ${r.name} chart`}>{r.name}</TickerLink>
                <span className="num shrink-0 text-t12 text-ink-2">{fmtPrice(r.price)}</span>
              </div>
              <div className="pt-1.5"><Spark data={r.spark} width={160} height={40} area changePct={null} /></div>
            </li>
          )
        })}
      </ul>
      {rows.length > limit && (
        <div className="p-3"><button type="button" className="ed-link underline underline-offset-2" onClick={() => setLimit((n) => n + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more of {rows.length - limit} remaining</button></div>
      )}
    </div>
  )
}
