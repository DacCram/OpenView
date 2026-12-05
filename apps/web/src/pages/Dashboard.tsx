import { useEffect, useRef, useState } from 'react'
import { P, type QuoteV4, type RibbonResponse } from '../lib/apiV4'
import { useApp } from '../lib/AppContext'
import { useApi, useLocalStorage } from '../lib/hooks'
import { Hero } from '../components/home/Hero'
import { News } from '../components/home/News'
import { Ribbon } from '../components/home/Ribbon'
import { labelFor, pickLeg, RIBBON_MODE_KEY, type RibbonMode } from '../components/home/ribbonLogic'
import { PolymarketModule } from '../components/polymarket/PolymarketModule'

const HERO_KEY = 'ov.home.hero'
const DEFAULT_HERO = '^GSPC'

/** Home: markets tape, hero chart, prediction markets and news. Nothing else (heatmap, bonds and events live on their own tabs). */
export function Home() {
  const ribbon = useApi<RibbonResponse>(P.ribbon, 30000)
  const { selected } = useApp()
  const [mode, setMode] = useLocalStorage<RibbonMode>(RIBBON_MODE_KEY, 'cash')
  const [hero, setHeroRaw] = useState<string>(() => { try { return localStorage.getItem(HERO_KEY) || DEFAULT_HERO } catch { return DEFAULT_HERO } })
  const setHero = (s: string) => { setHeroRaw(s); try { localStorage.setItem(HERO_KEY, s) } catch { /* ignore */ } }

  // scrubbing the watchlist with the arrow keys (AppContext.stepSymbol) selects the symbol in the hero
  const lastSel = useRef(selected)
  useEffect(() => { if (selected && selected !== lastSel.current) setHeroRaw(selected); lastSel.current = selected }, [selected])

  // switching Cash/Futures keeps the same instrument: map the hero to the matching leg
  const items = ribbon.data?.items
  useEffect(() => {
    const it = items?.find((i) => i.cash.symbol === hero || i.future?.symbol === hero)
    if (!it) return
    const want = pickLeg(it, mode).leg.symbol
    if (want !== hero) setHero(want)
  }, [mode, items]) // eslint-disable-line react-hooks/exhaustive-deps

  const mode0 = mode === 'futures' ? 'futures' : 'cash'
  const seed: QuoteV4 | null = (() => {
    for (const it of items ?? []) { if (it.cash.symbol === hero) return it.cash.quote; if (it.future?.symbol === hero) return it.future.quote }
    return ribbon.data?.commodities.find((c) => c.symbol === hero)?.quote ?? null
  })()
  const label = ribbon.data ? labelFor(ribbon.data.items, ribbon.data.commodities, hero) : null

  return (
    <div className="w-full flex flex-col gap-[var(--gap)]">
      <Ribbon ribbon={ribbon} mode={mode0} onMode={setMode} selected={hero} onSelect={setHero} />
      <Hero symbol={hero} label={label} seed={seed} />
      <div className="grid gap-[var(--gap)] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-x-[calc(var(--gap)*1.25)] items-start">
        <PolymarketModule />
        <News />
      </div>
    </div>
  )
}
export const Dashboard = Home
