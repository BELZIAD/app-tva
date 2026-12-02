import { useCallback, useEffect, useMemo, useState } from 'react'
import { mockTransactions, type TransactionItem } from '../../data/mockData'
import { api, errorMessage, type CompanyProfile, type Period, type Role, type VatSummary } from '../../lib/api'
import { isDemoMode } from '../../lib/config'
import { entryToTransaction, money, regimeFromApi } from '../../lib/ledger'
import { calculateVatFromHt } from '../../lib/vatCalculator'
import { filterTransactionsByPeriod, getPeriodBounds, type VatRegime } from '../../lib/transactionPeriod'

export interface Session {
  userId: string
  email: string
  companyId: string
  companyName: string
  role: Role
  currency: string
}

export interface EntryDraft {
  type: 'collected' | 'deductible'
  category: 'goods_services' | 'fixed_assets'
  transactionDate: string
  thirdPartyName: string
  invoiceNumber: string
  amountHt: string
  vatRate: number
  /** Date de règlement intégral, si la facture est déjà réglée. */
  paidOn?: string
}

/** Synthèse de période en nombres d'affichage (calculée par l'API, jamais côté navigateur). */
export interface PeriodTotals {
  collected: number
  deductible: number
  openingCredit: number
  payable: number
  closingCredit: number
  unsettledCount: number
}

export interface Ledger {
  /** Écritures de la période affichée. */
  transactions: TransactionItem[]
  isLoading: boolean
  error: string
  vatRegime: VatRegime
  setDemoVatRegime: (regime: VatRegime) => void
  company: CompanyProfile | null
  /** Période comptable correspondant au mois choisi (API uniquement). */
  period: Period | null
  periodMissing: boolean
  totals: PeriodTotals | null
  totalsError: string
  reload: () => void
  createEntry: (draft: EntryDraft) => Promise<void>
  addDemoTransactions: (items: TransactionItem[]) => void
  submit: (id: string) => Promise<void>
  approve: (id: string) => Promise<void>
  reject: (id: string, reason: string) => Promise<void>
  reopen: (id: string) => Promise<void>
  pay: (id: string, paymentDate: string, amount: string) => Promise<void>
  openPeriod: () => Promise<void>
  closePeriod: () => Promise<void>
}

const REGIME_KEY = 'app-tva-vat-regime'

function readDemoRegime(): VatRegime {
  try {
    return localStorage.getItem(REGIME_KEY) === 'debit' ? 'debit' : 'encaissement'
  } catch {
    return 'encaissement'
  }
}

function toTotals(summary: VatSummary): PeriodTotals {
  return {
    collected: money(summary.collected),
    deductible: money(summary.deductible),
    openingCredit: money(summary.opening_credit),
    payable: money(summary.payable),
    closingCredit: money(summary.closing_credit),
    unsettledCount: summary.unsettled_entry_ids.length,
  }
}

function lastDayOfMonth(month: string): string {
  const { endDate } = getPeriodBounds(month)
  const [year, monthNumber] = endDate.split('-').map(Number)
  const last = new Date(Date.UTC(year, monthNumber - 1, 0))
  return last.toISOString().slice(0, 10)
}

