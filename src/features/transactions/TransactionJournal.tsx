import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Ban, Check, CircleDollarSign, Lock, LockOpen, Plus, RotateCcw, Search, Send, X } from 'lucide-react'
import type { TransactionItem } from '../../data/mockData'
import { errorMessage } from '../../lib/api'
import { DEFAULT_VAT_RATE, isDemoMode, VAT_RATES } from '../../lib/config'
import { WORKFLOW_LABELS } from '../../lib/ledger'
import { getPeriodBounds } from '../../lib/transactionPeriod'
import { centsToNumber, toCents } from '../../lib/vatAudit'
import { calculateVatFromHt, formatCurrency, summarizeTransactions } from '../../lib/vatCalculator'
import type { EntryDraft, Ledger, Session } from '../ledger/useLedger'
import { BankReconciliation } from './BankReconciliation'
import { InvoiceOcrImport } from './InvoiceOcrImport'

interface TransactionJournalProps {
  ledger: Ledger
  session: Session
  selectedMonth: string
}

/** Pré-remplissage transmis par le calculateur (navigation avec state). */
export interface JournalPrefill {
  amountHt: number
  vatRate: number
}

const WRITE_ROLES = ['preparer', 'validator', 'daf']
const DECIDE_ROLES = ['validator', 'daf']

const STATUS_STYLES: Record<string, string> = {
  draft: 'bg-[#F3EFEA] text-[#5C5852]',
  submitted: 'bg-[#FEF3C7] text-[#92400E]',
  approved: 'bg-[#DCFCE7] text-[#166534]',
  rejected: 'bg-[#FEE2E2] text-[#991B1B]',
}

function lastDay(month: string): string {
  const { endDate } = getPeriodBounds(month)
  const [year, monthNumber] = endDate.split('-').map(Number)
  return new Date(Date.UTC(year, monthNumber - 1, 0)).toISOString().slice(0, 10)
}

/** Aujourd'hui, ramené dans les bornes du mois affiché. */
function defaultPaymentDate(month: string): string {
  const today = new Date().toISOString().slice(0, 10)
  const first = `${month}-01`
  const last = lastDay(month)
  return today < first ? first : today > last ? last : today
}

function emptyForm(month: string, prefill?: JournalPrefill | null) {
  return {
    category: 'goods_services' as EntryDraft['category'],
    thirdPartyName: '',
    invoiceNumber: '',
    amountHt: prefill ? String(prefill.amountHt) : '',
    vatRate: String(prefill?.vatRate ?? DEFAULT_VAT_RATE),
    transactionDate: `${month}-01`,
    alreadyPaid: false,
    paymentDate: `${month}-01`,
  }
}

