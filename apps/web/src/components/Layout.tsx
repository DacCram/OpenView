import { Outlet } from 'react-router-dom'
import { useApp } from '../lib/AppContext'
import { RightRail } from './RightRail'
import { Spotlight } from './Spotlight'
import { Toasts } from './Toasts'
import { TopBar } from './TopBar'

export function Layout() {
  const { direction } = useApp()
  return (
    <div className="relative min-h-screen">
      <div className={`ambient ${direction === 'up' ? 'ambient-up' : 'ambient-down'}`} aria-hidden />
      <TopBar />
      <div className="relative z-10 mx-auto max-w-[1700px] px-3 md:px-5 pt-32 md:pt-20 pb-10 flex gap-5 items-start">
        <main className="flex-1 min-w-0"><Outlet /></main>
        <RightRail />
      </div>
      <Spotlight />
      <Toasts />
    </div>
  )
}
