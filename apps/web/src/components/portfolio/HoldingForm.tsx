import { useEffect, useRef, useState } from 'react'
import { resolveAlias } from '../../lib/aliases'
import type { Holding, HoldingInput } from '../../lib/apiV4'
import { ACCOUNT_SUGGESTIONS, CURRENCIES, defaultCurrencyFor, draftFromHolding, emptyDraft, validateDraft, type HoldingDraft } from '../../lib/portfolioLogic'

const Field = ({ label, error, children, className = '' }: { label: string; error?: string; children: React.ReactNode; className?: string }) => (
  <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
    <span className="text-t11 text-ink-3">{label}</span>
    {children}
    {error && <span className="text-t11 text-amber" role="alert">{error}</span>}
  </label>
)

/** Inline add / edit form. In edit mode the ticker is fixed. `onSubmit` rejects with a message to show under the form. */
export function HoldingForm({ holding, onSubmit, onCancel }: { holding?: Holding; onSubmit: (input: HoldingInput) => Promise<void>; onCancel: () => void }) {
  const [d, setD] = useState<HoldingDraft>(() => (holding ? draftFromHolding(holding) : emptyDraft()))
  const [errors, setErrors] = useState<ReturnType<typeof validateDraft>['errors']>({})
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<string | null>(null)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  const set = (k: keyof HoldingDraft, v: string) => setD((p) => ({ ...p, [k]: v }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = validateDraft(d)
    setErrors(r.errors)
    if (!r.ok || !r.input) return
    setBusy(true); setFail(null)
    try { await onSubmit(r.input) } catch (err) { setFail(err instanceof Error ? err.message : 'Could not save the holding.') } finally { setBusy(false) }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-x-3 gap-y-3 sm:grid-cols-3 lg:grid-cols-[1.1fr_.9fr_.9fr_.7fr_1fr_1fr_auto] lg:items-start" noValidate>
      <Field label="Ticker" error={errors.symbol}>
        <input ref={first} className="input uppercase" value={d.symbol} disabled={!!holding} placeholder="AAPL" autoCapitalize="characters" spellCheck={false}
          onChange={(e) => set('symbol', e.target.value)}
          onBlur={() => { if (!holding && d.symbol.trim()) { const s = resolveAlias(d.symbol) ?? d.symbol; setD((p) => ({ ...p, symbol: s.toUpperCase(), currency: p.currency === 'USD' || p.currency === 'GBP' ? defaultCurrencyFor(s) : p.currency })) } }} />
      </Field>
      <Field label="Quantity" error={errors.quantity}><input className="input num" inputMode="decimal" value={d.quantity} placeholder="10" onChange={(e) => set('quantity', e.target.value)} /></Field>
      <Field label="Average cost" error={errors.avgCost}><input className="input num" inputMode="decimal" value={d.avgCost} placeholder="150.00" onChange={(e) => set('avgCost', e.target.value)} /></Field>
      <Field label="Currency"><select className="input" value={d.currency} onChange={(e) => set('currency', e.target.value)}>{CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
      <Field label="Purchase date" error={errors.purchaseDate}><input className="input num" type="date" value={d.purchaseDate} onChange={(e) => set('purchaseDate', e.target.value)} /></Field>
      <Field label="Account">
        <input className="input" list="pf-accounts" value={d.account} placeholder="ISA, GIA, Crypto or your own" maxLength={30} onChange={(e) => set('account', e.target.value)} />
        <datalist id="pf-accounts">{ACCOUNT_SUGGESTIONS.map((a) => <option key={a} value={a} />)}</datalist>
      </Field>
      <div className="flex items-end gap-2 self-end sm:col-span-3 lg:col-span-1">
        <button type="submit" className="btn btn-accent" disabled={busy}>{holding ? 'Save changes' : 'Add holding'}</button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
      {fail && <div className="text-t12 text-amber sm:col-span-3 lg:col-span-7" role="alert">{fail}</div>}
    </form>
  )
}