export function TransactionJournal({ ledger, session, selectedMonth }: TransactionJournalProps) {
  const location = useLocation()
  const prefill = (location.state as { prefill?: JournalPrefill } | null)?.prefill ?? null
  const transactions = ledger.transactions
  const canWrite = isDemoMode || WRITE_ROLES.includes(session.role)
  const canDecide = !isDemoMode && DECIDE_ROLES.includes(session.role)
  const isDaf = !isDemoMode && session.role === 'daf'
  const periodOpen = isDemoMode || ledger.period?.status === 'open'
  const money = (value: number) => formatCurrency(value, session.currency)

  const [search, setSearch] = useState('')
  const [activeView, setActiveView] = useState<'journal' | 'bank' | 'invoices'>('journal')
  const [activeParty, setActiveParty] = useState<'collected' | 'deductible'>('collected')
  const [showForm, setShowForm] = useState(prefill !== null)
  const [form, setForm] = useState(() => emptyForm(selectedMonth, prefill))
  const [busy, setBusy] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null)
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null)
  const [paying, setPaying] = useState<{ id: string; date: string; amount: string } | null>(null)

  useEffect(() => {
    setForm((current) => ({ ...current, transactionDate: `${selectedMonth}-01`, paymentDate: `${selectedMonth}-01` }))
    setRejecting(null)
    setPaying(null)
  }, [selectedMonth])

  const partyTransactions = useMemo(
    () => transactions.filter((transaction) => transaction.type === activeParty),
    [activeParty, transactions],
  )

  const filteredTransactions = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return partyTransactions
    return partyTransactions.filter((transaction) =>
      [transaction.thirdPartyName, transaction.invoiceNumber].some((value) => value.toLowerCase().includes(term)),
    )
  }, [partyTransactions, search])

  const partySummary = summarizeTransactions(partyTransactions)
  const totalHt = centsToNumber(partyTransactions.reduce((total, item) => total + toCents(String(item.amountHt)), 0n))
  const totalTtc = centsToNumber(partyTransactions.reduce((total, item) => total + toCents(String(item.amountTtc)), 0n))

  const act = async (key: string, action: () => Promise<void>, success: string) => {
    setBusy(key)
    setFeedback(null)
    try {
      await action()
      setFeedback({ kind: 'success', text: success })
      return true
    } catch (caught) {
      setFeedback({ kind: 'error', text: errorMessage(caught, 'Action impossible.') })
      return false
    } finally {
      setBusy(null)
    }
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const draft: EntryDraft = {
      type: activeParty,
      category: form.category,
      transactionDate: form.transactionDate,
      thirdPartyName: form.thirdPartyName.trim(),
      invoiceNumber: form.invoiceNumber.trim(),
      amountHt: form.amountHt,
      vatRate: Number(form.vatRate),
      paidOn: form.alreadyPaid ? form.paymentDate : undefined,
    }
    const saved = await act('create', () => ledger.createEntry(draft), isDemoMode
      ? 'Écriture ajoutée (démo, en mémoire).'
      : 'Écriture enregistrée en brouillon. Soumettez-la pour validation.')
    if (saved) setForm(emptyForm(selectedMonth))
  }

  const isOwnEntry = (transaction: TransactionItem) =>
    transaction.createdBy === session.userId || transaction.submittedBy === session.userId

  const remaining = (transaction: TransactionItem) =>
    centsToNumber(toCents(String(Math.abs(transaction.amountTtc))) - toCents(String(transaction.paidTtc ?? 0)))

  const renderActions = (transaction: TransactionItem) => {
    if (isDemoMode || !periodOpen) return null
    const status = transaction.workflowStatus
    const key = (name: string) => `${name}:${transaction.id}`
    const buttons: React.ReactNode[] = []
    if (status === 'draft' && canWrite) {
      buttons.push(
        <button key="submit" type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy !== null}
          onClick={() => void act(key('submit'), () => ledger.submit(transaction.id), 'Écriture soumise pour validation.')}>
          <Send className="h-3.5 w-3.5" /> Soumettre
        </button>,
      )
    }
    if (status === 'submitted' && canDecide) {
      if (isOwnEntry(transaction)) {
        buttons.push(<span key="own" className="text-xs text-[#5C5852]">À valider par un autre membre</span>)
      } else {
        buttons.push(
          <button key="approve" type="button" className="btn-primary px-2 py-1 text-xs" disabled={busy !== null}
            onClick={() => void act(key('approve'), () => ledger.approve(transaction.id), 'Écriture approuvée.')}>
            <Check className="h-3.5 w-3.5" /> Approuver
          </button>,
          <button key="reject" type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy !== null}
            onClick={() => setRejecting({ id: transaction.id, reason: '' })}>
            <Ban className="h-3.5 w-3.5" /> Rejeter
          </button>,
        )
      }
    }
    if (status === 'rejected' && canWrite) {
      buttons.push(
        <button key="reopen" type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy !== null}
          onClick={() => void act(key('reopen'), () => ledger.reopen(transaction.id), 'Écriture remise en brouillon.')}>
          <RotateCcw className="h-3.5 w-3.5" /> Corriger
        </button>,
      )
    }
    if (canWrite && status !== 'rejected' && transaction.amountTtc !== 0 && remaining(transaction) > 0) {
      buttons.push(
        <button key="pay" type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy !== null}
          onClick={() => setPaying({ id: transaction.id, date: defaultPaymentDate(selectedMonth), amount: remaining(transaction).toFixed(2) })}>
          <CircleDollarSign className="h-3.5 w-3.5" /> Règlement
        </button>,
      )
    }
    return buttons.length > 0 ? <div className="flex flex-wrap items-center gap-1.5">{buttons}</div> : null
  }

  const renderInlineForms = (transaction: TransactionItem) => (
    <>
      {rejecting?.id === transaction.id && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void act(`reject:${transaction.id}`, () => ledger.reject(transaction.id, rejecting.reason.trim()), 'Écriture rejetée.')
              .then((done) => done && setRejecting(null))
          }}
        >
          <input
            required
            autoFocus
            placeholder="Motif du rejet"
            value={rejecting.reason}
            onChange={(event) => setRejecting({ id: transaction.id, reason: event.target.value })}
            className="min-w-48 flex-1 rounded-lg border border-[#E5E0D8] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#111111]"
          />
          <button type="submit" className="btn-primary px-2 py-1 text-xs" disabled={busy !== null}>Confirmer le rejet</button>
          <button type="button" className="rounded-md p-1 text-[#5C5852] hover:bg-[#F3EFEA]" aria-label="Annuler" onClick={() => setRejecting(null)}>
            <X className="h-4 w-4" />
          </button>
        </form>
      )}
      {paying?.id === transaction.id && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void act(`pay:${transaction.id}`, () => ledger.pay(transaction.id, paying.date, paying.amount), 'Règlement enregistré.')
              .then((done) => done && setPaying(null))
          }}
        >
          <input
            type="date"
            required
            value={paying.date}
            onChange={(event) => setPaying({ ...paying, date: event.target.value })}
            className="rounded-lg border border-[#E5E0D8] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#111111]"
          />
          <input
            type="number"
            required
            min="0.01"
            step="0.01"
            max={remaining(transaction).toFixed(2)}
            value={paying.amount}
            onChange={(event) => setPaying({ ...paying, amount: event.target.value })}
            className="w-32 rounded-lg border border-[#E5E0D8] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#111111]"
          />
          <button type="submit" className="btn-primary px-2 py-1 text-xs" disabled={busy !== null}>Enregistrer</button>
          <button type="button" className="rounded-md p-1 text-[#5C5852] hover:bg-[#F3EFEA]" aria-label="Annuler" onClick={() => setPaying(null)}>
            <X className="h-4 w-4" />
          </button>
        </form>
      )}
    </>
  )

  const statusBadge = (transaction: TransactionItem) => {
    const status = transaction.workflowStatus
    if (!status) return null
    return (
      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[status]}`}
        title={status === 'rejected' && transaction.decisionReason ? `Motif : ${transaction.decisionReason}` : undefined}>
        {WORKFLOW_LABELS[status]}
      </span>
    )
  }

  const paymentInfo = (transaction: TransactionItem) => {
    if (isDemoMode || transaction.paidTtc === undefined) return null
    const due = Math.abs(transaction.amountTtc)
    if (transaction.paidTtc <= 0) return <span className="text-[11px] text-[#5C5852]">Non réglée</span>
    return (
      <span className="text-[11px] text-[#5C5852]">
        {transaction.paidTtc >= due ? 'Réglée' : `Réglée ${money(transaction.paidTtc)}`}
        {transaction.paymentDate ? ` le ${transaction.paymentDate}` : ''}
      </span>
    )
  }

  const periodBanner = !isDemoMode && (
    ledger.periodMissing ? (
      <div className="mb-4 flex flex-col gap-2 rounded-xl border border-[#E5E0D8] bg-[#FAF8F5] p-3 text-sm text-[#5C5852] sm:flex-row sm:items-center sm:justify-between">
        <span className="flex items-center gap-2"><Lock className="h-4 w-4" /> Aucune période comptable ouverte pour ce mois.</span>
        {isDaf ? (
          <button type="button" className="btn-primary py-1.5 text-xs" disabled={busy !== null}
            onClick={() => void act('open-period', ledger.openPeriod, 'Période ouverte.')}>
            <LockOpen className="h-4 w-4" /> Ouvrir la période
          </button>
        ) : <span className="text-xs">Seul le DAF peut l’ouvrir.</span>}
      </div>
    ) : ledger.period?.status === 'closed' ? (
      <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#E5E0D8] bg-[#FAF8F5] p-3 text-sm text-[#5C5852]">
        <Lock className="h-4 w-4" /> Période clôturée : les écritures sont en lecture seule.
      </div>
    ) : isDaf && ledger.period ? (
      <div className="mb-4 flex justify-end">
        <button type="button" className="btn-secondary py-1.5 text-xs" disabled={busy !== null}
          onClick={() => {
            if (window.confirm('Clôturer cette période ? Elle ne pourra plus être modifiée.')) {
              void act('close-period', ledger.closePeriod, 'Période clôturée.')
            }
          }}>
          <Lock className="h-4 w-4" /> Clôturer la période
        </button>
      </div>
    ) : null
  )

  const inputClass = 'mt-2 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 outline-none transition focus:border-[#111111]'
  const { startDate } = getPeriodBounds(selectedMonth)
  const monthEnd = lastDay(selectedMonth)
  const canCreate = canWrite && periodOpen

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Vues des transactions" className="inline-flex max-w-full overflow-x-auto rounded-xl border border-[#E5E0D8] bg-white p-1">
        {([
          ['journal', 'Journal'],
          ['bank', 'Lignes bancaires / Encaissements'],
          ['invoices', 'Factures fournisseurs'],
        ] as const).map(([view, label]) => (
          <button
            key={view}
            type="button"
            role="tab"
            aria-selected={activeView === view}
            onClick={() => setActiveView(view)}
            className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition ${activeView === view ? 'bg-[#111111] text-white' : 'text-[#5C5852]'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeView !== 'journal' && !isDemoMode ? (
        <section className="panel p-6 text-sm text-[#5C5852]">
          <h2 className="text-lg font-semibold text-[#111111]">
            {activeView === 'bank' ? 'Rapprochement bancaire' : 'Import de factures (OCR)'}
          </h2>
          <p className="mt-2 max-w-2xl">
            Cette fonction n’est pas encore servie par l’API : elle reste disponible en mode démo (données fictives)
            et sera branchée sur le serveur dans une prochaine étape. En attendant, saisissez les pièces dans le journal.
          </p>
        </section>
      ) : activeView === 'invoices' ? (
        <InvoiceOcrImport onCreateTransaction={(item) => ledger.addDemoTransactions([item])} />
      ) : activeView === 'bank' ? (
        <BankReconciliation transactions={transactions} onCreateTransactions={ledger.addDemoTransactions} />
      ) : (
        <div className={showForm && canCreate ? 'grid gap-6 xl:grid-cols-[1.25fr_0.75fr]' : 'grid gap-6'}>
          <section className="panel min-w-0 p-5 md:p-6">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Journal</p>
                <h2 className="mt-1 text-2xl font-semibold">{activeParty === 'collected' ? 'TVA Client' : 'TVA Fournisseur'}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-2 rounded-xl border border-[#E5E0D8] bg-white px-3 py-2 text-sm text-[#5C5852]">
                  <Search className="h-4 w-4" />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Rechercher"
                    aria-label="Rechercher un tiers ou une facture"
                    className="w-28 bg-transparent text-sm outline-none placeholder:text-[#5C5852]"
                  />
                </div>
                {canCreate && (
                  <button type="button" className="btn-primary" onClick={() => setShowForm((current) => !current)}>
                    <Plus className="h-4 w-4" />
                    {showForm ? 'Fermer' : 'Ajouter une facture'}
                  </button>
                )}
              </div>
            </div>

            {periodBanner}

            {feedback && (
              <p role={feedback.kind === 'error' ? 'alert' : 'status'}
                className={`mb-4 rounded-xl border p-3 text-sm ${feedback.kind === 'error' ? 'border-[#B45309]/30 bg-[#B45309]/5 text-[#8A3B12]' : 'border-[#15803D]/20 bg-[#15803D]/5 text-[#15803D]'}`}>
                {feedback.text}
              </p>
            )}

            <div role="tablist" aria-label="Flux comptables" className="mb-4 inline-flex rounded-xl border border-[#E5E0D8] bg-white p-1">
              {([
                ['collected', 'TVA Client'],
                ['deductible', 'TVA Fournisseur'],
              ] as const).map(([type, label]) => (
                <button
                  key={type}
                  type="button"
                  role="tab"
                  aria-selected={activeParty === type}
                  onClick={() => {
                    setActiveParty(type)
                    setSearch('')
                  }}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition ${activeParty === type ? 'bg-[#111111] text-white' : 'text-[#5C5852]'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mb-4 grid gap-3 sm:grid-cols-3">
              {[
                { label: 'Total HT', value: totalHt },
                { label: 'Total TVA', value: partySummary.collected + partySummary.deductible },
                { label: 'Total TTC', value: totalTtc },
              ].map(({ label, value }) => (
                <div key={label} className="rounded-xl border border-[#E5E0D8] bg-white p-3">
                  <p className="text-xs text-[#5C5852]">{label} {activeParty === 'collected' ? 'Clients' : 'Fournisseurs'}</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{money(value)}</p>
                </div>
              ))}
            </div>

            <div className="overflow-hidden rounded-2xl border border-[#E5E0D8] bg-white">
              <div className="hidden overflow-x-auto md:block">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-[#FAF8F5] text-[#5C5852]">
                    <tr>
                      <th className="px-3 py-3 font-medium">Date</th>
                      <th className="px-3 py-3 font-medium">Tiers</th>
                      <th className="px-3 py-3 font-medium">Taux</th>
                      <th className="px-3 py-3 text-right font-medium">HT</th>
                      <th className="px-3 py-3 text-right font-medium">TVA</th>
                      <th className="px-3 py-3 text-right font-medium">TTC</th>
                      {!isDemoMode && <th className="px-3 py-3 font-medium">Statut</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTransactions.map((transaction) => {
                      const actions = renderActions(transaction)
                      return (
                        <tr key={transaction.id} className="border-t border-[#E5E0D8] align-top">
                          <td className="whitespace-nowrap px-3 py-3 text-xs tabular-nums text-[#5C5852]">{transaction.transactionDate}</td>
                          <td className="min-w-44 px-3 py-3">
                            <p className="font-medium text-[#111111]">{transaction.thirdPartyName || '—'}</p>
                            <p className="whitespace-nowrap text-xs text-[#5C5852]">{transaction.invoiceNumber}</p>
                            {transaction.category === 'fixed_assets' && <p className="text-[11px] text-[#5C5852]">Immobilisation</p>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 font-medium text-[#111111]">{transaction.vatRate} %</td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums text-[#111111]">{money(transaction.amountHt)}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-[#B45309]">{money(transaction.amountVat)}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums text-[#111111]">{money(transaction.amountTtc)}</td>
                          {!isDemoMode && (
                            <td className="min-w-40 px-3 py-3">
                              <div className="flex flex-col items-start gap-1">
                                {statusBadge(transaction)}
                                {paymentInfo(transaction)}
                                {transaction.workflowStatus === 'rejected' && transaction.decisionReason && (
                                  <span className="max-w-56 text-[11px] text-[#991B1B]">Motif : {transaction.decisionReason}</span>
                                )}
                                {actions}
                              </div>
                              {renderInlineForms(transaction)}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                    {filteredTransactions.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-[#5C5852]">
                        {ledger.isLoading ? 'Chargement…' : 'Aucune facture pour ce mois et ce flux.'}
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="space-y-3 p-3 md:hidden">
                {filteredTransactions.map((transaction) => (
                  <article key={transaction.id} className="rounded-2xl border border-[#E5E0D8] bg-[#FAF8F5] p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold text-[#111111]">{transaction.thirdPartyName || '—'}</p>
                        <p className="text-xs text-[#5C5852]">{transaction.invoiceNumber}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className="inline-flex rounded-full bg-[#F3EFEA] px-2 py-1 text-[10px] font-medium text-[#5C5852]">{transaction.transactionDate}</span>
                        {statusBadge(transaction)}
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-sm text-[#5C5852]">
                      <span>TVA {transaction.vatRate}%</span>
                      <strong className="tabular-nums text-[#B45309]">{money(transaction.amountVat)}</strong>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-sm text-[#5C5852]">
                      <span>HT</span>
                      <strong className="tabular-nums text-[#111111]">{money(transaction.amountHt)}</strong>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-sm text-[#5C5852]">
                      <span>TTC</span>
                      <strong className="tabular-nums text-[#111111]">{money(transaction.amountTtc)}</strong>
                    </div>
                    {!isDemoMode && (
                      <div className="mt-3 space-y-1">
                        {paymentInfo(transaction)}
                        {renderActions(transaction)}
                        {renderInlineForms(transaction)}
                      </div>
                    )}
                  </article>
                ))}
                {filteredTransactions.length === 0 && (
                  <p className="px-2 py-6 text-center text-sm text-[#5C5852]">Aucune facture pour ce mois et ce flux.</p>
                )}
              </div>
            </div>
          </section>

          {showForm && canCreate && (
            <section className="panel h-fit p-5 md:p-6">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Ajout</p>
                  <h2 className="mt-1 text-2xl font-semibold">Nouvelle facture {activeParty === 'collected' ? 'client' : 'fournisseur'}</h2>
                </div>
                <div className="rounded-full bg-[#111111] p-2 text-white">
                  <Plus className="h-4 w-4" />
                </div>
              </div>

              <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
                <label className="block text-sm font-medium text-[#111111]">
                  Tiers
                  <input
                    required
                    maxLength={200}
                    value={form.thirdPartyName}
                    onChange={(event) => setForm((current) => ({ ...current, thirdPartyName: event.target.value }))}
                    className={inputClass}
                  />
                </label>

                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block text-sm font-medium text-[#111111]">
                    N° facture
                    <input
                      required
                      maxLength={80}
                      value={form.invoiceNumber}
                      onChange={(event) => setForm((current) => ({ ...current, invoiceNumber: event.target.value }))}
                      className={inputClass}
                    />
                  </label>
                  <label className="block text-sm font-medium text-[#111111]">
                    Date de la pièce
                    <input
                      type="date"
                      required
                      min={startDate}
                      max={monthEnd}
                      value={form.transactionDate}
                      onChange={(event) => setForm((current) => ({ ...current, transactionDate: event.target.value }))}
                      className={inputClass}
                    />
                  </label>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block text-sm font-medium text-[#111111]">
                    Montant HT
                    <input
                      type="number"
                      required
                      step="0.01"
                      value={form.amountHt}
                      onChange={(event) => setForm((current) => ({ ...current, amountHt: event.target.value }))}
                      className={inputClass}
                    />
                    <span className="mt-1 block text-xs font-normal text-[#5C5852]">Négatif pour un avoir.</span>
                  </label>
                  <label className="block text-sm font-medium text-[#111111]">
                    Taux
                    <select
                      value={form.vatRate}
                      onChange={(event) => setForm((current) => ({ ...current, vatRate: event.target.value }))}
                      className={inputClass}
                    >
                      {VAT_RATES.map((rate) => (
                        <option key={rate} value={String(rate)}>{rate === 0 ? '0 % (exonéré)' : `${rate} %`}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block text-sm font-medium text-[#111111]">
                  Catégorie
                  <select
                    value={form.category}
                    onChange={(event) => setForm((current) => ({ ...current, category: event.target.value as EntryDraft['category'] }))}
                    className={inputClass}
                  >
                    <option value="goods_services">Biens & services</option>
                    <option value="fixed_assets">Immobilisations</option>
                  </select>
                </label>

                <div className="rounded-xl border border-[#E5E0D8] bg-white p-3">
                  <label className="flex items-center gap-2 text-sm font-medium text-[#111111]">
                    <input
                      type="checkbox"
                      checked={form.alreadyPaid}
                      onChange={(event) => setForm((current) => ({ ...current, alreadyPaid: event.target.checked }))}
                    />
                    Facture déjà réglée en totalité
                  </label>
                  {form.alreadyPaid && (
                    <label className="mt-3 block text-sm font-medium text-[#111111]">
                      Date du règlement
                      <input
                        type="date"
                        required
                        value={form.paymentDate}
                        onChange={(event) => setForm((current) => ({ ...current, paymentDate: event.target.value }))}
                        className={inputClass}
                      />
                    </label>
                  )}
                </div>

                <div className="space-y-1 rounded-2xl border border-[#E5E0D8] bg-[#FAF8F5] p-3 text-sm">
                  {(() => {
                    const preview = calculateVatFromHt(Number(form.amountHt) || 0, Number(form.vatRate) || 0)
                    return (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-[#5C5852]">TVA calculée</span>
                          <strong className="tabular-nums text-[#111111]">{money(preview.amountVat)}</strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#5C5852]">Total TTC</span>
                          <strong className="tabular-nums text-[#111111]">{money(preview.amountTtc)}</strong>
                        </div>
                      </>
                    )
                  })()}
                  {!isDemoMode && <p className="pt-1 text-xs text-[#5C5852]">Montants définitifs recalculés par le serveur.</p>}
                </div>

                <button type="submit" className="btn-primary w-full" disabled={busy !== null}>
                  <Plus className="h-4 w-4" />
                  {busy === 'create' ? 'Enregistrement…' : 'Enregistrer l’écriture'}
                </button>
              </form>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
