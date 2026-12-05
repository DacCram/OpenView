import { useState } from 'react'
import { api } from '../../lib/api'
import { P, type SavedScreen } from '../../lib/apiV4'
import { useApi } from '../../lib/hooks'
import { Menu } from './Menu'

/** Save the current screen (POST /api/screens {name, query}) and list / apply / delete saved ones. */
export function SavedScreens({ query, onApply }: { query: string; onApply: (query: string) => void }) {
  const list = useApi<{ screens: SavedScreen[] }>(P.screens)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const screens = list.data?.screens ?? []

  const save = async () => {
    const n = name.trim()
    if (!n) { setMsg('Give the screen a name.'); return }
    setBusy(true); setMsg(null)
    try { await api(P.screens, { method: 'POST', json: { name: n, query } }); setName(''); list.reload() }
    catch (e) { setMsg(e instanceof Error ? `Could not save: ${e.message}` : 'Could not save the screen.') }
    finally { setBusy(false) }
  }
  const del = async (s: SavedScreen) => {
    setMsg(null)
    try { await api(P.screen(s.id), { method: 'DELETE' }); list.reload() }
    catch (e) { setMsg(e instanceof Error ? `Could not delete: ${e.message}` : 'Could not delete the screen.') }
  }

  return (
    <Menu label={<span>Saved screens{screens.length > 0 && <span className="num ml-1 text-ink-3">{screens.length}</span>}</span>} align="right" panelClass="w-[320px]">
      {(close) => (
        <div className="flex flex-col gap-2">
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
            <input className="input min-w-0 flex-1" placeholder="Name this screen" aria-label="Screen name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn btn-accent" type="submit" disabled={busy}>Save screen</button>
          </form>
          {msg && <div className="px-1 text-t12 text-ink-2" role="alert">{msg}</div>}
          <div className="border-t border-line pt-1">
            {list.loading && !list.data ? <div className="px-2 py-2 text-t12 text-ink-3">Loading saved screens</div>
              : list.error && !list.data ? <div className="flex items-center gap-2 px-2 py-2 text-t12 text-ink-3">Saved screens could not load. <button type="button" className="ed-link underline" onClick={list.reload}>Retry</button></div>
              : screens.length === 0 ? <div className="px-2 py-2 text-t12 text-ink-3">Nothing saved yet. Set up filters, then save them here.</div>
              : (
                <ul className="m-0 max-h-[260px] list-none overflow-y-auto p-0">
                  {screens.map((s) => (
                    <li key={s.id} className="flex items-center gap-2 rounded-dense px-2 py-1.5 hover:bg-hover/[.06]">
                      <button type="button" className="min-w-0 flex-1 truncate text-left text-t13 text-ink" onClick={() => { onApply(s.query); close() }}>{s.name}</button>
                      <button type="button" className="text-t12 text-ink-3 hover:text-loss" aria-label={`Delete saved screen ${s.name}`} onClick={() => void del(s)}>Delete</button>
                    </li>
                  ))}
                </ul>
              )}
          </div>
        </div>
      )}
    </Menu>
  )
}
