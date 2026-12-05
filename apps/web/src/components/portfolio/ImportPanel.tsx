import { useRef, useState } from 'react'
import { api } from '../../lib/api'
import { P } from '../../lib/apiV4'
import { IMPORT_HEADER, previewImport, type ImportPreview } from '../../lib/portfolioLogic'

type Mode = 'append' | 'replace'
interface Result { imported: number; errors: { line: number; detail: string }[] }

/** CSV import: pick a file, see a local preview (row count, bad lines), choose append / replace, then POST /api/portfolio/import. */
export function ImportPanel({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [pre, setPre] = useState<ImportPreview | null>(null)
  const [mode, setMode] = useState<Mode>('append')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [fail, setFail] = useState<string | null>(null)

  const pick = async (f: File | undefined) => {
    setResult(null); setFail(null)
    if (!f) return
    if (f.size > 2_000_000) { setFail('That file is larger than 2 MB. Split it and import in parts.'); return }
    const text = await f.text()
    setFile({ name: f.name, text }); setPre(previewImport(text))
  }
  const run = async () => {
    if (!file) return
    setBusy(true); setFail(null)
    try {
      const r = await api<Result>(P.portfolioImport, { method: 'POST', json: { csv: file.text, mode } })
      setResult(r); onDone()
    } catch (e) { setFail(e instanceof Error ? `Import failed: ${e.message}` : 'Import failed.') }
    finally { setBusy(false) }
  }
  const canRun = !!file && !!pre?.headerOk && pre.rows > 0 && !busy

  return (
    <section className="flex flex-col gap-3 border-y border-line py-4" aria-label="Import holdings from CSV">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="m-0 text-t15 font-semibold">Import holdings</h2>
        <button type="button" className="ed-link" onClick={onClose}>Close</button>
      </div>
      <p className="m-0 text-t12 text-ink-3">CSV with a header row: <span className="num text-ink-2">{IMPORT_HEADER.join(', ')}</span>. Only symbol, quantity and avgCost are required. Dates are YYYY-MM-DD.</p>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose CSV file" onChange={(e) => void pick(e.target.files?.[0])} />
        <button type="button" className="btn" onClick={() => input.current?.click()}>Choose CSV file</button>
        <span className="min-w-0 truncate text-t12 text-ink-2">{file?.name ?? 'No file chosen'}</span>
      </div>
      {pre && (
        <div className="flex flex-col gap-1 text-t12" aria-live="polite">
          {!pre.headerOk ? <span className="text-amber">The header is missing: {pre.missing.join(', ')}.</span> : (
            <>
              <span className="text-ink">{pre.rows} {pre.rows === 1 ? 'holding' : 'holdings'} ready to import{pre.errors.length > 0 && `, ${pre.errors.length} ${pre.errors.length === 1 ? 'line' : 'lines'} will be skipped`}.</span>
              {pre.errors.slice(0, 6).map((e) => <span key={e.line} className="num text-ink-3">Line {e.line}: {e.detail}</span>)}
              {pre.errors.length > 6 && <span className="text-ink-3">and {pre.errors.length - 6} more.</span>}
            </>
          )}
        </div>
      )}
      <fieldset className="m-0 flex flex-wrap items-center gap-x-6 gap-y-1 border-0 p-0 text-t12">
        <legend className="sr-only">Import mode</legend>
        <label className="flex cursor-pointer items-center gap-2 text-ink-2"><input type="radio" name="imp-mode" className="accent-[rgb(var(--accent))]" checked={mode === 'append'} onChange={() => setMode('append')} />Add to current holdings</label>
        <label className="flex cursor-pointer items-center gap-2 text-ink-2"><input type="radio" name="imp-mode" className="accent-[rgb(var(--accent))]" checked={mode === 'replace'} onChange={() => setMode('replace')} />Replace all current holdings</label>
      </fieldset>
      {mode === 'replace' && <p className="m-0 text-t12 text-amber">Replace deletes your current holdings first. Export a CSV backup before continuing.</p>}
      <div><button type="button" className={`btn ${mode === 'replace' ? 'btn-danger' : 'btn-accent'}`} disabled={!canRun} onClick={() => void run()}>
        {busy ? 'Importing' : mode === 'replace' ? `Replace with ${pre?.rows ?? 0} holdings` : `Import ${pre?.rows ?? 0} holdings`}
      </button></div>
      {fail && <div className="text-t12 text-amber" role="alert">{fail}</div>}
      {result && (
        <div className="flex flex-col gap-1 text-t12" role="status">
          <span className="text-ink">Imported {result.imported} {result.imported === 1 ? 'holding' : 'holdings'}{result.errors.length > 0 && `; ${result.errors.length} ${result.errors.length === 1 ? 'line was' : 'lines were'} rejected by the server`}.</span>
          {result.errors.map((e) => <span key={`${e.line}-${e.detail}`} className="num text-ink-3">Line {e.line}: {e.detail}</span>)}
        </div>
      )}
    </section>
  )
}
