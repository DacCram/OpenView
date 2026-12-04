import { useApp } from '../lib/AppContext'

export function Toasts() {
  const { toasts, dismissToast } = useApp()
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(92vw,340px)] pointer-events-none">
      {toasts.map((t) => (
        <div key={t.id} className="glass rounded-[22px] px-4 py-3 toast-in pointer-events-auto flex gap-3 items-start" role="status">
          <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${t.tone === 'gain' ? 'bg-gain' : t.tone === 'loss' ? 'bg-loss' : 'bg-accent'}`} />
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold">{t.title}</div>
            <div className="text-[12px] text-white/60 num">{t.body}</div>
          </div>
          <button className="text-white/40 hover:text-white text-sm" onClick={() => dismissToast(t.id)} aria-label="Dismiss">✕</button>
        </div>
      ))}
    </div>
  )
}