export function useLedger(session: Session | null, selectedMonth: string): Ledger {
  // ----- mode démo : tout reste en mémoire -----
  const [demoTransactions, setDemoTransactions] = useState<TransactionItem[]>(() => (isDemoMode ? mockTransactions : []))
  const [demoRegime, setDemoRegime] = useState<VatRegime>(readDemoRegime)

  // ----- mode API -----
  const [company, setCompany] = useState<CompanyProfile | null>(null)
  const [periods, setPeriods] = useState<Period[] | null>(null)
  const [apiTransactions, setApiTransactions] = useState<TransactionItem[]>([])
  const [summary, setSummary] = useState<VatSummary | null>(null)
  const [totalsError, setTotalsError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const reload = useCallback(() => setReloadToken((token) => token + 1), [])

  const companyId = session?.companyId ?? null
  const useApi = !isDemoMode && companyId !== null

  // Profil société et périodes : rechargés au changement de société ou sur demande.
  useEffect(() => {
    if (!useApi) return
    let active = true
    setError('')
    Promise.all([api.company(), api.periods()])
      .then(([profile, list]) => {
        if (!active) return
        setCompany(profile)
        setPeriods(list)
      })
      .catch((caught) => active && setError(errorMessage(caught, 'Impossible de charger la société.')))
    return () => {
      active = false
    }
  }, [useApi, companyId, reloadToken])

  const period = useMemo(
    () => periods?.find((candidate) => candidate.period_start === `${selectedMonth}-01`) ?? null,
    [periods, selectedMonth],
  )

  // Écritures et synthèse de la période sélectionnée.
  useEffect(() => {
    if (!useApi) return
    if (!period) {
      setApiTransactions([])
      setSummary(null)
      setTotalsError('')
      return
    }
    let active = true
    setIsLoading(true)
    setError('')
    const entriesRequest = api.entries(period.id).then((rows) => {
      if (active) setApiTransactions(rows.map(entryToTransaction))
    })
    const summaryRequest = api.summary(period.id).then(
      (result) => {
        if (!active) return
        setSummary(result)
        setTotalsError('')
      },
      (caught) => {
        if (!active) return
        setSummary(null)
        setTotalsError(errorMessage(caught, 'Synthèse TVA indisponible.'))
      },
    )
    Promise.all([entriesRequest, summaryRequest])
      .catch((caught) => active && setError(errorMessage(caught, 'Impossible de charger les écritures.')))
      .finally(() => active && setIsLoading(false))
    return () => {
      active = false
    }
  }, [useApi, period, reloadToken])

  // Remise à zéro quand la session change (déconnexion, autre société).
  useEffect(() => {
    if (useApi) return
    setCompany(null)
    setPeriods(null)
    setApiTransactions([])
    setSummary(null)
  }, [useApi])

  // Recharge écritures et synthèse de la période, et ne rend la main qu'une fois l'écran à jour.
  const refreshPeriod = useCallback(async () => {
    if (!period) return
    const [rows, result] = await Promise.all([
      api.entries(period.id),
      api.summary(period.id).catch((caught: unknown) => caught),
    ])
    setApiTransactions(rows.map(entryToTransaction))
    if (result instanceof Error) {
      setSummary(null)
      setTotalsError(errorMessage(result, 'Synthèse TVA indisponible.'))
    } else {
      setSummary(result as VatSummary)
      setTotalsError('')
    }
  }, [period])

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action()
      } finally {
        await refreshPeriod().catch(() => reload())
      }
    },
    [refreshPeriod, reload],
  )

  const runAndReloadPeriods = useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action()
      } finally {
        try {
          const [profile, list] = await Promise.all([api.company(), api.periods()])
          setCompany(profile)
          setPeriods(list) // la nouvelle période déclenche le rechargement de ses écritures
        } catch {
          reload()
        }
      }
    },
    [reload],
  )

  const vatRegime: VatRegime = isDemoMode ? demoRegime : regimeFromApi(company?.fiscal_profile?.vat_regime)

  const createEntry = useCallback(
    async (draft: EntryDraft) => {
      const amountHt = Number(draft.amountHt)
      if (!Number.isFinite(amountHt) || amountHt === 0) throw new Error('Saisissez un montant HT non nul.')
      if (isDemoMode) {
        const amounts = calculateVatFromHt(amountHt, draft.vatRate)
        setDemoTransactions((current) => [
          {
            id: globalThis.crypto?.randomUUID?.() ?? `tx-${Date.now()}`,
            type: draft.type,
            category: draft.category,
            transactionDate: draft.transactionDate,
            paymentDate: draft.paidOn,
            thirdPartyName: draft.thirdPartyName,
            invoiceNumber: draft.invoiceNumber,
            vatRate: draft.vatRate,
            ...amounts,
            status: draft.paidOn ? 'paid' : 'pending',
          },
          ...current,
        ])
        return
      }
      if (!period) throw new Error('Aucune période comptable ouverte pour ce mois.')
      await run(async () => {
        const created = await api.createEntry({
          period_id: period.id,
          entry_kind: draft.type,
          document_date: draft.transactionDate,
          invoice_number: draft.invoiceNumber || undefined,
          counterparty_name: draft.thirdPartyName || undefined,
          category: draft.category,
          vat_rate: String(draft.vatRate),
          amount_ht: draft.amountHt,
        })
        if (draft.paidOn) {
          const ttc = String(created.amount_ttc).replace('-', '')
          await api.addPayment(created.id, draft.paidOn, ttc)
        }
      })
    },
    [period, run],
  )

  const transactions = useMemo(
    () => (isDemoMode ? filterTransactionsByPeriod(demoTransactions, selectedMonth, demoRegime) : apiTransactions),
    [apiTransactions, demoRegime, demoTransactions, selectedMonth],
  )

  return {
    transactions,
    isLoading,
    error,
    vatRegime,
    setDemoVatRegime: (regime) => {
      setDemoRegime(regime)
      try {
        localStorage.setItem(REGIME_KEY, regime)
      } catch {
        // stockage indisponible : le choix reste valable pour la session
      }
    },
    company,
    period,
    periodMissing: useApi && periods !== null && period === null,
    totals: summary ? toTotals(summary) : null,
    totalsError,
    reload,
    createEntry,
    addDemoTransactions: (items) => setDemoTransactions((current) => [...items, ...current]),
    submit: (id) => run(() => api.submitEntry(id)),
    approve: (id) => run(() => api.approveEntry(id)),
    reject: (id, reason) => run(() => api.rejectEntry(id, reason)),
    reopen: (id) => run(() => api.reopenEntry(id)),
    pay: (id, paymentDate, amount) => run(() => api.addPayment(id, paymentDate, amount)),
    openPeriod: () => runAndReloadPeriods(() => api.createPeriod(`${selectedMonth}-01`, lastDayOfMonth(selectedMonth))),
    closePeriod: () => runAndReloadPeriods(async () => {
      if (period) await api.closePeriod(period.id)
    }),
  }
}
