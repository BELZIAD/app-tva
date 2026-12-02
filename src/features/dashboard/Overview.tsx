import { ArrowDownRight, ArrowUpRight, CircleDashed, Info, WalletCards } from 'lucide-react'
import { Link } from 'react-router-dom'
import { monthlyTrend, type TransactionItem } from '../../data/mockData'
import { isDemoMode } from '../../lib/config'
import { formatCurrency } from '../../lib/vatCalculator'
import { calculateVatPeriod, centsToNumber, toCents, type VatAuditEntry, type VatRule } from '../../lib/vatAudit'
import type { PeriodTotals } from '../ledger/useLedger'
import { AccountingQualityPanel } from './AccountingQualityPanel'

interface OverviewProps {
  transactions: TransactionItem[]
  selectedMonth: string
  vatRegime: VatRule
  /** Synthèse calculée par l'API (null en mode démo ou si indisponible). */
  totals: PeriodTotals | null
  totalsError: string
  periodMissing: boolean
  currency: string
  isLoading: boolean
}

export function Overview({ transactions, selectedMonth, vatRegime, totals, totalsError, periodMissing, currency, isLoading }: OverviewProps) {
  const money = (value: number) => formatCurrency(value, currency)
  // Hors démo, la ventilation ne porte que sur les écritures approuvées, comme la synthèse serveur.
  const retained = isDemoMode ? transactions : transactions.filter((transaction) => transaction.workflowStatus === 'approved')
  const entries: VatAuditEntry[] = retained.map((transaction) => ({
    id: transaction.id,
    type: transaction.type,
    category: transaction.category,
    transactionDate: transaction.transactionDate,
    paymentDate: transaction.paymentDate,
    thirdPartyName: transaction.thirdPartyName,
    invoiceNumber: transaction.invoiceNumber,
    amountHt: transaction.amountHt,
    vatRate: transaction.vatRate,
    amountVat: transaction.amountVat,
    amountTtc: transaction.amountTtc,
    status: transaction.status,
  }))
  const local = calculateVatPeriod(entries, selectedMonth, vatRegime, 0)
  const collected = totals ? totals.collected : centsToNumber(local.collectedCents)
  const deductible = totals ? totals.deductible : centsToNumber(local.deductibleCents)
  const openingCredit = totals ? totals.openingCredit : centsToNumber(local.priorCreditCents)
  const payable = totals ? totals.payable : centsToNumber(local.payableCents)
  const carried = totals ? totals.closingCredit : centsToNumber(local.creditCarriedForwardCents)
  const creditUsed = totals
    ? Math.min(totals.openingCredit, Math.max(totals.collected - totals.deductible, 0))
    : centsToNumber(local.creditUsedCents)
  const pendingCount = transactions.filter((transaction) =>
    transaction.workflowStatus === 'draft' || transaction.workflowStatus === 'submitted').length
  const pendingVat = centsToNumber(transactions
    .filter((transaction) => transaction.workflowStatus === 'draft' || transaction.workflowStatus === 'submitted')
    .reduce((total, transaction) => total + toCents(String(transaction.amountVat)), 0n))

  const cards = [
    {
      label: 'TVA collectée',
      value: money(collected),
      tone: 'positive',
      icon: ArrowUpRight,
    },
    {
      label: 'TVA déductible',
      value: money(deductible),
      tone: 'neutral',
      icon: ArrowDownRight,
    },
    {
      label: 'Crédit reporté à l’ouverture',
      value: money(openingCredit),
      tone: 'neutral',
      icon: WalletCards,
    },
  ]

  return (
    <div className="space-y-6">
      {periodMissing && (
        <aside role="status" className="flex items-start gap-2 rounded-xl border border-[#E5E0D8] bg-white p-4 text-sm text-[#5C5852]">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Aucune période comptable n’est ouverte pour ce mois. Le DAF peut l’ouvrir depuis le <Link to="/transactions" className="font-medium text-[#111111] underline">journal</Link>.
          </span>
        </aside>
      )}
      {totalsError && (
        <aside role="alert" className="rounded-xl border border-[#B45309]/30 bg-white p-4 text-sm text-[#8A3B12]">{totalsError}</aside>
      )}
      {!isDemoMode && totals && (
        <p className="text-xs text-[#5C5852]">
          Synthèse calculée par le serveur sur les écritures <strong>approuvées</strong>
          {pendingCount > 0 && <> · {pendingCount} écriture(s) en attente de validation ({money(pendingVat)} de TVA non retenue)</>}
          {totals.unsettledCount > 0 && <> · {totals.unsettledCount} pièce(s) non réglée(s)</>}
        </p>
      )}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, value, tone, icon: Icon }) => (
          <article key={label} className="panel p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-[#5C5852]">{label}</p>
              <div
                className={`rounded-full p-2 ${
                  tone === 'positive'
                    ? 'bg-[#15803D]/10 text-[#15803D]'
                    : tone === 'alert'
                      ? 'bg-[#B45309]/10 text-[#B45309]'
                      : 'bg-[#111111]/5 text-[#111111]'
                }`}
              >
                <Icon className="h-4 w-4" />
              </div>
            </div>
            <p className="mt-5 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
          </article>
        ))}
        <article className="flex flex-col justify-between rounded-xl bg-[#111111] p-5 text-[#FAF8F5] sm:col-span-2 xl:col-span-1">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-[#D8D2CA]">{payable > 0 ? 'TVA nette à payer' : 'Crédit de TVA reportable'}</p>
            <WalletCards className="h-4 w-4 shrink-0" />
          </div>
          <p className="mt-5 text-2xl font-semibold tabular-nums">{money(payable > 0 ? payable : carried)}</p>
          <p className="mt-2 text-xs text-[#D8D2CA]">Crédit mobilisé : {money(creditUsed)}</p>
        </article>
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <article className="rounded-lg border border-[#E5E0D8] bg-white p-4">
          <p className="text-xs text-[#5C5852]">Déductible · biens et services</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{money(centsToNumber(local.deductibleGoodsServicesCents))}</p>
        </article>
        <article className="rounded-lg border border-[#E5E0D8] bg-white p-4">
          <p className="text-xs text-[#5C5852]">Déductible · immobilisations</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{money(centsToNumber(local.deductibleFixedAssetsCents))}</p>
        </article>
      </div>

      <AccountingQualityPanel transactions={transactions} selectedMonth={selectedMonth} isLoading={isLoading} />

      {isDemoMode && (
        <section className="panel p-5 md:p-6">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Évolution</p>
              <h2 className="mt-1 text-xl font-semibold">Comparatif 6 mois</h2>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#E5E0D8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#5C5852]">
              <CircleDashed className="h-3.5 w-3.5" />
              MENSUEL
            </div>
          </div>

          <div className="flex h-48 items-end gap-3">
            {monthlyTrend.map((value, index) => (
              <div key={index} className="flex flex-1 flex-col items-center gap-2">
                <div className="w-full rounded-t-2xl bg-[#111111]" style={{ height: `${value}%` }} />
                <span className="text-[10px] uppercase tracking-[0.18em] text-[#5C5852]">
                  {['J', 'F', 'M', 'A', 'M', 'J'][index]}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
