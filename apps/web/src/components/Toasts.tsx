import { useApp } from '../lib/AppContext'
import { IconX } from './icons'

export function Toasts() {
  const { toasts, dismissToast } = useApp()
  return (
    <div className="fixed right-3 z-[60] flex flex-col gap-2 w-[min(92vw,320px)] pointer-events-none bottom-[calc(64px+env(safe-area-inset-bottom))] md:bottom-4 md:right-auto md:left-1/2 md:-translate-x-1/2">
      {toasts.map((t) => (
        <div key={t.id} className="popover toast-in pointer-events-auto flex gap-2.5 items-start px-3.5 py-2.5" style={{ borderRadius: 16 }} role="status">
          <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${t.tone === 'gain' ? 'bg-gain' : t.tone === 'loss' ? 'bg-loss' : 'bg-accent'}`} />
          <div className="flex-1 min-w-0">
            <div className="text-[12.5px] font-semibold">{t.title}</div>
            {t.body && <div className="text-[11.5px] text-white/60 num">{t.body}</div>}
          </div>
          <button className="text-white/40 hover:text-white mt-0.5" onClick={() => dismissToast(t.id)} aria-label="Dismiss"><IconX size={12} /></button>
        </div>
      ))}
    </div>
  )
}
