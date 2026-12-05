import { useState } from 'react'
import { useApp } from '../../lib/AppContext'
import { ComputeCard } from './ComputeCard'
import { Customize } from './Customize'
import { EventCard } from './EventCard'
import { FomcCard } from './FomcCard'
import { usePolyPins } from './usePolyPins'

/** Prediction markets on Home: pinned GPU compute, next FOMC and any markets the user adds. */
export function PolymarketModule() {
  const { pushToast } = useApp()
  const onError = (body: string) => pushToast({ title: 'Prediction markets', body, tone: 'info' })
  const pins = usePolyPins(onError)
  const [open, setOpen] = useState(false)
  return (
    <section aria-label="Prediction markets" className="min-w-0">
      <div className="flex items-center justify-between gap-4 mb-3">
        <h2 className="text-t15 font-semibold">Prediction markets</h2>
        <button type="button" onClick={() => setOpen(true)} className="text-t13 text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong">Customize</button>
      </div>
      {pins.pins.length === 0 ? (
        <div className="py-8 border-t border-line text-t13 text-ink-3">
          {pins.loading ? 'Loading your markets' : <>No markets pinned. <button type="button" onClick={() => setOpen(true)} className="text-ink-2 hover:text-ink underline underline-offset-2">Add a market</button> to follow odds here.</>}
        </div>
      ) : pins.pins.map((p) => (
        p.kind === 'compute' ? <ComputeCard key={p.id} pin={p} onConfig={(cfg) => pins.patchConfig(p.id, cfg)} />
          : p.kind === 'fomc' ? <FomcCard key={p.id} />
          : <EventCard key={p.id} pin={p} />
      ))}
      {open && <Customize pins={pins} onClose={() => setOpen(false)} />}
    </section>
  )
}
